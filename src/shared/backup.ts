import { z } from 'zod';

/** Typed in the restore dialog; the API checks it too. Not translated on purpose: same word in every language. */
export const RESTORE_CONFIRM_WORD = 'RIPRISTINA';
/** Page of the app that emails to the admins point to. */
export const BACKUP_PAGE_PATH = '/impostazioni/amministrazione/backup';
export const BACKUP_HISTORY_LIMIT = 50;

export const BACKUP_TRIGGERS = ['manual', 'scheduled', 'pre_restore', 'pre_update'] as const;
export type BackupTrigger = (typeof BACKUP_TRIGGERS)[number];
export type BackupStatus = 'running' | 'success' | 'failed';

/** Classified failure, shown as a translated sentence (admin.backup.errors.<code>). */
export const BACKUP_ERROR_CODES = [
  'busy',
  'tool_missing',
  'database',
  'encrypt',
  'archive',
  'verify_failed',
  'disk_full',
  'permission',
  'not_found',
  'checksum',
  'invalid_archive',
  'schema_newer',
  'interrupted',
  'timeout',
  // SMB/NAS destinations
  'network',
  'smb_auth',
  'smb_share',
  'smb_path',
  'smb_exists',
  // Cloud destinations (rclone)
  'cloud_config',
  'cloud_auth',
  'cloud_path',
  'cloud_quota',
  'cloud_unsupported',
  'cloud_exists',
  'unknown',
] as const;
export type BackupErrorCode = (typeof BACKUP_ERROR_CODES)[number];

export interface BackupCopyDto {
  destinationId: string;
  destinationName: string;
  /** `waiting`: left for after an update, made by itself within a minute or so. */
  status: BackupStatus | 'waiting';
  errorCode: BackupErrorCode | null;
}

export const BACKUP_DESTINATION_KINDS = ['smb', 'cloud'] as const;
export type BackupDestinationKind = (typeof BACKUP_DESTINATION_KINDS)[number];

/** Fields of every remote destination (NAS or cloud). */
interface DestinationBase {
  id: string;
  name: string;
  enabled: boolean;
  lastTestAt: string | null;
  lastTestOk: boolean | null;
  lastTestError: BackupErrorCode | null;
}

/** An SMB/NAS destination. The password never leaves the server: only whether one is stored. */
export interface SmbDestinationDto extends DestinationBase {
  kind: 'smb';
  host: string;
  share: string;
  /** Folder inside the share, with "/" between the parts; "" = the root of the share. */
  path: string;
  domain: string;
  username: string;
  passwordSet: boolean;
}

/** A cloud destination reached with rclone. The pasted configuration never leaves the server. */
export interface CloudDestinationDto extends DestinationBase {
  kind: 'cloud';
  /** rclone backend read from the configuration. */
  backend: CloudBackend;
  /** For s3: the provider line of the configuration (e.g. "Cloudflare"), else null. */
  provider: string | null;
  /** Folder on the remote, "/" between the parts; for s3 the first part is the bucket. */
  path: string;
  configSet: boolean;
}

export type BackupDestinationDto = SmbDestinationDto | CloudDestinationDto;

export interface BackupRunDto {
  id: string;
  trigger: BackupTrigger;
  status: BackupStatus;
  startedAt: string;
  finishedAt: string | null;
  fileName: string | null;
  sizeBytes: number | null;
  appVersion: string;
  errorCode: BackupErrorCode | null;
  /** The file is still in the local folder. */
  local: boolean;
  /** Copies on the remote destinations (NAS and cloud). */
  copies: BackupCopyDto[];
  /** It can be downloaded and restored: the local file or a verified copy on an active destination exists. */
  available: boolean;
}

/** Last "prova di ripristino" since the server started. */
export interface RestoreTestDto {
  runId: string;
  status: BackupStatus;
  errorCode: BackupErrorCode | null;
  at: string;
}

export interface BackupSettingsDto {
  enabled: boolean;
  frequency: 'daily' | 'weekly';
  /** HH:MM, server local time. */
  timeLocal: string;
  /** 1 = Monday … 7 = Sunday; only for weekly. */
  weekday: number | null;
  keepLast: number;
}

export interface BackupOverview {
  settings: BackupSettingsDto;
  /** ISO time of the next scheduled backup, or null when disabled. */
  nextRunAt: string | null;
  /** IANA time zone of the server, so the time field is unambiguous. */
  timeZone: string;
  /** `low`: too little free space for a backup, which would be refused. */
  destination: { path: string; freeBytes: number | null; low: boolean };
  destinations: BackupDestinationDto[];
  running: boolean;
  runs: BackupRunDto[];
  restoreTest: RestoreTestDto | null;
}

// ─── SMB/NAS destination form ─────────────────────────────────────────────────
// Strict allowlists: these values end up in smbclient's arguments and command string (where ";" separates
// commands and "!" runs a shell), so nothing outside them is accepted. No value may start with "-".
const SMB_HOST = /^(?:[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?|[0-9A-Fa-f:]{2,39})$/;
const SMB_SHARE = /^[A-Za-z0-9][A-Za-z0-9 _.$-]{0,79}$/;
const SMB_PATH_PART = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,63}$/;
const SMB_DOMAIN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const SMB_USER = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,119}$/;
export const SMB_PASSWORD_MAX = 256;

/** "/backup/spuntino/" → "backup/spuntino"; null when a part is not allowed. */
export function normalizeSmbPath(raw: string): string | null {
  const parts = raw
    .replace(/\\/g, '/')
    .split('/')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.some((p) => !SMB_PATH_PART.test(p))) return null;
  const path = parts.join('/');
  return path.length <= 255 ? path : null;
}

const smbConnection = {
  host: z.string().trim().regex(SMB_HOST, 'admin.errors.smb_host'),
  share: z.string().trim().regex(SMB_SHARE, 'admin.errors.smb_share'),
  path: z
    .string()
    .max(300, 'admin.errors.smb_path')
    .refine((p) => normalizeSmbPath(p) !== null, 'admin.errors.smb_path')
    .transform((p) => normalizeSmbPath(p)!),
  domain: z
    .string()
    .trim()
    .refine((d) => d === '' || SMB_DOMAIN.test(d), 'admin.errors.smb_domain'),
  username: z.string().trim().regex(SMB_USER, 'admin.errors.smb_username'),
  /** Omitted or null on edit = keep the stored one. Never a newline: the credentials file is line based. */
  password: z
    .string()
    .min(1, 'admin.errors.smb_password')
    .max(SMB_PASSWORD_MAX, 'admin.errors.smb_password')
    .refine((p) => !/[\r\n\0]/.test(p), 'admin.errors.smb_password')
    .nullish(),
};

// ─── Cloud destination (rclone) ───────────────────────────────────────────────
/**
 * Only these rclone backends: they talk to a remote service. Anything else (local, alias, sftp, union,
 * crypt, combine…) could reach the server's own disk or other hosts, so it is refused.
 */
export const CLOUD_BACKENDS = ['drive', 'onedrive', 'dropbox', 's3'] as const;
export type CloudBackend = (typeof CLOUD_BACKENDS)[number];
export const CLOUD_CONFIG_MAX = 16 * 1024;
/** The section name Spuntino writes, whatever the pasted one was. */
export const CLOUD_SECTION = 'spuntino';

const SERVER_SIDE_KEYS = ['service_account_file', 'shared_credentials_file', 'profile'];
/** They choose where rclone sends tokens and requests, so only the service's own addresses are used. */
const REDIRECT_KEYS = ['auth_url', 'token_url', 'tenant_url', 'download_url', 'sts_endpoint', 'ibm_iam_endpoint'];
const GOOGLE_TOKEN_HOSTS = ['oauth2.googleapis.com', 'accounts.google.com', 'www.googleapis.com'];
const RCLONE_KEY = /^[a-z][a-z0-9_]{0,63}$/;
const CLOUD_PATH_PART = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,99}$/;

/** Inline Google service account: its "token_uri" is where rclone sends the signed request. */
function googleCredentials(json: string): boolean {
  try {
    // Go matches JSON names ignoring case.
    return Object.entries(JSON.parse(json) as Record<string, unknown>).every(([name, value]) => {
      // Other credential types (external_account) name their addresses in other fields.
      if (name.toLowerCase() === 'type') return value === 'service_account';
      if (name.toLowerCase() !== 'token_uri') return true;
      const url = new URL(String(value));
      return url.protocol === 'https:' && GOOGLE_TOKEN_HOSTS.includes(url.host);
    });
  } catch {
    return false;
  }
}

export type RcloneSectionResult =
  | { ok: true; backend: CloudBackend; provider: string | null; entries: [string, string][]; text: string }
  | { ok: false; error: 'admin.errors.cloud_config' | 'admin.errors.cloud_backend' };

/**
 * Parses one pasted rclone section ("[name]" then "key = value" lines, as `rclone config show <name>` prints).
 * Returns the canonical text with the section renamed to [spuntino]; blank lines and "#"/";" comments are dropped.
 */
export function parseRcloneSection(raw: string): RcloneSectionResult {
  const bad = { ok: false, error: 'admin.errors.cloud_config' } as const;
  if (raw.length > CLOUD_CONFIG_MAX || raw.includes('\0')) return bad;
  const lines = raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#') && !l.startsWith(';'));
  let sections = 0;
  const entries: [string, string][] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    if (/^\[[^\]\n]{1,100}\]$/.test(line)) {
      sections += 1;
      if (sections > 1) return bad;
      continue;
    }
    if (sections === 0) return bad;
    const eq = line.indexOf('=');
    if (eq <= 0) return bad;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    const control = [...value].some((ch) => ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f);
    if (!RCLONE_KEY.test(key) || seen.has(key) || control) return bad;
    seen.add(key);
    entries.push([key, value]);
  }
  if (sections !== 1) return bad;
  const type = entries.find(([k]) => k === 'type')?.[1];
  if (!type) return bad;
  if (!(CLOUD_BACKENDS as readonly string[]).includes(type)) return { ok: false, error: 'admin.errors.cloud_backend' };
  // A pasted configuration must carry its own credentials: these keys make rclone read files or credentials
  // of the server itself.
  const reachesServer = entries.some(
    ([k, v]) => SERVER_SIDE_KEYS.includes(k) || (k === 'env_auth' && v.toLowerCase() !== 'false'),
  );
  if (reachesServer) return bad;
  // Left empty they mean the default address.
  const redirects = entries.some(
    ([k, v]) =>
      v !== '' && (REDIRECT_KEYS.includes(k) || (k === 'service_account_credentials' && !googleCredentials(v))),
  );
  if (redirects) return bad;
  const provider = type === 's3' ? (entries.find(([k]) => k === 'provider')?.[1] ?? null) : null;
  const text = [`[${CLOUD_SECTION}]`, ...entries.map(([k, v]) => `${k} = ${v}`)].join('\n') + '\n';
  return { ok: true, backend: type as CloudBackend, provider: provider ? provider.slice(0, 30) : null, entries, text };
}

/** "/spuntino-backup/server/" → "spuntino-backup/server"; null when a part is not allowed or it is empty. */
export function normalizeCloudPath(raw: string): string | null {
  const parts = raw
    .replace(/\\/g, '/')
    .split('/')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0 || parts.some((p) => !CLOUD_PATH_PART.test(p) || p === '..' || p === '.')) return null;
  const path = parts.join('/');
  return path.length <= 200 ? path : null;
}

const cloudConnection = {
  /** Omitted or null on edit = keep the stored configuration. */
  config: z
    .string()
    .max(CLOUD_CONFIG_MAX, 'admin.errors.cloud_config')
    .superRefine((v, ctx) => {
      const r = parseRcloneSection(v);
      if (!r.ok) ctx.addIssue({ code: 'custom', message: r.error });
    })
    .nullish(),
  path: z
    .string()
    .max(300, 'admin.errors.cloud_path')
    .refine((p) => normalizeCloudPath(p) !== null, 'admin.errors.cloud_path')
    .transform((p) => normalizeCloudPath(p)!),
};

const destinationName = z.string().trim().min(1, 'auth.errors.required').max(60, 'admin.errors.smb_name');

export const backupDestinationRequest = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('smb'), name: destinationName, enabled: z.boolean(), ...smbConnection }),
  z.object({ kind: z.literal('cloud'), name: destinationName, enabled: z.boolean(), ...cloudConnection }),
]);
export type BackupDestinationRequest = z.input<typeof backupDestinationRequest>;

/** "Testa connessione" on the form, saved or not. With an id and no password/config the stored one is used. */
export const backupDestinationTestRequest = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('smb'), destinationId: z.uuid().nullish(), ...smbConnection }),
  z.object({ kind: z.literal('cloud'), destinationId: z.uuid().nullish(), ...cloudConnection }),
]);
export type BackupDestinationTestRequest = z.input<typeof backupDestinationTestRequest>;

const time = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, 'admin.errors.backup_time');

export const backupSettingsRequest = z
  .object({
    enabled: z.boolean(),
    frequency: z.enum(['daily', 'weekly']),
    timeLocal: time,
    weekday: z.number().int().min(1).max(7).nullable(),
    keepLast: z.number().int().min(1, 'admin.errors.backup_keep').max(365, 'admin.errors.backup_keep'),
  })
  .refine((s) => s.frequency === 'daily' || s.weekday !== null, {
    path: ['weekday'],
    message: 'auth.errors.required',
  });
export type BackupSettingsRequest = z.infer<typeof backupSettingsRequest>;

export const restoreRequest = z.object({
  confirm: z.literal(RESTORE_CONFIRM_WORD, { error: 'admin.errors.confirm_word' }),
});

/** Public (no session): during a restore every session is revoked, so the page polls this. */
export interface RestoreStatus {
  status: 'running' | 'success' | 'failed';
  errorCode: BackupErrorCode | null;
  /**
   * The restore transaction was committed: on a failure the database already holds the backup (a later step
   * failed), so "nothing changed" would be wrong. The pre_restore safety copy brings back the previous state.
   */
  committed: boolean;
}
