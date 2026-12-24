import { useTranslation } from 'react-i18next';
import { REVIEW_MAX } from '@shared/visits';
import { FormField } from '@/components/form-field';
import { SpentFields } from '@/components/places/spent-fields';
import { StarRatingInput } from '@/components/places/star-rating';
import { todayIso } from '@/components/places/visit-date';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import type { Draft, SetDraft } from '@/lib/place-draft';

/** The first visit of a new place that is already visited: rating, date, review and amount spent. */
export function FirstVisitFields({
  uid,
  draft,
  set,
  err,
  fid,
}: {
  /** The form's id prefix, the same one `fid` uses. */
  uid: string;
  draft: Draft;
  set: SetDraft;
  err: (key: string) => string | null;
  fid: (key: string) => string;
}) {
  const { t } = useTranslation();
  return (
    <>
      <div className="grid grid-cols-1 gap-x-6 sm:grid-cols-[auto_minmax(0,1fr)]">
        <FormField id={fid('rating')} label={t('places.fields.rating')} error={err('rating')} required>
          {({ id, describedBy, invalid, required }) => (
            <StarRatingInput
              id={id}
              value={draft.rating}
              onChange={(v) => set('rating', v)}
              required={required}
              invalid={invalid}
              describedBy={describedBy}
            />
          )}
        </FormField>
        <FormField id={fid('visitedOn')} label={t('places.fields.visitedOn')} error={err('visitedOn')}>
          {({ id, describedBy, invalid }) => (
            <div className="flex gap-2">
              <Input
                id={id}
                type="date"
                className="h-11 w-auto text-base"
                max={todayIso()}
                value={draft.visitedOn}
                onChange={(e) => set('visitedOn', e.target.value)}
                aria-invalid={invalid}
                aria-describedby={describedBy}
              />
              {draft.visitedOn ? null : (
                <Button type="button" variant="outline" className="h-11" onClick={() => set('visitedOn', todayIso())}>
                  {t('places.form.today')}
                </Button>
              )}
            </div>
          )}
        </FormField>
      </div>
      <FormField
        id={fid('review')}
        label={t('places.fields.review')}
        hint={t('places.form.reviewHint')}
        error={err('review')}
      >
        {({ id, describedBy, invalid }) => (
          <>
            <Textarea
              id={id}
              rows={3}
              maxLength={REVIEW_MAX}
              className="field-sizing-content min-h-24 text-base"
              value={draft.review}
              onChange={(e) => set('review', e.target.value)}
              aria-invalid={invalid}
              aria-describedby={[describedBy, `${id}-count`].filter(Boolean).join(' ')}
            />
            <p id={`${id}-count`} className="text-right text-xs text-muted-foreground">
              {t('places.form.charCount', { count: draft.review.length, max: REVIEW_MAX })}
            </p>
          </>
        )}
      </FormField>
      <SpentFields
        idPrefix={uid}
        spent={draft.spent}
        onSpent={(v) => set('spent', v)}
        currency={draft.currency}
        onCurrency={(v) => set('currency', v)}
        spentError={err('spent')}
        currencyError={err('currency')}
      />
    </>
  );
}
