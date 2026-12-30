import { MagnifyingGlass } from '@phosphor-icons/react';
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { LIST_ADD_MAX, type ListAddOwnResponse } from '@shared/lists';
import type { PlaceListQuery, PlaceSummary } from '@shared/places';
import { EmptyState } from '@/components/empty-state';
import { NoResultsArt, PlacesArt } from '@/components/illustrations';
import { LoadError } from '@/components/load-error';
import { LoadingBlock, RowsSkeleton } from '@/components/loading-skeletons';
import { CategoryIcon } from '@/components/places/category-icon';
import { Filters, type FilterValues } from '@/components/places/filters';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { errorText } from '@/lib/auth';
import { useCategoryTree } from '@/lib/categories';
import { invalidateLists, listsApi } from '@/lib/lists';
import { listParams, placesApi, PLACES_KEY } from '@/lib/places';
import { useDebounced } from '@/lib/use-debounced';

const PAGE = 30;
/** The most the places API gives at once, for "select all". */
const ALL_PAGE = 100;

const NO_FILTERS: FilterValues = {
  categoryId: undefined,
  city: undefined,
  tags: [],
  minRating: undefined,
  sort: 'recent',
  view: 'auto',
};

const NOTHING: ListAddOwnResponse = { added: 0, linked: 0, alreadyThere: 0 };

/** "3 aggiunti, 1 collegato". */
function useSummary() {
  const { t } = useTranslation();
  return (sum: ListAddOwnResponse) =>
    [
      sum.added ? t('lists.add.added', { count: sum.added }) : null,
      sum.linked ? t('lists.add.linked', { count: sum.linked }) : null,
      sum.alreadyThere ? t('lists.add.there', { count: sum.alreadyThere }) : null,
    ]
      .filter(Boolean)
      .join(', ') || t('lists.add.nothing');
}

/**
 * My places, to tick: with the same search and filters as my list, "select all" over all the results (not only the
 * ones loaded), and the choice kept while searching.
 */
export function PickPlaces({
  listId,
  selected,
  setSelected,
}: {
  listId: string;
  selected: ReadonlySet<string>;
  setSelected: Dispatch<SetStateAction<ReadonlySet<string>>>;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const summary = useSummary();
  const { tree, nameOf } = useCategoryTree();
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const [filters, setFilters] = useState(NO_FILTERS);
  const query: PlaceListQuery = {
    q: q || undefined,
    categoryId: filters.categoryId,
    city: filters.city,
    tags: filters.tags.join(',') || undefined,
    minRating: filters.minRating,
  };
  const key = listParams(query);
  const list = useInfiniteQuery({
    queryKey: [...PLACES_KEY, 'pick-for-list', key],
    queryFn: ({ pageParam }) => placesApi.list({ ...query, offset: pageParam, limit: PAGE }),
    initialPageParam: 0,
    placeholderData: keepPreviousData,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((n, p) => n + p.items.length, 0);
      return loaded < last.total ? loaded : undefined;
    },
  });
  const own = useQuery({
    queryKey: ['lists', listId, 'own'],
    queryFn: () => listsApi.ownPlaces(listId),
    refetchOnMount: 'always',
  });
  const inList = new Set(own.data?.inList);
  const matching = new Set(own.data?.matching);

  // "Select all" reads every page: a search changed meanwhile must not get the old answer.
  const current = useRef(key);
  useEffect(() => {
    current.current = key;
  }, [key]);
  const selectAll = useMutation({
    mutationFn: async () => {
      const asked = key;
      const ids: string[] = [];
      for (let offset = 0; ;) {
        const page = await placesApi.list({ ...query, offset, limit: ALL_PAGE });
        ids.push(...page.items.map((p) => p.id));
        offset += page.items.length;
        if (page.items.length === 0 || offset >= page.total) break;
      }
      return current.current === asked ? ids : [];
    },
    onSuccess: (ids) => setSelected((s) => new Set([...s, ...ids.filter((id) => !inList.has(id))])),
    onError: () => toast.error(t('lists.add.selectAllError')),
  });

  // What the groups already sent gave, kept when one fails: "the rest" is what is still ticked.
  const [sent, setSent] = useState({ sum: NOTHING, done: 0, total: 0 });
  const add = useMutation({
    mutationFn: async () => {
      const ids = [...selected].filter((id) => !inList.has(id));
      let sum = NOTHING;
      setSent({ sum, done: 0, total: ids.length });
      for (let i = 0; i < ids.length; i += LIST_ADD_MAX) {
        const group = ids.slice(i, i + LIST_ADD_MAX);
        const res = await listsApi.addOwn(listId, group);
        sum = {
          added: sum.added + res.added,
          linked: sum.linked + res.linked,
          alreadyThere: sum.alreadyThere + res.alreadyThere,
        };
        setSent({ sum, done: i + group.length, total: ids.length });
        setSelected((s) => new Set([...s].filter((id) => !group.includes(id))));
      }
      return sum;
    },
    onSuccess: async (sum) => {
      await invalidateLists(qc);
      toast.success(summary(sum));
      void navigate(`/liste/${listId}`);
    },
    onError: () => invalidateLists(qc),
  });

  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const total = list.data?.pages[0]?.total ?? 0;
  const filtered = Boolean(key);
  const count = [...selected].filter((id) => !inList.has(id)).length;
  const toggle = (id: string, on: boolean) =>
    setSelected((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const activeFilters = [filters.categoryId, filters.city, ...filters.tags, filters.minRating].filter(Boolean).length;

  return (
    <>
      <search>
        <div className="relative mb-2">
          <Label htmlFor={`${uid}-q`} className="sr-only">
            {t('lists.add.search')}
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
            placeholder={t('lists.add.search')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-11 rounded-full bg-card pr-14 pl-11 text-base"
          />
          <Filters
            activeCount={activeFilters}
            showRating
            showView={false}
            showSort={false}
            values={filters}
            defaultSort="recent"
            onApply={setFilters}
          />
        </div>
      </search>

      <div className="mb-2 flex min-h-11 flex-wrap items-center justify-between gap-x-3">
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {list.data ? t('lists.count', { count: total }) : ''}
          {count ? ` · ${t('lists.add.selected', { count })}` : ''}
        </p>
        <div className="ml-auto flex">
          {count ? (
            <Button variant="ghost" className="h-11" onClick={() => setSelected(new Set())} disabled={add.isPending}>
              {t('lists.add.clear')}
            </Button>
          ) : null}
          {total ? (
            <Button
              variant="ghost"
              className="h-11 font-semibold text-primary hover:text-primary"
              onClick={() => selectAll.mutate()}
              disabled={selectAll.isPending || add.isPending || own.isPending || list.isPlaceholderData}
            >
              {t(selectAll.isPending ? 'lists.add.selecting' : 'lists.add.selectAll')}
            </Button>
          ) : null}
        </div>
      </div>

      {list.isPending || own.isPending ? (
        <LoadingBlock>
          <RowsSkeleton rows={4} />
        </LoadingBlock>
      ) : list.isLoadingError || own.isLoadingError ? (
        <LoadError onRetry={() => void Promise.all([list.refetch(), own.refetch()])}>
          {t('places.list.error')}
        </LoadError>
      ) : items.length === 0 ? (
        filtered ? (
          <EmptyState art={NoResultsArt} title={t('places.list.noResultsTitle')}>
            {t('places.list.noResultsText')}
          </EmptyState>
        ) : (
          <EmptyState art={PlacesArt} title={t('lists.add.noneTitle')}>
            {t('lists.add.noneText')}
          </EmptyState>
        )
      ) : (
        <>
          <ul className="grid grid-cols-1 gap-2 md:grid-cols-2" aria-busy={list.isPlaceholderData}>
            {items.map((place) => (
              <PickRow
                key={place.id}
                place={place}
                icon={tree.byId.get(place.categoryId)?.icon}
                meta={[nameOf(tree.byId.get(place.categoryId)), place.city].filter(Boolean).join(' · ')}
                inList={inList.has(place.id)}
                matching={matching.has(place.id)}
                checked={selected.has(place.id)}
                disabled={add.isPending}
                onChange={(on) => toggle(place.id, on)}
              />
            ))}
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
                className="h-11 scroll-mb-48 lg:scroll-mb-24"
                onClick={() => void list.fetchNextPage()}
                disabled={list.isFetchingNextPage}
              >
                {t('places.list.more')}
              </Button>
            </div>
          ) : null}
        </>
      )}

      {add.isError ? (
        <p role="alert" className="mt-4 text-destructive">
          {errorText(t, add.error)} {sent.done ? t('lists.add.partial', { summary: summary(sent.sum) }) : ''}
        </p>
      ) : null}
      {total || count ? (
        // Sticky, not fixed: at the end of the page it rests under the last row instead of covering it.
        <div className="sticky bottom-[calc(6rem+env(safe-area-inset-bottom))] z-30 mt-4 lg:bottom-4">
          <Button
            className="h-12 w-full rounded-full text-base shadow-lg disabled:opacity-100 disabled:grayscale lg:mx-auto lg:flex lg:max-w-md"
            disabled={count === 0 || add.isPending}
            onClick={() => add.mutate()}
          >
            {add.isPending
              ? t('lists.add.saving', { done: sent.done, total: sent.total })
              : t('lists.add.submit', { count })}
          </Button>
        </div>
      ) : null}
    </>
  );
}

function PickRow({
  place,
  icon,
  meta,
  inList,
  matching,
  checked,
  disabled,
  onChange,
}: {
  place: PlaceSummary;
  icon: string | undefined;
  meta: string;
  inList: boolean;
  matching: boolean;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <li>
      <label className="flex min-h-17 cursor-pointer items-center gap-3 rounded-2xl border bg-card p-2.5 has-focus-visible:ring-3 has-focus-visible:ring-ring/60 has-disabled:cursor-default has-[input:checked:enabled]:border-primary has-[input:checked:enabled]:bg-accent">
        <span className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-xl bg-accent text-primary">
          {place.cover ? (
            <img
              src={place.cover.thumbUrl}
              alt=""
              width={48}
              height={48}
              loading="lazy"
              className="size-full object-cover"
            />
          ) : (
            <CategoryIcon name={icon} className="size-7" />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{place.name}</span>
          <span className="block truncate text-sm text-muted-foreground">{inList ? t('lists.add.inList') : meta}</span>
          {matching && !inList ? (
            <span className="block text-sm font-medium text-accent-foreground">{t('lists.add.matching')}</span>
          ) : null}
        </span>
        <input
          type="checkbox"
          checked={inList || checked}
          disabled={inList || disabled}
          onChange={(e) => onChange(e.target.checked)}
          // Keeps a row reached with the keyboard out from under the button and the bottom bar.
          className="size-6 shrink-0 scroll-mb-48 accent-primary lg:scroll-mb-24"
        />
      </label>
    </li>
  );
}
