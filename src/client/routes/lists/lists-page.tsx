import { CaretRight, Plus } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';
import type { ListInviteReceived, ListSummary } from '@shared/lists';
import { Avatar } from '@/components/avatar';
import { TextBackLink } from '@/components/back-link';
import { EmptyState } from '@/components/empty-state';
import { PlacesArt } from '@/components/illustrations';
import { LoadError } from '@/components/load-error';
import { RowsSkeleton } from '@/components/loading-skeletons';
import { NeedsConnection, NeedsServer } from '@/components/offline';
import { Button } from '@/components/ui/button';
import { errorText } from '@/lib/auth';
import { useLastList } from '@/lib/last-list';
import { invalidateLists, listsApi, listsIndexKey } from '@/lib/lists';
import { FROM_COPY, NotInCopyError } from '@/lib/offline';
import { JoinDialog } from './join-dialog';
import { NameDialog } from './name-dialog';
import { useOwnOnly } from './use-own-only';
import { Faces } from './people';
import { OpinionsChoice } from './sharing';

/** The invites waiting for me, then my lists. */
export function ListsPage() {
  const { t } = useTranslation();
  const back = useLastList();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const heading = useRef<HTMLHeadingElement>(null);
  const query = useQuery({
    queryKey: listsIndexKey,
    queryFn: listsApi.index,
    refetchOnMount: 'always',
    ...FROM_COPY,
  });
  const ownOnly = useOwnOnly(query.data);
  const [creating, setCreating] = useState(false);
  const [share, setShare] = useState(false);
  const [joining, setJoining] = useState<ListInviteReceived | null>(null);

  const create = useMutation({
    mutationFn: (name: string) => listsApi.create({ name, shareOpinions: share }),
    onSuccess: async (list) => {
      await invalidateLists(qc);
      void navigate(`/liste/${list.id}`);
    },
    onError: (err) => toast.error(errorText(t, err)),
  });
  // An invite that is gone meanwhile (expired, withdrawn) leaves the page with the refetch.
  const failed = async (err: unknown) => {
    toast.error(errorText(t, err));
    setJoining(null);
    await invalidateLists(qc);
  };
  const accept = useMutation({
    mutationFn: ({ invite, shareOpinions }: { invite: ListInviteReceived; shareOpinions: boolean }) =>
      listsApi.accept(invite.id, shareOpinions),
    onSuccess: async ({ listId }, { invite }) => {
      await invalidateLists(qc);
      toast.success(t('lists.invites.joined', { list: invite.listName }));
      void navigate(`/liste/${listId}`);
    },
    onError: failed,
  });
  const refuse = useMutation({
    mutationFn: (invite: ListInviteReceived) => listsApi.refuse(invite.id),
    onSuccess: async () => {
      await invalidateLists(qc);
      toast.success(t('lists.invites.refused'));
      // Its card is gone, and the focus with it.
      heading.current?.focus();
    },
    onError: failed,
  });

  const lists = query.data?.lists ?? [];
  // Invites are of the moment: none without a connection.
  const invites = ownOnly ? [] : (query.data?.invites ?? []);
  const openCreate = () => {
    setShare(false);
    setCreating(true);
  };

  const backLink = (
    <TextBackLink to={back.to} className="mb-1">
      {t(back.titleKey)}
    </TextBackLink>
  );
  if (query.isLoadingError && query.error instanceof NotInCopyError) return <NeedsConnection back={backLink} />;

  return (
    <>
      {backLink}
      <h1 ref={heading} tabIndex={-1} className="mb-4 font-heading text-2xl font-semibold outline-none lg:text-3xl">
        {t('lists.title')}
      </h1>

      {query.isPending ? (
        <RowsSkeleton />
      ) : query.isLoadingError ? (
        <LoadError onRetry={() => void query.refetch()}>{t('lists.error')}</LoadError>
      ) : (
        <>
          {invites.length ? (
            <section aria-labelledby="invites-title" className="mb-5">
              <h2 id="invites-title" className="sr-only">
                {t('lists.invites.title')}
              </h2>
              <ul className="space-y-3">
                {invites.map((invite) => (
                  <li key={invite.id} className="rounded-2xl border border-primary/40 bg-accent p-4">
                    <div className="flex items-center gap-3">
                      <Avatar avatar={invite.from.avatar} name={invite.from.name} />
                      <p className="min-w-0 flex-1 wrap-anywhere">
                        {t('lists.invites.from', { name: invite.from.name })}{' '}
                        <b className="font-semibold">{invite.listName}</b>
                        <span className="block text-sm text-muted-foreground">
                          {t('lists.count', { count: invite.placeCount })} ·{' '}
                          {t('lists.people', { count: invite.memberCount })}
                        </span>
                      </p>
                    </div>
                    <div className="mt-3 flex gap-2">
                      <Button
                        className="h-11 flex-1"
                        onClick={() => setJoining(invite)}
                        aria-label={t('lists.invites.acceptNamed', { list: invite.listName })}
                      >
                        {t('lists.invites.accept')}
                      </Button>
                      <Button
                        variant="outline"
                        className="h-11 flex-1"
                        onClick={() => refuse.mutate(invite)}
                        disabled={refuse.isPending}
                        aria-label={t('lists.invites.refuseNamed', { list: invite.listName })}
                      >
                        {t('lists.invites.refuse')}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {lists.length ? (
            <>
              <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {lists.map((list) => (
                  <ListRow key={list.id} list={list} ownOnly={ownOnly} />
                ))}
              </ul>
              <NeedsServer>
                <Button variant="outline" className="mt-4 h-12 w-full border-dashed" onClick={openCreate}>
                  <Plus aria-hidden weight="bold" className="size-5" />
                  {t('lists.create')}
                </Button>
              </NeedsServer>
            </>
          ) : (
            <EmptyState
              art={PlacesArt}
              title={t('lists.emptyTitle')}
              action={
                <NeedsServer>
                  <Button className="h-11" onClick={openCreate}>
                    <Plus aria-hidden weight="bold" className="size-5" />
                    {t('lists.create')}
                  </Button>
                </NeedsServer>
              }
            >
              {t('lists.emptyText')}
            </EmptyState>
          )}
        </>
      )}

      {creating ? (
        <NameDialog
          title={t('lists.createTitle')}
          text={t('lists.createText')}
          action={t('lists.createAction')}
          pending={create.isPending}
          extra={(name) => (
            <OpinionsChoice listName={name || t('lists.sharing.thisList')} checked={share} onChange={setShare} />
          )}
          onSubmit={(name) => create.mutate(name)}
          onClose={() => setCreating(false)}
        />
      ) : null}
      {joining ? (
        <JoinDialog
          listName={joining.listName}
          pending={accept.isPending}
          onJoin={(shareOpinions) => accept.mutate({ invite: joining, shareOpinions })}
          onClose={() => setJoining(null)}
        />
      ) : null}
    </>
  );
}

function ListRow({ list, ownOnly }: { list: ListSummary; ownOnly: boolean }) {
  const { t } = useTranslation();
  return (
    <li className="relative flex items-center gap-3 rounded-2xl border bg-card p-4 shadow-xs has-[a:hover]:bg-accent/40">
      <div className="min-w-0 flex-1">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Link
            to={`/liste/${list.id}`}
            className="min-w-0 truncate outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-3 focus-visible:after:ring-ring/60"
          >
            {list.name}
          </Link>
          {list.newCount && !ownOnly ? (
            <span className="shrink-0 rounded-full bg-primary-fill px-2 text-xs font-semibold text-primary-foreground">
              {t('lists.newCount', { count: list.newCount })}
            </span>
          ) : null}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t('lists.count', { count: list.placeCount })}
          {/* It counts everybody's visits. */}
          {ownOnly ? null : ` · ${t('lists.tried', { count: list.triedCount })}`}
        </p>
        <p className="sr-only">{t('lists.withPeople', { names: list.members.map((m) => m.name).join(', ') })}</p>
      </div>
      <Faces people={list.members} />
      <CaretRight aria-hidden weight="bold" className="size-4 shrink-0 text-muted-foreground" />
    </li>
  );
}
