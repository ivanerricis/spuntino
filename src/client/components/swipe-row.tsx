import type { Icon } from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import { useSwipe } from '@/lib/use-swipe';
import { cn } from '@/lib/utils';

export interface SwipeAction {
  label: string;
  icon: Icon;
  tone: 'primary' | 'destructive';
  run: () => void;
}

const TONES = {
  primary: 'bg-primary-fill text-primary-foreground',
  destructive: 'bg-destructive-fill text-white',
} as const;

/**
 * A list row that can be swiped on touch screens: towards the right for `right`, towards the left for `left`.
 * The coloured band under the row names the action; it only exists while the row is moving, so the row looks
 * the same as any other at rest. Each action must also be reachable with a button.
 */
export function SwipeRow({
  left,
  right,
  className,
  children,
}: {
  left?: SwipeAction | undefined;
  right?: SwipeAction | undefined;
  /** Classes of the visible row (border, background, padding). */
  className: string;
  children: ReactNode;
}) {
  const swipe = useSwipe({ onLeft: left?.run, onRight: right?.run });
  const shown = swipe.offset > 0 ? right : swipe.offset < 0 ? left : undefined;
  const ShownIcon = shown?.icon;
  return (
    <li className="relative">
      {shown && ShownIcon ? (
        <div
          aria-hidden
          className={cn(
            'absolute inset-0 flex items-center gap-2 rounded-2xl px-5 font-semibold',
            TONES[shown.tone],
            swipe.offset > 0 ? 'justify-start' : 'justify-end',
          )}
        >
          <ShownIcon
            weight={swipe.armed ? 'fill' : 'bold'}
            className={cn('size-6 motion-safe:transition-transform', swipe.armed && 'scale-125')}
          />
          {shown.label}
        </div>
      ) : null}
      <div
        {...swipe.handlers}
        style={swipe.style}
        className={cn('relative', className, !swipe.dragging && 'motion-safe:transition-transform')}
      >
        {children}
      </div>
    </li>
  );
}
