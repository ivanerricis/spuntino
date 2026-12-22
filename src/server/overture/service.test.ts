import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { overtureAsset } from '@shared/overture';
import { startOvertureScheduler } from './scheduler';
import {
  checksumFor,
  compareReleases,
  OvertureImportError,
  parseRegionFile,
  pickLatestRelease,
  type ParsedPlace,
} from './service';

const RELEASE = '2026-12-16.0';
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const row = (over: Record<string, unknown> = {}) => ({
  id: 'abcd1234-aaaa',
  name: 'Pizzeria Da Gino',
  cat: 'pizza_restaurant',
  lat: 45.4,
  lng: 11.9,
  addr: 'Via Roma 1',
  city: 'Padova',
  pc: '35100',
  ...over,
});
const header = (over: Record<string, unknown> = {}) => ({
  format: 1,
  release: RELEASE,
  region: 'IT-34',
  count: 1,
  ...over,
});
const file = (lines: unknown[]) =>
  gzipSync(lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n');
const sums = (gz: Buffer, name = overtureAsset('IT-34')) => `${sha(gz)}  ${name}\n`;
const parse = (gz: Buffer, s = sums(gz)) => parseRegionFile(gz, s, 'IT-34', RELEASE);
const failsWith = async (p: Promise<unknown>, code: string) => {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(OvertureImportError);
  expect((err as OvertureImportError).code).toBe(code);
};

describe('pickLatestRelease', () => {
  it('picks the newest data release and ignores drafts and other tags', () => {
    expect(
      pickLatestRelease([
        { tag_name: 'v1.3.0' },
        { tag_name: 'overture-2026-11-18.3' },
        { tag_name: 'overture-2026-12-16.0' },
        { tag_name: 'overture-2026-12-16.1', draft: true },
        { tag_name: 'overture-2026-12-16.10' },
        { tag_name: 'overture-2026-12-16.9' },
        { tag_name: 'overture-latest' },
        { tag_name: 'overture-2026-13' },
        { tag_name: 42 },
        null,
      ]),
    ).toBe('2026-12-16.10');
  });
  it('answers null without a usable release', () => {
    expect(pickLatestRelease([])).toBeNull();
    expect(pickLatestRelease([{ tag_name: 'v1.0.0' }])).toBeNull();
    expect(pickLatestRelease({ message: 'Not Found' })).toBeNull();
  });
  it('compares by date, then by the number after the dot', () => {
    expect(compareReleases('2026-12-16.0', '2026-11-18.3')).toBeGreaterThan(0);
    expect(compareReleases('2026-12-16.2', '2026-12-16.10')).toBeLessThan(0);
    expect(compareReleases('2026-12-16.1', '2026-12-16.1')).toBe(0);
  });
});

describe('checksumFor', () => {
  it('reads the digest of one file, with or without the binary marker', () => {
    const a = 'a'.repeat(64);
    const b = 'B'.repeat(64);
    const text = `${a}  overture-IT-62.ndjson.gz\r\n${b} *overture-IT-34.ndjson.gz\nnonsense\n`;
    expect(checksumFor(text, 'overture-IT-62.ndjson.gz')).toBe(a);
    expect(checksumFor(text, 'overture-IT-34.ndjson.gz')).toBe('b'.repeat(64));
    expect(checksumFor(text, 'overture-IT-21.ndjson.gz')).toBeNull();
  });
});

describe('parseRegionFile', () => {
  it('maps valid rows, builds the search text and skips non-food categories and repeated ids', async () => {
    const gz = file([
      header({ count: 4 }),
      row({ name: 'Caffè Già', cat: 'cafe', id: 'aaaaaaaa-1', city: 'Venezia', pc: '' }),
      row({ id: 'aaaaaaaa-2', cat: 'hardware_store' }),
      row({ id: 'aaaaaaaa-3', cat: 'thai_restaurant', addr: null, city: null, pc: null }),
      row({ id: 'aaaaaaaa-3', cat: 'cafe' }),
    ]);
    const rows = await parse(gz);
    expect(rows).toEqual<ParsedPlace[]>([
      {
        id: 'aaaaaaaa-1',
        region: 'IT-34',
        name: 'Caffè Già',
        kind: 'amenity:cafe',
        cuisine: null,
        lat: 45.4,
        lng: 11.9,
        address: 'Via Roma 1',
        city: 'Venezia',
        postcode: null,
        searchText: 'caffe gia venezia',
      },
      {
        id: 'aaaaaaaa-3',
        region: 'IT-34',
        name: 'Pizzeria Da Gino',
        kind: 'amenity:restaurant',
        cuisine: 'thai',
        lat: 45.4,
        lng: 11.9,
        address: null,
        city: null,
        postcode: null,
        searchText: 'pizzeria da gino',
      },
    ]);
  });

  it('rejects a wrong or missing checksum', async () => {
    const gz = file([header(), row()]);
    await failsWith(parse(gz, `${'0'.repeat(64)}  ${overtureAsset('IT-34')}\n`), 'checksum');
    await failsWith(parse(gz, sums(gz, 'overture-IT-21.ndjson.gz')), 'checksum');
    await failsWith(parse(gz, ''), 'checksum');
  });

  it('rejects data that is not gzip', async () => {
    const bad = Buffer.from('plain text');
    await failsWith(parse(bad), 'format');
  });

  it('rejects a header for another region, release or format, and a broken header', async () => {
    for (const h of [
      header({ region: 'IT-62' }),
      header({ release: '2026-11-18.0' }),
      header({ format: 2 }),
      header({ extra: true }),
      header({ count: -1 }),
      'not json',
    ]) {
      await failsWith(parse(file([h, row()])), 'format');
    }
    await failsWith(parse(gzipSync('')), 'format');
  });

  it('rejects a row count that differs from the header', async () => {
    await failsWith(parse(file([header({ count: 2 }), row()])), 'format');
    await failsWith(parse(file([header({ count: 0 }), row()])), 'format');
  });

  it('rejects malformed and invalid lines', async () => {
    await failsWith(parse(file([header(), '{"id": '])), 'format');
    await failsWith(parse(file([header(), row({ lat: 120 })])), 'format');
    await failsWith(parse(file([header(), row({ surprise: 1 })])), 'format');
    await failsWith(parse(file([header(), row({ name: '   ' })])), 'format');
  });

  it('rejects a file that unpacks to too much', async () => {
    const big = gzipSync(Buffer.alloc(300 * 1024 * 1024, 'a'));
    await failsWith(parseRegionFile(big, sums(big), 'IT-34', RELEASE), 'too_large');
  }, 30_000);
});

describe('startOvertureScheduler', () => {
  it('syncs after the first delay, then at every interval, and stops', async () => {
    vi.useFakeTimers();
    try {
      const sync = vi.fn().mockResolvedValue(undefined);
      const stop = startOvertureScheduler({ sync }, { error: vi.fn() }, { intervalMs: 1000, firstDelayMs: 500 });
      await vi.advanceTimersByTimeAsync(499);
      expect(sync).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(sync).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(2000);
      expect(sync).toHaveBeenCalledTimes(3);
      stop();
      await vi.advanceTimersByTimeAsync(5000);
      expect(sync).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('logs a failed sync and keeps going; stopping before the first run cancels it', async () => {
    vi.useFakeTimers();
    try {
      const error = vi.fn();
      const sync = vi.fn().mockRejectedValue(new Error('boom'));
      const stop = startOvertureScheduler({ sync }, { error }, { intervalMs: 1000, firstDelayMs: 100 });
      await vi.advanceTimersByTimeAsync(1200);
      expect(error).toHaveBeenCalledTimes(2);
      stop();
      const later = vi.fn().mockResolvedValue(undefined);
      startOvertureScheduler({ sync: later }, { error }, { firstDelayMs: 100 })();
      await vi.advanceTimersByTimeAsync(1000);
      expect(later).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
