import { useRef, type CSSProperties, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';

type Vars = CSSProperties & Record<`--${string}`, string | number>;

/**
 * Read-only stars: a native <meter> with the score in aria-valuetext and as fallback text
 * (modern-web-guidance "rating"). `size` is the star size in rem.
 */
export function StarRating({ value, size = 1.25, className }: { value: number; size?: number; className?: string }) {
  const { t } = useTranslation();
  const text = t('places.rating.value', { value, max: 5 });
  return (
    <meter
      className={cn('rating', className)}
      min={0}
      max={5}
      value={value}
      aria-label={t('places.rating.label')}
      aria-valuetext={text}
      style={{ '--control-value': value, '--star-size': `${size}rem` } as Vars}
    >
      {text}
    </meter>
  );
}

/**
 * Rating input: a native range (1-5, step 1) drawn as stars. Keyboard, touch and screen readers work
 * natively. `value` null = not rated yet: no star is filled and aria-valuetext says so.
 * A click on the already-selected value fires no `input` event, so clicks also commit.
 */
export function StarRatingInput({
  id,
  value,
  onChange,
  invalid,
  describedBy,
}: {
  id: string;
  value: number | null;
  onChange: (value: number) => void;
  invalid?: boolean | undefined;
  describedBy?: string | undefined;
  /** Accepted for symmetry with other controls; a slider always has a value, so aria-required does not apply. */
  required?: boolean | undefined;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLInputElement>(null);
  const clearPreview = () => ref.current?.style.removeProperty('--pointer-x');
  const onPointerMove = (event: PointerEvent<HTMLInputElement>) => {
    const el = event.currentTarget;
    if (event.pointerType === 'touch' || el.disabled) return;
    const { left, width } = el.getBoundingClientRect();
    el.style.setProperty('--pointer-x', String(Math.min(1, Math.max(0, (event.clientX - left) / width))));
  };
  return (
    <input
      ref={ref}
      id={id}
      type="range"
      className="rating"
      min={1}
      max={5}
      step={1}
      value={value ?? 1}
      aria-valuetext={value === null ? t('places.rating.none') : t('places.rating.value', { value, max: 5 })}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      style={{ '--control-value': value ?? 0 } as Vars}
      onChange={(e) => {
        clearPreview();
        onChange(Number(e.currentTarget.value));
      }}
      onClick={(e) => onChange(Number(e.currentTarget.value))}
      onPointerMove={onPointerMove}
      onPointerLeave={clearPreview}
      onPointerCancel={clearPreview}
      onBlur={clearPreview}
    />
  );
}
