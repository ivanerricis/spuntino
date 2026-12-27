import { GearSix } from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink } from 'react-router';
import { useAchievementCheck } from '@/lib/achievements';
import { usePreferencesSync } from '@/lib/preferences-sync';
import { useMe } from '@/lib/auth';
import { useCopySync, useOffline } from '@/lib/offline';
import { useRatingImageSync } from '@/lib/use-rating-image-sync';
import { cn } from '@/lib/utils';
import { EmailBanner } from './email-banner';
import { MainNav } from './main-nav';
import { OfflineNotice, OfflineToasts } from './offline';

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
 * - below 1024px: content, with Settings at the top right, and a bottom navigation floating over the page (above the safe-area inset);
 * - from 1024px: sidebar with brand, navigation and the account area at the bottom, content on the right.
 * The language is chosen in Settings.
 * The status region reserves its height from 1024px; on phones it takes space only while it shows a
 * message (offline, backup failed), so the page starts high up. It is always present for screen readers.
 */
export function AppShell({ children, status }: { children: ReactNode; status?: ReactNode }) {
  const { t } = useTranslation();
  const { offline } = useOffline();
  useCopySync(useMe().data);
  usePreferencesSync();
  useRatingImageSync();
  useAchievementCheck();
  const message = status ?? (offline ? <OfflineNotice /> : null);
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[16rem_1fr]">
      {/* First stop for keyboard users (WCAG 2.4.1): straight to the page content, past the navigation. */}
      <a
        href="#main"
        className="fixed top-2 left-2 z-50 -translate-y-24 rounded-lg bg-primary-fill px-4 py-3 font-semibold text-primary-foreground outline-none focus-visible:translate-y-0 focus-visible:ring-3 focus-visible:ring-ring/60 motion-safe:transition-transform"
      >
        {t('nav.skipToContent')}
      </a>
      <aside className="sticky top-0 hidden h-dvh flex-col gap-6 border-r px-4 py-5 lg:flex">
        <Brand />
        <MainNav variant="side" />
      </aside>

      <div className="flex min-h-dvh flex-col pt-[env(safe-area-inset-top)] lg:pt-0">
        <div
          role="status"
          aria-live="polite"
          aria-label={t('status.region')}
          data-testid="status-region"
          className={cn('mx-4 flex items-center text-sm sm:mx-6 lg:mx-10', message ? 'min-h-10 py-2' : 'h-4 lg:h-10')}
        >
          {message}
        </div>
        <OfflineToasts />
        <main
          id="main"
          tabIndex={-1}
          className="flex-1 px-4 pb-[calc(6.5rem+env(safe-area-inset-bottom))] outline-none sm:px-6 lg:px-10 lg:pb-10"
        >
          <div className="mx-auto w-full max-w-3xl">
            <EmailBanner />
            <div className="relative flow-root">
              {/* Settings is not in the bottom bar: on phones it sits next to the title of every page, which leaves it
                  room (on desktop it is in the sidebar, next to Profile). */}
              <NavLink
                to="/impostazioni"
                aria-label={t('nav.settings')}
                className={({ isActive }) =>
                  cn(
                    'absolute -top-1 -right-2 z-10 grid size-11 place-items-center rounded-full outline-none hover:bg-accent/60 focus-visible:ring-3 focus-visible:ring-ring/60 lg:hidden',
                    isActive ? 'bg-accent text-primary' : 'text-foreground',
                  )
                }
              >
                {({ isActive }) => <GearSix aria-hidden weight={isActive ? 'fill' : 'duotone'} className="size-6" />}
              </NavLink>
              {children}
            </div>
          </div>
        </main>
      </div>

      <div
        data-bottom-nav
        className="pointer-events-none fixed inset-x-0 bottom-0 z-40 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:hidden"
      >
        <div className="nav-glass pointer-events-auto mx-auto max-w-md rounded-full border border-foreground/5 p-1.5 shadow-[0_6px_24px_rgb(0_0_0/0.16)] dark:shadow-[0_6px_24px_rgb(0_0_0/0.5)]">
          <MainNav variant="bottom" />
        </div>
      </div>
    </div>
  );
}
