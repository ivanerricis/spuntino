import { useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { RATING_MAX, RATING_MIN } from '@shared/visits';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';

type Vars = CSSProperties & Record<`--${string}`, string | number>;

/** "3,5 stelle" / "3.5 stars": the words a screen reader says for a rating. */
export function useRatingText() {
  const { t } = useTranslation();
  const format = useFormat();
  return (value: number) => t('places.rating.value', { count: value, value: format.rating(value) });
}

/**
 * Read-only stars, half stars included (the shape is clipped at the value): a native <meter> with the score in
 * aria-valuetext and as fallback text (modern-web-guidance "rating"). `size` is the star size in rem.
 */
export function StarRating({ value, size = 1.25, className }: { value: number; size?: number; className?: string }) {
  const { t } = useTranslation();
  const text = useRatingText()(value);
  return (
    <meter
      className={cn('rating', className)}
      min={0}
      max={RATING_MAX}
      value={value}
      aria-label={t('places.rating.label')}
      aria-valuetext={text}
      style={{ '--control-value': value, '--star-size': `${size}rem` } as Vars}
    >
      {text}
    </meter>
  );
}

const clampHalves = (halves: number) => Math.min(RATING_MAX * 2, Math.max(RATING_MIN * 2, halves));

/**
 * Rating input with half stars: a slider (role="slider", min 0.5, max 5, step 0.5) drawn as stars.
 * A tap on the left half of a star gives x.5, on the right half the whole star; dragging along the stars
 * changes it too. With the keyboard: arrows ±0.5, PageUp/PageDown ±1, Home 0.5, End 5.
 * `value` null = not rated yet: no star is filled and aria-valuetext says so.
 */
export function StarRatingInput({
  id,
  value,
  onChange,
  invalid,
  describedBy,
  required,
}: {
  id: string;
  value: number | null;
  onChange: (value: number) => void;
  invalid?: boolean | undefined;
  describedBy?: string | undefined;
  required?: boolean | undefined;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const text = useRatingText();
  const ref = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  // The value under a mouse pointer that is only hovering: a preview, not a choice.
  const [hover, setHover] = useState<number | null>(null);

  const valueAt = (clientX: number): number => {
    const { left, width } = ref.current!.getBoundingClientRect();
    const fraction = width > 0 ? (clientX - left) / width : 0;
    return clampHalves(Math.ceil(fraction * RATING_MAX * 2)) / 2;
  };
  const commit = (next: number) => {
    if (next !== value) onChange(next);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    dragging.current = true;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setHover(null);
    commit(valueAt(event.clientX));
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (dragging.current) commit(valueAt(event.clientX));
    else if (event.pointerType === 'mouse') setHover(valueAt(event.clientX));
  };
  const stop = () => {
    dragging.current = false;
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = value ?? 0;
    const steps: Record<string, number> = {
      ArrowRight: 0.5,
      ArrowUp: 0.5,
      ArrowLeft: -0.5,
      ArrowDown: -0.5,
      PageUp: 1,
      PageDown: -1,
    };
    let next: number | undefined;
    if (event.key === 'Home') next = RATING_MIN;
    else if (event.key === 'End') next = RATING_MAX;
    else if (event.key in steps) next = clampHalves((current + steps[event.key]!) * 2) / 2;
    if (next === undefined) return;
    event.preventDefault();
    commit(next);
  };

  const shown = hover ?? value ?? 0;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <div
        ref={ref}
        id={id}
        role="slider"
        tabIndex={0}
        className="rating-input"
        aria-labelledby={`${id}-label`}
        aria-valuemin={RATING_MIN}
        aria-valuemax={RATING_MAX}
        aria-valuenow={value ?? RATING_MIN}
        aria-valuetext={value === null ? t('places.rating.none') : text(value)}
        aria-required={required || undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={stop}
        onPointerCancel={stop}
        onPointerLeave={() => setHover(null)}
        onBlur={() => setHover(null)}
      >
        <span aria-hidden className="rating" style={{ '--control-value': shown } as Vars} />
      </div>
      {/* The number is visible too: the shape alone would be colour-only meaning. */}
      <span aria-hidden className="min-w-12 text-lg font-semibold tabular-nums">
        {value === null ? '' : `${format.rating(value)} / ${RATING_MAX}`}
      </span>
    </div>
  );
}
