import { useTranslation } from 'react-i18next';
import type { BackupSettingsDto } from '@shared/backup';
import { FormField } from '@/components/form-field';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useWeekdays } from '@/lib/weekdays';

type Schedule = Pick<BackupSettingsDto, 'frequency' | 'weekday' | 'timeLocal'>;

/**
 * How often, on which day (weekly only) and at what time: the automatic backups and updates ask the same.
 * No wrapper: the caller lays the fields out in its own grid.
 */
export function ScheduleFields({
  idPrefix,
  frequency,
  weekday,
  timeLocal,
  defaultWeekday,
  timeZone,
  err,
  onChange,
}: Schedule & {
  idPrefix: string;
  /** Day shown for a weekly schedule that has none yet (1 = Monday, 7 = Sunday). */
  defaultWeekday: number;
  timeZone: string;
  err: (k: keyof Schedule) => string | null;
  onChange: (patch: Partial<Schedule>) => void;
}) {
  const { t } = useTranslation();
  const weekdays = useWeekdays();
  return (
    <>
      <FormField id={`${idPrefix}-frequency`} label={t('admin.backup.frequency')} error={err('frequency')}>
        {(ids) => (
          <Select value={frequency} onValueChange={(v) => onChange({ frequency: v as Schedule['frequency'] })}>
            <SelectTrigger id={ids.id} aria-describedby={ids.describedBy} className="h-11 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="daily">{t('admin.backup.daily')}</SelectItem>
              <SelectItem value="weekly">{t('admin.backup.weekly')}</SelectItem>
            </SelectContent>
          </Select>
        )}
      </FormField>
      {frequency === 'weekly' ? (
        <FormField id={`${idPrefix}-weekday`} label={t('admin.backup.weekday')} error={err('weekday')}>
          {(ids) => (
            <Select value={String(weekday ?? defaultWeekday)} onValueChange={(v) => onChange({ weekday: Number(v) })}>
              <SelectTrigger id={ids.id} aria-describedby={ids.describedBy} className="h-11 w-full capitalize">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {weekdays.map((d) => (
                  <SelectItem key={d.value} value={String(d.value)} className="capitalize">
                    {d.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </FormField>
      ) : null}
      <FormField
        id={`${idPrefix}-time`}
        label={t('admin.backup.time')}
        hint={t('admin.backup.timeHint', { zone: timeZone })}
        hintBelow
        error={err('timeLocal')}
      >
        {(ids) => (
          <Input
            id={ids.id}
            type="time"
            step={60}
            aria-describedby={ids.describedBy}
            aria-invalid={ids.invalid}
            value={timeLocal}
            onChange={(e) => onChange({ timeLocal: e.target.value })}
            className="h-11"
          />
        )}
      </FormField>
    </>
  );
}
