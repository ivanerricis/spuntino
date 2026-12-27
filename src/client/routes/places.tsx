import { Faders, ListBullets, MagnifyingGlass, MapTrifold, Plus, Trash, X } from '@phosphor-icons/react';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router';
import {
  LIST_SORTS,
  TAGS_MAX,
  type ListSort,
  type PlaceListQuery,
  type PlaceMapQuery,
  type PlaceSort,
  type PlaceStatus,
  type PlaceSummary,
} from '@shared/places';
import { NeedsServer } from '@/components/offline';
import { LoadError } from '@/components/load-error';
import { EmptyState } from '@/components/empty-state';
import { NoResultsArt, PlacesArt, ToVisitArt } from '@/components/illustrations';
import { CategoryFilterSelect, CityFilterSelect } from '@/components/places/filter-selects';
import { PlaceCard } from '@/components/places/place-card';
import { TagToggles } from '@/components/places/tags';
import { Tonight } from '@/components/places/tonight';
import { TopPlaces } from '@/components/places/top-places';
import { VisitDialog } from '@/components/places/visit-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { LoadingBlock } from '@/components/loading-skeletons';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useCategoryTree } from '@/lib/categories';
import { rememberList } from '@/lib/last-list';
import { useFormat } from '@/lib/format';
import { FROM_COPY, useReadOnly } from '@/lib/offline';
import { listParams, placesApi, PLACES_KEY, useCities, useTags, useTopPlaces } from '@/lib/places';
import { useQuery } from '@tanstack/react-query';
import { errorText } from '@/lib/auth';
import { LIST_VIEWS, setPreferences, usePreferences, type ListView } from '@/lib/preferences';
import { useMapConfig } from '@/lib/profile';
import { usePosition } from '@/lib/use-position';
import { cn } from '@/lib/utils';

const PlacesMap = lazy(() => import('@/components/places/places-map'));

/** After the "spunta" dialog: its button, or the place's card if the button is gone, or else the page. */
function focusAfterVisit(placeId: string) {
  const id = CSS.escape(placeId);
  const target =
    document.querySelector<HTMLElement>(`[data-visit="${id}"]`) ??
    document.querySelector<HTMLElement>(`[data-place="${id}"]`) ??
    document.getElementById('main');
  target?.focus();
}

const PAGE = 30;
const ALL = 'all';

/**
 * The app may open on "Da visitare" (device preference), but only when it starts at the bare address: opening
 * a shared link, or tapping "Luoghi" later, always shows what was asked for.
 */
let startPending = typeof window !== 'undefined' && window.location.pathname === '/' && !window.location.search;
/** True only the first time it is asked, and only if the app started at the bare address. */
function takeStart(): boolean {
  const pending = startPending;
  startPending = false;
  return pending;
}

export function HomePage() {
  const { startPage } = usePreferences();
  // Read once per mount: the answer must not change while this page is shown.
  const [redirect] = useState(() => takeStart() && startPage === 'to_visit');
  return redirect ? <Navigate to="/da-visitare" replace /> : <PlacesPage />;
}

/** Columns of each view; the chosen number is a maximum (2 on phones, 3 on tablets, 4 on computers). */
const GRID: Record<ListView, string> = {
  auto: 'grid-cols-1 md:grid-cols-2',
  '1': 'grid-cols-1',
  '2': 'grid-cols-2',
  '3': 'grid-cols-2 sm:grid-cols-3',
  '4': 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4',
};
const isCards = (view: ListView) => view !== 'auto' && view !== '1';

/**
 * "Luoghi" (every place) and "Da visitare" (only places still to visit) share this page.
 * Filters live in the URL, so a filtered list can be bookmarked and the back button restores it.
 */
export function PlacesPage({ mode = 'all' }: { mode?: 'all' | 'to_visit' }) {
  const { t } = useTranslation();
  const uid = useId();
  const [params, setParams] = useSearchParams();
  const { tree, nameOf } = useCategoryTree();
  const prefs = usePreferences();
  const format = useFormat();
  // The place being ticked off. Held here, above the list: once visited it may drop out of the list, and
  // its photos are still uploading.
  const [visiting, setVisiting] = useState<PlaceSummary | null>(null);

  const statusParam = params.get('stato');
  const status: PlaceStatus | undefined =
    mode === 'to_visit'
      ? 'to_visit'
      : statusParam === 'to_visit' || statusParam === 'visited'
        ? statusParam
        : undefined;
  const sortParam = params.get('ordine');
  const sort: ListSort = (LIST_SORTS as readonly string[]).includes(sortParam ?? '')
    ? (sortParam as ListSort)
    : prefs.sort;
  // The map is one more way to see the same places, with the same search and filters.
  // Without a connection the list takes the place of the map.
  const readOnly = useReadOnly();
  const onMap = params.get('vista') === 'mappa' && !readOnly;
  const byDistance = sort === 'distance' && !onMap;
  const { position, failed: noPosition } = usePosition(byDistance);
  const categoryId = params.get('categoria') ?? undefined;
  const city = params.get('citta') ?? undefined;
  const tagsParam = params.get('etichette') ?? '';
  const tags = tagsParam.split(',').filter(Boolean);
  const minRatingParam = Number(params.get('voto'));
  // Places still to visit have no rating: there the filter is neither applied nor shown. It stays in the URL.
  const ratingApplies = status !== 'to_visit';
  const minRating =
    ratingApplies && minRatingParam >= 0.5 && minRatingParam <= 5 && Number.isInteger(minRatingParam * 2)
      ? minRatingParam
      : undefined;

  // The URL holds the search in force; the field runs ahead of it by the debounce. `own` is what the field
  // last wrote there: any other value came from a link or back/forward, and the field follows it.
  const { pathname } = useLocation();
  const urlQ = params.get('q') ?? '';
  const [search, setSearch] = useState(urlQ);
  const [sync, setSync] = useState({ url: urlQ, own: urlQ });
  if (urlQ !== sync.url) {
    setSync({ url: urlQ, own: urlQ });
    if (urlQ !== sync.own) setSearch(urlQ);
  }
  useEffect(() => {
    const typed = search.trim();
    if (typed === urlQ) return;
    const timer = setTimeout(() => {
      // A result tapped meanwhile is on its way in: writing here would undo it.
      if (window.location.pathname !== pathname) return;
      setSync((current) => ({ ...current, own: typed }));
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (typed) next.set('q', typed);
          else next.delete('q');
          return next;
        },
        { replace: true },
      );
    }, 250);
    return () => clearTimeout(timer);
  }, [search, urlQ, setParams, pathname]);
  const q = urlQ.trim();

  const filters: PlaceMapQuery = {
    q: q || undefined,
    status,
    categoryId,
    city,
    tags: tagsParam || undefined,
    minRating,
  };
  const query: PlaceListQuery = {
    ...filters,
    ...(sort === 'distance' ? (byDistance && position ? { sort, ...position } : { sort: prefs.sort }) : { sort }),
  };
  const list = useInfiniteQuery({
    queryKey: [...PLACES_KEY, 'list', listParams(query)],
    queryFn: ({ pageParam }) => placesApi.list({ ...query, offset: pageParam, limit: PAGE }),
    ...FROM_COPY,
    initialPageParam: 0,
    // By distance, the first answer waits for the position instead of showing another order for a moment.
    enabled: !byDistance || Boolean(position) || noPosition,
    // Changing a filter keeps the list on screen until the new one arrives (marked busy), instead of a skeleton.
    placeholderData: keepPreviousData,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((n, p) => n + p.items.length, 0);
      return loaded < last.total ? loaded : undefined;
    },
  });

  const setParam = (key: string, value: string | undefined) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );

  const updating = list.isPlaceholderData;
  const first = list.data?.pages[0];
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const total = first?.total ?? 0;
  const counts = first?.counts;
  const ownTotal = counts ? (mode === 'to_visit' ? counts.toVisit : counts.toVisit + counts.visited) : 0;
  const filtered = Boolean(q || categoryId || city || tags.length || minRating || (mode === 'all' && status));
  const activeFilters = [categoryId, city, ...tags, minRating].filter(Boolean).length;

  const minRatingLabel = minRating
    ? t('places.filters.minRatingValue', { count: minRating, value: format.rating(minRating) })
    : '';
  useEffect(() => rememberList(mode), [mode]);
  const title = mode === 'to_visit' ? t('pages.toVisit.title') : t('pages.places.title');
  // The favourites row only shows on the plain list: no search, no filter, no tab.
  const top = useTopPlaces();
  const showTop = !onMap && mode === 'all' && !filtered && !list.isPending && Boolean(top.data?.items.length);

  const ToggleIcon = onMap ? ListBullets : MapTrifold;

  return (
    <>
      <div className="mb-3 flex items-start justify-between gap-3 max-lg:-mt-1 max-lg:pr-9">
        <h1 className="min-w-0 py-1.5 font-heading text-2xl font-semibold text-balance lg:py-1 lg:text-3xl">{title}</h1>
        <div className="flex shrink-0 lg:gap-2">
          {!onMap && !filtered && counts && ownTotal > 0 ? (
            <Tonight initial={counts.toVisit > 0 ? 'to_visit' : 'favorites'} />
          ) : null}
          <NeedsServer>
            <Button
              type="button"
              variant="ghost"
              className="h-11 min-w-11 px-2.5 lg:border lg:bg-card lg:px-4 lg:shadow-xs"
              onClick={() =>
                setParams(
                  (prev) => {
                    const next = new URLSearchParams(prev);
                    if (onMap) next.delete('vista');
                    else next.set('vista', 'mappa');
                    return next;
                  },
                  // Back closes the map.
                  { replace: onMap },
                )
              }
            >
              <ToggleIcon aria-hidden weight="duotone" className="size-6 lg:size-5" />
              <span className="sr-only lg:not-sr-only">
                {t(onMap ? 'places.mapView.close' : 'places.mapView.open')}
              </span>
            </Button>
          </NeedsServer>
          {/* Next to the states in "I tuoi luoghi", which this page does not have. On computers it is in the sidebar. */}
          {mode === 'to_visit' ? (
            <NeedsServer>
              <Button asChild variant="ghost" size="icon" className="size-11 lg:hidden">
                <Link to="/cestino" aria-label={t('trash.title')}>
                  <Trash aria-hidden weight="duotone" className="size-6" />
                </Link>
              </Button>
            </NeedsServer>
          ) : null}
          <NeedsServer>
            <Button asChild className="hidden h-11 lg:inline-flex">
              <Link to="/aggiungi">
                <Plus aria-hidden weight="bold" className="size-5" />
                {t('nav.add')}
              </Link>
            </Button>
          </NeedsServer>
        </div>
      </div>

      <search className="mb-4 space-y-3">
        <div className="relative">
          <Label htmlFor={`${uid}-q`} className="sr-only">
            {t('places.list.search')}
          </Label>
          <MagnifyingGlass
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            id={`${uid}-q`}
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            placeholder={t('places.list.searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-11 rounded-full bg-card pr-14 pl-11 text-base"
          />
          <Filters
            activeCount={activeFilters}
            showRating={ratingApplies}
            showView={!onMap}
            values={{ categoryId, city, tags, minRating, sort, view: prefs.listView }}
            defaultSort={prefs.sort}
            onApply={(v) => {
              if (v.view !== prefs.listView) setPreferences({ listView: v.view });
              setParams(
                (prev) => {
                  const next = new URLSearchParams(prev);
                  const set = (k: string, val: string | undefined) => (val ? next.set(k, val) : next.delete(k));
                  set('categoria', v.categoryId);
                  set('citta', v.city);
                  set('etichette', v.tags.join(','));
                  if (ratingApplies) set('voto', v.minRating ? String(v.minRating) : undefined);
                  // The device's default order needs no parameter; any other is kept in the URL.
                  set('ordine', v.sort === prefs.sort ? undefined : v.sort);
                  return next;
                },
                { replace: true },
              );
            }}
          />
        </div>

        {mode === 'all' ? (
          <div className="flex items-center gap-1.5">
            {/* With big text or big numbers the states scroll sideways; the trash stays in sight. */}
            <ToggleGroup
              type="single"
              variant="outline"
              spacing={1.5}
              value={status ?? ALL}
              onValueChange={(v) => v && setParam('stato', v === ALL ? undefined : v)}
              aria-label={t('places.filters.status')}
              className="-m-1 flex w-auto min-w-0 [scrollbar-width:none] overflow-x-auto p-1 [&::-webkit-scrollbar]:hidden"
            >
              <StatusChip value={ALL} count={counts && counts.toVisit + counts.visited}>
                {t('places.filters.all')}
              </StatusChip>
              <StatusChip value="to_visit" count={counts?.toVisit}>
                {t('places.status.to_visit')}
              </StatusChip>
              <StatusChip value="visited" count={counts?.visited}>
                {t('places.mapView.visited')}
              </StatusChip>
            </ToggleGroup>
            <NeedsServer>
              <Link
                to="/cestino"
                aria-label={t('trash.title')}
                className="relative grid h-9 w-11 shrink-0 place-items-center rounded-full border bg-accent text-primary outline-none after:absolute after:inset-x-0 after:-inset-y-1 focus-visible:ring-3 focus-visible:ring-ring/60 lg:hidden"
              >
                <Trash aria-hidden weight="duotone" className="size-5" />
              </Link>
            </NeedsServer>
          </div>
        ) : null}

        {activeFilters ? (
          <ul className="flex flex-wrap gap-2" aria-label={t('places.filters.active')}>
            {categoryId ? (
              <FilterChip
                label={nameOf(tree.byId.get(categoryId))}
                onRemove={() => setParam('categoria', undefined)}
                removeLabel={t('places.filters.remove', { name: nameOf(tree.byId.get(categoryId)) })}
              />
            ) : null}
            {city ? (
              <FilterChip
                label={city}
                onRemove={() => setParam('citta', undefined)}
                removeLabel={t('places.filters.remove', { name: city })}
              />
            ) : null}
            {tags.map((tag) => (
              <FilterChip
                key={tag}
                label={tag}
                onRemove={() => setParam('etichette', tags.filter((x) => x !== tag).join(','))}
                removeLabel={t('places.filters.remove', { name: tag })}
              />
            ))}
            {minRating ? (
              <FilterChip
                label={minRatingLabel}
                onRemove={() => setParam('voto', undefined)}
                removeLabel={t('places.filters.remove', {
                  name: minRatingLabel,
                })}
              />
            ) : null}
          </ul>
        ) : null}
      </search>

      {/* The states above already say how many places there are: in sight only for the results of a search. */}
      <p className={filtered ? 'mb-3 h-5 text-sm text-muted-foreground' : 'sr-only'} aria-live="polite">
        {first && !updating
          ? filtered
            ? t('places.list.results', { count: total })
            : t('places.list.count', { count: ownTotal })
          : ''}
      </p>

      {showTop && top.data ? <TopPlaces items={top.data.items} categoryOf={(id) => tree.byId.get(id)} /> : null}
      {byDistance && noPosition ? (
        <p role="alert" className="mb-4 rounded-2xl border border-dashed p-4 text-sm">
          {t('places.mapView.noPosition')}
        </p>
      ) : null}

      <p role="status" className="sr-only">
        {updating ? t('places.list.updating') : ''}
      </p>

      {/* An empty previous answer is not worth keeping: "no places" would flash while a filter is removed. */}
      {list.isPending || (updating && items.length === 0) ? (
        <LoadingBlock>
          <ul className={cn('grid gap-3', GRID[prefs.listView])}>
            {[0, 1, 2, 3].map((i) =>
              isCards(prefs.listView) ? (
                <li key={i} className="overflow-hidden rounded-2xl border bg-card">
                  <Skeleton className="aspect-4/3 w-full rounded-none" />
                  <div className="space-y-2 p-3">
                    <Skeleton className={i % 2 ? 'h-4 w-1/2' : 'h-4 w-2/3'} />
                    <Skeleton className="h-3 w-1/3" />
                  </div>
                </li>
              ) : (
                <li key={i} className="flex h-[5.5rem] items-center gap-3 rounded-2xl border bg-card px-4">
                  <Skeleton className="size-12 shrink-0 rounded-xl" />
                  <div className="flex-1 space-y-2">
                    <Skeleton className={i % 2 ? 'h-4 w-1/2' : 'h-4 w-2/3'} />
                    <Skeleton className="h-3 w-1/3" />
                  </div>
                  <Skeleton className="size-11 shrink-0 rounded-full" />
                </li>
              ),
            )}
          </ul>
        </LoadingBlock>
      ) : list.isLoadingError ? (
        <LoadError onRetry={() => void list.refetch()}>{t('places.list.error')}</LoadError>
      ) : items.length === 0 ? (
        filtered ? (
          <EmptyState art={NoResultsArt} title={t('places.list.noResultsTitle')}>
            {t('places.list.noResultsText')}
          </EmptyState>
        ) : (
          <div className="space-y-4">
            <EmptyState
              art={mode === 'to_visit' ? ToVisitArt : PlacesArt}
              title={mode === 'to_visit' ? t('pages.toVisit.emptyTitle') : t('pages.places.emptyTitle')}
            >
              {mode === 'to_visit' ? t('pages.toVisit.emptyText') : t('pages.places.emptyText')}
            </EmptyState>
            <div className="flex flex-wrap justify-center gap-2">
              <NeedsServer>
                <Button asChild className="h-11">
                  <Link to="/aggiungi">
                    <Plus aria-hidden weight="bold" className="size-5" />
                    {t('places.list.addFirst')}
                  </Link>
                </Button>
              </NeedsServer>
              <NeedsServer>
                <Button asChild variant="outline" className="h-11">
                  <Link to="/importa">{t('places.import.title')}</Link>
                </Button>
              </NeedsServer>
            </div>
          </div>
        )
      ) : onMap ? (
        <MapView
          filters={filters}
          onVisit={setVisiting}
          // What is left of the screen: the tabs are only in "Luoghi".
          className={
            mode === 'all'
              ? 'h-[calc(100dvh-19.75rem)] lg:h-[calc(100dvh-17.25rem)]'
              : 'h-[calc(100dvh-16.5rem)] lg:h-[calc(100dvh-14rem)]'
          }
        />
      ) : (
        <>
          <ul
            className={cn('grid gap-3', GRID[prefs.listView], updating && 'opacity-60')}
            aria-label={title}
            aria-busy={updating}
          >
            {items.map((place) => {
              const category = tree.byId.get(place.categoryId);
              return (
                <PlaceCard
                  key={place.id}
                  place={place}
                  category={category}
                  categoryName={nameOf(category)}
                  layout={isCards(prefs.listView) ? 'card' : 'row'}
                  onVisit={setVisiting}
                />
              );
            })}
          </ul>
          {list.isFetchNextPageError ? (
            <p role="alert" className="mt-4 text-center text-destructive">
              {errorText(t, list.error)}
            </p>
          ) : null}
          {list.hasNextPage ? (
            <div className="mt-4 text-center">
              <Button
                variant="secondary"
                className="h-11"
                onClick={() => void list.fetchNextPage()}
                disabled={list.isFetchingNextPage || updating}
              >
                {t('places.list.more')}
              </Button>
            </div>
          ) : null}
        </>
      )}
      {visiting ? (
        <VisitDialog
          place={visiting}
          open
          onOpenChange={(open) => !open && setVisiting(null)}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            focusAfterVisit(visiting.id);
          }}
        />
      ) : null}
    </>
  );
}

/** The places of the list on a map: all of them, not one page at a time. */
function MapView({
  filters,
  onVisit,
  className,
}: {
  filters: PlaceMapQuery;
  onVisit: (place: PlaceSummary) => void;
  className: string;
}) {
  const { t } = useTranslation();
  const { tree, nameOf } = useCategoryTree();
  const config = useMapConfig();
  const viewKey = listParams(filters);
  const pins = useQuery({
    queryKey: [...PLACES_KEY, 'map', viewKey],
    queryFn: () => placesApi.map(filters),
    placeholderData: keepPreviousData,
  });
  const loading = (
    <LoadingBlock>
      <Skeleton className={cn('min-h-80 w-full rounded-2xl', className)} />
    </LoadingBlock>
  );
  if (pins.isLoadingError || config.isLoadingError) {
    return (
      <LoadError onRetry={() => void Promise.all([pins.refetch(), config.refetch()])}>
        {t('places.mapView.error')}
      </LoadError>
    );
  }
  if (!pins.data || !config.data) return loading;
  if (pins.data.items.length === 0) {
    return pins.isPlaceholderData ? (
      loading
    ) : (
      <EmptyState art={NoResultsArt} title={t('places.mapView.emptyTitle')}>
        {t('places.mapView.emptyText')}
      </EmptyState>
    );
  }
  return (
    <Suspense fallback={loading}>
      <PlacesMap
        config={config.data}
        pins={pins.data.items}
        viewKey={viewKey}
        withoutPosition={pins.data.withoutPosition}
        categoryOf={(id) => tree.byId.get(id)}
        nameOf={nameOf}
        onVisit={onVisit}
        className={className}
      />
    </Suspense>
  );
}

/**
 * The "Filtri" button and its sheet. The open state lives here, not in the page: opening the sheet must not
 * re-render the whole list of places, which made the sheet stutter on phones.
 */
function Filters({
  activeCount,
  onApply,
  ...sheet
}: {
  activeCount: number;
  values: FilterValues;
  onApply: (values: FilterValues) => void;
  showRating: boolean;
  showView: boolean;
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

function FilterChip({ label, onRemove, removeLabel }: { label: string; onRemove: () => void; removeLabel: string }) {
  return (
    <li className="flex h-9 max-w-full items-center gap-1 rounded-full bg-accent pr-1 pl-3 text-sm font-medium">
      <span className="truncate">{label}</span>
      <button
        type="button"
        onClick={onRemove}
        aria-label={removeLabel}
        className="grid size-8 shrink-0 place-items-center rounded-full outline-none hover:bg-background/60 focus-visible:ring-3 focus-visible:ring-ring/60"
      >
        <X aria-hidden weight="bold" className="size-4" />
      </button>
    </li>
  );
}

interface FilterValues {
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
  defaultSort,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  values: FilterValues;
  onApply: (values: FilterValues) => void;
  showRating: boolean;
  showView: boolean;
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
          <SheetTitle>{t('places.filters.title')}</SheetTitle>
          <SheetDescription>{t('places.filters.description')}</SheetDescription>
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

function StatusChip({ value, count, children }: { value: string; count: number | undefined; children: ReactNode }) {
  return (
    <ToggleGroupItem
      value={value}
      className="relative h-9 w-auto shrink-0 rounded-full bg-card shadow-none after:absolute after:inset-x-0 after:-inset-y-1 data-[state=on]:border-transparent data-[state=on]:bg-foreground data-[state=on]:text-background"
    >
      {children}
      {count === undefined ? null : <span className="opacity-75">{count}</span>}
    </ToggleGroupItem>
  );
}
