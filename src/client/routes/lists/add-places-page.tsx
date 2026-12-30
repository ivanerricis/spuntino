import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';
import { TextBackLink } from '@/components/back-link';
import { LoadError } from '@/components/load-error';
import { LoadingBlock, RowsSkeleton } from '@/components/loading-skeletons';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { listDetailKey, listsApi, isGone } from '@/lib/lists';
import { FROM_COPY } from '@/lib/offline';
import { ListGone } from './gone';
import { ListPlaceForm } from './list-place-form';
import { PickPlaces } from './pick-places';
import { useLeaveList } from './use-new-places';

export function AddToListPage() {
  const { id = '' } = useParams();
  return <AddPlaces key={id} id={id} />;
}

const SEGMENT =
  'h-10 flex-1 rounded-full border-0 text-sm font-semibold shadow-none data-[state=off]:text-muted-foreground data-[state=on]:bg-accent data-[state=on]:text-accent-foreground';

/** From my places, many at once, or a new one written here. */
function AddPlaces({ id }: { id: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  useLeaveList(id);
  const detail = useQuery({ queryKey: listDetailKey(id), queryFn: () => listsApi.detail(id), ...FROM_COPY });
  const [source, setSource] = useState<'own' | 'new'>('own');
  // Once opened the new place form stays, hidden: looking at my places loses nothing of what was typed.
  const [wrote, setWrote] = useState(false);
  // Here, so that it survives a look at the other side.
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());

  if (isGone(detail.error)) return <ListGone />;
  if (detail.isPending) {
    return (
      <LoadingBlock>
        <RowsSkeleton rows={4} />
      </LoadingBlock>
    );
  }
  if (detail.isLoadingError) {
    return <LoadError onRetry={() => void detail.refetch()}>{t('lists.detail.error')}</LoadError>;
  }

  return (
    <>
      <TextBackLink to={`/liste/${id}`} className="mb-1">
        {detail.data.name}
      </TextBackLink>
      <h1 className="mb-3 font-heading text-2xl font-semibold max-lg:pr-10 lg:text-3xl">{t('lists.add.title')}</h1>
      <ToggleGroup
        type="single"
        spacing={1}
        value={source}
        onValueChange={(v) => {
          if (!v) return;
          setSource(v as 'own' | 'new');
          if (v === 'new') setWrote(true);
        }}
        aria-label={t('lists.add.source')}
        className="mb-4 flex w-full rounded-full border bg-card p-1"
      >
        <ToggleGroupItem value="own" className={SEGMENT}>
          {t('lists.add.own')}
        </ToggleGroupItem>
        <ToggleGroupItem value="new" className={SEGMENT}>
          {t('lists.add.fresh')}
        </ToggleGroupItem>
      </ToggleGroup>
      <div hidden={source !== 'own'}>
        <PickPlaces listId={id} selected={selected} setSelected={setSelected} />
      </div>
      {wrote ? (
        <div hidden={source !== 'new'}>
          <p className="mb-3 text-sm text-muted-foreground">{t('lists.place.newIntro')}</p>
          <ListPlaceForm listId={id} onCancel={() => void navigate(`/liste/${id}`)} />
        </div>
      ) : null}
    </>
  );
}
