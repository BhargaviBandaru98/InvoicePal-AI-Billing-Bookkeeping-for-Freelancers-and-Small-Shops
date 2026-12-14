import { promisify } from 'node:util';
import { crc32, deflateRaw } from 'node:zlib';

// A small ZIP writer, one file at a time, so the shop's copy of its data (D36) never has to fit in memory. Node has
// the compression and the checksum; only the container is written here (PKWARE APPNOTE 4.3).

export type ZipFile = { name: string; data: Uint8Array };

const compress = promisify<Uint8Array, Buffer>(deflateRaw);
/** This many files or more need the ZIP64 fields. */
const MAX_FILES = 0xffff;
const MAX_BYTES = 0xffff_ffff;
/** File names are UTF-8. */
const UTF8 = 0x0800;

/** MS-DOS date and time, as the ZIP format keeps them, in India's time. */
function dosTime(now: Date): { date: number; time: number } {
  const d = new Date(now.getTime() + 330 * 60_000);
  return {
    date: ((d.getUTCFullYear() - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(),
    time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1),
  };
}

export async function* zip(files: AsyncIterable<ZipFile>, now: Date): AsyncGenerator<Buffer> {
  const { date, time } = dosTime(now);
  const directory: Buffer[] = [];
  let offset = 0;

  for await (const { name, data } of files) {
    const packed = await compress(data);
    // Photos are compressed already.
    const deflated = packed.length < data.length;
    const body = deflated ? packed : Buffer.from(data);
    const path = Buffer.from(name, 'utf8');
    const start = offset;

    // The fields the local header and the directory share.
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(UTF8, 2);
    common.writeUInt16LE(deflated ? 8 : 0, 4);
    common.writeUInt16LE(time, 6);
    common.writeUInt16LE(date, 8);
    common.writeUInt32LE(crc32(data), 10);
    common.writeUInt32LE(body.length, 14);
    common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(path.length, 22);

    const local = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), common, path]);
    offset += local.length + body.length;
    if (offset > MAX_BYTES) throw new Error('the ZIP file is over 4 GB');
    yield local;
    yield body;

    const rest = Buffer.alloc(14);
    rest.writeUInt32LE(start, 10);
    directory.push(Buffer.concat([Buffer.from('PK\x01\x02\x14\x00', 'latin1'), common, rest, path]));
  }

  const entries = Buffer.concat(directory);
  yield entries;
  const count = directory.length;
  if (count >= MAX_FILES) {
    const end64 = Buffer.alloc(56);
    end64.write('PK\x06\x06', 0, 'latin1');
    end64.writeBigUInt64LE(44n, 4);
    end64.writeUInt16LE(45, 12);
    end64.writeUInt16LE(45, 14);
    end64.writeBigUInt64LE(BigInt(count), 24);
    end64.writeBigUInt64LE(BigInt(count), 32);
    end64.writeBigUInt64LE(BigInt(entries.length), 40);
    end64.writeBigUInt64LE(BigInt(offset), 48);
    const locator = Buffer.alloc(20);
    locator.write('PK\x06\x07', 0, 'latin1');
    locator.writeBigUInt64LE(BigInt(offset + entries.length), 8);
    locator.writeUInt32LE(1, 16);
    yield end64;
    yield locator;
  }
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 0, 'latin1');
  end.writeUInt16LE(Math.min(count, MAX_FILES), 8);
  end.writeUInt16LE(Math.min(count, MAX_FILES), 10);
  end.writeUInt32LE(entries.length, 12);
  end.writeUInt32LE(offset, 16);
  yield end;
}
