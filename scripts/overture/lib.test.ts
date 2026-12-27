import { gunzipSync, gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { overtureAsset, overtureContactsAsset, overtureFileHeader, overtureFileRow } from '../../src/shared/overture';
import {
  UsageError,
  buildContact,
  buildRow,
  categoryPredicate,
  checkCounts,
  contactsNdjson,
  isOwnOutput,
  parseArgs,
  parseManifest,
  regionNdjson,
  sha256sums,
  sortById,
  toRegionCode,
} from './lib';

const place = (over: Record<string, unknown> = {}) => ({
  id: 'b7b0b87e-5228-4dbb-bf54-5ac21d6628d4',
  name: 'Ristorante La Quercia',
  cat: 'italian_restaurant',
  lat: 41.5020945,
  lng: 14.6071081,
  addr: ' Contrada Monteverde, 34 ',
  city: 'Vinchiaturo',
  pc: '86019',
  ...over,
});

describe('parseArgs', () => {
  it('has sensible defaults', () => {
    expect(parseArgs([])).toEqual({ release: null, out: 'overture-out', regions: null, previousManifest: null });
  });
  it('reads every option', () => {
    expect(
      parseArgs([
        '--release',
        '2026-12-16.0',
        '--out',
        'x',
        '--regions',
        'IT-67,IT-72,IT-67',
        '--previous-manifest',
        'm.json',
      ]),
    ).toEqual({ release: '2026-12-16.0', out: 'x', regions: ['IT-67', 'IT-72'], previousManifest: 'm.json' });
  });
  it('rejects bad input', () => {
    expect(() => parseArgs(['--release', 'latest'])).toThrow(UsageError);
    expect(() => parseArgs(['--regions', 'IT-99'])).toThrow(/IT-99/);
    expect(() => parseArgs(['--out'])).toThrow(UsageError);
    expect(() => parseArgs(['--nope'])).toThrow(UsageError);
  });
});

describe('toRegionCode', () => {
  it('maps the two provinces to IT-32 and knows our codes', () => {
    expect(toRegionCode('IT-BZ')).toBe('IT-32');
    expect(toRegionCode('IT-TN')).toBe('IT-32');
    expect(toRegionCode('IT-67')).toBe('IT-67');
  });
  it('returns null for anything else', () => {
    expect(toRegionCode('IT-XX')).toBeNull();
    expect(toRegionCode('FR-75')).toBeNull();
    expect(toRegionCode(null)).toBeNull();
  });
});

describe('categoryPredicate', () => {
  it('lists the categories and escapes the underscore of the LIKE', () => {
    const sql = categoryPredicate('taxonomy.primary');
    expect(sql).toContain("'pizza_restaurant'");
    expect(sql).toContain("LIKE '%\\_restaurant' ESCAPE '\\'");
  });
});

describe('buildRow', () => {
  it('builds a valid row, trimming and rounding', () => {
    expect(buildRow(place())).toEqual({
      id: 'b7b0b87e-5228-4dbb-bf54-5ac21d6628d4',
      name: 'Ristorante La Quercia',
      cat: 'italian_restaurant',
      lat: 41.502095,
      lng: 14.607108,
      addr: 'Contrada Monteverde, 34',
      city: 'Vinchiaturo',
      pc: '86019',
    });
  });
  it('turns missing or empty address parts into null', () => {
    const row = buildRow(place({ addr: null, city: '  ', pc: undefined }));
    expect(row).toMatchObject({ addr: null, city: null, pc: null });
  });
  it('skips what does not pass the contract', () => {
    expect(buildRow(place({ cat: 'hardware_store' }))).toBeNull();
    expect(buildRow(place({ name: '   ' }))).toBeNull();
    expect(buildRow(place({ id: 'x' }))).toBeNull();
    expect(buildRow(place({ lat: 'NaN' }))).toBeNull();
  });
});

describe('regionNdjson', () => {
  it('writes a validated header then the rows, one per line', () => {
    const rows = sortById([buildRow(place({ id: 'bbbbbbbb-0000' }))!, buildRow(place({ id: 'aaaaaaaa-0000' }))!]);
    const text = regionNdjson('2026-12-16.0', 'IT-67', rows);
    const lines = text.trimEnd().split('\n');
    expect(lines).toHaveLength(3);
    expect(overtureFileHeader.parse(JSON.parse(lines[0]!))).toMatchObject({ region: 'IT-67', count: 2 });
    expect(overtureFileRow.parse(JSON.parse(lines[1]!)).id).toBe('aaaaaaaa-0000');
    expect(gunzipSync(gzipSync(Buffer.from(text))).toString()).toBe(text);
  });
  it('is stable for the same input', () => {
    const rows = [buildRow(place())!];
    expect(regionNdjson('2026-12-16.0', 'IT-72', rows)).toBe(regionNdjson('2026-12-16.0', 'IT-72', rows));
  });
});

describe('contacts', () => {
  const id = 'aaaaaaaa-0000';
  it('keeps the first phone and the own website, and skips a place with neither', () => {
    expect(
      buildContact({ id, phones: ['+390874555012'], websites: ['https://facebook.com/x', 'https://quercia.example'] }),
    ).toEqual({ id, phone: '+39 0874555012', website: 'https://quercia.example' });
    expect(buildContact({ id, phones: null, websites: ['https://facebook.com/x'] })).toBeNull();
    expect(buildContact({ id: 'x', phones: ['0874555012'], websites: null })).toBeNull();
  });
  it('writes them after the same header as the region file', () => {
    const row = buildContact({ id, phones: ['0874555012'], websites: null })!;
    const lines = contactsNdjson('2026-12-16.0', 'IT-67', [row]).trimEnd().split('\n');
    expect(overtureFileHeader.parse(JSON.parse(lines[0]!))).toMatchObject({ region: 'IT-67', count: 1 });
    expect(JSON.parse(lines[1]!)).toEqual({ id, phone: '0874555012', website: null });
  });
});

describe('sha256sums', () => {
  it('uses the sha256sum format, sorted by name', () => {
    expect(
      sha256sums([
        { name: 'b.gz', sha256: '22' },
        { name: 'a.gz', sha256: '11' },
      ]),
    ).toBe('11  a.gz\n22  b.gz\n');
  });
});

describe('checkCounts', () => {
  const previous = { release: '2026-11-18.0', regions: { 'IT-67': 100, 'IT-72': 100 } };
  it('flags empty regions in a full run only', () => {
    expect(checkCounts({ 'IT-67': 0, 'IT-72': 5 }, { fullRun: true, previous: null })).toEqual(['IT-67: no rows']);
    expect(checkCounts({ 'IT-67': 0 }, { fullRun: false, previous: null })).toEqual([]);
  });
  it('flags a drop of more than 30% against the same regions', () => {
    expect(checkCounts({ 'IT-67': 60, 'IT-72': 60 }, { fullRun: false, previous })).toHaveLength(1);
    expect(checkCounts({ 'IT-67': 70, 'IT-72': 70 }, { fullRun: false, previous })).toEqual([]);
    expect(checkCounts({ 'IT-67': 60 }, { fullRun: false, previous })).toHaveLength(1);
  });
  it('flags one region that lost more than half, though the total barely moves', () => {
    const big = { release: '2026-11-18.0', regions: { 'IT-25': 10_000, 'IT-23': 200, 'IT-32': 99 } };
    expect(checkCounts({ 'IT-25': 10_000, 'IT-23': 99, 'IT-32': 1 }, { fullRun: false, previous: big })).toEqual([
      'IT-23: dropped from 200 to 99 (more than half) compared with 2026-11-18.0',
    ]);
    expect(checkCounts({ 'IT-25': 10_000, 'IT-23': 100 }, { fullRun: false, previous: big })).toEqual([]);
  });
});

describe('isOwnOutput', () => {
  it('recognises only the files this script writes', () => {
    expect(
      ['SHA256SUMS', 'manifest.json', overtureAsset('IT-67'), overtureContactsAsset('IT-67')].every(isOwnOutput),
    ).toBe(true);
    expect(['package.json', 'src', '.git', `x-${overtureAsset('IT-67')}`].some(isOwnOutput)).toBe(false);
  });
});

describe('parseManifest', () => {
  it('reads a manifest and rejects garbage', () => {
    expect(parseManifest('{"release":"2026-12-16.0","regions":{"IT-67":3}}').regions['IT-67']).toBe(3);
    expect(() => parseManifest('{}')).toThrow();
  });
});
