import { useEffect, useState } from 'react';

/** Seconds left before an action (e.g. "send the link again") is allowed once more. */
export function useCooldown(seconds: number, startNow = false) {
  const [left, setLeft] = useState(startNow ? seconds : 0);
  useEffect(() => {
    if (left <= 0) return;
    const id = setTimeout(() => setLeft((l) => l - 1), 1000);
    return () => clearTimeout(id);
  }, [left]);
  return { left, start: () => setLeft(seconds) };
}

export const RESEND_COOLDOWN_SECONDS = 60;
