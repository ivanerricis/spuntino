import { ArrowSquareOut } from '@phosphor-icons/react';
import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { parseRcloneSection, type CloudBackend } from '@shared/backup';
import { FormField } from '@/components/form-field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { docsUrl } from '@/lib/docs';
import { useServiceName } from './destination-model';

/** The pasted rclone section, with the recognised service (or what is wrong) right below, and the folder. */
export function CloudFields({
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
  const { t, i18n } = useTranslation();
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
          href={docsUrl(i18n.language, 'admin/cloud')}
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
