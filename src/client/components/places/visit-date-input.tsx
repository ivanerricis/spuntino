import { CalendarBlank } from '@phosphor-icons/react';
import { useTranslation } from 'react-i18next';
import { todayIso } from '@/components/places/visit-date';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

/**
 * The day of a visit, with the browser's own picker. On phones an empty date field shows nothing at all (Android
 * only an arrow): there it gets an icon and says what to do. With a mouse the browser's field stays as it is,
 * because its parts can be typed.
 */
export function VisitDateInput({
  value,
  onChange,
  ...props
}: {
  id: string;
  value: string;
  onChange: (day: string) => void;
  'aria-invalid'?: boolean | undefined;
  'aria-describedby'?: string | undefined;
}) {
  const { t } = useTranslation();
  return (
    <div className="relative w-fit">
      <Input
        type="date"
        max={todayIso()}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn(
          'h-11 w-auto text-base pointer-coarse:w-52 pointer-coarse:appearance-none pointer-coarse:pl-11 pointer-coarse:[&::-webkit-calendar-picker-indicator]:opacity-0 pointer-coarse:[&::-webkit-date-and-time-value]:text-left',
          // Browsers that write "gg/mm/aaaa" there would show it under the words.
          !value && 'pointer-coarse:text-transparent',
        )}
        {...props}
      />
      <span
        aria-hidden
        className="pointer-events-none absolute inset-y-0 left-3 hidden items-center gap-2.5 pointer-coarse:flex"
      >
        <CalendarBlank weight="duotone" className="size-5 text-muted-foreground" />
        {value ? null : <span className="text-base text-muted-foreground">{t('places.form.pickDate')}</span>}
      </span>
    </div>
  );
}
