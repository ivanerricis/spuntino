import { DotsThree, Plus, UserPlus } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import type { ListDetail } from '@shared/lists';
import { TextBackLink } from '@/components/back-link';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { EmptyState } from '@/components/empty-state';
import { PlacesArt } from '@/components/illustrations';
import { LoadError } from '@/components/load-error';
import { LoadingBlock, RowsSkeleton } from '@/components/loading-skeletons';
import { StatusChip } from '@/components/places/status-chip';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup } from '@/components/ui/toggle-group';
import { errorText, useMe } from '@/lib/auth';
import { useCategoryTree } from '@/lib/categories';
import { invalidateLists, listDetailKey, listKey, listPlacesKey, listsApi, listsIndexKey, isGone } from '@/lib/lists';
import { ListGone } from './gone';
import { ListPlaceRow } from './list-row';
import { NameDialog } from './name-dialog';
import { Faces } from './people';
import { useWho } from './use-who';
import { PeopleSheet } from './people-sheet';
import { useNewPlaces } from './use-new-places';

export function ListPage() {
  const { id = '' } = useParams();
  // A page of its own for each list: nothing open on one stays for another.
  return <ListView key={id} id={id} />;
}

const FILTERS = { 'da-provare': false, provati: true } as const;

function ListView({ id }: { id: string }) {
  const { t } = useTranslation();
  const detail = useQuery({
    queryKey: listDetailKey(id),
    queryFn: () => listsApi.detail(id),
    refetchOnMount: 'always',
  });
  const places = useQuery({
    queryKey: listPlacesKey(id),
    queryFn: () => listsApi.places(id),
    refetchOnMount: 'always',
  });
  const fresh = useNewPlaces(id, places.data, places.isFetchedAfterMount && places.isSuccess);
  const { tree, nameOf } = useCategoryTree();
  const [params, setParams] = useSearchParams();
  const [dialog, setDialog] = useState<'people' | 'rename' | 'leave' | 'delete' | null>(null);

  if (isGone(detail.error) || isGone(places.error)) return <ListGone />;
  const back = <TextBackLink to="/liste">{t('lists.detail.back')}</TextBackLink>;
  if (detail.isPending) {
    return (
      <>
        {back}
        <LoadingBlock>
          <Skeleton className="mb-3 h-8 w-40" />
          <Skeleton className="mb-4 h-11 w-full" />
        </LoadingBlock>
        <RowsSkeleton />
      </>
    );
  }
  if (detail.isLoadingError) {
    return (
      <>
        {back}
        <LoadError onRetry={() => void detail.refetch()}>{t('lists.detail.error')}</LoadError>
      </>
    );
  }

  const list = detail.data;
  const filter = params.get('stato') ?? '';
  const tried = filter in FILTERS ? FILTERS[filter as keyof typeof FILTERS] : undefined;
  const items = places.data?.items ?? [];
  const shown = tried === undefined ? items : items.filter((p) => p.tried === tried);
  const counts = places.data?.counts;

  return (
    <>
      {back}
      <h1 className="font-heading text-2xl font-semibold wrap-anywhere max-lg:pr-10 lg:text-3xl">{list.name}</h1>
      <Header list={list} count={places.data?.items.length ?? list.placeCount} onDialog={setDialog} />

      <div className="mb-4 flex flex-wrap gap-2">
        <Button asChild className="h-11 flex-1">
          <Link to={`/liste/${id}/aggiungi`}>
            <Plus aria-hidden weight="bold" className="size-5" />
            {t('lists.detail.add')}
          </Link>
        </Button>
        {list.isOwner ? (
          <Button variant="outline" className="h-11" onClick={() => setDialog('people')}>
            <UserPlus aria-hidden weight="duotone" className="size-5" />
            {t('lists.detail.invite')}
          </Button>
        ) : null}
      </div>

      {places.isPending ? (
        <RowsSkeleton />
      ) : places.isLoadingError ? (
        <LoadError onRetry={() => void places.refetch()}>{t('lists.detail.error')}</LoadError>
      ) : items.length === 0 ? (
        <EmptyState art={PlacesArt} title={t('lists.detail.emptyTitle')}>
          {t('lists.detail.emptyText')}
        </EmptyState>
      ) : (
        <>
          <ToggleGroup
            type="single"
            variant="outline"
            spacing={1.5}
            value={filter in FILTERS ? filter : 'all'}
            onValueChange={(v) => v && setParams(v === 'all' ? {} : { stato: v }, { replace: true })}
            aria-label={t('lists.detail.filter')}
            className="-m-1 mb-3 flex w-auto max-w-[calc(100%+0.5rem)] [scrollbar-width:none] overflow-x-auto p-1 [&::-webkit-scrollbar]:hidden"
          >
            <StatusChip value="all" count={items.length}>
              {t('lists.detail.all')}
            </StatusChip>
            <StatusChip value="da-provare" count={counts?.toTry}>
              {t('lists.detail.toTry')}
            </StatusChip>
            <StatusChip value="provati" count={counts?.tried}>
              {t('lists.detail.tried')}
            </StatusChip>
          </ToggleGroup>
          <p className="sr-only" aria-live="polite">
            {t('lists.count', { count: shown.length })}
          </p>
          {shown.length === 0 ? (
            <p className="rounded-2xl border border-dashed p-6 text-center text-muted-foreground">
              {t(tried ? 'lists.detail.noneTried' : 'lists.detail.noneToTry')}
            </p>
          ) : (
            <ul className="grid grid-cols-1 gap-3 md:grid-cols-2" aria-label={list.name}>
              {shown.map((place) => {
                const category = tree.byId.get(place.categoryId);
                return (
                  <ListPlaceRow
                    key={place.id}
                    listId={id}
                    place={place}
                    category={category}
                    categoryName={nameOf(category)}
                    members={list.members}
                    isNew={place.isNew || fresh.has(place.id)}
                  />
                );
              })}
            </ul>
          )}
        </>
      )}

      <ListDialogs list={list} dialog={dialog} onClose={() => setDialog(null)} />
    </>
  );
}

type Dialogs = 'people' | 'rename' | 'leave' | 'delete';

/** Who is in the list, and the menu of what can be done with it. */
function Header({ list, count, onDialog }: { list: ListDetail; count: number; onDialog: (d: Dialogs) => void }) {
  const { t } = useTranslation();
  const who = useWho()(list.members);
  return (
    <div className="mt-1 mb-4 flex items-center gap-2">
      <button
        type="button"
        onClick={() => onDialog('people')}
        aria-label={t('lists.detail.openPeople', { who })}
        className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg text-left text-sm text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
      >
        <Faces people={list.members} className="size-8" />
        <span className="min-w-0 wrap-anywhere">
          {t('lists.detail.people', { who, places: t('lists.count', { count }) })}
        </span>
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button id="list-menu" variant="ghost" size="icon" className="size-11" aria-label={t('lists.detail.more')}>
            <DotsThree aria-hidden weight="bold" className="size-6" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem className="min-h-11" onSelect={() => onDialog('people')}>
            {t('lists.detail.menuPeople')}
          </DropdownMenuItem>
          {list.isOwner ? (
            <DropdownMenuItem className="min-h-11" onSelect={() => onDialog('rename')}>
              {t('lists.detail.rename')}
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem className="min-h-11" onSelect={() => onDialog('leave')}>
            {t('lists.detail.leave')}
          </DropdownMenuItem>
          {list.isOwner ? (
            <DropdownMenuItem className="min-h-11" variant="destructive" onSelect={() => onDialog('delete')}>
              {t('lists.detail.delete')}
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function ListDialogs({ list, dialog, onClose }: { list: ListDetail; dialog: Dialogs | null; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const me = useMe().data?.id;
  // The menu item that opened the dialog is gone: the focus goes back to the menu button.
  const toMenu = (event: Event) => {
    event.preventDefault();
    document.getElementById('list-menu')?.focus();
  };

  // Away first, then the cache: a list still on screen would ask for itself and show "not available".
  const away = async (message: string) => {
    await navigate('/liste', { replace: true });
    qc.removeQueries({ queryKey: listKey(list.id) });
    await qc.invalidateQueries({ queryKey: listsIndexKey });
    toast.success(message);
  };
  const failed = (err: unknown) => toast.error(errorText(t, err));
  const rename = useMutation({
    mutationFn: (name: string) => listsApi.rename(list.id, name),
    onSuccess: async (saved) => {
      qc.setQueryData(listDetailKey(list.id), saved);
      onClose();
      toast.success(t('lists.detail.renamed'));
      await invalidateLists(qc);
    },
    onError: failed,
  });
  const leave = useMutation({
    mutationFn: () => listsApi.leave(list.id),
    onSuccess: () => away(t('lists.detail.left', { list: list.name })),
    onError: failed,
  });
  const remove = useMutation({
    mutationFn: () => listsApi.remove(list.id),
    onSuccess: () => away(t('lists.detail.deleted')),
    onError: failed,
  });
  const alone = list.members.every((m) => m.userId === me);

  return (
    <>
      {dialog === 'people' ? <PeopleSheet list={list} onClose={onClose} /> : null}
      {dialog === 'rename' ? (
        <NameDialog
          title={t('lists.detail.renameTitle')}
          text={t('lists.detail.renameText')}
          action={t('common.save')}
          initial={list.name}
          pending={rename.isPending}
          onSubmit={(name) => rename.mutate(name)}
          onClose={onClose}
          onCloseAutoFocus={toMenu}
        />
      ) : null}
      <ConfirmDialog
        open={dialog === 'leave'}
        title={t('lists.detail.leaveTitle', { list: list.name })}
        text={t(
          alone
            ? 'lists.detail.leaveAloneText'
            : list.isOwner
              ? 'lists.detail.leaveOwnerText'
              : 'lists.detail.leaveText',
        )}
        action={t('lists.detail.leaveConfirm')}
        destructive
        onClose={onClose}
        onConfirm={() => leave.mutate()}
        onCloseAutoFocus={toMenu}
      />
      <ConfirmDialog
        open={dialog === 'delete'}
        title={t('lists.detail.deleteTitle', { list: list.name })}
        text={t('lists.detail.deleteText')}
        action={t('lists.detail.deleteConfirm')}
        destructive
        onClose={onClose}
        onConfirm={() => remove.mutate()}
        onCloseAutoFocus={toMenu}
      />
    </>
  );
}
