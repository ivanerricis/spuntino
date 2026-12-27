/**
 * Monthly extraction of Overture Maps places for the Italian regions.
 *
 *   pnpm overture:extract [--release 2026-12-16.0] [--out overture-out] [--regions IT-67,IT-72]
 *                         [--previous-manifest manifest.json]
 *
 * Reads the Overture "places" and "division_area" Parquet files from the public S3 bucket with DuckDB, keeps
 * Meta-sourced food venues with confidence >= 0.7, assigns each to a region with a spatial join and writes one
 * gzip NDJSON per region, one more with phones and websites (contract: src/shared/overture.ts), plus SHA256SUMS
 * and manifest.json.
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { DuckDBInstance, type DuckDBConnection } from '@duckdb/node-api';
import {
  OVERTURE_MIN_CONFIDENCE,
  OVERTURE_SOURCE,
  REGION_CODES,
  overtureAsset,
  overtureContactsAsset,
  type OvertureContactRow,
  type OvertureFileRow,
  type RegionCode,
} from '../../src/shared/overture';
import {
  RELEASE_RE,
  UsageError,
  buildContact,
  buildRow,
  categoryPredicate,
  checkCounts,
  contactsNdjson,
  isOwnOutput,
  parseArgs,
  parseManifest,
  rawCodesOf,
  regionNdjson,
  sha256Hex,
  sha256sums,
  sortById,
  toRegionCode,
  type Manifest,
} from './lib';

const log = (msg: string) => process.stderr.write(`[overture] ${msg}\n`);
const S3 = 's3://overturemaps-us-west-2/release';

async function latestRelease(): Promise<string> {
  const res = await fetch('https://stac.overturemaps.org/catalog.json', { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`STAC catalog: HTTP ${res.status}`);
  const latest = ((await res.json()) as { latest?: unknown }).latest;
  if (typeof latest !== 'string' || !RELEASE_RE.test(latest)) throw new Error('STAC catalog without a valid "latest"');
  return latest;
}

type Row = Record<string, unknown>;
async function all(conn: DuckDBConnection, sql: string): Promise<Row[]> {
  const reader = await conn.runAndReadAll(sql);
  return reader.getRowObjectsJson() as Row[];
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const release = args.release ?? (await latestRelease());
  const selected: RegionCode[] = args.regions ?? [...REGION_CODES];
  const fullRun = args.regions === null;
  const previous: Manifest | null = args.previousManifest
    ? parseManifest(readFileSync(args.previousManifest, 'utf8'))
    : null;
  log(`Release ${release}, ${selected.length} region(s)${fullRun ? ' (full run)' : ''}`);
  const t0 = Date.now();
  const elapsed = () => `${Math.round((Date.now() - t0) / 1000)}s`;

  const db = await (await DuckDBInstance.create(':memory:')).connect();
  await db.run('INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial;');
  await db.run("SET s3_region = 'us-west-2'; SET http_retries = 6; SET http_timeout = 120000;");
  const places = `read_parquet('${S3}/${release}/theme=places/type=place/*', hive_partitioning = 1)`;
  const areas = `read_parquet('${S3}/${release}/theme=divisions/type=division_area/*', hive_partitioning = 1)`;

  // Columns differ between releases: the category is taxonomy.primary now, categories.primary before.
  const cols = new Map(
    (await all(db, `DESCRIBE SELECT * FROM ${places}`)).map((r) => [String(r.column_name), String(r.column_type)]),
  );
  let catExpr: string;
  if (cols.has('taxonomy')) catExpr = 'taxonomy.primary';
  else if (cols.has('categories')) catExpr = 'categories.primary';
  else
    throw new Error(
      `The places schema has neither "taxonomy" nor "categories" (columns: ${[...cols.keys()].join(', ')})`,
    );
  const hasStatus = cols.has('operating_status');
  log(`Category column: ${catExpr}; operating_status: ${hasStatus ? 'yes' : 'no'}`);

  // Regions: every Italian region polygon must map to one of ours, otherwise the run fails.
  const rawRegions = await all(
    db,
    `SELECT region, count(*) AS n FROM ${areas} WHERE country = 'IT' AND subtype = 'region' GROUP BY region`,
  );
  const unknown = rawRegions.filter((r) => toRegionCode(String(r.region)) === null).map((r) => String(r.region));
  if (unknown.length > 0) throw new Error(`Unknown Overture region code(s): ${unknown.join(', ')}`);
  log(
    `Region codes in Overture: ${rawRegions
      .map((r) => String(r.region))
      .sort()
      .join(', ')}`,
  );
  const wanted = selected.flatMap(rawCodesOf);
  const wantedList = wanted.map((c) => `'${c}'`).join(', ');
  const mapping = rawRegions.map((r) => `('${String(r.region)}', '${toRegionCode(String(r.region))}')`).join(', ');
  await db.run(`CREATE TEMP TABLE regmap(raw VARCHAR, code VARCHAR); INSERT INTO regmap VALUES ${mapping};`);
  await db.run(`
    CREATE TEMP TABLE regions AS
    SELECT m.code, a.geometry AS geom, a.bbox AS bbox
    FROM ${areas} a JOIN regmap m ON m.raw = a.region
    WHERE a.country = 'IT' AND a.subtype = 'region' AND a.region IN (${wantedList})`);
  const missing = selected.filter((c) => !rawRegions.some((r) => toRegionCode(String(r.region)) === c));
  if (missing.length > 0) throw new Error(`Region(s) not found in the divisions: ${missing.join(', ')}`);
  const [box] = await all(
    db,
    'SELECT min(bbox.xmin) AS x0, min(bbox.ymin) AS y0, max(bbox.xmax) AS x1, max(bbox.ymax) AS y1 FROM regions',
  );
  const { x0, y0, x1, y1 } = box as Record<string, number>;
  log(`Bounding box ${x0},${y0} to ${x1},${y1} (${elapsed()})`);

  const statusFilter = hasStatus ? "AND coalesce(operating_status, '') NOT IN ('closed', 'permanently_closed')" : '';
  log('Reading places (this reads a few hundred MB from S3)...');
  await db.run(`
    CREATE TEMP TABLE food AS
    SELECT id, names.primary AS name, ${catExpr} AS cat, geometry AS geom,
           ST_X(geometry) AS lng, ST_Y(geometry) AS lat,
           addresses[1].freeform AS addr, addresses[1].locality AS city, addresses[1].postcode AS pc,
           addresses[1].region AS addr_region, phones, websites
    FROM ${places}
    WHERE bbox.xmin >= ${x0} AND bbox.xmax <= ${x1} AND bbox.ymin >= ${y0} AND bbox.ymax <= ${y1}
      AND confidence >= ${OVERTURE_MIN_CONFIDENCE}
      AND len(list_filter(sources, lambda s: lower(s.dataset) = '${OVERTURE_SOURCE}')) > 0
      AND names.primary IS NOT NULL AND trim(names.primary) <> ''
      ${statusFilter}
      AND ${categoryPredicate(catExpr)}`);
  const [{ n: foodCount } = { n: 0 }] = await all(db, 'SELECT count(*) AS n FROM food');
  log(`${foodCount} candidate places in the bounding box (${elapsed()})`);

  const cats = await all(db, 'SELECT cat, count(*) AS n FROM food GROUP BY cat ORDER BY n DESC LIMIT 30');
  log('Top categories kept: ' + cats.map((c) => `${String(c.cat)}=${String(c.n)}`).join(', '));

  log('Assigning regions (spatial join)...');
  const joined = await all(
    db,
    `SELECT f.id, f.name, f.cat, f.lat, f.lng, f.addr, f.city, f.pc, f.addr_region, f.phones, f.websites, r.code
     FROM food f LEFT JOIN regions r ON ST_Intersects(r.geom, f.geom)
     QUALIFY row_number() OVER (PARTITION BY f.id ORDER BY r.code) = 1`,
  );
  log(`Join done: ${joined.length} places (${elapsed()})`);

  const byRegion = new Map<RegionCode, OvertureFileRow[]>(selected.map((c) => [c, []]));
  const contactsByRegion = new Map<RegionCode, OvertureContactRow[]>(selected.map((c) => [c, []]));
  let fallback = 0;
  let unplaced = 0;
  let invalid = 0;
  for (const r of joined) {
    let code = toRegionCode(r.code as string | null);
    if (!code) {
      // Coastal places can fall just outside the land polygons: trust the region of their own address.
      const fromAddr = toRegionCode(r.addr_region as string | null);
      if (fromAddr && byRegion.has(fromAddr)) {
        code = fromAddr;
        fallback++;
      } else {
        unplaced++;
        continue;
      }
    }
    const row = buildRow(r as unknown as Parameters<typeof buildRow>[0]);
    if (!row) {
      invalid++;
      continue;
    }
    byRegion.get(code)!.push(row);
    const contact = buildContact({ id: r.id, phones: r.phones, websites: r.websites });
    if (contact) contactsByRegion.get(code)!.push(contact);
  }
  log(
    `Assigned by address (outside the polygons): ${fallback}; not in any selected region: ${unplaced}; invalid rows skipped: ${invalid}`,
  );
  if (invalid > Math.max(10, joined.length * 0.01)) throw new Error(`Too many invalid rows (${invalid})`);

  mkdirSync(args.out, { recursive: true });
  // Only what an earlier run wrote: --out can be any folder.
  for (const name of readdirSync(args.out).filter(isOwnOutput)) rmSync(join(args.out, name), { force: true });
  const files: Array<{ name: string; sha256: string }> = [];
  const counts: Record<string, number> = {};
  for (const code of selected) {
    const rows = sortById(byRegion.get(code)!);
    const contacts = sortById(contactsByRegion.get(code)!);
    const write = (name: string, text: string) => {
      const gz = gzipSync(Buffer.from(text, 'utf8'), { level: 9 });
      writeFileSync(join(args.out, name), gz);
      files.push({ name, sha256: sha256Hex(gz) });
      return `${(gz.length / 1024).toFixed(0)} KiB`;
    };
    const size = write(overtureAsset(code), regionNdjson(release, code, rows));
    const contactsSize = write(overtureContactsAsset(code), contactsNdjson(release, code, contacts));
    counts[code] = rows.length;
    log(`${code}: ${rows.length} rows, ${size}; ${contacts.length} with a phone or website, ${contactsSize}`);
  }
  writeFileSync(join(args.out, 'SHA256SUMS'), sha256sums(files));
  const manifest: Manifest = { release, regions: counts };
  writeFileSync(join(args.out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

  const problems = checkCounts(counts, { fullRun, previous });
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  log(`Total ${total} rows in ${elapsed()}`);
  if (problems.length > 0) {
    for (const p of problems) log(`ERROR ${p}`);
    process.exitCode = 1;
  }
}

main().catch((e: unknown) => {
  process.stderr.write(
    `[overture] ${e instanceof UsageError ? 'Usage' : 'ERROR'}: ${e instanceof Error ? e.message : String(e)}\n`,
  );
  process.exit(e instanceof UsageError ? 2 : 1);
});
