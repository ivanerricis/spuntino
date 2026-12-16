import { DeviceMobile, Export, PlusSquare } from '@phosphor-icons/react';
import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { isIos, isStandalone, promptInstall, usePwa } from '@/lib/pwa';

/**
 * "Installa l'app" in Settings: the browser's own prompt where there is one (Chromium on Android and desktop),
 * the Share → Add to Home Screen steps on iPhone and iPad, nothing elsewhere or once installed.
 */
export function InstallCard() {
  const { t } = useTranslation();
  const { installable, installed } = usePwa();
  const [pending, setPending] = useState(false);
  if (installed || isStandalone()) return null;
  const ios = !installable && isIos();
  if (!installable && !ios) return null;

  return (
    <Card className="gap-3 px-5 py-4" data-testid="install-card">
      <h2 className="flex items-center gap-2 font-semibold">
        <DeviceMobile aria-hidden weight="duotone" className="size-5 text-primary" />
        {t('pwa.installTitle')}
      </h2>
      {ios ? (
        <ol className="list-decimal space-y-1 ps-5 text-sm text-muted-foreground">
          <li>
            <Trans
              i18nKey="pwa.iosStep1"
              components={{ icon: <Export aria-hidden weight="bold" className="inline size-4 align-text-bottom" /> }}
            />
          </li>
          <li>
            <Trans
              i18nKey="pwa.iosStep2"
              components={{
                icon: <PlusSquare aria-hidden weight="bold" className="inline size-4 align-text-bottom" />,
              }}
            />
          </li>
        </ol>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{t('pwa.installText')}</p>
          <Button
            className="h-11 w-full sm:w-auto"
            disabled={pending}
            onClick={() => {
              setPending(true);
              void promptInstall()
                .then((accepted) => {
                  if (accepted) toast.success(t('pwa.installed'));
                })
                .finally(() => setPending(false));
            }}
          >
            {t('pwa.install')}
          </Button>
        </>
      )}
    </Card>
  );
}
