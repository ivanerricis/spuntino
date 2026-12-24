import { randomBytes, randomInt } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import type { Me, SessionInfo } from '@shared/auth';
import { eq } from 'drizzle-orm';
import { createApp } from '../../../src/server/app';
import { base32Decode } from '../../../src/server/auth/base32';
import type { FetchLike } from '../../../src/server/auth/hibp';
import { hashPassword } from '../../../src/server/auth/password';
import { totpCode } from '../../../src/server/auth/totp';
import { loadConfig } from '../../../src/server/config';
import type { Database } from '../../../src/server/db/client';
import { users } from '../../../src/server/db/schema';
import type { MailTransportFactory } from '../../../src/server/email/mailer';
import type { BackupService } from '../../../src/server/backup/service';
import type { OvertureService } from '../../../src/server/overture/service';
import { createLogger } from '../../../src/server/logger';
import type { UpdateService } from '../../../src/server/updater';
import type { UpdateChecker } from '../../../src/server/updates';

export const SECRET_KEY = randomBytes(32).toString('base64');
export const STRONG_PASSWORD = 'vQ7#mZk2-pL9x!wRt';
export const NEW_STRONG_PASSWORD = 'Zr4$hN8e-Wq3y@cLd';

export const uniqueName = (prefix = 'u') => `${prefix}${randomBytes(5).toString('hex')}`;

/** Mutable clock shared by the app and the tests. */
export class Clock {
  constructor(public t = new Date()) {}
  now = () => new Date(this.t.getTime());
  advance(ms: number) {
    this.t = new Date(this.t.getTime() + ms);
  }
}
export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

export interface TestApp {
  app: ReturnType<typeof createApp>;
  db: Database;
  clock: Clock;
  config: ReturnType<typeof loadConfig>;
  logLines: string[];
  agent: (opts?: { ip?: string }) => Agent;
}

export function makeTestApp(
  db: Database,
  opts: {
    env?: Record<string, string>;
    hibpFetch?: FetchLike | null;
    geocodeFetch?: FetchLike;
    overture?: OvertureService;
    backup?: BackupService;
    updater?: UpdateService;
    updates?: UpdateChecker;
    mailTransport?: MailTransportFactory;
    onBackgroundMail?: (task: Promise<void>) => void;
  } = {},
): TestApp {
  const staticDir = mkdtempSync(path.join(tmpdir(), 'spuntino-static-'));
  writeFileSync(path.join(staticDir, 'index.html'), '<!doctype html><title>t</title>');
  const config = loadConfig({
    APP_BASE_URL: 'https://spuntino.test',
    STATIC_DIR: staticDir,
    DATABASE_URL: 'postgres://unused/x',
    APP_SECRET_KEY: SECRET_KEY,
    HIBP_ENABLED: 'false',
    ...opts.env,
  });
  const logLines: string[] = [];
  const sink = new Writable({
    write(chunk: Buffer, _enc, cb) {
      logLines.push(chunk.toString());
      cb();
    },
  });
  const clock = new Clock();
  const app = createApp({
    config,
    logger: createLogger('debug', sink),
    db,
    now: clock.now,
    hibpFetch: opts.hibpFetch ?? null,
    ...(opts.geocodeFetch ? { geocodeFetch: opts.geocodeFetch } : {}),
    ...(opts.overture ? { overture: opts.overture } : {}),
    ...(opts.updates ? { updates: opts.updates } : {}),
    ...(opts.backup ? { backup: opts.backup } : {}),
    ...(opts.updater ? { updater: opts.updater } : {}),
    ...(opts.mailTransport ? { mailTransport: opts.mailTransport } : {}),
    ...(opts.onBackgroundMail ? { onBackgroundMail: opts.onBackgroundMail } : {}),
  });
  const agent = (o: { ip?: string } = {}) => new Agent(app, config.origin, clock, o.ip);
  return { app, db, clock, config, logLines, agent };
}

/** Union of the response fields the tests read. */
export interface Body {
  error?: { code: string; message: string; requestId?: string; fields?: Record<string, string>; retryAfter?: number };
  step?: string;
  me?: Me;
  secret?: string;
  otpauthUri?: string;
  qrSvg?: string;
  recoveryCodes?: string[];
  sessions?: SessionInfo[];
  // Me fields, for /me and /reauth
  id?: string;
  username?: string;
  role?: string;
  twoFactorEnabled?: boolean;
  show2faReminder?: boolean;
  elevatedUntil?: string | null;
  locale?: string | null;
}

export interface Reply<T = Body> {
  status: number;
  body: T;
  headers: Headers;
  setCookies: string[];
}

/** Reply of Agent.raw / Agent.upload. */
export interface RawReply {
  status: number;
  bytes: Buffer;
  headers: Headers;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  json: () => Body & Record<string, any>;
}

/**
 * An IPv4 address of its own for each client. Failed sign-ins are counted per /24 in a database that outlives the
 * run, and tests that move their clock leave locks set in the future: with only 10.x.y to draw from, a later client
 * now and then landed on a locked network and got 429. Loopback and the documentation ranges, which some tests use
 * on purpose, are left out (all of 192, 198 and 203, to keep it simple).
 */
function randomIp(): string {
  let first: number;
  do first = randomInt(1, 224);
  while ([127, 192, 198, 203].includes(first));
  return `${first}.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;
}

/** A browser-like client: keeps the cookie, sends Origin and JSON, has its own fake IP. */
export class Agent {
  cookie: string | null = null;
  readonly ip: string;
  constructor(
    private readonly app: ReturnType<typeof createApp>,
    private readonly origin: string,
    readonly clock: Clock,
    ip?: string,
  ) {
    this.ip = ip ?? randomIp();
  }

  async send<T = Body>(
    method: string,
    url: string,
    body?: unknown,
    extra: { headers?: Record<string, string>; raw?: string } = {},
  ): Promise<Reply<T>> {
    const headers: Record<string, string> = { Origin: this.origin, ...extra.headers };
    if (body !== undefined || extra.raw !== undefined) headers['Content-Type'] ??= 'application/json';
    // An empty value means "do not send this header".
    for (const [k, v] of Object.entries(headers)) if (v === '') delete headers[k];
    if (this.cookie) headers.Cookie = this.cookie;
    const res = await this.app.request(
      url,
      {
        method,
        headers,
        ...(body !== undefined || extra.raw !== undefined ? { body: extra.raw ?? JSON.stringify(body) } : {}),
      },
      { incoming: { socket: { remoteAddress: this.ip } } },
    );
    const setCookies = res.headers.getSetCookie();
    for (const sc of setCookies) {
      const [pair] = sc.split(';');
      const [name, ...value] = pair!.split('=');
      const v = value.join('=');
      this.cookie = v === '' ? null : `${name}=${v}`;
    }
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as T, headers: res.headers, setCookies };
  }

  /** Any body (multipart FormData, bytes…) with the browser-like headers; the response body comes back as bytes. */
  async raw(
    method: string,
    url: string,
    body?: string | FormData,
    headers: Record<string, string> = {},
  ): Promise<RawReply> {
    const h: Record<string, string> = { Origin: this.origin, ...headers };
    for (const [k, v] of Object.entries(h)) if (v === '') delete h[k];
    if (this.cookie) h.Cookie = this.cookie;
    const res = await this.app.request(
      url,
      { method, headers: h, ...(body !== undefined ? { body } : {}) },
      { incoming: { socket: { remoteAddress: this.ip } } },
    );
    const bytes = Buffer.from(await res.arrayBuffer());
    return {
      status: res.status,
      bytes,
      headers: res.headers,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      json: () => JSON.parse(bytes.toString('utf8')) as Body & Record<string, any>,
    };
  }

  /** multipart/form-data upload of one file in the "file" field. */
  upload(
    url: string,
    data: Uint8Array,
    opts: { filename?: string; type?: string; headers?: Record<string, string>; method?: string } = {},
  ): Promise<RawReply> {
    const form = new FormData();
    form.append(
      'file',
      new File([new Uint8Array(data)], opts.filename ?? 'photo.jpg', { type: opts.type ?? 'image/jpeg' }),
    );
    return this.raw(opts.method ?? 'POST', url, form, opts.headers);
  }

  post = <T = Body>(url: string, body?: unknown) => this.send<T>('POST', url, body);
  patch = <T = Body>(url: string, body?: unknown) => this.send<T>('PATCH', url, body);
  get = <T = Body>(url: string) => this.send<T>('GET', url);
  del = <T = Body>(url: string) => this.send<T>('DELETE', url);
  put = <T = Body>(url: string, body?: unknown) => this.send<T>('PUT', url, body);

  /** `identifier`: username or email address. */
  login(identifier: string, password = STRONG_PASSWORD) {
    return this.post('/api/auth/login', { identifier, password });
  }
}

export async function createUser(
  db: Database,
  o: Partial<{
    username: string;
    password: string;
    role: 'user' | 'admin';
    status: 'active' | 'disabled';
    mustChangePassword: boolean;
    mustSetup2fa: boolean;
    /** Default `<username>@example.test`; null = an account that still has to add one. */
    email: string | null;
    emailVerified: boolean;
  }> = {},
) {
  const username = o.username ?? uniqueName();
  const password = o.password ?? STRONG_PASSWORD;
  const email = o.email === undefined ? `${username}@example.test` : o.email;
  const [row] = await db
    .insert(users)
    .values({
      username,
      email,
      emailVerifiedAt: email !== null && (o.emailVerified ?? true) ? new Date() : null,
      passwordHash: await hashPassword(password),
      role: o.role ?? 'user',
      status: o.status ?? 'active',
      mustChangePassword: o.mustChangePassword ?? false,
      mustSetup2fa: o.mustSetup2fa ?? false,
    })
    .returning();
  return { id: row!.id, username, password, email };
}

export const getUser = async (db: Database, id: string) => (await db.select().from(users).where(eq(users.id, id)))[0]!;

/** Current TOTP code for a "2fa/setup" response secret (grouped base32). */
export const codeFor = (groupedSecret: string, at: Date) => totpCode(base32Decode(groupedSecret), at);

/** Enables 2FA through the API for a logged-in agent; returns the secret and the recovery codes. */
export async function enableTotp(agent: Agent, password = STRONG_PASSWORD) {
  // Outside the mandatory setup step the server asks who is there first: the session stays elevated for 10 minutes.
  if ((await agent.get('/api/auth/me')).body.step === 'done') {
    const reauth = await agent.post('/api/auth/reauth', { password });
    if (reauth.status !== 200) throw new Error(`reauth failed: ${JSON.stringify(reauth.body)}`);
  }
  const setup = await agent.post('/api/auth/2fa/setup');
  const secret = setup.body.secret as string;
  const confirm = await agent.post('/api/auth/2fa/confirm', { code: codeFor(secret, agent.clock.now()) });
  // The confirm code is now used: a later code must come from a newer 30-second step.
  agent.clock.advance(31_000);
  return { secret, recoveryCodes: confirm.body.recoveryCodes as string[], status: confirm.status };
}
