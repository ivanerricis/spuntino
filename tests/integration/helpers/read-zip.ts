import { crc32 } from 'node:zlib';
import { expect } from 'vitest';

/** Reads an archive as unzip programs do: from the end, through the directory, to each file. */
export function readZip(archive: Buffer): { name: string; data: Buffer }[] {
  const end = archive.length - 22;
  expect(archive.readUInt32LE(end)).toBe(0x06054b50);
  let count = archive.readUInt16LE(end + 10);
  let at = archive.readUInt32LE(end + 16);
  if (at === 0xffffffff) {
    expect(archive.readUInt32LE(end - 20)).toBe(0x07064b50);
    const record = Number(archive.readBigUInt64LE(end - 12));
    expect(archive.readUInt32LE(record)).toBe(0x06064b50);
    count = Number(archive.readBigUInt64LE(record + 32));
    at = Number(archive.readBigUInt64LE(record + 48));
  }
  const out: { name: string; data: Buffer }[] = [];
  for (let i = 0; i < count; i++) {
    expect(archive.readUInt32LE(at)).toBe(0x02014b50);
    const size = archive.readUInt32LE(at + 24);
    const nameLength = archive.readUInt16LE(at + 28);
    const extraLength = archive.readUInt16LE(at + 30);
    let local = archive.readUInt32LE(at + 42);
    if (local === 0xffffffff) local = Number(archive.readBigUInt64LE(at + 46 + nameLength + 4));
    const name = archive.toString('utf8', at + 46, at + 46 + nameLength);
    expect(archive.readUInt32LE(local)).toBe(0x04034b50);
    const start = local + 30 + archive.readUInt16LE(local + 26) + archive.readUInt16LE(local + 28);
    const data = archive.subarray(start, start + size);
    expect(crc32(data)).toBe(archive.readUInt32LE(at + 16));
    out.push({ name, data });
    at += 46 + nameLength + extraLength;
  }
  return out;
}
