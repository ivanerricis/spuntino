import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LanguageSwitcher } from './language-switcher';

/**
 * Page frame: header, a status region that always reserves its height (persistent errors such as
 * "offline" or "backup failed" go here, never as banners that push content), then the page.
 */
export function AppShell({ children, status }: { children: ReactNode; status?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <a href="/" className="flex items-center gap-2 rounded-lg" aria-label={t('app.name')}>
          <img src="/brand/spuntino-symbol.svg" alt="" width={32} height={32} className="size-8" />
          <span className="font-heading text-xl font-semibold">{t('app.name')}</span>
        </a>
        <LanguageSwitcher />
      </header>
      <div
        role="status"
        aria-live="polite"
        aria-label={t('status.region')}
        data-testid="status-region"
        className="mx-4 flex h-10 items-center text-sm sm:mx-6"
      >
        {status}
      </div>
      <main className="flex-1 px-4 pb-8 sm:px-6">{children}</main>
    </div>
  );
}
