import { useState } from 'react';

/**
 * For a dialog with no Radix trigger, mounted only while open: the focus goes back to what had it, or to the page
 * or `fallback` (a menu item is, once its menu closes) when that is gone.
 */
export function useReturnFocus(fallback = 'main') {
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  return (event: Event) => {
    event.preventDefault();
    const back = opener?.isConnected && opener !== document.body ? opener : document.getElementById(fallback);
    back?.focus();
  };
}
