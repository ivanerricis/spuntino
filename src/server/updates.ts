import type { Logger } from 'pino';

/**
 * "A new version is available" for admins (docs/analisi.md §11.5, D-X6).
 * Once a day the server asks GitHub for the latest published release of UPDATE_CHECK_REPO.
 * The request carries nothing about this installation: no domain, no version, no cookies.
 * The server never updates itself: the admin runs deploy/update.sh.
 */
export const DEFAULT_UPDATE_REPO = 'ivanerricis/spuntino';
export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const FIRST_CHECK_DELAY_MS = 60_000;
/** A check asked from the panel this soon after another reuses its answer. */
export const UPDATE_RECHECK_MS = 30_000;
const VERSION = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

export type UpdateFetch = (
  input: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

export interface AvailableUpdate {
  version: string;
  url: string;
}

/** Positive when a is newer than b, null when either is not a version. A pre-release is older than its release. */
export function compareVersions(a: string, b: string): number | null {
  const x = VERSION.exec(a);
  const y = VERSION.exec(b);
  if (!x || !y) return null;
  for (let i = 1; i <= 3; i++) {
    const d = Number(x[i]) - Number(y[i]);
    if (d !== 0) return d;
  }
  if (x[4] === y[4]) return 0;
  if (!x[4]) return 1;
  if (!y[4]) return -1;
  return x[4].localeCompare(y[4], 'en', { numeric: true });
}

/** Release page of a version on GitHub (the repository name is validated by the configuration). */
export function releaseUrl(repo: string, version: string): string {
  return `https://github.com/${repo}/releases/tag/v${version.replace(/^v/, '')}`;
}

export class UpdateChecker {
  private latest: string | null = null;
  private last: { at: number; ok: Promise<boolean> } | null = null;

  constructor(
    private readonly deps: {
      repo: string;
      currentVersion: string;
      logger: Pick<Logger, 'warn'>;
      fetch?: UpdateFetch;
    },
  ) {}

  /** The newest published release, only when it is newer than the running one. */
  available(): AvailableUpdate | null {
    if (!this.latest) return null;
    const cmp = compareVersions(this.latest, this.deps.currentVersion);
    return cmp !== null && cmp > 0 ? { version: this.latest, url: releaseUrl(this.deps.repo, this.latest) } : null;
  }

  /** The check an admin asks for: at most one request to GitHub every 30 seconds, whoever clicks. */
  refresh(): Promise<boolean> {
    if (!this.last || Date.now() - this.last.at >= UPDATE_RECHECK_MS) void this.check();
    return this.last!.ok;
  }

  /** Asks GitHub now. False when it did not answer properly: the last known answer stays. */
  check(): Promise<boolean> {
    const ok = this.ask();
    this.last = { at: Date.now(), ok };
    return ok;
  }

  private async ask(): Promise<boolean> {
    const f = this.deps.fetch ?? (fetch as unknown as UpdateFetch);
    try {
      const res = await f(`https://api.github.com/repos/${this.deps.repo}/releases/latest`, {
        headers: {
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          // GitHub requires a User-Agent; this one says nothing about the installation.
          'User-Agent': 'spuntino-update-check',
        },
        signal: AbortSignal.timeout(10_000),
      });
      // No published release yet.
      if (res.status === 404) {
        this.latest = null;
        return true;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = JSON.parse(await res.text()) as { tag_name?: unknown };
      if (typeof body.tag_name !== 'string' || !VERSION.test(body.tag_name)) throw new Error('tag non valido');
      this.latest = body.tag_name.replace(/^v/, '');
      return true;
    } catch (err) {
      // Kept as the last known answer; the next check retries.
      this.deps.logger.warn(
        { reason: err instanceof Error ? err.message : 'errore' },
        'controllo aggiornamenti non riuscito',
      );
      return false;
    }
  }

  /** First check a minute after start, then once a day. Returns the stop function. */
  start(intervalMs = UPDATE_CHECK_INTERVAL_MS, firstDelayMs = FIRST_CHECK_DELAY_MS): () => void {
    let interval: NodeJS.Timeout | undefined;
    const first = setTimeout(() => {
      void this.check();
      interval = setInterval(() => void this.check(), intervalMs);
      interval.unref();
    }, firstDelayMs);
    first.unref();
    return () => {
      clearTimeout(first);
      if (interval) clearInterval(interval);
    };
  }
}
