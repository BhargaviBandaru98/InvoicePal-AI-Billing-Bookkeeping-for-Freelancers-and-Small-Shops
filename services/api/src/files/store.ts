import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectVersionsCommand,
  NoSuchKey,
  NotFound,
  PutObjectCommand,
  S3Client,
  type ListObjectVersionsCommandOutput,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

/** What storage knows about a file without reading it. contentType is null where the store does not keep it. */
export type FileInfo = { size: number; contentType: string | null };

/** Where files are kept (D14): S3-compatible storage (Backblaze B2 now), a local folder until it is set up. */
export interface FileStore {
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
  /** The file's bytes, or null if there is no such file. */
  get(key: string): Promise<Uint8Array | null>;
  head(key: string): Promise<FileInfo | null>;
  /** Deletes for good every file in a folder (ending in /), or one file by its key; nothing there is fine (D36). */
  removeAll(folderOrKey: string): Promise<void>;
  /**
   * A link the app sends the file to with one PUT, of the Content-Type and size in bytes given here, so audio and photos go straight
   * to storage without passing through the API (D20). Valid for expiresInSeconds.
   */
  signPut(key: string, contentType: string, size: number, expiresInSeconds: number): Promise<string>;
  /** Only the local folder: stores a file sent to its signed link (development; S3 takes the PUT itself). */
  acceptUpload?(query: Record<string, unknown>, contentType: string | undefined, body: Uint8Array): Promise<boolean>;
}

/** A folder of one business at least (kind/business/…), so a wrong value can never delete everyone's files. */
function checkPrefix(prefix: string): void {
  if (!/^(invoices|captures|reports)\/[A-Za-z0-9]{1,64}\//.test(prefix)) throw new Error('not a folder of one business');
}

export type S3Config = {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
};

/** The S3 client for a config; also used by the CORS script. */
export function createS3Client(config: S3Config): S3Client {
  return new S3Client({
    region: config.region,
    endpoint: config.endpoint,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    // Only the checksums S3 itself requires: not every S3-compatible service accepts the SDK's newer extra ones.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}

/**
 * Any S3-compatible service; moving provider changes only the settings. The bucket stays private; the API
 * streams files to the customer, and the app uploads through short-lived signed links.
 */
export function createS3FileStore(config: S3Config): FileStore {
  const client = createS3Client(config);
  return {
    async put(key, body, contentType) {
      await client.send(
        new PutObjectCommand({ Bucket: config.bucket, Key: key, Body: body, ContentType: contentType }),
      );
    },
    async get(key) {
      try {
        const res = await client.send(new GetObjectCommand({ Bucket: config.bucket, Key: key }));
        return res.Body ? await res.Body.transformToByteArray() : null;
      } catch (err) {
        if (err instanceof NoSuchKey) return null;
        throw err;
      }
    },
    async head(key) {
      try {
        const res = await client.send(new HeadObjectCommand({ Bucket: config.bucket, Key: key }));
        return { size: res.ContentLength ?? 0, contentType: res.ContentType ?? null };
      } catch (err) {
        if (err instanceof NotFound || err instanceof NoSuchKey) return null;
        throw err;
      }
    },
    async removeAll(prefix) {
      checkPrefix(prefix);
      // Backblaze B2 keeps old versions, so deleting by key would only hide the file: each version is deleted.
      let next: { KeyMarker?: string | undefined; VersionIdMarker?: string | undefined } | null = {};
      while (next) {
        const page: ListObjectVersionsCommandOutput = await client.send(
          new ListObjectVersionsCommand({ Bucket: config.bucket, Prefix: prefix, ...next }),
        );
        for (const { Key, VersionId } of [...(page.Versions ?? []), ...(page.DeleteMarkers ?? [])]) {
          await client.send(new DeleteObjectCommand({ Bucket: config.bucket, Key, VersionId }));
        }
        next = page.IsTruncated ? { KeyMarker: page.NextKeyMarker, VersionIdMarker: page.NextVersionIdMarker } : null;
      }
    },
    // Both are named to be signed (the SDK leaves Content-Type out by itself), so storage refuses another type or size.
    signPut: (key, contentType, size, expiresIn) =>
      getSignedUrl(
        client,
        new PutObjectCommand({ Bucket: config.bucket, Key: key, ContentType: contentType, ContentLength: size }),
        { expiresIn, signableHeaders: new Set(['host', 'content-type', 'content-length']) },
      ),
  };
}

/** Where the local folder's signed links point: the API's own development route (D20). */
export type LocalUploads = { baseUrl: string; secret?: Buffer; clock?: () => number };

/** Development only: files under a local folder. Keys never leave it. */
export function createLocalFileStore(root: string, uploads?: LocalUploads): FileStore {
  const base = resolve(root);
  const secret = uploads?.secret ?? randomBytes(32);
  const clock = uploads?.clock ?? Date.now;
  const pathOf = (key: string) => {
    const path = resolve(join(base, key));
    if (!path.startsWith(base + sep)) throw new Error('file key outside the store');
    return path;
  };
  const signature = (key: string, type: string, size: string, expires: string) =>
    createHmac('sha256', secret).update(`${key}\n${type}\n${size}\n${expires}`).digest('base64url');

  const store: FileStore = {
    async put(key, body) {
      const path = pathOf(key);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, body);
    },
    async get(key) {
      try {
        return new Uint8Array(await readFile(pathOf(key)));
      } catch (err) {
        if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT') return null;
        throw err;
      }
    },
    async head(key) {
      try {
        return { size: (await stat(pathOf(key))).size, contentType: null };
      } catch (err) {
        if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT') return null;
        throw err;
      }
    },
    async removeAll(prefix) {
      checkPrefix(prefix);
      await rm(pathOf(prefix), { recursive: true, force: true });
    },
    async signPut(key, contentType, bytes, expiresInSeconds) {
      if (!uploads) throw new Error('local uploads are not set up');
      pathOf(key);
      const expires = String(clock() + expiresInSeconds * 1000);
      const size = String(bytes);
      const sig = signature(key, contentType, size, expires);
      const query = new URLSearchParams({ key, type: contentType, size, expires, sig });
      return `${uploads.baseUrl}/dev-uploads?${query.toString()}`;
    },
    async acceptUpload(query, contentType, body) {
      const { key, type, size, expires, sig } = query;
      if (!uploads || typeof key !== 'string' || typeof type !== 'string' || typeof size !== 'string') return false;
      if (typeof expires !== 'string' || typeof sig !== 'string') return false;
      const expected = Buffer.from(signature(key, type, size, expires));
      const given = Buffer.from(sig);
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return false;
      if (Number(expires) < clock() || contentType !== type || body.length !== Number(size)) return false;
      await store.put(key, body, type);
      return true;
    },
  };
  return store;
}

/** S3 storage when it is set up, otherwise the local folder (config refuses that in production). */
export const createFileStore = (s3: S3Config | null, localDir: string, uploads?: LocalUploads): FileStore =>
  s3 ? createS3FileStore(s3) : createLocalFileStore(localDir, uploads);
