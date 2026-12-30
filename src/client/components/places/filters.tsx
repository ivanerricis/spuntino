import { Faders } from '@phosphor-icons/react';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LIST_SORTS, TAGS_MAX, type ListSort, type PlaceSort } from '@shared/places';
import { CategoryFilterSelect, CityFilterSelect } from '@/components/places/filter-selects';
import { TagToggles } from '@/components/places/tags';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useFormat } from '@/lib/format';
import { useCities, useTags } from '@/lib/places';
import { LIST_VIEWS, type ListView } from '@/lib/preferences';

/**
 * The "Filtri" button and its sheet. The open state lives here, not in the page: opening the sheet must not
 * re-render the whole list of places, which made the sheet stutter on phones.
 */
export function Filters({
  activeCount,
  onApply,
  ...sheet
}: {
  activeCount: number;
  values: FilterValues;
  onApply: (values: FilterValues) => void;
  showRating: boolean;
  showView: boolean;
  /** Off where the order is fixed (picking places for a list). */
  showSort?: boolean;
  defaultSort: PlaceSort;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      {/* Inside the search field, at its end. */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={activeCount ? t('places.filters.openActive', { count: activeCount }) : t('places.filters.open')}
        className="absolute top-1 right-1 grid size-9 place-items-center rounded-full bg-accent outline-none after:absolute after:-inset-1 focus-visible:ring-3 focus-visible:ring-ring/60"
      >
        <Faders aria-hidden weight="bold" className="size-5" />
        {activeCount ? (
          <span
            aria-hidden
            className="absolute -top-1 -right-1 grid size-4.5 place-items-center rounded-full bg-primary-fill text-[0.6875rem] font-bold text-primary-foreground"
          >
            {activeCount}
          </span>
        ) : null}
      </button>
      <FiltersSheet
        {...sheet}
        open={open}
        onOpenChange={setOpen}
        onApply={(v) => {
          onApply(v);
          setOpen(false);
        }}
      />
    </>
  );
}

export interface FilterValues {
  categoryId: string | undefined;
  city: string | undefined;
  tags: string[];
  minRating: number | undefined;
  sort: ListSort;
  view: ListView;
}

const NONE = '__none';
/** Minimum rating choices: half stars from 0.5 to 5. */
const RATING_STEPS = Array.from({ length: 10 }, (_, i) => (i + 1) / 2);

function FiltersSheet({
  open,
  onOpenChange,
  values,
  onApply,
  showRating,
  showView,
  showSort = true,
  defaultSort,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  values: FilterValues;
  onApply: (values: FilterValues) => void;
  showRating: boolean;
  showView: boolean;
  showSort?: boolean;
  defaultSort: PlaceSort;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const format = useFormat();
  useCities();
  const { tags: own } = useTags();
  const [draft, setDraft] = useState(values);
  // Reset the draft each time the sheet opens (state adjusted during render, no effect).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setDraft(values);
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      {/* Short transform-only slide on its own layer (see sheet-up in index.css): the 500 ms default stuttered on Android. */}
      <SheetContent
        side="bottom"
        className="max-h-[85dvh] overflow-y-auto rounded-t-3xl will-change-transform data-[state=open]:animate-[sheet-up_300ms_cubic-bezier(0.32,0.72,0,1)] sm:mx-auto sm:max-w-lg"
      >
        <SheetHeader>
          <SheetTitle>{t(showSort ? 'places.filters.title' : 'places.filters.titleOnly')}</SheetTitle>
          <SheetDescription>
            {t(showSort ? 'places.filters.description' : 'places.filters.descriptionOnly')}
          </SheetDescription>
        </SheetHeader>
        <div className="space-y-5 px-4">
          <div className="space-y-2">
            <Label htmlFor={`${uid}-cat`} className="text-base">
              {t('places.fields.category')}
            </Label>
            <CategoryFilterSelect
              id={`${uid}-cat`}
              value={draft.categoryId}
              onChange={(categoryId) => setDraft((d) => ({ ...d, categoryId }))}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor={`${uid}-city`} className="text-base">
              {t('places.fields.city')}
            </Label>
            <CityFilterSelect
              id={`${uid}-city`}
              value={draft.city}
              onChange={(city) => setDraft((d) => ({ ...d, city }))}
            />
          </div>

          {own.length ? (
            <div className="space-y-2">
              <p id={`${uid}-tags`} className="text-base font-medium">
                {t('places.tags.label')}
              </p>
              <TagToggles
                tags={own}
                value={draft.tags}
                onChange={(tags) => setDraft((d) => ({ ...d, tags }))}
                labelledBy={`${uid}-tags`}
                disabled={draft.tags.length >= TAGS_MAX}
              />
            </div>
          ) : null}

          {showRating ? (
            <div className="space-y-2">
              <Label htmlFor={`${uid}-rating`} className="text-base">
                {t('places.filters.minRating')}
              </Label>
              <Select
                value={draft.minRating ? String(draft.minRating) : NONE}
                onValueChange={(v) => setDraft((d) => ({ ...d, minRating: v === NONE ? undefined : Number(v) }))}
              >
                <SelectTrigger id={`${uid}-rating`} className="h-11 w-full text-base">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>{t('places.filters.anyRating')}</SelectItem>
                  {RATING_STEPS.map((n) => (
                    <SelectItem key={n} value={String(n)}>
                      {t('places.filters.minRatingShort', { count: n, value: format.rating(n) })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}

          {showSort ? (
            <div className="space-y-2">
              <Label htmlFor={`${uid}-sort`} className="text-base">
                {t('places.filters.sort')}
              </Label>
              <Select value={draft.sort} onValueChange={(v) => setDraft((d) => ({ ...d, sort: v as ListSort }))}>
                <SelectTrigger id={`${uid}-sort`} className="h-11 w-full text-base">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LIST_SORTS.map((s) => (
                    <SelectItem key={s} value={s}>
                      {t(`places.sort.${s}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}

          {showView ? (
            <div className="space-y-2">
              <Label htmlFor={`${uid}-view`} className="text-base">
                {t('places.view.title')}
              </Label>
              {/* Kept on the device: the same choice as in Aspetto. */}
              <Select value={draft.view} onValueChange={(v) => setDraft((d) => ({ ...d, view: v as ListView }))}>
                <SelectTrigger id={`${uid}-view`} className="h-11 w-full text-base">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LIST_VIEWS.map((v) => (
                    <SelectItem key={v} value={v}>
                      {v === 'auto' ? t('places.view.auto') : t('places.view.columns', { count: Number(v) })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
        </div>
        <SheetFooter className="flex-row gap-2">
          <Button
            type="button"
            variant="ghost"
            className="h-11 flex-1"
            onClick={() =>
              setDraft((d) => ({
                categoryId: undefined,
                city: undefined,
                tags: [],
                minRating: undefined,
                sort: defaultSort,
                view: d.view,
              }))
            }
          >
            {t('places.filters.reset')}
          </Button>
          <Button type="button" className="h-11 flex-1" onClick={() => onApply(draft)}>
            {t('places.filters.apply')}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
