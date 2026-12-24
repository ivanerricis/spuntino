import { useRef, type KeyboardEvent } from 'react';

/**
 * Radix's radio group "clicks" the item the arrows move to. Items whose click opens a picker must tell that
 * click apart from a real one: spread `props` on the group and read `held.current` in the click handler.
 */
export function useArrowHeld() {
  const held = useRef(false);
  return {
    held,
    props: {
      onKeyDownCapture: (e: KeyboardEvent) => {
        // Any other key resets it: a release lost with the window's focus must not stick.
        held.current = e.key.startsWith('Arrow');
      },
      onKeyUpCapture: (e: KeyboardEvent) => {
        if (e.key.startsWith('Arrow')) held.current = false;
      },
      onPointerDownCapture: () => {
        held.current = false;
      },
    },
  };
}
