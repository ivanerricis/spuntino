import { CheckCircle, PaperPlaneTilt, Trash, WarningCircle } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  SMTP_DEFAULT_PORT,
  SMTP_SECURITY,
  emailSettingsRequest,
  emailTestRequest,
  type EmailSettingsDto,
  type EmailSettingsRequest,
  type SmtpSecurity,
} from '@shared/email';
import { useId, useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ReauthDialog } from '@/components/auth/reauth-dialog';
import { FormField } from '@/components/form-field';
import { issuesToFields } from '@/components/form-issues';
import { LoadingBlock } from '@/components/loading-skeletons';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { adminApi, adminKeys } from '@/lib/admin';
import { ApiRequestError } from '@/lib/api';
import { AUTH_CONFIG_KEY, ME_KEY, errorText, useMe } from '@/lib/auth';
import { ReauthCancelled, useReauth } from '@/lib/use-reauth';
import { AdminOnly, BackLink } from './shared';

export function AdminEmailPage() {
  const { t } = useTranslation();
  return (
    <>
      <BackLink to="/impostazioni">{t('admin.backSettings')}</BackLink>
      <PageHeader title={t('admin.email.title')}>{t('admin.email.intro')}</PageHeader>
      <AdminOnly>
        <EmailLoader />
      </AdminOnly>
    </>
  );
}

function EmailLoader() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: adminKeys.email, queryFn: adminApi.email });
  if (q.isPending) {
    return (
      <LoadingBlock>
        <Skeleton className="h-96 rounded-2xl" />
      </LoadingBlock>
    );
  }
  if (q.isLoadingError) return <p>{errorText(t, q.error)}</p>;
  return <EmailSettings saved={q.data} />;
}

interface Form {
  enabled: boolean;
  host: string;
  port: string;
  security: SmtpSecurity;
  username: string;
  /** Empty = keep the saved one (never sent back by the server). */
  password: string;
  removePassword: boolean;
  fromAddress: string;
  fromName: string;
}

const formFrom = (dto: EmailSettingsDto): Form => ({
  enabled: dto.enabled,
  host: dto.host ?? '',
  port: String(dto.port),
  security: dto.security,
  username: dto.username ?? '',
  password: '',
  removePassword: false,
  fromAddress: dto.fromAddress ?? '',
  fromName: dto.fromName,
});

/** Limits the shared schema has no message for. */
const FALLBACK_ERRORS: Record<string, string> = {
  port: 'admin.email.errors.port_invalid',
  username: 'admin.email.errors.username_invalid',
  password: 'admin.email.errors.password_invalid',
  fromName: 'admin.email.errors.from_name_invalid',
};

function EmailSettings({ saved }: { saved: EmailSettingsDto }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const switchId = useId();
  const securityId = useId();
  const { run, dialogProps } = useReauth();
  const [form, setForm] = useState(() => formFrom(saved));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const dirty = JSON.stringify(form) !== JSON.stringify(formFrom(saved));

  const otherServer = form.host.trim().toLowerCase() !== (saved.host ?? '').toLowerCase();

  const setSecurity = (security: SmtpSecurity) =>
    setForm((f) => {
      // Follow the usual port, but keep one typed by hand (e.g. 2525).
      const usual = f.port === '' || Object.values(SMTP_DEFAULT_PORT).includes(Number(f.port));
      return { ...f, security, port: usual ? String(SMTP_DEFAULT_PORT[security]) : f.port };
    });

  const save = useMutation({
    mutationFn: (body: EmailSettingsRequest) => run(() => adminApi.saveEmail(body)),
    onSuccess: async (next) => {
      qc.setQueryData(adminKeys.email, next);
      setForm(formFrom(next));
      toast.success(t('admin.email.saved'));
      await Promise.all([
        qc.invalidateQueries({ queryKey: ME_KEY }),
        qc.invalidateQueries({ queryKey: AUTH_CONFIG_KEY }),
      ]);
    },
    onError: (err) => {
      if (err instanceof ReauthCancelled) return;
      if (err instanceof ApiRequestError && Object.keys(err.fields).length) setErrors(err.fields);
      else toast.error(errorText(t, err));
    },
  });

  const submit = () => {
    const body: EmailSettingsRequest = {
      enabled: form.enabled,
      host: form.host,
      port: form.port === '' ? Number.NaN : Number(form.port),
      security: form.security,
      username: form.username,
      fromAddress: form.fromAddress,
      ...(form.fromName.trim() ? { fromName: form.fromName } : {}),
      ...(form.removePassword ? { password: null } : form.password ? { password: form.password } : {}),
    };
    const parsed = emailSettingsRequest.safeParse(body);
    if (!parsed.success) {
      const fields = issuesToFields(parsed.error.issues);
      for (const [k, v] of Object.entries(fields)) {
        if (!v.startsWith('admin.') && !v.startsWith('auth.')) fields[k] = FALLBACK_ERRORS[k] ?? 'auth.errors.invalid';
      }
      setErrors(fields);
      return;
    }
    setErrors({});
    save.mutate(parsed.data);
  };

  const err = (k: keyof Form) => (errors[k] ? t(errors[k]) : null);
  const text = (
    k: 'host' | 'port' | 'username' | 'fromAddress' | 'fromName',
    extra: ComponentProps<'input'> = {},
    required = true,
    hint?: string,
  ) => (
    <FormField id={`email-${k}`} label={t(`admin.email.${k}`)} hint={hint} error={err(k)} required={required}>
      {(ids) => (
        <Input
          id={ids.id}
          aria-describedby={ids.describedBy}
          aria-invalid={ids.invalid}
          aria-required={ids.required}
          value={form[k]}
          onChange={(e) => set(k, e.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          className="h-11"
          {...extra}
        />
      )}
    </FormField>
  );

  return (
    <div className="space-y-4">
      <Card className="px-5 py-5">
        <form
          noValidate
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="flex min-h-11 items-center justify-between gap-4 pb-2">
            <label htmlFor={switchId} className="flex-1 cursor-pointer">
              <span className="block font-medium">{t('admin.email.enabled')}</span>
              <span className="block text-sm text-muted-foreground">{t('admin.email.enabledHint')}</span>
            </label>
            <Switch id={switchId} checked={form.enabled} onCheckedChange={(v) => set('enabled', v)} />
          </div>
          {text('host', { inputMode: 'url' })}
          <fieldset className="space-y-1 pb-3">
            <legend id={securityId} className="text-base font-medium">
              {t('admin.email.security')}
            </legend>
            <RadioGroup
              value={form.security}
              onValueChange={(v) => setSecurity(v as SmtpSecurity)}
              aria-labelledby={securityId}
              className="gap-1"
            >
              {SMTP_SECURITY.map((s) => (
                <label key={s} className="flex min-h-11 cursor-pointer items-center gap-3">
                  <RadioGroupItem value={s} aria-describedby={`${securityId}-${s}`} />
                  <span>
                    <span className="block">{t(`admin.email.securityOptions.${s}`)}</span>
                    <span id={`${securityId}-${s}`} className="block text-sm text-muted-foreground">
                      {t(`admin.email.securityHints.${s}`)}
                    </span>
                  </span>
                </label>
              ))}
            </RadioGroup>
          </fieldset>
          {text('port', { inputMode: 'numeric' })}
          {text('username', {}, false)}
          <FormField
            id="email-password"
            label={t('admin.email.password')}
            error={err('password')}
            note={
              form.removePassword ? (
                <span className="text-muted-foreground">{t('admin.email.passwordRemoved')}</span>
              ) : undefined
            }
          >
            {(ids) => (
              <Input
                id={ids.id}
                type="password"
                aria-describedby={ids.describedBy}
                aria-invalid={ids.invalid}
                value={form.password}
                disabled={form.removePassword}
                onChange={(e) => set('password', e.target.value)}
                placeholder={
                  // Another server needs the password again (the saved one is never sent elsewhere).
                  saved.passwordSet && !form.removePassword && !otherServer ? t('admin.email.passwordSaved') : undefined
                }
                // Not "current-password": the browser must not fill it with the login password.
                autoComplete="new-password"
                className="h-11"
              />
            )}
          </FormField>
          {saved.passwordSet ? (
            <Button
              type="button"
              variant="ghost"
              className="-ml-3 h-11"
              onClick={() => setForm((f) => ({ ...f, password: '', removePassword: !f.removePassword }))}
            >
              <Trash aria-hidden className="size-5" />
              {form.removePassword ? t('admin.email.keepPassword') : t('admin.email.removePassword')}
            </Button>
          ) : null}
          {text('fromAddress', { type: 'email', inputMode: 'email' }, true, t('admin.email.fromAddressHint'))}
          {text('fromName', { autoCapitalize: 'words' }, false)}
          <div className="flex justify-end">
            <Button type="submit" className="h-11 w-full sm:w-auto" disabled={save.isPending}>
              {t('common.save')}
            </Button>
          </div>
        </form>
      </Card>
      <TestCard ready={saved.configured && !dirty} dirty={dirty} run={run} />
      <ReauthDialog {...dialogProps} />
    </div>
  );
}

function TestCard({
  ready,
  dirty,
  run,
}: {
  ready: boolean;
  dirty: boolean;
  run: <T>(action: () => Promise<T>) => Promise<T>;
}) {
  const { t } = useTranslation();
  const me = useMe().data;
  const [to, setTo] = useState(me?.email ?? '');
  const [fieldErr, setFieldErr] = useState<string>();
  const [result, setResult] = useState<{ ok: boolean; text: string; detail?: string | undefined }>();

  const test = useMutation({
    mutationFn: (address: string) => run(() => adminApi.testEmail({ to: address })),
    onMutate: () => setResult(undefined),
    onSuccess: (_res, address) => setResult({ ok: true, text: t('admin.email.testOk', { email: address }) }),
    onError: (err) => {
      if (err instanceof ReauthCancelled) return;
      if (err instanceof ApiRequestError && err.fields.to) setFieldErr(t(err.fields.to));
      else
        setResult({
          ok: false,
          text: errorText(t, err),
          detail: err instanceof ApiRequestError ? err.detail : undefined,
        });
    },
  });
  const Icon = result?.ok ? CheckCircle : WarningCircle;

  return (
    <Card className="gap-3 px-5 py-5">
      <h2 className="text-lg font-semibold">{t('admin.email.testTitle')}</h2>
      <p className="text-sm text-muted-foreground">
        {ready ? t('admin.email.testIntro') : t(dirty ? 'admin.email.testNeedsSave' : 'admin.email.testNeedsConfig')}
      </p>
      <form
        noValidate
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          const parsed = emailTestRequest.safeParse({ to });
          if (!parsed.success) {
            setFieldErr(t(issuesToFields(parsed.error.issues).to ?? 'auth.errors.email_format'));
            return;
          }
          setFieldErr(undefined);
          test.mutate(parsed.data.to);
        }}
      >
        <FormField id="email-test-to" label={t('admin.email.testTo')} error={fieldErr} required>
          {(ids) => (
            <Input
              id={ids.id}
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              aria-describedby={ids.describedBy}
              aria-invalid={ids.invalid}
              aria-required={ids.required}
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="h-11"
            />
          )}
        </FormField>
        <Button type="submit" variant="outline" className="h-11 w-full sm:w-auto" disabled={!ready || test.isPending}>
          <PaperPlaneTilt aria-hidden className="size-5" />
          {test.isPending ? t('admin.email.testSending') : t('admin.email.testSend')}
        </Button>
      </form>
      <div role="status" aria-live="polite" className="min-h-6 text-sm">
        {result ? (
          <div className={result.ok ? 'text-muted-foreground' : 'text-destructive'}>
            <p className="flex items-start gap-1.5">
              <Icon aria-hidden weight="fill" className="mt-0.5 size-4 shrink-0" />
              <span>{result.text}</span>
            </p>
            {result.detail ? <p className="mt-1 font-mono text-xs break-words">{result.detail}</p> : null}
          </div>
        ) : null}
      </div>
    </Card>
  );
}
