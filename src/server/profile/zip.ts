import { crc32 } from 'node:zlib';

/**
 * A ZIP written as it is read, one file in memory at a time. Files are stored as they are: photos are already
 * compressed. Sizes are known before each header, so any program can open the result.
 */
export interface ZipEntry {
  /** Path inside the archive, with "/" between folders. */
  name: string;
  data: Buffer;
}

/** Past these the archive needs the ZIP64 records (4 GB, 65,535 files). Lower only in tests. */
const LIMITS = { offset: 0xffffffff, count: 0xffff };

const UTF8_NAMES = 0x0800;
const VERSION = 20;
const VERSION_ZIP64 = 45;

function dosDateTime(d: Date): { time: number; date: number } {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

export async function* zip(
  entries: AsyncIterable<ZipEntry>,
  { date, limits = LIMITS }: { date: Date; limits?: typeof LIMITS },
): AsyncGenerator<Buffer> {
  const stamp = dosDateTime(date);
  const directory: Buffer[] = [];
  let offset = 0;

  for await (const { name, data } of entries) {
    const path = Buffer.from(name, 'utf8');
    // The part the local header and the directory have in common, from "flags" to "extra length".
    const common = Buffer.alloc(24);
    common.writeUInt16LE(UTF8_NAMES, 0);
    common.writeUInt16LE(0, 2); // stored
    common.writeUInt16LE(stamp.time, 4);
    common.writeUInt16LE(stamp.date, 6);
    common.writeUInt32LE(crc32(data), 8);
    common.writeUInt32LE(data.length, 12);
    common.writeUInt32LE(data.length, 16);
    common.writeUInt16LE(path.length, 20);

    const far = offset >= limits.offset;
    const extra = Buffer.alloc(far ? 12 : 0);
    if (far) {
      extra.writeUInt16LE(1, 0);
      extra.writeUInt16LE(8, 2);
      extra.writeBigUInt64LE(BigInt(offset), 4);
    }
    const version = far ? VERSION_ZIP64 : VERSION;
    const start = Buffer.alloc(8);
    start.writeUInt32LE(0x02014b50, 0);
    start.writeUInt16LE(version, 4);
    start.writeUInt16LE(version, 6);
    const shared = Buffer.from(common);
    shared.writeUInt16LE(extra.length, 22);
    const end = Buffer.alloc(14); // no comment, first disk, no attributes
    end.writeUInt32LE(far ? 0xffffffff : offset, 10);
    directory.push(Buffer.concat([start, shared, end, path, extra]));

    const local = Buffer.alloc(6);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(VERSION, 4);
    yield Buffer.concat([local, common, path]);
    yield data;
    offset += local.length + common.length + path.length + data.length;
  }

  const records = Buffer.concat(directory);
  yield records;
  const count = directory.length;
  const large = count >= limits.count || offset >= limits.offset;
  if (large) {
    const z = Buffer.alloc(76);
    z.writeUInt32LE(0x06064b50, 0);
    z.writeBigUInt64LE(44n, 4);
    z.writeUInt16LE(VERSION_ZIP64, 12);
    z.writeUInt16LE(VERSION_ZIP64, 14);
    z.writeBigUInt64LE(BigInt(count), 24);
    z.writeBigUInt64LE(BigInt(count), 32);
    z.writeBigUInt64LE(BigInt(records.length), 40);
    z.writeBigUInt64LE(BigInt(offset), 48);
    z.writeUInt32LE(0x07064b50, 56);
    z.writeBigUInt64LE(BigInt(offset + records.length), 64);
    z.writeUInt32LE(1, 72);
    yield z;
  }
  const last = Buffer.alloc(22);
  last.writeUInt32LE(0x06054b50, 0);
  last.writeUInt16LE(large ? 0xffff : count, 8);
  last.writeUInt16LE(large ? 0xffff : count, 10);
  last.writeUInt32LE(records.length, 12);
  last.writeUInt32LE(large ? 0xffffffff : offset, 16);
  yield last;
}

/** A name typed by a person, as a folder every system accepts. */
export function folderName(name: string): string {
  const clean = name
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex -- control characters are exactly what must go
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const short = [...clean]
    .slice(0, 80)
    .join('')
    .replace(/^[. ]+|[. ]+$/g, '');
  // Names Windows keeps for itself.
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(short) ? `_${short}` : short || '_';
}

/** Gives out names never used before, telling them apart by "(2)", "(3)"… whatever the case of the letters. */
export function uniqueNames(): (name: string) => string {
  const used = new Set<string>();
  return (name) => {
    let candidate = name;
    for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${name} (${n})`;
    used.add(candidate.toLowerCase());
    return candidate;
  };
}
