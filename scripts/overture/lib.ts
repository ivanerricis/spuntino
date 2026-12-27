/**
 * Pure helpers of the Overture extraction (no network, no DuckDB), so they can be unit tested.
 * The contract with the server lives in src/shared/overture.ts.
 */
import { createHash } from 'node:crypto';
import { readPhone, readWebsite } from '../../src/shared/contacts';
import {
  OVERTURE_CATEGORIES,
  OVERTURE_FILE_FORMAT,
  OVERTURE_MAX_ROWS,
  REGION_CODES,
  isFoodCategory,
  overtureContactRow,
  overtureContactsAsset,
  overtureFileHeader,
  overtureFileRow,
  type OvertureContactRow,
  type OvertureFileRow,
  type RegionCode,
  overtureAsset,
} from '../../src/shared/overture';

export const RELEASE_RE = /^\d{4}-\d{2}-\d{2}\.\d+$/;

export interface Args {
  release: string | null;
  out: string;
  regions: RegionCode[] | null;
  previousManifest: string | null;
}

export class UsageError extends Error {}

export function parseArgs(argv: readonly string[]): Args {
  const args: Args = { release: null, out: 'overture-out', regions: null, previousManifest: null };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!;
    const value = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) throw new UsageError(`Missing value for ${flag}`);
      return v;
    };
    switch (flag) {
      case '--release': {
        const v = value();
        if (!RELEASE_RE.test(v)) throw new UsageError(`Invalid release "${v}", expected YYYY-MM-DD.N`);
        args.release = v;
        break;
      }
      case '--out':
        args.out = value();
        break;
      case '--regions': {
        const list = value()
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const unknown = list.filter((c) => !(REGION_CODES as readonly string[]).includes(c));
        if (unknown.length > 0) throw new UsageError(`Unknown region code(s): ${unknown.join(', ')}`);
        if (list.length === 0) throw new UsageError('--regions is empty');
        args.regions = [...new Set(list)] as RegionCode[];
        break;
      }
      case '--previous-manifest':
        args.previousManifest = value();
        break;
      default:
        throw new UsageError(`Unknown argument ${flag}`);
    }
  }
  return args;
}

/** Overture region code (ISO 3166-2) to ours; Bolzano and Trento are merged into IT-32. Null when unknown. */
export function toRegionCode(raw: string | null | undefined): RegionCode | null {
  if (!raw) return null;
  const code = raw.trim().toUpperCase();
  if (code === 'IT-BZ' || code === 'IT-TN') return 'IT-32';
  return (REGION_CODES as readonly string[]).includes(code) ? (code as RegionCode) : null;
}

/** Raw Overture region codes that end up in the given region (IT-32 also covers its two provinces). */
export function rawCodesOf(code: RegionCode): string[] {
  return code === 'IT-32' ? ['IT-32', 'IT-BZ', 'IT-TN'] : [code];
}

const sqlString = (s: string) => `'${s.replaceAll("'", "''")}'`;

/** SQL predicate on a category expression: the known list plus every "*_restaurant". */
export function categoryPredicate(expr: string): string {
  const list = OVERTURE_CATEGORIES.map(sqlString).join(', ');
  return `(${expr} IN (${list}) OR ${expr} LIKE '%\\_restaurant' ESCAPE '\\')`;
}

export interface RawPlace {
  id: unknown;
  name: unknown;
  cat: unknown;
  lat: unknown;
  lng: unknown;
  addr: unknown;
  city: unknown;
  pc: unknown;
}

const optText = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t.length > 0 && t.length <= max ? t : null;
};

/** Builds and validates the row of a place; null when it does not pass the contract (and must be skipped). */
export function buildRow(raw: RawPlace): OvertureFileRow | null {
  if (typeof raw.cat !== 'string' || !isFoodCategory(raw.cat)) return null;
  const lat = Number(raw.lat);
  const lng = Number(raw.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const parsed = overtureFileRow.safeParse({
    id: raw.id,
    name: raw.name,
    cat: raw.cat,
    lat: Math.round(lat * 1e6) / 1e6,
    lng: Math.round(lng * 1e6) / 1e6,
    addr: optText(raw.addr, 300),
    city: optText(raw.city, 120),
    pc: optText(raw.pc, 16),
  });
  return parsed.success ? parsed.data : null;
}

/** The phone and website of a place, null when it has neither. */
export function buildContact(raw: { id: unknown; phones: unknown; websites: unknown }): OvertureContactRow | null {
  const phone = readPhone(raw.phones);
  const website = readWebsite(raw.websites);
  if (!phone && !website) return null;
  const parsed = overtureContactRow.safeParse({ id: raw.id, phone, website });
  return parsed.success ? parsed.data : null;
}

/** Sorts by id with a plain code-unit comparison, so the output does not depend on any collation. */
export function sortById<T extends { id: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The NDJSON text of a region file: header line, then one line per row. Every line is validated. */
export function regionNdjson(release: string, region: RegionCode, rows: readonly OvertureFileRow[]): string {
  return ndjson(release, region, rows, overtureFileRow);
}

/** The same for the phones and websites of a region. */
export function contactsNdjson(release: string, region: RegionCode, rows: readonly OvertureContactRow[]): string {
  return ndjson(release, region, rows, overtureContactRow);
}

function ndjson(
  release: string,
  region: RegionCode,
  rows: readonly unknown[],
  schema: { parse: (row: unknown) => unknown },
): string {
  if (rows.length > OVERTURE_MAX_ROWS)
    throw new Error(`${region}: ${rows.length} rows, over the limit of ${OVERTURE_MAX_ROWS}`);
  const header = overtureFileHeader.parse({ format: OVERTURE_FILE_FORMAT, release, region, count: rows.length });
  const lines = [JSON.stringify(header)];
  for (const row of rows) lines.push(JSON.stringify(schema.parse(row)));
  return lines.join('\n') + '\n';
}

export function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

/** sha256sum format: "<hex>  <file>", one per line, sorted by file name. */
export function sha256sums(files: ReadonlyArray<{ name: string; sha256: string }>): string {
  return [...files]
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .map((f) => `${f.sha256}  ${f.name}`)
    .join('\n')
    .concat('\n');
}

/** Whether a file of the output folder is one this script writes. */
export function isOwnOutput(name: string): boolean {
  return (
    name === 'SHA256SUMS' ||
    name === 'manifest.json' ||
    REGION_CODES.some((code) => overtureAsset(code) === name || overtureContactsAsset(code) === name)
  );
}

export interface Manifest {
  release: string;
  regions: Record<string, number>;
}

/** Below this many venues in the previous release, a region's own drop says nothing. */
const MIN_REGION_ROWS = 100;

/**
 * Problems of a finished run: a region with no rows (full runs only), or a drop from the previous release of more
 * than 30% in total or more than half in one region (a small one would not show in the total).
 */
export function checkCounts(
  counts: Readonly<Record<string, number>>,
  opts: { fullRun: boolean; previous: Manifest | null },
): string[] {
  const problems: string[] = [];
  if (opts.fullRun) {
    for (const [code, n] of Object.entries(counts)) if (n === 0) problems.push(`${code}: no rows`);
  }
  if (opts.previous) {
    const codes = Object.keys(counts);
    const before = codes.reduce((s, c) => s + (opts.previous!.regions[c] ?? 0), 0);
    const now = codes.reduce((s, c) => s + (counts[c] ?? 0), 0);
    if (before > 0 && now < before * 0.7) {
      problems.push(`total dropped from ${before} to ${now} (more than 30%) compared with ${opts.previous.release}`);
    }
    for (const c of codes) {
      const was = opts.previous.regions[c] ?? 0;
      if (was >= MIN_REGION_ROWS && counts[c]! < was / 2) {
        problems.push(
          `${c}: dropped from ${was} to ${counts[c]} (more than half) compared with ${opts.previous.release}`,
        );
      }
    }
  }
  return problems;
}

export function parseManifest(json: string): Manifest {
  const v = JSON.parse(json) as { release?: unknown; regions?: unknown };
  if (typeof v.release !== 'string' || typeof v.regions !== 'object' || v.regions === null) {
    throw new Error('Invalid manifest');
  }
  return { release: v.release, regions: v.regions as Record<string, number> };
}
