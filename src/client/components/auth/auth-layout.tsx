import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LanguageToggle } from '@/components/language-toggle';

/** Centred, single-column screen for sign-in steps: the form sits high, so the keyboard never hides the button. */
export function AuthLayout({ title, intro, children }: { title: string; intro?: ReactNode; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="min-h-dvh bg-background px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <div className="mx-auto flex w-full max-w-md flex-col gap-6">
        <header className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-2">
            <img src="/brand/spuntino-symbol.svg" alt="" width={36} height={36} className="size-9" />
            <span className="font-heading text-2xl font-semibold">{t('app.name')}</span>
          </span>
          <LanguageToggle compact />
        </header>
        <main className="rounded-3xl border bg-card p-6 shadow-sm sm:p-8">
          <h1 className="font-heading text-2xl font-semibold text-balance sm:text-3xl">{title}</h1>
          {intro ? <div className="mt-2 text-pretty text-muted-foreground">{intro}</div> : null}
          <div className="mt-6">{children}</div>
        </main>
      </div>
    </div>
  );
}
