import { useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react';

/** How far (px) a row must travel before letting go triggers the action; shorter on narrow rows. */
const MAX_THRESHOLD = 96;
/** Movement that decides between a horizontal swipe and a vertical scroll. */
const SLOP = 10;

/**
 * Horizontal swipe on a list row, for touch screens only (a mouse drag still selects text and clicks links).
 * The row follows the finger; past the threshold, letting go runs the action. Vertical scrolling is left to the
 * browser (`touch-action: pan-y`), and a swipe never turns into a click on the link underneath.
 * Every swiped action must also exist as a button (WCAG 2.5.1): the gesture is only a shortcut.
 */
export function useSwipe({
  onLeft,
  onRight,
}: {
  onLeft?: (() => void) | undefined;
  onRight?: (() => void) | undefined;
}) {
  const [offset, setOffset] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [armedState, setArmedState] = useState(false);
  const start = useRef<{ x: number; y: number; width: number } | null>(null);
  const mode = useRef<'idle' | 'pending' | 'swipe' | 'scroll'>('idle');
  const swallowClick = useRef(false);
  const offsetRef = useRef(0);
  const armed = useRef(false);

  const threshold = () => Math.min(MAX_THRESHOLD, (start.current?.width ?? 300) * 0.3);
  const reset = () => {
    mode.current = 'idle';
    start.current = null;
    offsetRef.current = 0;
    armed.current = false;
    setArmedState(false);
    setDragging(false);
    setOffset(0);
  };

  const handlers = {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (e.pointerType !== 'touch' || (!onLeft && !onRight)) return;
      start.current = { x: e.clientX, y: e.clientY, width: e.currentTarget.offsetWidth };
      mode.current = 'pending';
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      if (!start.current || mode.current === 'idle' || mode.current === 'scroll') return;
      const dx = e.clientX - start.current.x;
      const dy = e.clientY - start.current.y;
      if (mode.current === 'pending') {
        if (Math.abs(dy) > SLOP && Math.abs(dy) >= Math.abs(dx)) {
          mode.current = 'scroll';
          return;
        }
        if (Math.abs(dx) < SLOP) return;
        mode.current = 'swipe';
        setDragging(true);
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }
      // Only towards a side that has an action; past the threshold the row slows down (rubber band).
      let x = dx > 0 ? (onRight ? dx : 0) : onLeft ? dx : 0;
      const limit = threshold();
      if (Math.abs(x) > limit) x = Math.sign(x) * (limit + (Math.abs(x) - limit) * 0.35);
      const past = Math.abs(x) >= limit;
      if (past !== armed.current) {
        armed.current = past;
        setArmedState(past);
        if (past) navigator.vibrate?.(8);
      }
      offsetRef.current = x;
      setOffset(x);
    },
    onPointerUp() {
      if (mode.current === 'swipe') {
        // Browsers may or may not send a click after a touch drag: ignore one only for a moment.
        swallowClick.current = true;
        window.setTimeout(() => (swallowClick.current = false), 400);
        const fire = armed.current ? (offsetRef.current > 0 ? onRight : onLeft) : undefined;
        reset();
        fire?.();
        return;
      }
      reset();
    },
    onPointerCancel: reset,
    /** A swipe ends with a "click" on whatever is under the finger: drop it. */
    onClickCapture(e: MouseEvent<HTMLElement>) {
      // React events also bubble out of portals (a dialog opened by the swipe): only clicks on the row itself.
      if (!swallowClick.current || !e.currentTarget.contains(e.target as Node)) return;
      swallowClick.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  };

  const style: CSSProperties = {
    transform: offset ? `translateX(${offset}px)` : undefined,
    touchAction: 'pan-y',
  };
  return { offset, dragging, armed: armedState, handlers, style };
}
