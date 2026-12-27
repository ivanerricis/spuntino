import { createHash } from 'node:crypto';
import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { eq, inArray, notInArray, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import {
  ITALIAN_REGIONS,
  OVERTURE_FILE_FORMAT,
  OVERTURE_MAX_FILE_BYTES,
  OVERTURE_MAX_ROWS,
  OVERTURE_TAG_PREFIX,
  overtureAsset,
  overtureContactRow,
  overtureContactsAsset,
  overtureFileHeader,
  overtureFileRow,
  overtureKind,
  type OvertureContactRow,
  type OvertureErrorCode,
  type OvertureRegionDto,
  type OvertureStatusDto,
  type RegionCode,
} from '@shared/overture';
import { withoutTimeLimit, type Database } from '../db/client';
import { appSettings, overturePlaces, overtureRegions } from '../db/schema';
import { normalizeForSearch } from '@shared/text';
import { databaseErrorSummary } from '../logger';

const gunzipAsync = promisify(gunzip);

/** The decompressed file can be much larger than the download: capped too, against compression bombs. */
const MAX_UNCOMPRESSED_BYTES = 256 * 1024 * 1024;
const INSERT_CHUNK = 1000;
const API_TIMEOUT_MS = 10_000;
const DOWNLOAD_TIMEOUT_MS = 5 * 60_000;
const RELEASE = /^\d{4}-\d{2}-\d{2}\.\d+$/;

export type OvertureFetch = (
  input: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; body: ReadableStream<Uint8Array> | null; text(): Promise<string> }>;

/** A failed download or file check, with the code the admin panel translates. */
export class OvertureImportError extends Error {
  constructor(
    readonly code: OvertureErrorCode,
    detail?: string,
  ) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'OvertureImportError';
  }
}

export interface ParsedPlace {
  id: string;
  region: RegionCode;
  name: string;
  kind: string;
  cuisine: string | null;
  lat: number;
  lng: number;
  address: string | null;
  city: string | null;
  postcode: string | null;
  searchText: string;
  phone?: string | null;
  website?: string | null;
}

/** Positive when release a is newer than b ("2026-12-16.1" > "2026-12-16.0" > "2026-11-18.3"). */
export function compareReleases(a: string, b: string): number {
  const [da = '', na = '0'] = a.split('.');
  const [db = '', nb = '0'] = b.split('.');
  if (da !== db) return da < db ? -1 : 1;
  return Number(na) - Number(nb);
}

/** The newest usable data release among the GitHub releases (drafts and other tags are ignored). */
export function pickLatestRelease(releases: unknown): string | null {
  if (!Array.isArray(releases)) return null;
  let best: string | null = null;
  for (const r of releases as Array<{ tag_name?: unknown; draft?: unknown }>) {
    if (!r || typeof r !== 'object' || r.draft === true || typeof r.tag_name !== 'string') continue;
    if (!r.tag_name.startsWith(OVERTURE_TAG_PREFIX)) continue;
    const release = r.tag_name.slice(OVERTURE_TAG_PREFIX.length);
    if (!RELEASE.test(release)) continue;
    if (best === null || compareReleases(release, best) > 0) best = release;
  }
  return best;
}

/** The hex digest listed for `file` in a SHA256SUMS file, null when it is not there. */
export function checksumFor(sums: string, file: string): string | null {
  for (const line of sums.split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]{64}) [ *](.+)$/.exec(line.trim());
    if (m && m[2] === file) return m[1]!.toLowerCase();
  }
  return null;
}

/** Checks and decompresses one published file and reads its rows. Throws OvertureImportError; never trusts the content. */
async function readRows<T>(
  gz: Buffer,
  sums: string,
  { asset, region, release }: { asset: string; region: RegionCode; release: string },
  schema: { safeParse: (row: unknown) => { success: true; data: T } | { success: false } },
): Promise<T[]> {
  const expected = checksumFor(sums, asset);
  if (!expected || createHash('sha256').update(gz).digest('hex') !== expected)
    throw new OvertureImportError('checksum');

  let raw: Buffer;
  try {
    raw = await gunzipAsync(gz, { maxOutputLength: MAX_UNCOMPRESSED_BYTES });
  } catch (err) {
    throw new OvertureImportError((err as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE' ? 'too_large' : 'format');
  }
  const lines = raw.toString('utf8').split('\n');
  if (lines.at(-1) === '') lines.pop();
  if (lines.length === 0) throw new OvertureImportError('format', 'empty file');

  let headerJson: unknown;
  try {
    headerJson = JSON.parse(lines[0]!);
  } catch {
    throw new OvertureImportError('format', 'header');
  }
  const header = overtureFileHeader.safeParse(headerJson);
  if (!header.success || header.data.region !== region || header.data.release !== release) {
    throw new OvertureImportError('format', 'header');
  }
  if (header.data.format !== OVERTURE_FILE_FORMAT) throw new OvertureImportError('format', 'version');
  const rowCount = lines.length - 1;
  if (rowCount !== header.data.count) throw new OvertureImportError('format', 'count');
  if (rowCount > OVERTURE_MAX_ROWS) throw new OvertureImportError('too_large', 'rows');

  const out: T[] = [];
  for (let i = 1; i < lines.length; i++) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(lines[i]!);
    } catch {
      throw new OvertureImportError('format', `line ${i + 1}`);
    }
    const row = schema.safeParse(parsed);
    if (!row.success) throw new OvertureImportError('format', `line ${i + 1}`);
    out.push(row.data);
  }
  return out;
}

/** The phones and websites of a region, from their own file. */
export function parseContactsFile(
  gz: Buffer,
  sums: string,
  region: RegionCode,
  release: string,
): Promise<OvertureContactRow[]> {
  return readRows(gz, sums, { asset: overtureContactsAsset(region), region, release }, overtureContactRow);
}

/** The venues of one region file. */
export async function parseRegionFile(
  gz: Buffer,
  sums: string,
  region: RegionCode,
  release: string,
): Promise<ParsedPlace[]> {
  const seen = new Set<string>();
  const out: ParsedPlace[] = [];
  for (const r of await readRows(gz, sums, { asset: overtureAsset(region), region, release }, overtureFileRow)) {
    const k = overtureKind(r.cat);
    if (!k || seen.has(r.id)) continue;
    seen.add(r.id);
    out.push({
      id: r.id,
      region,
      name: r.name,
      kind: k.kind,
      cuisine: k.cuisine,
      lat: r.lat,
      lng: r.lng,
      address: r.addr,
      city: r.city,
      postcode: r.pc || null,
      searchText: normalizeForSearch(`${r.name} ${r.city ?? ''}`),
    });
  }
  return out;
}

export interface OvertureServiceDeps {
  db: Database;
  logger: Pick<Logger, 'info' | 'warn' | 'error'>;
  /** Repository that publishes the data releases (the one of the update check); null = feature unavailable. */
  repo: string | null;
  fetch?: OvertureFetch;
  now?: () => Date;
}

/** Every picked region is imported again at the next check (a backup holds the regions, not their venues). */
export async function resetRegions(db: Database): Promise<void> {
  await db
    .update(overtureRegions)
    .set({ release: null, status: 'pending', count: 0, importedAt: null, errorCode: null, contactsChecked: false });
}

/**
 * Extra venues from Overture Maps, imported region by region from the releases the repository publishes
 * (src/shared/overture.ts). One import at a time; an import is all or nothing, so a failure keeps the old data.
 */
export class OvertureService {
  private readonly now: () => Date;
  private queue: Promise<unknown> = Promise.resolve();
  private active = 0;
  private syncing: Promise<void> | null = null;

  constructor(private readonly deps: OvertureServiceDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  private get fetcher(): OvertureFetch {
    return this.deps.fetch ?? (fetch as unknown as OvertureFetch);
  }

  /** Runs `fn` after every earlier import has finished. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    this.active++;
    const run = this.queue.then(fn, fn);
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run.finally(() => {
      this.active--;
    });
  }

  /** Settles when the sync in progress (if any) has finished. */
  async settled(): Promise<void> {
    await this.syncing?.catch(() => undefined);
    await this.queue;
  }

  // ─── Status ───────────────────────────────────────────────────────────────
  async status(): Promise<OvertureStatusDto> {
    const rows = await this.deps.db.select().from(overtureRegions);
    const order = new Map<string, number>(ITALIAN_REGIONS.map((r, i) => [r.code, i]));
    const regions: OvertureRegionDto[] = rows
      .filter((r) => order.has(r.region))
      .sort((a, b) => order.get(a.region)! - order.get(b.region)!)
      .map((r) => ({
        code: r.region as RegionCode,
        status: r.status as OvertureRegionDto['status'],
        release: r.release,
        count: r.count,
        importedAt: r.importedAt?.toISOString() ?? null,
        errorCode: r.errorCode as OvertureErrorCode | null,
      }));
    const [s] = await this.deps.db
      .select({ latest: appSettings.overtureLatestRelease, at: appSettings.overtureCheckedAt })
      .from(appSettings)
      .where(eq(appSettings.id, 1));
    return { regions, latestRelease: s?.latest ?? null, checkedAt: s?.at?.toISOString() ?? null };
  }

  /** True when at least one region has been imported (a cheap check for the search). */
  async hasData(): Promise<boolean> {
    const rows = await this.deps.db
      .select({ r: overtureRegions.region })
      .from(overtureRegions)
      .where(sql`${overtureRegions.release} IS NOT NULL`)
      .limit(1);
    return rows.length > 0;
  }

  // ─── GitHub ───────────────────────────────────────────────────────────────
  /** Looks up the newest data release; keeps the last known answer when GitHub cannot be reached. */
  async checkLatest(): Promise<string | null> {
    const { repo, db, logger } = this.deps;
    if (!repo) return null;
    try {
      const res = await this.fetcher(`https://api.github.com/repos/${repo}/releases?per_page=30`, {
        headers: {
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          // GitHub requires a User-Agent; this one says nothing about the installation.
          'User-Agent': 'spuntino-overture-check',
        },
        signal: AbortSignal.timeout(API_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const latest = pickLatestRelease(JSON.parse(await res.text()));
      await db
        .update(appSettings)
        .set({ overtureLatestRelease: latest, overtureCheckedAt: this.now() })
        .where(eq(appSettings.id, 1));
      return latest;
    } catch (err) {
      logger.warn(
        { reason: databaseErrorSummary(err) ?? (err instanceof Error ? err.message : 'errore') },
        'controllo dei dati Overture non riuscito',
      );
      const [s] = await db
        .select({ latest: appSettings.overtureLatestRelease })
        .from(appSettings)
        .where(eq(appSettings.id, 1));
      return s?.latest ?? null;
    }
  }

  private async download(url: string, maxBytes: number): Promise<Buffer> {
    let res: Awaited<ReturnType<OvertureFetch>>;
    try {
      res = await this.fetcher(url, {
        headers: { 'User-Agent': 'spuntino-overture-import' },
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      });
    } catch {
      throw new OvertureImportError('network');
    }
    if (res.status === 404) throw new OvertureImportError('not_found');
    if (!res.ok || !res.body) throw new OvertureImportError('network', `HTTP ${res.status}`);
    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = res.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new OvertureImportError('too_large');
        }
        chunks.push(value);
      }
    } catch (err) {
      if (err instanceof OvertureImportError) throw err;
      throw new OvertureImportError('network');
    }
    return Buffer.concat(chunks);
  }

  // ─── Import ───────────────────────────────────────────────────────────────
  /** Replaces the venues of one picked region with the file of `release`. Never throws: the outcome is in the row. */
  importRegion(code: RegionCode, release: string): Promise<boolean> {
    return this.serial(() => this.runImport(code, release));
  }

  private async runImport(code: RegionCode, release: string): Promise<boolean> {
    const { db, logger, repo } = this.deps;
    if (!repo) return false;
    const [row] = await db
      .update(overtureRegions)
      .set({ status: 'importing' })
      .where(eq(overtureRegions.region, code))
      .returning({ region: overtureRegions.region });
    if (!row) return false; // no longer picked
    try {
      const base = `https://github.com/${repo}/releases/download/${OVERTURE_TAG_PREFIX}${release}`;
      const asset = await this.download(`${base}/${overtureAsset(code)}`, OVERTURE_MAX_FILE_BYTES);
      const sums = (await this.download(`${base}/SHA256SUMS`, 1024 * 1024)).toString('utf8');
      const places = await parseRegionFile(asset, sums, code, release);
      const contacts = await this.contactsOf(base, sums, code, release);
      for (const p of places) {
        const c = contacts?.get(p.id);
        if (c) Object.assign(p, { phone: c.phone, website: c.website });
      }

      const done = await db.transaction(async (tx) => {
        await withoutTimeLimit(tx);
        // First the row: if the admin dropped the region meanwhile, nothing is written.
        const [kept] = await tx
          .update(overtureRegions)
          .set({
            release,
            contactsChecked: contacts !== null,
            count: places.length,
            importedAt: this.now(),
            status: 'ok',
            errorCode: null,
          })
          .where(eq(overtureRegions.region, code))
          .returning({ region: overtureRegions.region });
        if (!kept) return false;
        await tx.delete(overturePlaces).where(eq(overturePlaces.region, code));
        for (let i = 0; i < places.length; i += INSERT_CHUNK) {
          // A venue listed in two regions stays with the one imported first.
          await tx
            .insert(overturePlaces)
            .values(places.slice(i, i + INSERT_CHUNK))
            .onConflictDoNothing();
        }
        return true;
      });
      if (done) logger.info({ region: code, release, count: places.length }, 'dati Overture importati');
      return done;
    } catch (err) {
      const errorCode: OvertureErrorCode = err instanceof OvertureImportError ? err.code : 'unknown';
      logger.warn(
        {
          region: code,
          release,
          code: errorCode,
          reason: databaseErrorSummary(err) ?? (err instanceof Error ? err.message : 'errore'),
        },
        'import dei dati Overture non riuscito',
      );
      // The old data (release, count, venues) stays as it was.
      await db
        .update(overtureRegions)
        .set({ status: 'failed', errorCode })
        .where(eq(overtureRegions.region, code))
        .catch(() => undefined);
      return false;
    }
  }

  /**
   * Phones and websites of the region by venue. Releases made before 1.10 have none. Null when the file is there but
   * cannot be used: the venues are imported anyway and the next sync tries again.
   */
  private async contactsOf(base: string, sums: string, code: RegionCode, release: string) {
    const asset = overtureContactsAsset(code);
    if (!checksumFor(sums, asset)) return new Map<string, OvertureContactRow>();
    try {
      const gz = await this.download(`${base}/${asset}`, OVERTURE_MAX_FILE_BYTES);
      return new Map((await parseContactsFile(gz, sums, code, release)).map((c) => [c.id, c]));
    } catch (err) {
      this.deps.logger.warn(
        { region: code, release, reason: err instanceof Error ? err.message : 'errore' },
        'telefoni e siti dei locali Overture non importati',
      );
      return null;
    }
  }

  /** Looks for a newer release and imports every picked region that is missing it. Concurrent calls share one run. */
  sync(): Promise<void> {
    this.syncing ??= this.runSync().finally(() => {
      this.syncing = null;
    });
    return this.syncing;
  }

  /** `sync` in the background: an error is logged, never thrown. */
  syncInBackground(): void {
    this.sync().catch((err: unknown) =>
      this.deps.logger.error({ err }, 'sincronizzazione dei dati Overture non riuscita'),
    );
  }

  private async runSync(): Promise<void> {
    const { db, repo } = this.deps;
    if (!repo) return;
    // An import cut short by a crash would stay "importing" forever.
    if (this.active === 0) {
      await db
        .update(overtureRegions)
        .set({ status: sql`CASE WHEN ${overtureRegions.release} IS NULL THEN 'pending' ELSE 'ok' END` })
        .where(eq(overtureRegions.status, 'importing'));
    }
    const picked = await db.select().from(overtureRegions);
    if (picked.length === 0) return;
    const latest = await this.checkLatest();
    if (!latest) return;
    for (const r of picked) {
      const current = r.release;
      const done = r.status !== 'failed' && r.contactsChecked;
      if (current !== null && done && compareReleases(current, latest) >= 0) continue;
      if (!ITALIAN_REGIONS.some((x) => x.code === r.region)) continue;
      await this.importRegion(r.region as RegionCode, latest);
    }
  }

  // ─── Admin ────────────────────────────────────────────────────────────────
  /** Sets the picked regions: new ones start as pending, removed ones lose their venues. Then imports in the background. */
  async setRegions(codes: readonly RegionCode[]): Promise<void> {
    const { db } = this.deps;
    await db.transaction(async (tx) => {
      await withoutTimeLimit(tx); // a region can be a hundred thousand rows to remove
      if (codes.length) {
        await tx
          .insert(overtureRegions)
          .values(codes.map((region) => ({ region })))
          .onConflictDoNothing();
      }
      const gone = tx.select({ r: overtureRegions.region }).from(overtureRegions);
      const removed = (await (codes.length ? gone.where(notInArray(overtureRegions.region, [...codes])) : gone)).map(
        (x) => x.r,
      );
      if (removed.length) {
        await tx.delete(overturePlaces).where(inArray(overturePlaces.region, removed));
        await tx.delete(overtureRegions).where(inArray(overtureRegions.region, removed));
      }
    });
    this.syncInBackground();
  }

  /** After a restore the venues are gone (they are not in backups): mark every region to import again. */
  async resetAfterRestore(): Promise<void> {
    await resetRegions(this.deps.db);
    this.syncInBackground();
  }
}
