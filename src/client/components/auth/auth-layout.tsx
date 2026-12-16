import type { ComponentType, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LanguageToggle } from '@/components/language-toggle';
import { cn } from '@/lib/utils';

/**
 * Single-column screen for sign-in steps. On phones the form sits high, so the keyboard never hides the button;
 * from 768px (no on-screen keyboard to dodge) it is centred in the viewport, slightly above the middle.
 */
export function AuthLayout({
  title,
  intro,
  wide = false,
  art: Art,
  children,
}: {
  title: string;
  intro?: ReactNode;
  /** Two-column content from 768px (2FA setup: QR beside the steps). */
  wide?: boolean;
  /** Decorative scene above the title (illustrations.tsx). Hidden on short screens, where the form needs the room. */
  art?: ComponentType<{ className?: string }>;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="min-h-dvh bg-background px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] md:grid md:place-items-center md:py-10">
      <div className={cn('mx-auto flex w-full max-w-md flex-col gap-6 md:-mt-[6vh]', wide && 'md:max-w-3xl')}>
        <header className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-2">
            <img src="/brand/spuntino-symbol.svg" alt="" width={36} height={36} className="size-9" />
            <span className="font-heading text-2xl font-semibold">{t('app.name')}</span>
          </span>
          <LanguageToggle compact />
        </header>
        <main className="rounded-3xl border bg-card p-6 shadow-sm sm:p-8">
          {Art ? (
            <Art className="mx-auto -mt-2 mb-2 aspect-2/1 w-40 sm:w-48 [@media(max-height:640px)]:hidden" />
          ) : null}
          <h1 className="text-center font-heading text-2xl font-semibold text-balance sm:text-3xl">{title}</h1>
          {intro ? <div className="mt-2 text-center text-pretty text-muted-foreground">{intro}</div> : null}
          <div className="mt-6">{children}</div>
        </main>
      </div>
    </div>
  );
}
