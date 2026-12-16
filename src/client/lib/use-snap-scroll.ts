import { useCallback, useRef, useState, type UIEvent } from 'react';

function reducedMotion(): boolean {
  return matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'reduce';
}

/**
 * A row of full-width slides that scrolls horizontally with snap points: swiping is the browser's own scroll,
 * `go` moves to a slide for buttons and keys, and `index` follows whichever slide is showing.
 *
 * The element is taken with a callback ref, not a ref read in an effect: inside a Radix portal the list only
 * exists after a second render, and an effect would run once while it is still missing.
 */
export function useSnapScroll(count: number, start = 0) {
  const el = useRef<HTMLElement | null>(null);
  const first = useRef(start);
  const [index, setIndex] = useState(start);

  const ref = useCallback((node: HTMLElement | null) => {
    el.current = node;
    if (node) node.scrollLeft = first.current * node.clientWidth;
  }, []);

  const go = useCallback(
    (to: number, instant = false) => {
      const next = Math.max(0, Math.min(count - 1, to));
      setIndex(next);
      const node = el.current;
      node?.scrollTo?.({ left: next * node.clientWidth, behavior: instant || reducedMotion() ? 'auto' : 'smooth' });
    },
    [count],
  );

  const onScroll = useCallback((e: UIEvent<HTMLElement>) => {
    const node = e.currentTarget;
    if (node.clientWidth > 0) setIndex(Math.round(node.scrollLeft / node.clientWidth));
  }, []);

  return { ref, index, go, onScroll };
}
