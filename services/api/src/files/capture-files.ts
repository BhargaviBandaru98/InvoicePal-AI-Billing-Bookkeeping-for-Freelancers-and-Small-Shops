import { randomUUID } from 'node:crypto';

// Voice notes and photos for captures (FR-1.1, D20): the types Groq Whisper and the vision models accept, one file
// extension each, so a file's type is known from its key alone.

export const UPLOAD_KINDS = ['audio', 'image'] as const;
export type UploadKind = (typeof UPLOAD_KINDS)[number];

export const CAPTURE_FILE_TYPES = {
  audio: { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/wav': 'wav' },
  image: { 'image/jpeg': 'jpg', 'image/png': 'png' },
} as const satisfies Record<UploadKind, Record<string, string>>;

/** 10 MB (FR-1.1); two minutes of voice is far less. */
export const MAX_CAPTURE_FILE_BYTES = 10 * 1024 * 1024;

/** How long a signed upload link works. */
export const UPLOAD_LINK_SECONDS = 15 * 60;

export const contentTypesOf = (kind: UploadKind): string[] => Object.keys(CAPTURE_FILE_TYPES[kind]);

/** A new key under the business's own folder: captures/<businessId>/<kind>/<random>.<ext>. */
export function captureFileKey(businessId: string, kind: UploadKind, contentType: string): string {
  const ext = (CAPTURE_FILE_TYPES[kind] as Record<string, string>)[contentType];
  if (!ext) throw new Error('unsupported content type');
  return `captures/${businessId}/${kind}/${randomUUID()}.${ext}`;
}

// Letters and digits only in the business part, so a key can never climb out of its folder.
const KEY = /^captures\/([A-Za-z0-9]{1,64})\/(audio|image)\/[0-9a-f-]{36}\.([a-z0-9]+)$/;

/** The business, kind and type a key names, or null if it is not a capture file key. */
export function readCaptureFileKey(key: string): { businessId: string; kind: UploadKind; contentType: string } | null {
  const m = KEY.exec(key);
  if (!m) return null;
  const kind = m[2] as UploadKind;
  const entry = Object.entries(CAPTURE_FILE_TYPES[kind]).find(([, ext]) => ext === m[3]);
  return entry ? { businessId: m[1]!, kind, contentType: entry[0] } : null;
}
