import { Copy, ShareNetwork, X } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { listInviteInput, type ListDetail, type ListMember } from '@shared/lists';
import { Avatar } from '@/components/avatar';
import { CopyButton } from '@/components/auth/copy-button';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { issuesToFields } from '@/components/form-issues';
import { NeedsServer } from '@/components/offline';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { ApiRequestError } from '@/lib/api';
import { errorText, useMe } from '@/lib/auth';
import { invalidateLists, listDetailKey, listLinkKey, listsApi } from '@/lib/lists';
import { SharingSwitch } from './sharing';
import { useReturnFocus } from './use-return-focus';

/**
 * The people of a list and my switch; for whoever created it also the invites (by username or link) and removing.
 */
export function PeopleSheet({ list, onClose }: { list: ListDetail; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const me = useMe().data?.id;
  const returnFocus = useReturnFocus('list-menu');
  const membersTitle = useRef<HTMLHeadingElement>(null);
  const [removing, setRemoving] = useState<ListMember | null>(null);

  const remove = useMutation({
    mutationFn: (person: ListMember) => listsApi.removeMember(list.id, person.userId),
    onSuccess: async (_, person) => {
      // Removing somebody also turns the link off: the new detail says so.
      await invalidateLists(qc);
      toast.success(t('lists.people.removed', { name: person.name }));
    },
    onError: (err) => toast.error(errorText(t, err)),
  });

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="bottom"
        className="max-h-[85dvh] overflow-y-auto rounded-t-3xl pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:mx-auto sm:max-w-lg"
        onCloseAutoFocus={returnFocus}
      >
        <SheetHeader className="pb-0">
          <SheetTitle className="font-heading text-xl wrap-anywhere">
            {t(list.isOwner ? 'lists.people.inviteTitle' : 'lists.people.title', { list: list.name })}
          </SheetTitle>
          <SheetDescription>{t(list.isOwner ? 'lists.people.inviteText' : 'lists.people.text')}</SheetDescription>
        </SheetHeader>
        <div className="space-y-5 px-4">
          {list.isOwner ? (
            <>
              <InviteByName list={list} />
              <InviteByLink list={list} />
            </>
          ) : null}
          <section aria-labelledby="list-members">
            <h3 id="list-members" ref={membersTitle} tabIndex={-1} className="mb-1 font-semibold outline-none">
              {t('lists.people.members')}
            </h3>
            <ul className="divide-y">
              {list.members.map((person) => (
                <li key={person.userId} className="flex min-h-13 items-center gap-3 py-1.5">
                  <Avatar avatar={person.avatar} name={person.name} />
                  <span className="min-w-0 flex-1 wrap-anywhere">
                    {person.userId === me ? t('lists.you') : person.name}
                  </span>
                  {person.isOwner ? (
                    <span className="text-sm text-muted-foreground">{t('lists.people.creator')}</span>
                  ) : list.isOwner ? (
                    <NeedsServer>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-11"
                        aria-label={t('lists.people.remove', { name: person.name })}
                        onClick={() => setRemoving(person)}
                      >
                        <X aria-hidden weight="bold" className="size-5" />
                      </Button>
                    </NeedsServer>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
          <SharingSwitch list={list} />
        </div>
        <ConfirmDialog
          open={removing !== null}
          title={t('lists.people.removeTitle', { name: removing?.name ?? '' })}
          text={t('lists.people.removeText')}
          action={t('lists.people.removeConfirm')}
          destructive
          onClose={() => setRemoving(null)}
          onConfirm={() => removing && remove.mutate(removing)}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            membersTitle.current?.focus();
          }}
        />
      </SheetContent>
    </Sheet>
  );
}

/** The exact username. The answer is the same whether or not anybody has it: what was typed stays on view. */
function InviteByName({ list }: { list: ListDetail }) {
  const { t } = useTranslation();
  const uid = useId();
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [username, setUsername] = useState('');
  const [error, setError] = useState<string>();
  const [status, setStatus] = useState('');

  const send = useMutation({
    mutationFn: (name: string) => listsApi.invite(list.id, name),
    onSuccess: async (res, name) => {
      setStatus(res.status === 'sent' ? t('lists.people.sent') : t('lists.people.already', { name }));
      setUsername('');
      await invalidateLists(qc);
    },
    onError: (err) => {
      if (err instanceof ApiRequestError && err.fields.username) setError(t(err.fields.username));
      else setError(errorText(t, err));
    },
  });
  const cancel = useMutation({
    mutationFn: (inviteId: string) => listsApi.cancelInvite(list.id, inviteId),
    onSuccess: async () => {
      setStatus(t('lists.people.cancelled'));
      input.current?.focus();
      await invalidateLists(qc);
    },
    onError: (err) => toast.error(errorText(t, err)),
  });

  const submit = (event: React.SubmitEvent) => {
    event.preventDefault();
    setStatus('');
    const parsed = listInviteInput.safeParse({ username });
    if (!parsed.success) {
      setError(t(issuesToFields(parsed.error.issues).username!));
      input.current?.focus();
      return;
    }
    setError(undefined);
    send.mutate(parsed.data.username);
  };

  return (
    <section aria-labelledby={`${uid}-title`}>
      <h3 id={`${uid}-title`} className="mb-1.5 font-semibold">
        {t('lists.people.byName')}
      </h3>
      <form onSubmit={submit} noValidate className="flex gap-2">
        <Input
          ref={input}
          id={uid}
          aria-label={t('lists.people.username')}
          aria-describedby={`${uid}-hint ${uid}-status`}
          aria-invalid={error ? true : undefined}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={32}
          className="h-11 min-w-0 bg-card text-base"
          value={username}
          onChange={(e) => {
            setUsername(e.target.value);
            setError(undefined);
          }}
        />
        <NeedsServer>
          <Button type="submit" className="h-11" disabled={send.isPending}>
            {t('lists.people.send')}
          </Button>
        </NeedsServer>
      </form>
      <p id={`${uid}-hint`} className="mt-1 text-sm text-muted-foreground">
        {t('lists.people.usernameHint')}
      </p>
      <p id={`${uid}-status`} role="status" className={error ? 'text-sm text-destructive' : 'text-sm font-medium'}>
        {error ?? status}
      </p>
      {list.invites?.length ? (
        <div className="mt-2">
          <h4 className="text-sm font-semibold">{t('lists.people.pending')}</h4>
          <p className="text-sm text-muted-foreground">{t('lists.people.pendingHint')}</p>
          <ul className="divide-y">
            {list.invites.map((invite) => (
              <li key={invite.id} className="flex min-h-11 items-center gap-3">
                <span className="min-w-0 flex-1 wrap-anywhere">{invite.username}</span>
                <NeedsServer>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-11"
                    aria-label={t('lists.people.cancelInvite', { name: invite.username })}
                    onClick={() => cancel.mutate(invite.id)}
                    disabled={cancel.isPending}
                  >
                    <X aria-hidden weight="bold" className="size-5" />
                  </Button>
                </NeedsServer>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

const inviteUrl = (token: string) => `${window.location.origin}/liste/invito#${token}`;

/**
 * The link is made only when asked for. With one already there it is read as the sheet opens, so that sharing and
 * copying happen straight from the tap (browsers ask for that).
 */
function InviteByLink({ list }: { list: ListDetail }) {
  const { t } = useTranslation();
  const uid = useId();
  const qc = useQueryClient();
  const actions = useRef<HTMLDivElement>(null);
  // One entry per link: once it is off (or replaced) the old one is not on screen, and nothing asks for another.
  const link = useQuery({
    queryKey: listLinkKey(list.id, list.linkExpiresAt),
    queryFn: () => listsApi.link(list.id),
    enabled: list.linkExpiresAt !== null,
    staleTime: Infinity,
    gcTime: 0,
  });
  const create = useMutation({
    mutationFn: () => listsApi.link(list.id),
    onSuccess: async (made) => {
      qc.setQueryData(listLinkKey(list.id, made.expiresAt), made);
      await qc.invalidateQueries({ queryKey: listDetailKey(list.id) });
      requestAnimationFrame(() => actions.current?.focus());
    },
    onError: (err) => toast.error(errorText(t, err)),
  });
  const disable = useMutation({
    mutationFn: () => listsApi.disableLink(list.id),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: listDetailKey(list.id) });
      toast.success(t('lists.people.disabled'));
    },
    onError: (err) => toast.error(errorText(t, err)),
  });

  const share = async (url: string) => {
    try {
      await navigator.share({ title: list.name, text: t('lists.people.shareText', { list: list.name }), url });
    } catch {
      /* closed by the user */
    }
  };

  const url = list.linkExpiresAt && link.data ? inviteUrl(link.data.token) : null;
  return (
    <section aria-labelledby={uid}>
      <h3 id={uid} className="mb-1.5 font-semibold">
        {t('lists.people.byLink')}
      </h3>
      {list.linkExpiresAt === null ? (
        <NeedsServer>
          <Button variant="outline" className="h-11 w-full" onClick={() => create.mutate()} disabled={create.isPending}>
            <Copy aria-hidden weight="duotone" className="size-5" />
            {t('lists.people.createLink')}
          </Button>
        </NeedsServer>
      ) : link.isLoadingError ? (
        <p role="alert" className="text-sm text-destructive">
          {t('lists.people.linkError')}
        </p>
      ) : url ? (
        <div ref={actions} tabIndex={-1} className="flex flex-wrap gap-2 outline-none">
          {typeof navigator.share === 'function' ? (
            <Button variant="outline" className="h-11 flex-1" onClick={() => void share(url)}>
              <ShareNetwork aria-hidden weight="duotone" className="size-5" />
              {t('lists.people.share')}
            </Button>
          ) : null}
          <CopyButton text={url} label={t('lists.people.copy')} />
        </div>
      ) : (
        <div aria-busy className="h-11" />
      )}
      <div className="mt-1 flex items-center justify-between gap-2 text-sm text-muted-foreground">
        <p>{t('lists.people.linkHint')}</p>
        {list.linkExpiresAt ? (
          <NeedsServer>
            <Button
              variant="ghost"
              className="h-11 text-destructive hover:text-destructive"
              aria-label={t('lists.people.disableNamed')}
              onClick={() => disable.mutate()}
              disabled={disable.isPending}
            >
              {t('lists.people.disable')}
            </Button>
          </NeedsServer>
        ) : null}
      </div>
    </section>
  );
}
