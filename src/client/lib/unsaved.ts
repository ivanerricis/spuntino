import { useEffect } from 'react';

/**
 * Whether reloading the page now could lose something: a form that asks before leaving (LeaveGuard), an open
 * dialog, a screen that says so (useHoldReload), or a field changed by hand and still on the page. When in doubt it says yes.
 */
const touched = new Set<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>();
let holds = 0;

/** For what a reload would lose and is not in a field: codes shown once, a file already read. */
export function useHoldReload(active = true): void {
  useEffect(() => {
    if (!active) return;
    holds += 1;
    return () => {
      holds -= 1;
    };
  }, [active]);
}

/** Started before React renders. */
export function watchTyping(doc: Document = document): void {
  doc.addEventListener(
    'input',
    ({ target }) => {
      const field =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement
          ? target
          : null;
      // A search can be typed again, and is in the address anyway.
      if (field && field.type !== 'search') touched.add(field);
    },
    true,
  );
}

export function hasUnsaved(): boolean {
  for (const field of touched) if (!field.isConnected) touched.delete(field);
  return (
    holds > 0 ||
    [...touched].some((field) => field.value !== '') ||
    document.querySelector('[role="dialog"], [role="alertdialog"]') !== null ||
    // The guards of the forms answer as they do when the tab is closed.
    !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
  );
}
