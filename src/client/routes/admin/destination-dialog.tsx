import { Cloud, HardDrives } from '@phosphor-icons/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  backupDestinationRequest,
  type BackupDestinationDto,
  type BackupDestinationKind,
  type BackupDestinationRequest,
} from '@shared/backup';
import { ReauthDialog } from '@/components/auth/reauth-dialog';
import { FormField } from '@/components/form-field';
import { issuesToFields } from '@/components/form-issues';
import { OptionRow } from '@/components/option-row';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { adminApi, adminKeys } from '@/lib/admin';
import { ApiRequestError } from '@/lib/api';
import { errorText } from '@/lib/auth';
import { ReauthCancelled, useReauth } from '@/lib/use-reauth';
import { CloudFields } from './cloud-fields';
import { initialForm, reasonKey, requestOf, testRequestOf, type Form } from './destination-model';

export function DestinationDialog({
  destination,
  onClose,
}: {
  destination: BackupDestinationDto | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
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
      hintBelow={k === 'domain' || k === 'host'}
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
            <OptionRow
              label={t('admin.backup.nas.enabled')}
              hint={t('admin.backup.nas.enabledHint')}
              checked={form.enabled}
              onChange={(v) => set('enabled', v)}
              className="pb-2"
            />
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
