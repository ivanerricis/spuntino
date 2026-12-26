import { CaretRight, DiceFive, NavigationArrow } from '@phosphor-icons/react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { PICK_SOURCES, type PickSource, type PlacePickResponse } from '@shared/places';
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

/** "Dove mangio stasera?": a row over the list, and a sheet that picks one of the user's places at random. */
export function Tonight({ initial }: { initial: PickSource }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  useCities();
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="mb-4 flex min-h-14 w-full items-center gap-3 rounded-2xl border bg-accent/50 px-4 text-left font-medium outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/60 sm:max-w-md"
      >
        <DiceFive aria-hidden weight="duotone" className="size-7 text-primary" />
        <span className="flex-1">{t('places.tonight.title')}</span>
        <CaretRight aria-hidden weight="bold" className="size-4 text-muted-foreground" />
      </button>
      <SheetContent
        side="bottom"
        className="max-h-[90dvh] overflow-y-auto rounded-t-3xl will-change-transform data-[state=open]:animate-[sheet-up_300ms_cubic-bezier(0.32,0.72,0,1)] sm:mx-auto sm:max-w-lg"
      >
        <SheetHeader className="pb-0">
          <SheetTitle className="font-heading text-2xl">{t('places.tonight.title')}</SheetTitle>
          <SheetDescription>{t('places.tonight.description')}</SheetDescription>
        </SheetHeader>
        {/* Mounted with the sheet: every opening starts from a new pick. */}
        <Picker initial={initial} />
      </SheetContent>
    </Sheet>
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
    <div className="space-y-4 px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <ToggleGroup
        type="single"
        variant="outline"
        aria-label={t('places.tonight.from')}
        value={from}
        onValueChange={(v) => v && setFrom(v as PickSource)}
        className="w-full"
      >
        {PICK_SOURCES.map((source) => (
          <ToggleGroupItem key={source} value={source} className="h-11 flex-1 text-base">
            {t(`places.tonight.${source}`)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {/* Sized so that "Tutte le categorie" is whole on a 360 px phone. */}
      <div className="grid grid-cols-[6fr_5fr] gap-2">
        <CategoryFilterSelect
          className="text-sm"
          aria-label={t('places.fields.category')}
          value={categoryId}
          onChange={setCategoryId}
        />
        <CityFilterSelect className="text-sm" aria-label={t('places.fields.city')} value={city} onChange={setCity} />
      </div>

      {pick.isError ? (
        <LoadError onRetry={() => void pick.refetch()}>
          {t('places.tonight.error')} {errorText(t, pick.error)}
        </LoadError>
      ) : (
        <div
          aria-live="polite"
          aria-busy={pick.isFetching}
          className={cn(
            'grid min-h-72 place-items-center rounded-3xl border bg-card p-4 text-center shadow-xs transition-opacity motion-reduce:transition-none',
            pick.isPlaceholderData && 'opacity-60',
          )}
        >
          {place ? (
            <Picked place={place} only={pick.data?.total === 1} />
          ) : none ? (
            <p className="text-muted-foreground">{t(`places.tonight.none_${from}`)}</p>
          ) : (
            <Skeleton className="size-24 rounded-3xl" />
          )}
        </div>
      )}

      <Button
        type="button"
        className="h-12 w-full text-base"
        disabled={!place || pick.isFetching || pick.data?.total === 1}
        onClick={next}
      >
        <DiceFive aria-hidden weight="bold" className="size-5" />
        {t('places.tonight.another')}
      </Button>
    </div>
  );
}

function Picked({ place, only }: { place: NonNullable<PlacePickResponse['place']>; only: boolean }) {
  const { t } = useTranslation();
  const { tree, nameOf } = useCategoryTree();
  const { maps } = usePreferences();
  const category = tree.byId.get(place.categoryId);
  return (
    <div className="flex w-full min-w-0 flex-col items-center gap-2">
      <span className="grid size-24 place-items-center overflow-hidden rounded-3xl bg-accent text-primary">
        {place.cover ? (
          <img src={place.cover.thumbUrl} alt="" width={96} height={96} className="size-full object-cover" />
        ) : (
          <CategoryIcon name={category?.icon} className="size-12" />
        )}
      </span>
      <p className="font-heading text-2xl font-semibold text-balance wrap-anywhere">{place.name}</p>
      <p className="text-muted-foreground">{[nameOf(category), place.city].filter(Boolean).join(' · ')}</p>
      {place.rating ? <StarRating value={place.rating} /> : null}
      {only ? <p className="text-sm text-muted-foreground">{t('places.tonight.only')}</p> : null}
      <div className="mt-1 flex flex-wrap justify-center gap-2">
        <Button asChild variant="outline" className="h-11">
          <Link to={`/luoghi/${place.id}`}>{t('places.tonight.open')}</Link>
        </Button>
        <Button asChild variant="outline" className="h-11">
          <a href={mapsUrl(place, maps)} target="_blank" rel="noopener noreferrer">
            <NavigationArrow aria-hidden weight="duotone" className="size-5" />
            {t('places.tonight.go')}
            <span className="sr-only">{t('common.newTab')}</span>
          </a>
        </Button>
      </div>
    </div>
  );
}
