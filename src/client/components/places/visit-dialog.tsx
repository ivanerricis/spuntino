import { CheckCircle } from '@phosphor-icons/react';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { visitedOnSchema } from '@shared/places';
import { FormField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { errorText } from '@/lib/auth';
import { useSetStatus } from '@/lib/places';
import { StarRatingInput } from './star-rating';

export function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** "Com'è andata?": the quick spunta asks only the rating (required) and the day of the visit. */
export function VisitDialog({
  place,
  open,
  onOpenChange,
  onDone,
}: {
  place: { id: string; name: string };
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone?: () => void;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const [rating, setRating] = useState<number | null>(null);
  const [day, setDay] = useState(todayIso);
  const [errors, setErrors] = useState<{ rating?: string | undefined; day?: string | undefined }>({});
  const mutation = useSetStatus();

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const next: typeof errors = {};
    if (rating === null) next.rating = t('places.errors.rating_required');
    const parsedDay = day ? visitedOnSchema.safeParse(day) : null;
    if (parsedDay && !parsedDay.success) next.day = t(parsedDay.error.issues[0]!.message);
    setErrors(next);
    if (next.rating) {
      document.getElementById(`${uid}-rating`)?.focus();
      return;
    }
    if (next.day) return;
    mutation.mutate(
      { id: place.id, body: { status: 'visited', rating: rating!, visitedOn: day || null } },
      {
        onSuccess: () => {
          toast.success(t('places.visit.done', { name: place.name }), {
            icon: <CheckCircle aria-hidden weight="fill" className="spunta-pop size-5 text-primary" />,
          });
          onOpenChange(false);
          setRating(null);
          onDone?.();
        },
        onError: (err) => toast.error(errorText(t, err)),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('places.visit.title')}</DialogTitle>
          <DialogDescription>{t('places.visit.description', { name: place.name })}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-2" noValidate>
          <FormField id={`${uid}-rating`} label={t('places.fields.rating')} error={errors.rating} required>
            {({ id, describedBy, invalid, required }) => (
              <StarRatingInput
                id={id}
                value={rating}
                onChange={(v) => {
                  setRating(v);
                  setErrors((e) => ({ ...e, rating: undefined }));
                }}
                required={required}
                invalid={invalid}
                describedBy={describedBy}
              />
            )}
          </FormField>
          <FormField id={`${uid}-day`} label={t('places.fields.visitedOn')} error={errors.day}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                type="date"
                className="h-11 w-auto"
                max={todayIso()}
                value={day}
                onChange={(e) => setDay(e.target.value)}
                aria-invalid={invalid}
                aria-describedby={describedBy}
              />
            )}
          </FormField>
          <DialogFooter className="gap-2">
            <Button type="button" variant="ghost" className="h-11" onClick={() => onOpenChange(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" className="h-11" disabled={mutation.isPending}>
              <CheckCircle aria-hidden weight="bold" className="size-5" />
              {t('places.visit.confirm')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
