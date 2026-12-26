import {
  FunnelSimple,
  ListBullets,
  MagnifyingGlass,
  MapTrifold,
  Plus,
  Rows,
  SquaresFour,
  Trash,
  X,
} from '@phosphor-icons/react';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useSearchParams } from 'react-router';
import {
  LIST_SORTS,
  type ListSort,
  type PlaceListQuery,
  type PlaceMapQuery,
  type PlaceSort,
  type PlaceStatus,
  type PlaceSummary,
} from '@shared/places';
import { LoadError } from '@/components/load-error';
import { EmptyState } from '@/components/empty-state';
import { NoResultsArt, PlacesArt, ToVisitArt } from '@/components/illustrations';
import { CategoryIcon } from '@/components/places/category-icon';
import { PlaceCard } from '@/components/places/place-card';
import { TopPlaces } from '@/components/places/top-places';
import { VisitDialog } from '@/components/places/visit-dialog';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { LoadingBlock } from '@/components/loading-skeletons';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useCategoryTree } from '@/lib/categories';
import { useFormat } from '@/lib/format';
import { listParams, placesApi, PLACES_KEY, useTopPlaces } from '@/lib/places';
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
  const onMap = params.get('vista') === 'mappa';
  const byDistance = sort === 'distance' && !onMap;
  const { position, failed: noPosition } = usePosition(byDistance);
  const categoryId = params.get('categoria') ?? undefined;
  const city = params.get('citta') ?? undefined;
  const minRatingParam = Number(params.get('voto'));
  // Places still to visit have no rating: there the filter is neither applied nor shown. It stays in the URL.
  const ratingApplies = status !== 'to_visit';
  const minRating =
    ratingApplies && minRatingParam >= 0.5 && minRatingParam <= 5 && Number.isInteger(minRatingParam * 2)
      ? minRatingParam
      : undefined;

  // The URL holds the search in force; the field runs ahead of it by the debounce. `own` is what the field
  // last wrote there: any other value came from a link or back/forward, and the field follows it.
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
  }, [search, urlQ, setParams]);
  const q = urlQ.trim();

  const filters: PlaceMapQuery = { q: q || undefined, status, categoryId, city, minRating };
  const query: PlaceListQuery = {
    ...filters,
    ...(sort === 'distance' ? (byDistance && position ? { sort, ...position } : { sort: prefs.sort }) : { sort }),
  };
  const list = useInfiniteQuery({
    queryKey: [...PLACES_KEY, 'list', listParams(query)],
    queryFn: ({ pageParam }) => placesApi.list({ ...query, offset: pageParam, limit: PAGE }),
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
  const filtered = Boolean(q || categoryId || city || minRating || (mode === 'all' && status));
  const activeFilters = [categoryId, city, minRating].filter(Boolean).length;

  const minRatingLabel = minRating
    ? t('places.filters.minRatingValue', { count: minRating, value: format.rating(minRating) })
    : '';
  const title = mode === 'to_visit' ? t('pages.toVisit.title') : t('pages.places.title');
  // The favourites row only shows on the plain list: no search, no filter, no tab.
  const top = useTopPlaces();
  const showTop = !onMap && mode === 'all' && !filtered && !list.isPending && Boolean(top.data?.items.length);

  const ToggleIcon = onMap ? ListBullets : MapTrifold;

  return (
    <>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="font-heading text-3xl font-semibold text-balance">{title}</h1>
          <p className="h-6 text-muted-foreground" aria-live="polite">
            {first && !updating
              ? filtered
                ? t('places.list.results', { count: total })
                : t('places.list.count', { count: ownTotal })
              : ''}
          </p>
        </div>
        <div className="flex gap-1 lg:gap-2">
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
            <span className="sr-only lg:not-sr-only">{t(onMap ? 'places.mapView.close' : 'places.mapView.open')}</span>
          </Button>
          {/* On computers it is in the sidebar. */}
          <Button asChild variant="ghost" size="icon" className="size-11 lg:hidden">
            <Link to="/cestino" aria-label={t('trash.title')}>
              <Trash aria-hidden weight="duotone" className="size-6" />
            </Link>
          </Button>
          <Button asChild className="hidden h-11 lg:inline-flex">
            <Link to="/aggiungi">
              <Plus aria-hidden weight="bold" className="size-5" />
              {t('nav.add')}
            </Link>
          </Button>
        </div>
      </div>

      <search className="mb-4 space-y-3">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Label htmlFor={`${uid}-q`} className="sr-only">
              {t('places.list.search')}
            </Label>
            <MagnifyingGlass
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              id={`${uid}-q`}
              type="search"
              enterKeyHint="search"
              autoComplete="off"
              placeholder={t('places.list.searchPlaceholder')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-11 pl-10 text-base"
            />
          </div>
          {onMap ? null : <ViewMenu value={prefs.listView} onChange={(listView) => setPreferences({ listView })} />}
          <Filters
            activeCount={activeFilters}
            showRating={ratingApplies}
            values={{ categoryId, city, minRating, sort }}
            defaultSort={prefs.sort}
            onApply={(v) =>
              setParams(
                (prev) => {
                  const next = new URLSearchParams(prev);
                  const set = (k: string, val: string | undefined) => (val ? next.set(k, val) : next.delete(k));
                  set('categoria', v.categoryId);
                  set('citta', v.city);
                  if (ratingApplies) set('voto', v.minRating ? String(v.minRating) : undefined);
                  // The device's default order needs no parameter; any other is kept in the URL.
                  set('ordine', v.sort === prefs.sort ? undefined : v.sort);
                  return next;
                },
                { replace: true },
              )
            }
          />
        </div>

        {mode === 'all' ? (
          <ToggleGroup
            type="single"
            variant="outline"
            value={status ?? ALL}
            onValueChange={(v) => v && setParam('stato', v === ALL ? undefined : v)}
            aria-label={t('places.filters.status')}
            className="w-full sm:w-fit"
          >
            <ToggleGroupItem value={ALL} className="h-10">
              {t('places.filters.all')}
            </ToggleGroupItem>
            <ToggleGroupItem value="to_visit" className="h-10">
              {t('places.status.to_visit')}
              {counts ? <span className="text-muted-foreground">{counts.toVisit}</span> : null}
            </ToggleGroupItem>
            <ToggleGroupItem value="visited" className="h-10">
              {t('places.status.visited')}
              {counts ? <span className="text-muted-foreground">{counts.visited}</span> : null}
            </ToggleGroupItem>
          </ToggleGroup>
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
            <div className="text-center">
              <Button asChild className="h-11">
                <Link to="/aggiungi">
                  <Plus aria-hidden weight="bold" className="size-5" />
                  {t('places.list.addFirst')}
                </Link>
              </Button>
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
              ? 'h-[calc(100dvh-23rem)] lg:h-[calc(100dvh-18.5rem)]'
              : 'h-[calc(100dvh-19.5rem)] lg:h-[calc(100dvh-15rem)]'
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
  defaultSort: PlaceSort;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant="outline"
        className="relative h-11 shrink-0"
        onClick={() => setOpen(true)}
        aria-label={activeCount ? t('places.filters.openActive', { count: activeCount }) : t('places.filters.open')}
      >
        <FunnelSimple aria-hidden weight="duotone" className="size-5" />
        <span className="hidden sm:inline">{t('places.filters.title')}</span>
        {activeCount ? (
          <span
            aria-hidden
            className="grid size-5 place-items-center rounded-full bg-primary-fill text-xs text-primary-foreground"
          >
            {activeCount}
          </span>
        ) : null}
      </Button>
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
    <li className="flex h-9 items-center gap-1 rounded-full bg-accent pr-1 pl-3 text-sm font-medium">
      {label}
      <button
        type="button"
        onClick={onRemove}
        aria-label={removeLabel}
        className="grid size-8 place-items-center rounded-full outline-none hover:bg-background/60 focus-visible:ring-3 focus-visible:ring-ring/60"
      >
        <X aria-hidden weight="bold" className="size-4" />
      </button>
    </li>
  );
}

interface FilterValues {
  categoryId: string | undefined;
  city: string | undefined;
  minRating: number | undefined;
  sort: ListSort;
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
  defaultSort,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  values: FilterValues;
  onApply: (values: FilterValues) => void;
  showRating: boolean;
  defaultSort: PlaceSort;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const { tree, nameOf } = useCategoryTree();
  const format = useFormat();
  // Loaded with the page, not when the sheet opens: an answer arriving mid-slide re-rendered the sheet.
  // Changes to places invalidate it (PLACES_KEY), so a long staleTime is safe.
  const cities = useQuery({ queryKey: [...PLACES_KEY, 'cities'], queryFn: placesApi.cities, staleTime: 5 * 60_000 });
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
            <Select
              value={draft.categoryId ?? NONE}
              onValueChange={(v) => setDraft((d) => ({ ...d, categoryId: v === NONE ? undefined : v }))}
            >
              <SelectTrigger id={`${uid}-cat`} className="h-11 w-full text-base">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>{t('places.filters.anyCategory')}</SelectItem>
                {tree.macros.map((macro) => (
                  <SelectGroup key={macro.id}>
                    <SelectLabel>{nameOf(macro)}</SelectLabel>
                    <SelectItem value={macro.id}>
                      <CategoryIcon name={macro.icon} className="size-4" />
                      {t('places.filters.allOf', { name: nameOf(macro) })}
                    </SelectItem>
                    {tree.childrenOf(macro.id).map((sub) => (
                      <SelectItem key={sub.id} value={sub.id}>
                        <CategoryIcon name={sub.icon} className="size-4" />
                        {nameOf(sub)}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor={`${uid}-city`} className="text-base">
              {t('places.fields.city')}
            </Label>
            <Select
              value={draft.city ?? NONE}
              onValueChange={(v) => setDraft((d) => ({ ...d, city: v === NONE ? undefined : v }))}
            >
              <SelectTrigger id={`${uid}-city`} className="h-11 w-full text-base">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>{t('places.filters.anyCity')}</SelectItem>
                {(cities.data?.cities ?? []).map((c) => (
                  <SelectItem key={c} value={c}>
                    {c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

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
        </div>
        <SheetFooter className="flex-row gap-2">
          <Button
            type="button"
            variant="ghost"
            className="h-11 flex-1"
            onClick={() =>
              setDraft({ categoryId: undefined, city: undefined, minRating: undefined, sort: defaultSort })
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

/** Layout of the list (device preference): automatic rows, or 1 to 4 columns. Same choice as in Aspetto. */
function ViewMenu({ value, onChange }: { value: ListView; onChange: (v: ListView) => void }) {
  const { t } = useTranslation();
  const label = (v: ListView) =>
    v === 'auto' ? t('places.view.auto') : t('places.view.columns', { count: Number(v) });
  const IconCmp = isCards(value) ? SquaresFour : Rows;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className="h-11 shrink-0"
          aria-label={t('places.view.open', { current: label(value) })}
        >
          <IconCmp aria-hidden weight="duotone" className="size-5" />
          <span className="hidden sm:inline">{t('places.view.title')}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel>{t('places.view.title')}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={value} onValueChange={(v) => onChange(v as ListView)}>
          {LIST_VIEWS.map((v) => (
            <DropdownMenuRadioItem key={v} value={v} className="min-h-11">
              {label(v)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
