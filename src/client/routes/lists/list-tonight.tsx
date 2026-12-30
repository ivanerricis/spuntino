import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { distinctWords } from '@shared/local-places';
import type { ListDetail, ListPlaceDto } from '@shared/lists';
import { CategoryFilterSelect, CitySelect } from '@/components/places/filter-selects';
import { PickedPlace, PickerPanel, TonightButton, TonightSheet } from '@/components/places/tonight';
import { useCategoryTree } from '@/lib/categories';
import { Opinions } from './opinions';
import { visibleOpinions } from './visible-opinions';

type Source = 'to_try' | 'tried';

/**
 * "Dove mangio stasera?" in a shared list: the same sheet as in "I tuoi luoghi", but the pick is made here, among the
 * places of the list already on screen.
 */
export function ListTonight({ list, places }: { list: ListDetail; places: ListPlaceDto[] | undefined }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  // Outlives the sheet: opening it again does not show the same place.
  const [last, setLast] = useState<string>();
  return (
    <TonightSheet
      open={open}
      onOpenChange={setOpen}
      description={t('lists.tonight.description', { list: list.name })}
      button={<TonightButton onClick={() => setOpen(true)} disabled={!places} />}
    >
      {places ? <ListPicker list={list} places={places} last={last} onPick={setLast} /> : null}
    </TonightSheet>
  );
}

/** One at random, leaving out the one just seen when there is another. */
function draw(pool: ListPlaceDto[], seen: string | undefined): ListPlaceDto | undefined {
  const others = pool.filter((p) => p.id !== seen);
  const from = others.length ? others : pool;
  return from[Math.floor(Math.random() * from.length)];
}

function ListPicker({
  list,
  places,
  last,
  onPick,
}: {
  list: ListDetail;
  places: ListPlaceDto[];
  last: string | undefined;
  onPick: (id: string) => void;
}) {
  const { t } = useTranslation();
  const { tree } = useCategoryTree();

  const poolFor = (from: Source, categoryId: string | undefined, city: string | undefined) =>
    places.filter(
      (p) =>
        p.tried === (from === 'tried') &&
        // A macro-category takes its subcategories with it.
        (!categoryId || p.categoryId === categoryId || tree.byId.get(p.categoryId)?.parentId === categoryId) &&
        (!city || p.city?.toLowerCase() === city.toLowerCase()),
    );

  // The place is held as it was drawn: a list read again must not swap it under the eyes.
  const [state, setState] = useState(() => {
    const from: Source = places.some((p) => !p.tried) ? 'to_try' : 'tried';
    const place = draw(poolFor(from, undefined, undefined), last);
    return {
      from,
      categoryId: undefined as string | undefined,
      city: undefined as string | undefined,
      place,
      seen: place?.id,
    };
  });
  const { from, categoryId, city, place, seen } = state;
  const pool = poolFor(from, categoryId, city);

  const pick = (change: Partial<Pick<typeof state, 'from' | 'categoryId' | 'city'>>) => {
    const next = { from, categoryId, city, ...change };
    const drawn = draw(poolFor(next.from, next.categoryId, next.city), seen);
    setState({ ...next, place: drawn, seen: drawn?.id ?? seen });
  };
  useEffect(() => {
    if (seen) onPick(seen);
  }, [seen, onPick]);

  const opinions = place ? visibleOpinions(place, list.members) : [];

  return (
    <PickerPanel<Source>
      sources={[
        { value: 'to_try', label: t('lists.detail.toTry') },
        { value: 'tried', label: t('lists.detail.tried') },
      ]}
      from={from}
      onFrom={(value) => pick({ from: value })}
      filters={
        <>
          <CategoryFilterSelect
            className="text-sm"
            aria-label={t('places.fields.category')}
            only={new Set(places.map((p) => p.categoryId))}
            value={categoryId}
            onChange={(value) => pick({ categoryId: value })}
          />
          <CitySelect
            className="text-sm"
            aria-label={t('places.fields.city')}
            cities={distinctWords(places.map((p) => p.city))}
            value={city}
            onChange={(value) => pick({ city: value })}
          />
        </>
      }
      canNext={Boolean(place) && pool.some((p) => p.id !== place?.id)}
      onNext={() => pick({})}
    >
      {place ? (
        <PickedPlace place={place} to={`/liste/${list.id}/luoghi/${place.id}`} only={pool.length === 1}>
          {opinions.length ? (
            <div className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-sm">
              <Opinions opinions={opinions} />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t('lists.detail.noOpinion')}</p>
          )}
        </PickedPlace>
      ) : (
        <p className="text-muted-foreground">
          {t(from === 'tried' ? 'lists.tonight.noneTried' : 'places.tonight.none_to_visit')}
        </p>
      )}
    </PickerPanel>
  );
}
