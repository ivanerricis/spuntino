import path from 'node:path';
import { z } from 'zod';
import { DEFAULT_UPDATE_REPO } from './updates';

/**
 * Runtime configuration, read once from the environment and validated.
 * The app refuses to start with an incomplete or unsafe configuration.
 * Nothing here is hardcoded: the public domain comes only from APP_BASE_URL.
 */
const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    APP_BASE_URL: z
      .url({ protocol: /^https?$/, error: 'APP_BASE_URL deve essere un URL http(s) completo' })
      .transform((value) => value.replace(/\/+$/, '')),
    HOST: z.string().default('127.0.0.1'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    TRUST_PROXY: z.enum(['none', 'loopback', 'cloudflare']).default('none'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    // A malformed URL must be a configuration error, not an endless retry. The value is never echoed.
    DATABASE_URL: z
      .string()
      .refine((v) => /^postgres(ql)?:\/\//.test(v) && URL.canParse(v), {
        message: 'DATABASE_URL non valida (es. postgres://utente@localhost/spuntino)',
      })
      .optional(),
    /**
     * 32 random bytes, base64. Encrypts TOTP secrets, SMB passwords and cloud configurations at rest (AES-256-GCM).
     * Generate with: openssl rand -base64 32
     */
    APP_SECRET_KEY: z
      .string()
      .optional()
      .refine((v) => v === undefined || Buffer.from(v, 'base64').length === 32, {
        message: 'APP_SECRET_KEY deve essere di 32 byte in base64 (openssl rand -base64 32)',
      }),
    /** Check new passwords against Have I Been Pwned (k-anonymity: only 5 chars of the SHA-1 leave the server). */
    HIBP_ENABLED: z.stringbool().default(true),
    STATIC_DIR: z.string().default('dist/client'),
    /** Place photos and profile pictures (WebP, metadata stripped). Included in backups. */
    UPLOADS_DIR: z.string().min(1).optional(),
    /** Local backups (age-encrypted archives). Default /var/backups/spuntino in production, data/backups otherwise. */
    BACKUP_DIR: z.string().min(1).optional(),
    /**
     * Development only: run pg_dump, pg_restore and psql inside this Docker container (e.g. spuntino-postgres-1),
     * for machines without the PostgreSQL 17 client. Not allowed in production.
     */
    PG_TOOLS_DOCKER: z
      .string()
      .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/, 'PG_TOOLS_DOCKER: nome di container non valido')
      .optional(),
    /**
     * GitHub repository checked once a day for a newer release (only admins see the notice).
     * "off" disables the check. Default: the official repository in production, off otherwise.
     */
    UPDATE_CHECK_REPO: z
      .string()
      .trim()
      .regex(/^(|off|[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100})$/, {
        message: 'UPDATE_CHECK_REPO: usa proprietario/repository (es. ivanerricis/spuntino) oppure off',
      })
      .optional(),
    /**
     * Update from the admin panel: the folder where the app leaves its request (the service's own) and the
     * root-owned folder where deploy/update-runner.sh writes the outcome. Defaults follow deploy/lib.sh.
     */
    UPDATE_REQUEST_DIR: z.string().min(1).optional(),
    UPDATE_STATE_DIR: z.string().min(1).optional(),
    /** Development only: run smbclient inside this Docker container (the dev Samba, e.g. spuntino-samba-1). */
    SMB_TOOLS_DOCKER: z
      .string()
      .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/, 'SMB_TOOLS_DOCKER: nome di container non valido')
      .optional(),
    /** Development only: run rclone inside this Docker container (e.g. spuntino-rclone-1). */
    RCLONE_TOOLS_DOCKER: z
      .string()
      .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/, 'RCLONE_TOOLS_DOCKER: nome di container non valido')
      .optional(),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && !env.DATABASE_URL) {
      ctx.addIssue({ code: 'custom', path: ['DATABASE_URL'], message: 'In produzione DATABASE_URL è obbligatoria' });
    }
    if (env.DATABASE_URL && !env.APP_SECRET_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['APP_SECRET_KEY'],
        message: 'Con un database serve APP_SECRET_KEY (openssl rand -base64 32)',
      });
    }
    if (env.NODE_ENV === 'production' && env.PG_TOOLS_DOCKER) {
      ctx.addIssue({
        code: 'custom',
        path: ['PG_TOOLS_DOCKER'],
        message: 'PG_TOOLS_DOCKER è solo per lo sviluppo: in produzione si usano i pacchetti Debian',
      });
    }
    if (env.NODE_ENV === 'production' && env.SMB_TOOLS_DOCKER) {
      ctx.addIssue({
        code: 'custom',
        path: ['SMB_TOOLS_DOCKER'],
        message: 'SMB_TOOLS_DOCKER è solo per lo sviluppo: in produzione si usa il pacchetto Debian smbclient',
      });
    }
    if (env.NODE_ENV === 'production' && env.RCLONE_TOOLS_DOCKER) {
      ctx.addIssue({
        code: 'custom',
        path: ['RCLONE_TOOLS_DOCKER'],
        message: 'RCLONE_TOOLS_DOCKER è solo per lo sviluppo: in produzione si usa il pacchetto Debian rclone',
      });
    }
    // Not a URL at all: already reported above, and new URL would throw something else than a ConfigError.
    if (!URL.canParse(env.APP_BASE_URL)) return;
    const url = new URL(env.APP_BASE_URL);
    if (env.NODE_ENV === 'production' && url.protocol !== 'https:') {
      ctx.addIssue({
        code: 'custom',
        path: ['APP_BASE_URL'],
        message: 'In produzione APP_BASE_URL deve usare https://',
      });
    }
    if (url.pathname !== '/' || url.search || url.hash) {
      ctx.addIssue({
        code: 'custom',
        path: ['APP_BASE_URL'],
        message: 'APP_BASE_URL deve essere solo origine (es. https://spuntino.example), senza percorso',
      });
    }
  });

export type AppConfig = Readonly<
  z.infer<typeof envSchema> & {
    /** Origin derived from APP_BASE_URL, used for Origin checks and absolute links. */
    origin: string;
    isProduction: boolean;
    /** Absolute path of UPLOADS_DIR (default /var/lib/spuntino/uploads in production, data/uploads otherwise). */
    uploadsDir: string;
    /** Absolute path of BACKUP_DIR. */
    backupDir: string;
    /** Repository for the update check, or null when it is off. */
    updateRepo: string | null;
    /** Absolute paths of UPDATE_REQUEST_DIR and UPDATE_STATE_DIR. */
    updateRequestDir: string;
    updateStateDir: string;
  }
>;

export class ConfigError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Configurazione non valida:\n- ${issues.join('\n- ')}`);
    this.name = 'ConfigError';
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map((i) => `${i.path.join('.') || 'env'}: ${i.message}`));
  }
  const data = parsed.data;
  return Object.freeze({
    ...data,
    origin: new URL(data.APP_BASE_URL).origin,
    isProduction: data.NODE_ENV === 'production',
    uploadsDir: path.resolve(
      data.UPLOADS_DIR ?? (data.NODE_ENV === 'production' ? '/var/lib/spuntino/uploads' : 'data/uploads'),
    ),
    backupDir: path.resolve(
      data.BACKUP_DIR ?? (data.NODE_ENV === 'production' ? '/var/backups/spuntino' : 'data/backups'),
    ),
    updateRepo:
      data.UPDATE_CHECK_REPO === undefined
        ? data.NODE_ENV === 'production'
          ? DEFAULT_UPDATE_REPO
          : null
        : ['', 'off'].includes(data.UPDATE_CHECK_REPO)
          ? null
          : data.UPDATE_CHECK_REPO,
    updateRequestDir: path.resolve(
      data.UPDATE_REQUEST_DIR ?? (data.NODE_ENV === 'production' ? '/var/lib/spuntino/update' : 'data/update'),
    ),
    updateStateDir: path.resolve(
      data.UPDATE_STATE_DIR ?? (data.NODE_ENV === 'production' ? '/var/lib/spuntino-update' : 'data/update-state'),
    ),
  });
}

/** Builds an absolute URL on the configured public domain. Use it for every absolute link. */
export function absoluteUrl(config: Pick<AppConfig, 'origin'>, path: string): string {
  return new URL(path.startsWith('/') ? path : `/${path}`, `${config.origin}/`).toString();
}
