import { emailTokenSchema } from '@shared/auth';
import { useEffect, useState } from 'react';

/**
 * The token of an emailed link (…#token=…). Read once, then removed from the address bar and history,
 * so it is not left behind on the device. Null when missing or malformed.
 */
export function useHashToken(): string | null {
  const [token] = useState(() => {
    const parsed = emailTokenSchema.safeParse(new URLSearchParams(window.location.hash.slice(1)).get('token'));
    return parsed.success ? parsed.data : null;
  });
  useEffect(() => {
    const { hash, pathname, search } = window.location;
    if (hash) window.history.replaceState(window.history.state, '', pathname + search);
  }, []);
  return token;
}
