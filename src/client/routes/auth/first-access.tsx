import { useQueryClient } from '@tanstack/react-query';
import type { AccountLocale, Me } from '@shared/auth';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AuthLayout } from '@/components/auth/auth-layout';
import { PasswordArt, WelcomeArt } from '@/components/illustrations';
import { ChangePasswordForm } from '@/components/auth/change-password-form';
import { TwoFactorSetup } from '@/components/auth/two-factor-setup';
import { LanguageToggle } from '@/components/language-toggle';
import { useChangeLanguage } from '@/lib/use-change-language';
import { Button } from '@/components/ui/button';
import { ME_KEY } from '@/lib/auth';

/** Step "change_password": on the very first access (no language saved yet) the language comes first. */
export function ChangePasswordStep({ me }: { me: Me }) {
  const [languageDone, setLanguageDone] = useState(me.locale !== null);
  return languageDone ? <NewPassword /> : <ChooseLanguage onDone={() => setLanguageDone(true)} />;
}

function ChooseLanguage({ onDone }: { onDone: () => void }) {
  const { t, i18n } = useTranslation();
  const change = useChangeLanguage();
  return (
    <AuthLayout art={WelcomeArt} title={t('auth.ui.welcomeTitle')} intro={t('auth.ui.welcomeIntro')}>
      <div className="space-y-6">
        <div className="space-y-3">
          <h2 id="first-lang" className="font-semibold">
            {t('auth.ui.chooseLanguage')}
          </h2>
          <LanguageToggle labelledBy="first-lang" />
        </div>
        <Button
          className="h-11 w-full text-base"
          onClick={() => {
            // Saves the language shown now (even if left unchanged) on the account.
            void change((i18n.resolvedLanguage === 'en' ? 'en' : 'it') as AccountLocale).finally(onDone);
          }}
        >
          {t('auth.ui.continue')}
        </Button>
      </div>
    </AuthLayout>
  );
}

function NewPassword() {
  const { t } = useTranslation();
  return (
    <AuthLayout art={PasswordArt} title={t('auth.ui.newPasswordTitle')} intro={t('auth.ui.newPasswordIntro')}>
      <ChangePasswordForm firstAccess />
    </AuthLayout>
  );
}

/** Step "setup_2fa" (admins, or users the admin asked to): QR → code → recovery codes. */
export function SetupTwoFactorStep() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  return (
    <AuthLayout wide title={t('auth.ui.setupTitle')} intro={t('auth.ui.setupIntroRequired')}>
      <TwoFactorSetup onDone={() => void qc.invalidateQueries({ queryKey: ME_KEY })} />
    </AuthLayout>
  );
}
