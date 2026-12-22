import {
  ArrowSquareOut,
  CheckCircle,
  Cloud,
  HardDrives,
  PencilSimple,
  Plus,
  Trash,
  WarningCircle,
} from '@phosphor-icons/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Trans, useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  backupDestinationRequest,
  parseRcloneSection,
  type BackupDestinationDto,
  type BackupDestinationKind,
  type BackupDestinationRequest,
  type BackupDestinationTestRequest,
  type BackupErrorCode,
  type BackupOverview,
  type CloudBackend,
  type SmbDestinationDto,
} from '@shared/backup';
import { ReauthDialog } from '@/components/auth/reauth-dialog';
import { FormField } from '@/components/form-field';
import { issuesToFields } from '@/components/form-issues';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { adminApi, adminKeys, useDateFormat } from '@/lib/admin';
import { ApiRequestError } from '@/lib/api';
import { errorText } from '@/lib/auth';
import { ReauthCancelled, useReauth } from '@/lib/use-reauth';

/** The guide for `rclone config`, service by service. */
const PROJECT_REPO = 'ivanerricis/spuntino';
const CLOUD_GUIDE_URL = `https://github.com/${PROJECT_REPO}/blob/main/docs/admin.md#copie-sul-cloud`;

const reasonKey = (code: BackupErrorCode | null) => `admin.backup.errors.${code ?? 'unknown'}`;

/** \\nas\backup\spuntino, as Windows and most NAS show it. */
function uncPath(d: Pick<SmbDestinationDto, 'host' | 'share' | 'path'>): string {
  return `\\\\${d.host}\\${d.share}${d.path ? `\\${d.path.replaceAll('/', '\\')}` : ''}`;
}

/** "Google Drive", "Cloudflare R2", "S3 · Minio"… */
function useServiceName() {
  const { t } = useTranslation();
  return (backend: CloudBackend, provider: string | null) => {
    if (backend !== 's3') return t(`admin.backup.cloud.service.${backend}`);
    if (provider === 'Cloudflare') return t('admin.backup.cloud.service.r2');
    return provider ? `S3 · ${provider}` : 'S3';
  };
}

/**
 * Copies on SMB/NAS shares and on cloud services (docs/analisi.md §10.3): every backup is also copied, verified, to each active
 * destination. Passwords and rclone configurations never come back from the server; leaving the field empty keeps them.
 */
export function DestinationsCard({ data }: { data: BackupOverview }) {
  const { t } = useTranslation();
  const when = useDateFormat({ dateStyle: 'medium', timeStyle: 'short' });
  const serviceName = useServiceName();
  const [editing, setEditing] = useState<BackupDestinationDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<BackupDestinationDto | null>(null);
  return (
    <Card className="gap-0 px-0 py-0">
      <div className="space-y-1 px-5 pt-5 pb-3">
        <h2 className="text-lg font-semibold">{t('admin.backup.nas.title')}</h2>
        <p className="text-sm text-pretty text-muted-foreground">{t('admin.backup.nas.intro')}</p>
      </div>
      {data.destinations.length === 0 ? (
        <p className="border-t px-5 py-4 text-sm text-muted-foreground">{t('admin.backup.nas.empty')}</p>
      ) : (
        <ul className="divide-y border-t" aria-label={t('admin.backup.nas.listLabel')}>
          {data.destinations.map((d) => (
            <li key={d.id} className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-start gap-3">
                {d.kind === 'cloud' ? (
                  <Cloud aria-hidden weight="duotone" className="mt-0.5 size-6 shrink-0 text-primary" />
                ) : (
                  <HardDrives aria-hidden weight="duotone" className="mt-0.5 size-6 shrink-0 text-primary" />
                )}
                <div className="min-w-0 space-y-1">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {d.name}
                    {d.enabled ? null : <Badge variant="secondary">{t('admin.backup.nas.disabled')}</Badge>}
                  </p>
                  {d.kind === 'cloud' ? (
                    <p className="text-sm break-all text-muted-foreground">
                      {serviceName(d.backend, d.provider)} · <span className="font-mono">{d.path}</span>
                    </p>
                  ) : (
                    <p className="font-mono text-sm break-all text-muted-foreground">{uncPath(d)}</p>
                  )}
                  {d.lastTestAt ? (
                    <p
                      className={`flex items-start gap-1.5 text-sm ${d.lastTestOk ? 'text-muted-foreground' : 'text-destructive'}`}
                    >
                      {d.lastTestOk ? (
                        <CheckCircle aria-hidden weight="fill" className="mt-0.5 size-4 shrink-0 text-success" />
                      ) : (
                        <WarningCircle aria-hidden weight="fill" className="mt-0.5 size-4 shrink-0" />
                      )}
                      <span>
                        {d.lastTestOk
                          ? t('admin.backup.nas.lastTestOk', { date: when(d.lastTestAt) })
                          : t('admin.backup.nas.lastTestFailed', {
                              date: when(d.lastTestAt),
                              reason: t(reasonKey(d.lastTestError)),
                            })}
                      </span>
                    </p>
                  ) : null}
                </div>
              </div>
              <div className="flex shrink-0 gap-2">
                <Button
                  variant="outline"
                  className="h-11 flex-1 sm:flex-none"
                  aria-label={t('admin.backup.nas.editLabel', { name: d.name })}
                  onClick={() => setEditing(d)}
                >
                  <PencilSimple aria-hidden className="size-5" />
                  {t('admin.backup.nas.edit')}
                </Button>
                <Button
                  variant="outline"
                  className="h-11 flex-1 sm:flex-none"
                  aria-label={t('admin.backup.nas.deleteLabel', { name: d.name })}
                  onClick={() => setDeleting(d)}
                >
                  <Trash aria-hidden className="size-5" />
                  {t('admin.backup.nas.delete')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="border-t px-5 py-4">
        <Button variant="outline" className="h-11 w-full sm:w-auto" onClick={() => setEditing('new')}>
          <Plus aria-hidden className="size-5" />
          {t('admin.backup.nas.add')}
        </Button>
      </div>
      {editing !== null ? (
        <DestinationDialog
          key={editing === 'new' ? 'new' : editing.id}
          destination={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
      <DeleteDestinationDialog destination={deleting} onClose={() => setDeleting(null)} />
    </Card>
  );
}

/** Both kinds in one state: switching NAS/Cloud while creating keeps what was typed in each. */
interface Form {
  kind: BackupDestinationKind;
  name: string;
  enabled: boolean;
  host: string;
  share: string;
  path: string;
  domain: string;
  username: string;
  password: string;
  config: string;
  cloudPath: string;
}

function initialForm(d: BackupDestinationDto | null): Form {
  const smb = d?.kind === 'smb' ? d : null;
  return {
    kind: d?.kind ?? 'smb',
    name: d?.name ?? '',
    enabled: d?.enabled ?? true,
    host: smb?.host ?? '',
    share: smb?.share ?? '',
    path: smb?.path ?? '',
    domain: smb?.domain ?? '',
    username: smb?.username ?? '',
    password: '',
    // The stored configuration never leaves the server.
    config: '',
    cloudPath: d?.kind === 'cloud' ? d.path : '',
  };
}

/** The request for the chosen kind. Empty password or configuration = keep the stored one. */
function requestOf(f: Form): BackupDestinationRequest {
  const common = { name: f.name, enabled: f.enabled };
  if (f.kind === 'cloud') {
    return { kind: 'cloud', ...common, config: f.config.trim() === '' ? null : f.config, path: f.cloudPath };
  }
  const { host, share, path, domain, username } = f;
  return { kind: 'smb', ...common, host, share, path, domain, username, password: f.password || null };
}

function testRequestOf(b: BackupDestinationRequest, destinationId: string | null): BackupDestinationTestRequest {
  if (b.kind === 'cloud') return { kind: 'cloud', destinationId, config: b.config ?? null, path: b.path };
  const { kind, host, share, path, domain, username } = b;
  return { kind, destinationId, host, share, path, domain, username, password: b.password ?? null };
}

function DestinationDialog({
  destination,
  onClose,
}: {
  destination: BackupDestinationDto | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const switchId = useId();
  const kindId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const { run, dialogProps } = useReauth();
  const [form, setForm] = useState<Form>(() => initialForm(destination));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const cloud = form.kind === 'cloud';
  const passwordSet = destination?.kind === 'smb' && destination.passwordSet;
  const configSet = destination?.kind === 'cloud' && destination.configSet;

  /** Validated body, or null after showing the errors. */
  const body = (): BackupDestinationRequest | null => {
    const parsed = backupDestinationRequest.safeParse(requestOf(form));
    // A new destination needs its secret: reported together with the other fields.
    const missing: Record<string, string> = {};
    if (!destination && cloud && !form.config.trim()) missing.config = 'auth.errors.required';
    if (!destination && !cloud && !form.password) missing.password = 'admin.errors.smb_password';
    if (cloud && !form.cloudPath.trim()) missing.path = 'auth.errors.required';
    const all = { ...(parsed.success ? {} : issuesToFields(parsed.error.issues)), ...missing };
    if (!parsed.success || Object.keys(all).length > 0) {
      // Rendered at once, so focus can move to the first field that needs fixing.
      flushSync(() => setErrors(all));
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return null;
    }
    setErrors({});
    return parsed.data;
  };
  const fail = (err: unknown) => {
    if (err instanceof ReauthCancelled) return;
    if (err instanceof ApiRequestError && Object.keys(err.fields).length) setErrors(err.fields);
    else toast.error(errorText(t, err));
  };

  const tester = useMutation({
    mutationFn: (b: BackupDestinationRequest) =>
      run(() => adminApi.testDestination(testRequestOf(b, destination?.id ?? null))),
    onMutate: () => setTest(null),
    onSuccess: (res, b) => {
      setTest(
        res.ok
          ? { ok: true, text: t(b.kind === 'cloud' ? 'admin.backup.cloud.testOk' : 'admin.backup.nas.testOk') }
          : { ok: false, text: t('admin.backup.nas.testFailed', { reason: t(reasonKey(res.errorCode)) }) },
      );
      if (destination) void qc.invalidateQueries({ queryKey: adminKeys.backups });
    },
    onError: fail,
  });
  const save = useMutation({
    mutationFn: (b: BackupDestinationRequest) =>
      run(() => (destination ? adminApi.updateDestination(destination.id, b) : adminApi.createDestination(b))),
    onSuccess: async () => {
      toast.success(t('admin.backup.nas.saved'));
      await qc.invalidateQueries({ queryKey: adminKeys.backups });
      onClose();
    },
    onError: fail,
  });
  const err = (k: string) => (errors[k] ? t(errors[k]) : null);
  const text = (k: 'name' | 'host' | 'share' | 'path' | 'domain' | 'username', extra: Record<string, unknown> = {}) => (
    <FormField
      id={`nas-${k}`}
      label={t(`admin.backup.nas.fields.${k}`)}
      hint={k === 'path' || k === 'domain' || k === 'host' ? t(`admin.backup.nas.hints.${k}`) : undefined}
      error={err(k)}
      required={k !== 'path' && k !== 'domain'}
    >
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

  const title = !destination
    ? 'admin.backup.nas.addTitle'
    : cloud
      ? 'admin.backup.cloud.editTitle'
      : 'admin.backup.nas.editTitle';

  return (
    <>
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t(title)}</DialogTitle>
            <DialogDescription>
              {t(cloud ? 'admin.backup.cloud.formIntro' : 'admin.backup.nas.formIntro')}
            </DialogDescription>
          </DialogHeader>
          <form
            ref={formRef}
            noValidate
            className="min-w-0 space-y-1"
            onSubmit={(e) => {
              e.preventDefault();
              const b = body();
              if (b) save.mutate(b);
            }}
          >
            {destination ? null : (
              <div className="space-y-2 pb-4">
                <p id={kindId} className="text-base font-medium">
                  {t('admin.backup.cloud.kindLabel')}
                </p>
                {/* Ignores the "deselect" Radix sends when the active item is pressed. */}
                <ToggleGroup
                  type="single"
                  variant="outline"
                  aria-labelledby={kindId}
                  value={form.kind}
                  disabled={tester.isPending || save.isPending}
                  onValueChange={(v) => {
                    if (!v) return;
                    set('kind', v as BackupDestinationKind);
                    setErrors({});
                    setTest(null);
                  }}
                  className="w-full"
                >
                  <ToggleGroupItem value="smb" className="h-11 w-full text-base data-[state=on]:bg-accent">
                    <HardDrives aria-hidden className="size-5" />
                    {t('admin.backup.cloud.kind.smb')}
                  </ToggleGroupItem>
                  <ToggleGroupItem value="cloud" className="h-11 w-full text-base data-[state=on]:bg-accent">
                    <Cloud aria-hidden className="size-5" />
                    {t('admin.backup.cloud.kind.cloud')}
                  </ToggleGroupItem>
                </ToggleGroup>
              </div>
            )}
            {text('name')}
            {cloud ? (
              <CloudFields
                config={form.config}
                path={form.cloudPath}
                configSet={configSet}
                savedBackend={destination?.kind === 'cloud' ? destination.backend : null}
                configError={err('config')}
                pathError={err('path')}
                onConfig={(v) => {
                  set('config', v);
                  setErrors(({ config: _old, ...rest }) => rest);
                }}
                onPath={(v) => set('cloudPath', v)}
              />
            ) : (
              <>
                <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
                  {text('host', { inputMode: 'url' })}
                  {text('share')}
                </div>
                {text('path')}
                <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
                  {text('username')}
                  {text('domain')}
                </div>
                <FormField
                  id="nas-password"
                  label={t('admin.backup.nas.fields.password')}
                  hint={passwordSet ? t('admin.backup.nas.hints.passwordKeep') : undefined}
                  error={err('password')}
                  required={!destination}
                >
                  {(ids) => (
                    <Input
                      id={ids.id}
                      type="password"
                      aria-describedby={ids.describedBy}
                      aria-invalid={ids.invalid}
                      aria-required={ids.required}
                      value={form.password}
                      onChange={(e) => set('password', e.target.value)}
                      placeholder={passwordSet ? '••••••••' : undefined}
                      autoComplete="new-password"
                      className="h-11"
                    />
                  )}
                </FormField>
              </>
            )}
            <div className="flex min-h-11 items-center justify-between gap-4 pb-2">
              <label htmlFor={switchId} className="flex-1 cursor-pointer">
                <span className="block font-medium">{t('admin.backup.nas.enabled')}</span>
                <span className="block text-sm text-muted-foreground">{t('admin.backup.nas.enabledHint')}</span>
              </label>
              <Switch id={switchId} checked={form.enabled} onCheckedChange={(v) => set('enabled', v)} />
            </div>
            {/* Reserved line: the test result appears without moving the buttons. */}
            <p
              role="status"
              aria-live="polite"
              className={`flex min-h-6 items-start gap-1.5 text-sm ${test && !test.ok ? 'text-destructive' : 'text-muted-foreground'}`}
            >
              {tester.isPending ? t('admin.backup.nas.testing') : (test?.text ?? '')}
            </p>
            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                className="h-11 sm:mr-auto"
                disabled={tester.isPending}
                onClick={() => {
                  const b = body();
                  if (b) tester.mutate(b);
                }}
              >
                {t('admin.backup.nas.test')}
              </Button>
              <Button type="button" variant="outline" className="h-11" onClick={onClose}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" className="h-11" disabled={save.isPending}>
                {t('common.save')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <ReauthDialog {...dialogProps} />
    </>
  );
}

/** The pasted rclone section, with the recognised service (or what is wrong) right below, and the folder. */
function CloudFields({
  config,
  path,
  configSet,
  savedBackend,
  configError,
  pathError,
  onConfig,
  onPath,
}: {
  config: string;
  path: string;
  configSet: boolean;
  /** Backend of the stored configuration, used while nothing new is pasted. */
  savedBackend: CloudBackend | null;
  configError: string | null;
  pathError: string | null;
  onConfig: (v: string) => void;
  onPath: (v: string) => void;
}) {
  const { t } = useTranslation();
  const serviceName = useServiceName();
  const parsed = config.trim() ? parseRcloneSection(config) : null;
  // A mistake is reported once the text is in (pasted, or the field left), not while it is being typed.
  const [checked, setChecked] = useState(false);
  const error = checked && parsed && !parsed.ok ? t(parsed.error) : configError;
  const service = parsed?.ok
    ? t('admin.backup.cloud.detected', {
        // The recognition line also says that R2 is reached through S3.
        service:
          parsed.backend === 's3' && parsed.provider === 'Cloudflare'
            ? `S3 · ${serviceName(parsed.backend, parsed.provider)}`
            : serviceName(parsed.backend, parsed.provider),
      })
    : '';
  const s3 = (parsed?.ok ? parsed.backend : savedBackend) === 's3';
  return (
    <>
      <div className="min-w-0 space-y-2 pb-3">
        <Label htmlFor="cloud-config" className="text-base">
          {t('admin.backup.cloud.configLabel')}
          {configSet ? null : (
            <span aria-hidden className="-ml-1 text-primary">
              *
            </span>
          )}
        </Label>
        <p id="cloud-config-help" className="text-sm text-pretty text-muted-foreground">
          <Trans i18nKey="admin.backup.cloud.configHelp" components={{ code: <code className="font-mono" /> }} />
        </p>
        <a
          href={CLOUD_GUIDE_URL}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-primary underline underline-offset-4"
        >
          {t('admin.backup.cloud.guide')}
          <ArrowSquareOut aria-hidden className="size-4" />
          <span className="sr-only">{t('admin.backup.cloud.newTab')}</span>
        </a>
        <Textarea
          id="cloud-config"
          rows={8}
          wrap="off"
          value={config}
          onChange={(e) => {
            setChecked((e.nativeEvent as InputEvent).inputType === 'insertFromPaste');
            onConfig(e.target.value);
          }}
          onBlur={() => setChecked(true)}
          placeholder={configSet ? t('admin.backup.cloud.configSaved') : undefined}
          aria-describedby="cloud-config-help cloud-config-result"
          aria-invalid={error ? true : undefined}
          aria-required={configSet ? undefined : true}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          className="field-sizing-fixed min-w-0 font-mono"
        />
        {/* Wraps: these messages are longer than a field error. Two lines reserved, so the buttons stay put. */}
        <p
          id="cloud-config-result"
          role="status"
          aria-live="polite"
          className={`min-h-10 text-sm break-words ${error ? 'text-destructive' : 'text-muted-foreground'}`}
        >
          {error ?? service}
        </p>
      </div>
      <FormField
        id="cloud-path"
        label={t('admin.backup.cloud.pathLabel')}
        hint={t(s3 ? 'admin.backup.cloud.pathHintS3' : 'admin.backup.cloud.pathHint')}
        error={pathError}
        required
      >
        {(ids) => (
          <Input
            id={ids.id}
            aria-describedby={ids.describedBy}
            aria-invalid={ids.invalid}
            aria-required={ids.required}
            value={path}
            onChange={(e) => onPath(e.target.value)}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className="h-11"
          />
        )}
      </FormField>
    </>
  );
}

function DeleteDestinationDialog({
  destination,
  onClose,
}: {
  destination: BackupDestinationDto | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { run, dialogProps } = useReauth();
  const remove = useMutation({
    mutationFn: (id: string) => run(() => adminApi.deleteDestination(id)),
    onSuccess: async () => {
      toast.success(t('admin.backup.nas.deleted'));
      await qc.invalidateQueries({ queryKey: adminKeys.backups });
      onClose();
    },
    onError: (err) => {
      if (err instanceof ReauthCancelled) return;
      toast.error(errorText(t, err));
    },
  });
  return (
    <>
      <Dialog open={destination !== null} onOpenChange={(o) => !o && onClose()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('admin.backup.nas.deleteTitle', { name: destination?.name ?? '' })}</DialogTitle>
            <DialogDescription>{t('admin.backup.nas.deleteText')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" className="h-11" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              className="h-11 bg-destructive text-white hover:bg-destructive/90"
              disabled={remove.isPending}
              onClick={() => destination && remove.mutate(destination.id)}
            >
              {t('admin.backup.nas.delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ReauthDialog {...dialogProps} />
    </>
  );
}
