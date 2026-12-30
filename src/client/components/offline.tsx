import { WifiSlash } from '@phosphor-icons/react';
import { Slot } from 'radix-ui';
import { useEffect, useRef, useState, type ReactElement, type ReactNode, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { OfflineArt } from '@/components/illustrations';
import { TextBackLink } from '@/components/back-link';
import { useCopyTime, useOffline, useReadOnly } from '@/lib/offline';

const TOAST_ID = 'offline';
/** Shorter gaps (a lift, a change of network) are not worth a message. */
const BLIP_MS = 1500;

/**
 * Around a button or link that needs the server: while the app shows the copy on the device it stays where it is,
 * dimmed, and a tap says why. Still reachable with the keyboard, so that it can say it to everybody. `internet`: it goes to another site, so it works when only the server is down.
 */
export function NeedsServer({ children, internet = false }: { children: ReactElement; internet?: boolean }) {
  const { t } = useTranslation();
  const { readOnly, serverDown } = useOffline();
  if (!readOnly || (internet && serverDown)) return children;
  const explain = (e: SyntheticEvent) => {
    e.preventDefault();
    e.stopPropagation();
    toast(t(serverDown ? 'offline.serverDownTitle' : 'offline.needsServer'), {
      id: 'needs-server',
      icon: <WifiSlash aria-hidden weight="duotone" className="size-5" />,
    });
  };
  return (
    <Slot.Root aria-disabled onClickCapture={explain} className="opacity-45">
      {children}
    </Slot.Root>
  );
}

/**
 * Around a page that is not in the copy. Only when it is opened without a connection: one already open stays, with
 * what was being typed.
 */
export function OnlinePage({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const readOnly = useReadOnly();
  const [opened, setOpened] = useState(!readOnly);
  if (!opened && !readOnly) setOpened(true);
  if (opened) return children;
  return <NeedsConnection back={<TextBackLink to="/">{t('places.detail.backToList')}</TextBackLink>} />;
}

/** In place of what only the server has. */
export function NeedsConnection({ back }: { back: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div>
      {back}
      <div className="mx-auto flex max-w-sm flex-col items-center gap-2 pt-6 text-center">
        <OfflineArt className="aspect-4/3 w-48" />
        <h1 className="font-heading text-xl font-semibold">{t('offline.pageTitle')}</h1>
        <p className="text-muted-foreground">{t('offline.pageText')}</p>
      </div>
    </div>
  );
}

/** For the page's status region, as long as there is no connection. */
export function OfflineNotice() {
  const { t } = useTranslation();
  const { offline, readOnly, copiedAt, serverDown } = useOffline();
  const copyTime = useCopyTime();
  if (!offline) return null;
  return (
    <span className="flex w-full items-center gap-3 rounded-2xl bg-secondary px-4 py-2.5 text-secondary-foreground">
      <WifiSlash aria-hidden weight="duotone" className="size-6 shrink-0 text-primary" />
      <span className="min-w-0">
        <span className="block font-semibold">
          {t(serverDown ? 'offline.serverDown' : readOnly ? 'offline.readOnly' : 'pwa.offlineTitle')}
        </span>
        <span className="block">
          {readOnly && copiedAt ? t('offline.copiedAt', { when: copyTime(copiedAt) }) : t('pwa.offline')}
        </span>
      </span>
    </span>
  );
}

/** A message the moment the connection goes, and another when it is back: the notice alone may be off the screen. */
export function OfflineToasts() {
  const { t } = useTranslation();
  const { offline, readOnly, serverDown } = useOffline();
  const said = useRef(false);
  useEffect(() => {
    if (offline === said.current) return;
    const timer = setTimeout(
      () => {
        said.current = offline;
        if (offline) {
          toast.warning(t(serverDown ? 'offline.serverDownTitle' : 'pwa.offlineTitle'), {
            id: TOAST_ID,
            description: t(readOnly ? 'offline.goneReadOnly' : 'offline.gone'),
            duration: 6000,
          });
        } else {
          toast.dismiss(TOAST_ID);
          toast.success(t('offline.back'), { duration: 3000 });
        }
      },
      offline ? BLIP_MS : 0,
    );
    return () => clearTimeout(timer);
  }, [offline, readOnly, serverDown, t]);
  return null;
}
