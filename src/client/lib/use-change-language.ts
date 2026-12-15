import { useQueryClient } from '@tanstack/react-query';
import type { AccountLocale, Me } from '@shared/auth';
import { useTranslation } from 'react-i18next';
import { ME_KEY, authApi } from './auth';

/**
 * Italiano / English. Signed in, the choice is also saved on the account (every device);
 * signed out (login screen) it stays on this device.
 */
export function useChangeLanguage() {
  const { i18n } = useTranslation();
  const qc = useQueryClient();
  return async (locale: AccountLocale) => {
    await i18n.changeLanguage(locale);
    const me = qc.getQueryData<Me | null>(ME_KEY);
    if (me) {
      qc.setQueryData<Me>(ME_KEY, { ...me, locale });
      await authApi.setLocale(locale).catch(() => undefined); // the local choice already applies
    }
  };
}
