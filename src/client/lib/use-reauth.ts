import { useState } from 'react';
import { ApiRequestError } from './api';

export interface ReauthDialogProps {
  open: boolean;
  onConfirmed: () => void;
  onCancel: () => void;
}

export class ReauthCancelled extends Error {}

/**
 * Sensitive actions answer 403 auth.reauth_required when the last confirmation is older than 10 minutes.
 * `run(action)` tries the action, asks for password (+ code) when needed, then retries it once. Render <ReauthDialog {...dialogProps} />.
 */
export function useReauth() {
  const [pending, setPending] = useState<{ resolve: () => void; reject: (e: unknown) => void } | null>(null);
  const run = async <T>(action: () => Promise<T>): Promise<T> => {
    try {
      return await action();
    } catch (err) {
      if (!(err instanceof ApiRequestError && err.code === 'auth.reauth_required')) throw err;
      await new Promise<void>((resolve, reject) => setPending({ resolve, reject }));
      return action();
    }
  };
  const dialogProps: ReauthDialogProps = {
    open: pending !== null,
    onConfirmed: () => {
      pending?.resolve();
      setPending(null);
    },
    onCancel: () => {
      pending?.reject(new ReauthCancelled());
      setPending(null);
    },
  };
  return { run, dialogProps };
}
