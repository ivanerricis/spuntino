import { DiceFive, NavigationArrow } from '@phosphor-icons/react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { PICK_SOURCES, type PickSource, type PlaceDto } from '@shared/places';
import { NeedsServer } from '@/components/offline';
import { LoadError } from '@/components/load-error';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { errorText } from '@/lib/auth';
import { useCategoryTree } from '@/lib/categories';
import { listParams, mapsUrl, placesApi, useCities } from '@/lib/places';
import { usePreferences } from '@/lib/preferences';
import { cn } from '@/lib/utils';
import { CategoryIcon } from './category-icon';
import { CategoryFilterSelect, CityFilterSelect } from './filter-selects';
import { StarRating } from './star-rating';

/** "Dove mangio stasera?": a button next to the title, and a sheet that picks one of the user's places at random. */
export function Tonight({ initial }: { initial: PickSource }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  useCities();
  return (
    <TonightSheet
      open={open}
      onOpenChange={setOpen}
      description={t('places.tonight.description')}
      button={
        <NeedsServer>
          <TonightButton onClick={() => setOpen(true)} />
        </NeedsServer>
      }
    >
      {/* Mounted with the sheet: every opening starts from a new pick. */}
      <Picker initial={initial} />
    </TonightSheet>
  );
}

// The pieces below are shared by "I tuoi luoghi", where the server picks, and a shared list, where the device does.

export function TonightButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  const { t } = useTranslation();
  return (
    <Button
      type="button"
      variant="ghost"
      aria-haspopup="dialog"
      onClick={onClick}
      disabled={disabled}
      className="h-11 min-w-11 px-2.5 lg:border lg:bg-card lg:px-4 lg:shadow-xs"
    >
      <DiceFive aria-hidden weight="duotone" className="size-6 lg:size-5" />
      <span className="sr-only lg:not-sr-only">{t('places.tonight.title')}</span>
    </Button>
  );
}

export function TonightSheet({
  open,
  onOpenChange,
  button,
  description,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  button: ReactNode;
  description: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      {button}
      <SheetContent
        side="bottom"
        className="max-h-[90dvh] overflow-y-auto rounded-t-3xl will-change-transform data-[state=open]:animate-[sheet-up_300ms_cubic-bezier(0.32,0.72,0,1)] sm:mx-auto sm:max-w-lg"
      >
        <SheetHeader className="pb-0">
          <SheetTitle className="font-heading text-2xl">{t('places.tonight.title')}</SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>
        {children}
      </SheetContent>
    </Sheet>
  );
}

/** What to pick from, the filters, the place that came out and "Un altro". */
export function PickerPanel<S extends string>({
  sources,
  from,
  onFrom,
  filters,
  error,
  busy,
  stale,
  children,
  canNext,
  onNext,
}: {
  sources: readonly { value: S; label: string }[];
  from: S;
  onFrom: (from: S) => void;
  filters: ReactNode;
  /** Takes the place of the card. */
  error?: ReactNode;
  busy?: boolean;
  /** Still the previous place, while the next one is on its way. */
  stale?: boolean;
  children: ReactNode;
  canNext: boolean;
  onNext: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-4 px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
      {sources.length ? (
        <ToggleGroup
          type="single"
          variant="outline"
          aria-label={t('places.tonight.from')}
          value={from}
          onValueChange={(v) => v && onFrom(v as S)}
          className="w-full"
        >
          {sources.map((source) => (
            <ToggleGroupItem key={source.value} value={source.value} className="h-11 flex-1 text-base">
              {source.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      ) : null}
      {/* Sized so that "Tutte le categorie" is whole on a 360 px phone; with large text one goes under the other. */}
      <div className="@container">
        <div className="grid grid-cols-[6fr_5fr] gap-2 @max-[19rem]:grid-cols-1">{filters}</div>
      </div>

      {error ?? (
        <div
          aria-live="polite"
          aria-busy={busy}
          className={cn(
            'grid min-h-72 place-items-center rounded-3xl border bg-card p-4 text-center shadow-xs transition-opacity motion-reduce:transition-none',
            stale && 'opacity-60',
          )}
        >
          {children}
        </div>
      )}

      <Button type="button" className="h-12 w-full text-base" disabled={!canNext} onClick={onNext}>
        <DiceFive aria-hidden weight="bold" className="size-5" />
        {t('places.tonight.another')}
      </Button>
    </div>
  );
}

/** The place that came out: what it is, what is thought of it, and the two ways on. */
export function PickedPlace({
  place,
  cover,
  to,
  only,
  children,
}: {
  place: Pick<PlaceDto, 'name' | 'categoryId' | 'address' | 'city' | 'coords'>;
  cover?: string | undefined;
  /** Its page. */
  to: string;
  only: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const { tree, nameOf } = useCategoryTree();
  const { maps } = usePreferences();
  const category = tree.byId.get(place.categoryId);
  return (
    <div className="flex w-full min-w-0 flex-col items-center gap-2">
      <span className="grid size-24 place-items-center overflow-hidden rounded-3xl bg-accent text-primary">
        {cover ? (
          <img src={cover} alt="" width={96} height={96} className="size-full object-cover" />
        ) : (
          <CategoryIcon name={category?.icon} className="size-12" />
        )}
      </span>
      <p className="font-heading text-2xl font-semibold text-balance wrap-anywhere">{place.name}</p>
      <p className="text-muted-foreground">{[nameOf(category), place.city].filter(Boolean).join(' · ')}</p>
      {children}
      {only ? <p className="text-sm text-muted-foreground">{t('places.tonight.only')}</p> : null}
      <div className="mt-1 flex flex-wrap justify-center gap-2">
        <Button asChild variant="outline" className="h-11">
          <Link to={to}>{t('places.tonight.open')}</Link>
        </Button>
        {/* In a shared list the sheet opens without a connection too. */}
        <NeedsServer internet>
          <Button asChild variant="outline" className="h-11">
            <a href={mapsUrl(place, maps)} target="_blank" rel="noopener noreferrer">
              <NavigationArrow aria-hidden weight="duotone" className="size-5" />
              {t('places.tonight.go')}
              <span className="sr-only">{t('common.newTab')}</span>
            </a>
          </Button>
        </NeedsServer>
      </div>
    </div>
  );
}

function Picker({ initial }: { initial: PickSource }) {
  const { t } = useTranslation();
  const [from, setFrom] = useState(initial);
  const [categoryId, setCategoryId] = useState<string>();
  const [city, setCity] = useState<string>();
  // Each turn is a query of its own, so the same place is never served again from the cache.
  const [turn, setTurn] = useState<{ n: number; exclude?: string | undefined }>({ n: 0 });
  const query = { from, categoryId, city, exclude: turn.exclude };
  const pick = useQuery({
    // Not under PLACES_KEY: a change to the places would swap the one on screen.
    queryKey: ['place-pick', turn.n, listParams(query)],
    queryFn: () => placesApi.pick(query),
    staleTime: Infinity,
    gcTime: 0,
    placeholderData: keepPreviousData,
  });
  const place = pick.data?.place;
  const next = () => setTurn((last) => ({ n: last.n + 1, exclude: place?.id }));
  const none = pick.data && !place;

  return (
    <PickerPanel
      sources={PICK_SOURCES.map((value) => ({ value, label: t(`places.tonight.${value}`) }))}
      from={from}
      onFrom={setFrom}
      filters={
        <>
          <CategoryFilterSelect
            className="text-sm"
            aria-label={t('places.fields.category')}
            value={categoryId}
            onChange={setCategoryId}
          />
          <CityFilterSelect className="text-sm" aria-label={t('places.fields.city')} value={city} onChange={setCity} />
        </>
      }
      error={
        pick.isError ? (
          <LoadError onRetry={() => void pick.refetch()}>
            {t('places.tonight.error')} {errorText(t, pick.error)}
          </LoadError>
        ) : undefined
      }
      busy={pick.isFetching}
      stale={pick.isPlaceholderData}
      canNext={Boolean(place) && !pick.isFetching && pick.data?.total !== 1}
      onNext={next}
    >
      {place ? (
        <PickedPlace
          place={place}
          cover={place.cover?.thumbUrl}
          to={`/luoghi/${place.id}`}
          only={pick.data?.total === 1}
        >
          {place.rating ? <StarRating value={place.rating} /> : null}
        </PickedPlace>
      ) : none ? (
        <p className="text-muted-foreground">{t(`places.tonight.none_${from}`)}</p>
      ) : (
        <Skeleton className="size-24 rounded-3xl" />
      )}
    </PickerPanel>
  );
}
