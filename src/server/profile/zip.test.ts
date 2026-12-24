import { describe, expect, it } from 'vitest';
import { readZip } from '../../../tests/integration/helpers/read-zip';
import { folderName, uniqueNames, zip, type ZipEntry } from './zip';

async function* from(entries: ZipEntry[]): AsyncGenerator<ZipEntry> {
  for (const e of entries) yield await Promise.resolve(e);
}
async function build(entries: ZipEntry[], limits?: { offset: number; count: number }) {
  const parts: Buffer[] = [];
  const date = new Date(2026, 11, 24, 10, 30, 8);
  for await (const part of zip(from(entries), { date, ...(limits ? { limits } : {}) })) parts.push(part);
  return Buffer.concat(parts);
}

const FILES: ZipEntry[] = [
  { name: 'foto/Caffè Là/01.webp', data: Buffer.from('una foto') },
  { name: 'vuoto', data: Buffer.alloc(0) },
  { name: 'dati.json', data: Buffer.from('{"a":1}') },
];

describe('zip', () => {
  it('writes an archive that reads back the same, accents included', async () => {
    expect(readZip(await build(FILES))).toEqual(FILES);
    expect(readZip(await build([]))).toEqual([]);
  });
  it('uses the records for large archives past the limits, and still reads back the same', async () => {
    expect(readZip(await build(FILES, { offset: 10, count: 0xffff }))).toEqual(FILES);
    expect(readZip(await build(FILES, { offset: 0xffffffff, count: 2 }))).toEqual(FILES);
  });
});

describe('names in the archive', () => {
  it('turns what a person typed into a folder every system accepts', () => {
    expect(folderName('Da Gino')).toBe('Da Gino');
    expect(folderName('../../etc/passwd')).toBe('etc passwd');
    expect(folderName('A/B: "C"?\u0007')).toBe('A B C');
    expect(folderName('...')).toBe('_');
    expect(folderName('Con')).toBe('_Con');
    expect(folderName('🍕'.repeat(100))).toBe('🍕'.repeat(80));
  });
  it('tells equal names apart, whatever the case', () => {
    const unique = uniqueNames();
    expect(['Bar', 'bar', 'Bar', 'Bar (2)'].map(unique)).toEqual(['Bar', 'bar (2)', 'Bar (3)', 'Bar (2) (2)']);
  });
});
