import { CaretDown, CheckCircle, Receipt, Trash } from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { UPLOAD_ACCEPT, type PlaceStatus } from '@shared/places';
import {
  DEFAULT_CURRENCY,
  REVIEW_MAX,
  VISIT_PHOTOS_MAX,
  visitInput,
  type VisitDto,
  type VisitInput,
} from '@shared/visits';
import { FormField } from '@/components/form-field';
import { issuesToFields } from '@/components/form-issues';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { ApiRequestError } from '@/lib/api';
import { errorText } from '@/lib/auth';
import { amountForInput, parseAmount } from '@/lib/format';
import {
  invalidatePlaces,
  placesApi,
  uploadAll,
  uploadReason,
  useAddVisit,
  useUpdateVisit,
  versioned,
} from '@/lib/places';
import { cn } from '@/lib/utils';
import { checkImageFile } from './photo-files';
import { PhotoManager, QueuedPhotoGrid } from './photo-manager';
import { SpentFields } from './spent-fields';
import { StarRatingInput } from './star-rating';
import { useQueuedPhotos } from './use-queued-photos';
import { todayIso } from './visit-date';
import { VisitDateInput } from './visit-date-input';

const hasDetails = (v: VisitDto | undefined) =>
  Boolean(v && (v.review || v.spent !== null || v.photos.length || v.receipt));

/**
 * "Com'è andata?": one visit. The rating (required) and the day come first; the details (review, photos, amount
 * spent, receipt) are in a section that opens on demand, or already open when editing a visit that has some.
 * New visit: photos and receipt are kept in the browser and uploaded right after the visit is saved.
 * Mount it only while it is open: the fields start from the visit (or empty) each time.
 */
export function VisitDialog({
  place,
  visit,
  open,
  onOpenChange,
  onDone,
  onCloseAutoFocus,
  save,
  extra,
  check,
}: {
  place: { id: string; name: string; status?: PlaceStatus };
  /** The visit being edited; none = a new visit. */
  visit?: VisitDto | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone?: () => void;
  /** Where the focus goes on close, when the button that opened the dialog may be gone by then. */
  onCloseAutoFocus?: (event: Event) => void;
  /** Saves a new visit in another way: a place of a shared list is made together with it. */
  save?: (input: VisitInput) => Promise<{ visit: { id: string } }>;
  /** More fields under the date, with their own check (false stops the save). */
  extra?: ReactNode;
  check?: () => boolean;
}) {
  const { t, i18n } = useTranslation();
  const uid = useId();
  const qc = useQueryClient();
  const editing = Boolean(visit);
  // A place already visited gets one more visit: no "spunta" wording there. Read once: saving changes the
  // status while the photos are still uploading.
  const [again] = useState(() => !editing && place.status === 'visited');
  const add = useAddVisit();
  const update = useUpdateVisit();
  // The dialog has no Radix trigger, so it remembers who had the focus to give it back on close.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const returnFocus = (event: Event) => {
    event.preventDefault();
    const back = opener?.isConnected && opener !== document.body ? opener : document.getElementById('main');
    back?.focus();
  };

  const [rating, setRating] = useState<number | null>(visit?.rating ?? null);
  const [day, setDay] = useState(visit ? (visit.visitedOn ?? '') : todayIso());
  const [detailsOpen, setDetailsOpen] = useState(hasDetails(visit));
  const [review, setReview] = useState(visit?.review ?? '');
  const [spent, setSpent] = useState(visit?.spent != null ? amountForInput(visit.spent, i18n.language) : '');
  const [currency, setCurrency] = useState(visit?.currency ?? DEFAULT_CURRENCY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const photoQueue = useQueuedPhotos(VISIT_PHOTOS_MAX, 'apiErrors.visit_photos_limit');

  // Receipt: the one already saved (editing), or a file waiting to be uploaded.
  const [receiptFile, setReceiptFile] = useState<{ file: File; url: string } | null>(null);
  const [receiptRemoved, setReceiptRemoved] = useState(false);
  const receiptInput = useRef<HTMLInputElement>(null);
  useEffect(() => () => (receiptFile ? URL.revokeObjectURL(receiptFile.url) : undefined), [receiptFile]);
  const receiptUrl =
    receiptFile?.url ?? (!receiptRemoved && visit?.receipt ? versioned(visit.receipt.thumbUrl, visit.updatedAt) : null);

  const fid = (key: string) => `${uid}-${key}`;
  const clearError = (key: string) => setErrors(({ [key]: _, ...rest }) => rest);
  const err = (key: string) => (errors[key] ? t(errors[key], { max: REVIEW_MAX }) : null);

  const pickReceipt = (file: File | undefined) => {
    if (!file) return;
    const problem = checkImageFile(file);
    if (problem) {
      toast.error(t(`apiErrors.${problem}`));
      return;
    }
    setReceiptFile({ file, url: URL.createObjectURL(file) });
  };

  const submit = async (event: React.SubmitEvent) => {
    event.preventDefault();
    const next: Record<string, string> = {};
    const amount = spent.trim() === '' ? null : parseAmount(spent);
    if (spent.trim() !== '' && amount === null) next.spent = 'places.errors.spent_invalid';
    const input: VisitInput = {
      rating: rating ?? Number.NaN,
      visitedOn: day || null,
      review,
      spent: amount,
      currency: amount === null ? null : currency,
    };
    const parsed = visitInput.safeParse(input);
    if (!parsed.success) {
      const fields = issuesToFields(parsed.error.issues);
      if (fields.rating) fields.rating = 'places.errors.rating_required';
      Object.assign(next, { ...fields, ...next });
    }
    setErrors(next);
    const extraOk = check?.() ?? true;
    const first = ['rating', 'visitedOn', 'review', 'spent', 'currency'].find((k) => next[k]);
    if (first) {
      if (['review', 'spent', 'currency'].includes(first)) setDetailsOpen(true);
      // The details section may have to open first: focus after the render.
      requestAnimationFrame(() => document.getElementById(fid(first === 'visitedOn' ? 'day' : first))?.focus());
      return;
    }
    if (!extraOk) return;
    setSaving(true);
    try {
      const res = visit
        ? await update.mutateAsync({ id: visit.id, input })
        : save
          ? await save(input)
          : await add.mutateAsync({ placeId: place.id, input });
      const visitId = res.visit.id;
      const errors: unknown[] = [];
      let touched = false;
      if (!visit && photoQueue.queued.length) {
        touched = true;
        errors.push(
          ...(await uploadAll(
            photoQueue.queued.map((q) => q.file),
            (file) => placesApi.uploadVisitPhoto(visitId, file),
          )),
        );
      }
      if (receiptFile) {
        touched = true;
        errors.push(...(await uploadAll([receiptFile.file], (file) => placesApi.uploadReceipt(visitId, file))));
      } else if (receiptRemoved && visit?.receipt) {
        touched = true;
        try {
          await placesApi.removeReceipt(visitId);
        } catch (err) {
          errors.push(err);
        }
      }
      // The other way of saving has not refreshed anything yet.
      if (touched || save) await invalidatePlaces(qc);
      if (errors.length) toast.error(t('visits.someFailed', { count: errors.length }), uploadReason(t, errors));
      toast.success(
        t(editing ? 'places.visit.updated' : again ? 'places.visit.added' : 'places.visit.done', { name: place.name }),
        {
          icon: <CheckCircle aria-hidden weight="fill" className="spunta-pop size-5 text-primary" />,
        },
      );
      onOpenChange(false);
      onDone?.();
    } catch (e) {
      if (e instanceof ApiRequestError && Object.keys(e.fields).length) {
        setErrors(e.fields);
        if (['review', 'spent', 'currency'].some((k) => e.fields[k])) setDetailsOpen(true);
      } else toast.error(errorText(t, e));
    } finally {
      setSaving(false);
    }
  };

  return (
    // While saving and uploading the dialog stays: Escape, a tap outside and X wait for the end.
    <Dialog open={open} onOpenChange={(next) => (next || !saving) && onOpenChange(next)}>
      <DialogContent
        className="flex max-h-[calc(100dvh-1.5rem)] flex-col gap-3 overflow-hidden p-0 sm:max-w-md"
        onCloseAutoFocus={onCloseAutoFocus ?? returnFocus}
      >
        <DialogHeader className="px-5 pt-5">
          <DialogTitle>{t(editing ? 'places.visit.editTitle' : 'places.visit.title')}</DialogTitle>
          <DialogDescription>
            {t(editing ? 'places.visit.editDescription' : 'places.visit.description', { name: place.name })}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void submit(e)} className="flex min-h-0 flex-1 flex-col" noValidate>
          {/* relative: the hidden file inputs are absolute. Without it they stretch the dialog itself, which then
              scrolls when the focus returns to one of them, leaving a gap under the buttons. */}
          <div className="relative min-h-0 flex-1 space-y-2 overflow-y-auto px-5 pt-1 pb-2">
            <FormField id={fid('rating')} label={t('places.fields.rating')} error={err('rating')} required>
              {({ id, describedBy, invalid, required }) => (
                <StarRatingInput
                  id={id}
                  value={rating}
                  onChange={(v) => {
                    setRating(v);
                    clearError('rating');
                  }}
                  required={required}
                  invalid={invalid}
                  describedBy={describedBy}
                />
              )}
            </FormField>
            <FormField id={fid('day')} label={t('places.fields.visitedOn')} error={err('visitedOn')}>
              {({ id, describedBy, invalid }) => (
                <VisitDateInput
                  id={id}
                  value={day}
                  onChange={(value) => {
                    setDay(value);
                    clearError('visitedOn');
                  }}
                  aria-invalid={invalid}
                  aria-describedby={describedBy}
                />
              )}
            </FormField>

            {extra}

            <div className="border-t pt-2">
              <button
                type="button"
                id={fid('details-toggle')}
                aria-expanded={detailsOpen}
                aria-controls={fid('details')}
                onClick={() => setDetailsOpen((o) => !o)}
                className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-1 text-left text-base font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
              >
                {t('visits.details')}
                <CaretDown
                  aria-hidden
                  weight="bold"
                  className={cn(
                    'size-5 transition-transform motion-reduce:transition-none',
                    detailsOpen && 'rotate-180',
                  )}
                />
              </button>
              <div id={fid('details')} hidden={!detailsOpen} className="space-y-3 pt-2">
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
                        value={review}
                        onChange={(e) => {
                          setReview(e.target.value);
                          clearError('review');
                        }}
                        aria-invalid={invalid}
                        aria-describedby={[describedBy, `${id}-count`].filter(Boolean).join(' ')}
                      />
                      <p id={`${id}-count`} className="text-right text-xs text-muted-foreground">
                        {t('places.form.charCount', { count: review.length, max: REVIEW_MAX })}
                      </p>
                    </>
                  )}
                </FormField>

                {editing && visit ? (
                  <PhotoManager placeId={place.id} visitId={visit.id} photos={visit.photos} headingLevel={3} />
                ) : (
                  <QueuedPhotoGrid queue={photoQueue} max={VISIT_PHOTOS_MAX} headingLevel={3} />
                )}

                <SpentFields
                  idPrefix={uid}
                  spent={spent}
                  onSpent={(v) => {
                    setSpent(v);
                    clearError('spent');
                  }}
                  currency={currency}
                  onCurrency={setCurrency}
                  spentError={err('spent')}
                  currencyError={err('currency')}
                />
                <section aria-labelledby={fid('receipt-title')} className="space-y-2 pb-2">
                  <h3 id={fid('receipt-title')} className="text-lg font-semibold">
                    {t('visits.receipt')}
                  </h3>
                  <p className="text-sm text-muted-foreground">{t('visits.receiptHint')}</p>
                  <div className="flex items-center gap-3">
                    {receiptUrl ? (
                      <img
                        src={receiptUrl}
                        alt={t('visits.receiptAlt')}
                        width={64}
                        height={64}
                        className="size-16 rounded-xl border object-cover"
                      />
                    ) : null}
                    <input
                      ref={receiptInput}
                      id={fid('receipt')}
                      type="file"
                      accept={UPLOAD_ACCEPT.join(',')}
                      className="peer sr-only"
                      onChange={(e) => {
                        pickReceipt(e.currentTarget.files?.[0]);
                        e.currentTarget.value = '';
                      }}
                    />
                    <label
                      htmlFor={fid('receipt')}
                      className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-md border px-4 font-medium peer-focus-visible:ring-3 peer-focus-visible:ring-ring/60 hover:bg-accent"
                    >
                      <Receipt aria-hidden weight="bold" className="size-5" />
                      {receiptUrl ? t('visits.receiptChange') : t('visits.receiptAdd')}
                    </label>
                    {receiptUrl ? (
                      <Button
                        type="button"
                        variant="ghost"
                        className="h-11"
                        onClick={() => {
                          setReceiptFile(null);
                          setReceiptRemoved(true);
                        }}
                      >
                        <Trash aria-hidden weight="bold" className="size-5" />
                        {t('visits.receiptRemove')}
                      </Button>
                    ) : null}
                  </div>
                </section>
              </div>
            </div>
          </div>
          <DialogFooter className="gap-2 border-t px-5 py-3">
            <Button
              type="button"
              variant="ghost"
              className="h-11"
              disabled={saving}
              onClick={() => onOpenChange(false)}
            >
              {t('common.cancel')}
            </Button>
            <Button type="submit" className="h-11" disabled={saving}>
              <CheckCircle aria-hidden weight="bold" className="size-5" />
              {/* The dialog cannot be closed until photos and receipt are up. */}
              {t(
                saving
                  ? 'places.form.saving'
                  : editing
                    ? 'common.save'
                    : again
                      ? 'places.visit.confirmAgain'
                      : 'places.visit.confirm',
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
