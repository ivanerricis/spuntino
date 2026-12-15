import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { MainNav } from './main-nav';

function Brand() {
  const { t } = useTranslation();
  return (
    <Link
      to="/"
      className="flex items-center gap-2 rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
    >
      <img src="/brand/spuntino-symbol.svg" alt="" width={32} height={32} className="size-8" />
      <span className="font-heading text-xl font-semibold">{t('app.name')}</span>
    </Link>
  );
}

/**
 * Page frame, mobile first:
 * - below 1024px: header, content, fixed bottom navigation (padded by the safe-area inset);
 * - from 1024px: sidebar with brand, navigation and the account area at the bottom, content on the right.
 * The language is chosen in Settings.
 * The status region always reserves its height: persistent messages ("offline", "backup failed")
 * go there, never as banners that push the page down.
 */
export function AppShell({ children, status }: { children: ReactNode; status?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[16rem_1fr]">
      <aside className="sticky top-0 hidden h-dvh flex-col gap-6 border-r px-4 py-5 lg:flex">
        <Brand />
        <MainNav variant="side" />
      </aside>

      <div className="flex min-h-dvh flex-col">
        <header className="flex items-center justify-between gap-4 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-1 sm:px-6 lg:hidden">
          <Brand />
        </header>
        <div
          role="status"
          aria-live="polite"
          aria-label={t('status.region')}
          data-testid="status-region"
          className="mx-4 flex h-10 items-center text-sm sm:mx-6 lg:mx-10"
        >
          {status}
        </div>
        <main className="flex-1 px-4 pb-[calc(5rem+env(safe-area-inset-bottom))] sm:px-6 lg:px-10 lg:pb-10">
          <div className="mx-auto w-full max-w-3xl">{children}</div>
        </main>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 px-[max(0.25rem,env(safe-area-inset-left))] pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] backdrop-blur supports-[backdrop-filter]:bg-background/80 lg:hidden">
        <MainNav variant="bottom" />
      </div>
    </div>
  );
}
