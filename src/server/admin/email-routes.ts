import { eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import {
  emailSettingsRequest,
  emailTestRequest,
  type EmailSettingsDto,
  type EmailTestResponse,
} from '../../shared/email';
import { audit, type AuditAction } from '../audit/audit';
import { requestInfo, type AuthDeps } from '../auth/context';
import { encrypt } from '../auth/secret-box';
import { can } from '../authz/can';
import { assertElevated, requireAuth } from '../authz/middleware';
import { emailSettings, userPreferences } from '../db/schema';
import { isConfigured, type EmailService, type EmailSettingsRow } from '../email/service';
import type { AppEnv } from '../http/env';
import { ApiException } from '../http/errors';
import { parseBody } from '../http/validate';

type C = Context<AppEnv>;

const toDto = (s: EmailSettingsRow | undefined): EmailSettingsDto => ({
  enabled: s?.enabled ?? false,
  configured: isConfigured(s),
  host: s?.host ?? null,
  port: s?.port ?? 587,
  security: s?.security ?? 'starttls',
  username: s?.username ?? null,
  passwordSet: s?.passwordEnc != null,
  fromAddress: s?.fromAddress ?? null,
  fromName: s?.fromName ?? 'Spuntino',
  updatedAt: s?.updatedAt.toISOString() ?? null,
});

/** The SMTP server's answer, without the credentials in case it echoes them. */
function sendErrorDetail(err: unknown, secrets: (string | null)[]): string {
  let detail = err instanceof Error ? err.message : 'unknown error';
  for (const secret of secrets) if (secret) detail = detail.replaceAll(secret, '***');
  return detail.slice(0, 300);
}

/** Administration → Email: the SMTP server used for confirmation and password reset links. */
export function createEmailAdminRoutes({ db, config, now, secretKey }: AuthDeps, mail: EmailService) {
  const r = new Hono<AppEnv>();
  r.use('*', requireAuth);

  const allow = (c: C, change: boolean) => {
    const auth = c.get('auth')!;
    if (!can({ id: auth.user.id, role: auth.user.role }, 'email.configure'))
      throw new ApiException(403, 'auth.forbidden');
    if (change) assertElevated(auth, now());
  };
  const log = (c: C, action: AuditAction, result: 'ok' | 'error', metadata: Record<string, unknown> | null) =>
    audit(db, {
      actorId: c.get('auth')!.user.id,
      action,
      ipPrefix: requestInfo(c, config).prefix,
      result,
      metadata,
      at: now(),
    });

  r.get('/', async (c) => {
    allow(c, false);
    return c.json<EmailSettingsDto>(toDto(await mail.settings()));
  });

  r.put('/', async (c) => {
    allow(c, true);
    const body = await parseBody(c, emailSettingsRequest);
    const before = toDto(await mail.settings());
    // The saved password belongs to that server: never send it to another one unless it is typed again.
    if (
      before.passwordSet &&
      body.password === undefined &&
      before.host !== null &&
      before.host.toLowerCase() !== body.host.toLowerCase()
    ) {
      throw new ApiException(400, 'validation', { fields: { password: 'admin.email.errors.password_again' } });
    }
    const values = {
      enabled: body.enabled,
      host: body.host,
      port: body.port,
      security: body.security,
      username: body.username,
      fromAddress: body.fromAddress,
      fromName: body.fromName,
      updatedAt: now(),
      // Absent keeps the saved password, null removes it.
      ...(body.password !== undefined
        ? { passwordEnc: body.password === null ? null : encrypt(secretKey, body.password) }
        : {}),
    };
    await db
      .insert(emailSettings)
      .values({ id: 1, ...values })
      .onConflictDoUpdate({ target: emailSettings.id, set: values });
    const after = toDto(await mail.settings());
    const changed: string[] = (
      ['enabled', 'host', 'port', 'security', 'username', 'passwordSet', 'fromAddress', 'fromName'] as const
    ).filter((k) => after[k] !== before[k]);
    if (typeof body.password === 'string') changed.push('password');
    if (changed.length) await log(c, 'email.configured', 'ok', { changed });
    return c.json<EmailSettingsDto>(after);
  });

  r.post('/test', async (c) => {
    allow(c, true);
    const { to } = await parseBody(c, emailTestRequest);
    const settings = await mail.settings();
    if (!settings?.host || !settings.fromAddress) {
      throw new ApiException(400, 'validation', { fields: { host: 'admin.email.errors.host_required' } });
    }
    const [prefs] = await db
      .select({ locale: userPreferences.locale })
      .from(userPreferences)
      .where(eq(userPreferences.userId, c.get('auth')!.user.id));
    try {
      await mail.send('test', to, prefs?.locale === 'en' ? 'en' : 'it');
    } catch (err) {
      await log(c, 'email.test_sent', 'error', null);
      // Not 502: Cloudflare replaces 502 and 504 answers with a page of its own, and the reason would be lost.
      throw new ApiException(422, 'email.send_failed', {
        detail: sendErrorDetail(err, [settings.username]),
      });
    }
    await log(c, 'email.test_sent', 'ok', null);
    return c.json<EmailTestResponse>({ ok: true });
  });

  return r;
}
