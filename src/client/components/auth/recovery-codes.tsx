import { Check, DownloadSimple } from '@phosphor-icons/react';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useHoldReload } from '@/lib/unsaved';
import { CopyButton } from './copy-button';

/** The codes are shown once: copy, download, and an explicit "I saved them" before going on. */
export function RecoveryCodes({
  codes,
  onDone,
  doneLabel,
}: {
  codes: string[];
  onDone: () => void;
  doneLabel: string;
}) {
  const { t } = useTranslation();
  useHoldReload();
  const [saved, setSaved] = useState(false);
  const switchId = useId();
  const text = codes.join('\n');
  const [downloaded, setDownloaded] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const download = () => {
    const blob = new Blob([`${t('auth.ui.codesFileHeader')}\n\n${text}\n`], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'spuntino-codici-recupero.txt';
    a.click();
    URL.revokeObjectURL(url);
    // Same feedback as the copy button: the icon changes for a moment, the words go to screen readers only.
    clearTimeout(timer.current);
    setDownloaded(true);
    timer.current = setTimeout(() => setDownloaded(false), 2500);
  };

  return (
    <div className="space-y-5">
      <p className="text-pretty text-muted-foreground">{t('auth.ui.codesIntro')}</p>
      <ol
        aria-label={t('auth.ui.codesTitle')}
        className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-2xl bg-muted p-4 font-mono text-base tabular-nums sm:text-lg"
      >
        {codes.map((c) => (
          <li key={c} className="text-center select-all">
            {c}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-3">
        <CopyButton text={text} label={t('auth.ui.copyCodes')} />
        <Button type="button" variant="outline" className="h-11" onClick={download}>
          {downloaded ? (
            <Check aria-hidden weight="bold" className="size-5 text-primary" />
          ) : (
            <DownloadSimple aria-hidden className="size-5" />
          )}
          {t('auth.ui.downloadCodes')}
        </Button>
        <span aria-live="polite" className="sr-only">
          {downloaded ? t('auth.ui.downloaded') : ''}
        </span>
      </div>
      <div className="flex items-center justify-between gap-4 rounded-2xl border p-4">
        <Label htmlFor={switchId} className="text-base leading-snug font-normal">
          {t('auth.ui.codesSaved')}
        </Label>
        <Switch id={switchId} checked={saved} onCheckedChange={setSaved} />
      </div>
      <Button type="button" className="h-11 w-full" disabled={!saved} onClick={onDone}>
        {doneLabel}
      </Button>
    </div>
  );
}
