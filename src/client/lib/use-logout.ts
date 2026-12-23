import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ApiRequestError } from './api';
import { authApi, errorText, signedOut } from './auth';

/**
 * "Esci": the app forgets the session only once the server has ended it (or says it is already gone). Otherwise
 * the user would think they are out while the cookie still works.
 */
export function useLogout() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [pending, setPending] = useState(false);
  const logout = async () => {
    setPending(true);
    try {
      await authApi.logout();
    } catch (err) {
      if (!(err instanceof ApiRequestError && err.status === 401)) {
        toast.error(t('auth.ui.logoutFailed'), { description: errorText(t, err) });
        setPending(false);
        return;
      }
    }
    signedOut(qc);
  };
  return { pending, logout: () => void logout() };
}
