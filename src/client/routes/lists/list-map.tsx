import { lazy, Suspense, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { ListDetail, ListPlaceDto } from '@shared/lists';
import { EmptyState } from '@/components/empty-state';
import { NoResultsArt } from '@/components/illustrations';
import { LoadError } from '@/components/load-error';
import { LoadingBlock } from '@/components/loading-skeletons';
import { Skeleton } from '@/components/ui/skeleton';
import { useCategoryTree } from '@/lib/categories';
import { useMapConfig } from '@/lib/profile';
import { cn } from '@/lib/utils';
import { ListPlaceRow } from './list-row';

const PlacesMap = lazy(() => import('@/components/places/places-map'));

/** What is left of the screen: title, people and states above, the legend and on phones the tabs below. */
const HEIGHT = 'h-[calc(100dvh-22rem)] lg:h-[calc(100dvh-20rem)]';

/** The places of a list on the map of "I tuoi luoghi": filled pins are the tried ones. */
export function ListMap({
  list,
  places,
  tried,
  fresh,
}: {
  list: ListDetail;
  places: ListPlaceDto[];
  /** The state filter in force. */
  tried: boolean | undefined;
  fresh: ReadonlySet<string>;
}) {
  const { t } = useTranslation();
  const { tree, nameOf } = useCategoryTree();
  const config = useMapConfig();
  // Kept between renders: new pins would redraw every marker, and lose the focus on one.
  const { shown, pins } = useMemo(() => {
    const shown = tried === undefined ? places : places.filter((p) => p.tried === tried);
    const pins = shown.flatMap((p) =>
      p.coords
        ? [
            {
              id: p.id,
              categoryId: p.categoryId,
              coords: p.coords,
              filled: p.tried,
              title: `${p.name}, ${t(p.tried ? 'lists.map.tried' : 'lists.detail.toTry')}`,
            },
          ]
        : [],
    );
    return { shown, pins };
  }, [places, tried, t]);

  const loading = (
    <LoadingBlock>
      <Skeleton className={cn('min-h-80 w-full rounded-2xl', HEIGHT)} />
    </LoadingBlock>
  );
  if (pins.length === 0) {
    return (
      <EmptyState art={NoResultsArt} title={t('places.mapView.emptyTitle')}>
        {t('lists.map.emptyText')}
      </EmptyState>
    );
  }
  if (config.isLoadingError) {
    return <LoadError onRetry={() => void config.refetch()}>{t('places.mapView.error')}</LoadError>;
  }
  if (!config.data) return loading;
  return (
    <Suspense fallback={loading}>
      <PlacesMap
        config={config.data}
        pins={pins}
        // A view of its own for each list and state, apart from those of "I tuoi luoghi".
        viewKey={`list:${list.id}:${tried ?? 'all'}`}
        withoutPosition={shown.length - pins.length}
        categoryOf={(id) => tree.byId.get(id)}
        renderCard={(id) => {
          const place = shown.find((p) => p.id === id)!;
          const category = tree.byId.get(place.categoryId);
          return (
            <ListPlaceRow
              key={id}
              listId={list.id}
              place={place}
              category={category}
              categoryName={nameOf(category)}
              members={list.members}
              isNew={place.isNew || fresh.has(id)}
              // Over the map the see-through hover colour would let the streets show in the row.
              className="has-[a:hover]:bg-accent"
            />
          );
        }}
        label={t('lists.map.label', { list: list.name })}
        filledLabel={t('lists.detail.tried')}
        hollowLabel={t('lists.detail.toTry')}
        className={HEIGHT}
      />
    </Suspense>
  );
}
