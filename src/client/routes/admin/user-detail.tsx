import {
  ArrowCounterClockwise,
  Eye,
  Key,
  Prohibit,
  ShieldSlash,
  Star,
  Trash,
  UserCircleGear,
  UserCheck,
} from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { toast } from 'sonner';
import { REASON_MAX, reset2faRequest, storageLimitRequest, type AdminUserDto } from '@shared/admin';
import { ReauthDialog } from '@/components/auth/reauth-dialog';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { FormField } from '@/components/form-field';
import { issuesToFields } from '@/components/form-issues';
import { LoadingBlock } from '@/components/loading-skeletons';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { adminApi, adminKeys, formatBytes, invalidateAdmin, useDateFormat } from '@/lib/admin';
import { ApiRequestError } from '@/lib/api';
import { formatRating } from '@/lib/format';
import { errorText } from '@/lib/auth';
import { useCategoryName } from '@/lib/categories';
import { ReauthCancelled, useReauth } from '@/lib/use-reauth';
import { ADMIN_PATH, AdminOnly, BackLink, TemporaryPasswordDialog, UserBadges } from './shared';

export function AdminUserPage() {
  const { t } = useTranslation();
  return (
    <>
      <BackLink to={`${ADMIN_PATH}/utenti`}>{t('admin.users.title')}</BackLink>
      <AdminOnly>
        <UserDetail id={useParams().id ?? ''} />
      </AdminOnly>
    </>
  );
}

function UserDetail({ id }: { id: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const user = useQuery({ queryKey: adminKeys.user(id), queryFn: () => adminApi.user(id) });
  const { run, dialogProps } = useReauth();
  // The action stays while the dialog closes, so its text doesn't change during the fade.
  const [asked, setAsked] = useState<{ kind: Action; open: boolean }>({ kind: 'disable', open: false });
  const setConfirm = (kind: Action) => setAsked({ kind, open: true });
  const [resetting2fa, setResetting2fa] = useState(false);
  const [password, setPassword] = useState<{ username: string; password: string } | null>(null);
  const date = useDateFormat({ dateStyle: 'medium' });
  const dateTime = useDateFormat({ dateStyle: 'medium', timeStyle: 'short' });

  const act = useMutation({
    mutationFn: (a: { kind: Action }) =>
      run(async () => {
        switch (a.kind) {
          case 'makeAdmin':
            return { user: await adminApi.update(id, { role: 'admin' }) };
          case 'makeUser':
            return { user: await adminApi.update(id, { role: 'user' }) };
          case 'disable':
            return { user: await adminApi.update(id, { status: 'disabled' }) };
          case 'enable':
            return { user: await adminApi.update(id, { status: 'active' }) };
          case 'delete':
            return { user: await adminApi.remove(id) };
          case 'cancelDeletion':
            return { user: await adminApi.cancelDeletion(id) };
          case 'resetPassword': {
            const res = await adminApi.resetPassword(id);
            return { user: res.user, password: res.temporaryPassword };
          }
        }
      }),
    onSuccess: async (res, a) => {
      qc.setQueryData(adminKeys.user(id), res.user);
      await invalidateAdmin(qc);
      if (res.password) setPassword({ username: res.user.username, password: res.password });
      else toast.success(t(DONE[a.kind]));
    },
    onError: (err) => {
      if (!(err instanceof ReauthCancelled)) toast.error(errorText(t, err));
    },
  });

  if (user.isPending) {
    return (
      <LoadingBlock>
        <Skeleton className="mb-6 h-9 w-56" />
        <Skeleton className="h-48 rounded-2xl" />
      </LoadingBlock>
    );
  }
  if (user.isLoadingError) return <p>{errorText(t, user.error)}</p>;
  const u = user.data;
  const busy = act.isPending;

  return (
    <>
      <PageHeader title={u.displayName ?? u.username} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-start">
        <Card className="gap-3 px-5 py-5">
          <h2 className="text-lg font-semibold">{t('admin.users.detailTitle')}</h2>
          <p className="text-muted-foreground">
            @{u.username}
            {u.isSelf ? ` · ${t('admin.users.you')}` : ''}
          </p>
          <UserBadges user={u} />
          <div className="space-y-1 text-sm text-muted-foreground">
            {u.email ? (
              <p className="break-all">
                {t('admin.users.email', { email: u.email })} ·{' '}
                {t(u.emailVerified ? 'auth.email.state.confirmed' : 'auth.email.state.unconfirmed')}
              </p>
            ) : (
              <p>{t('admin.users.noEmail')}</p>
            )}
            <p>{t('admin.users.placesCount', { count: u.places })}</p>
            <p>
              {u.lastLoginAt
                ? t('admin.users.lastLogin', { when: dateTime(u.lastLoginAt) })
                : t('admin.users.neverLogged')}
            </p>
            {u.purgeAfter ? (
              <p className="font-medium text-destructive">{t('admin.users.purgeOn', { date: date(u.purgeAfter) })}</p>
            ) : null}
          </div>
        </Card>

        <Card className="gap-3 px-5 py-5">
          <h2 className="text-lg font-semibold">{t('admin.users.actions')}</h2>
          {u.isSelf ? (
            <p className="text-sm text-muted-foreground">{t('admin.users.selfNote')}</p>
          ) : u.status === 'pending_deletion' ? (
            <ActionButton icon={ArrowCounterClockwise} disabled={busy} onClick={() => setConfirm('cancelDeletion')}>
              {t('admin.users.cancelDeletion')}
            </ActionButton>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-2">
              <ActionButton
                icon={UserCircleGear}
                disabled={busy}
                onClick={() => setConfirm(u.role === 'admin' ? 'makeUser' : 'makeAdmin')}
              >
                {u.role === 'admin' ? t('admin.users.makeUser') : t('admin.users.makeAdmin')}
              </ActionButton>
              <ActionButton
                icon={u.status === 'active' ? Prohibit : UserCheck}
                disabled={busy}
                onClick={() => setConfirm(u.status === 'active' ? 'disable' : 'enable')}
              >
                {u.status === 'active' ? t('admin.users.disable') : t('admin.users.enable')}
              </ActionButton>
              <ActionButton icon={Key} disabled={busy} onClick={() => setConfirm('resetPassword')}>
                {t('admin.users.resetPassword')}
              </ActionButton>
              {u.has2fa ? (
                <ActionButton icon={ShieldSlash} disabled={busy} onClick={() => setResetting2fa(true)}>
                  {t('admin.users.reset2fa')}
                </ActionButton>
              ) : null}
              <ActionButton icon={Trash} destructive disabled={busy} onClick={() => setConfirm('delete')}>
                {t('admin.users.delete')}
              </ActionButton>
            </div>
          )}
        </Card>
      </div>

      {u.status === 'pending_deletion' ? null : (
        <StorageLimit
          key={u.storageLimitMb}
          user={u}
          run={run}
          onDone={(next) => {
            qc.setQueryData(adminKeys.user(id), next);
            void invalidateAdmin(qc);
          }}
        />
      )}
      {u.isSelf ? null : <UserPlaces user={u} />}

      <ConfirmDialog
        open={asked.open}
        title={t(`admin.users.${asked.kind}Title`, { username: u.username })}
        text={t(`admin.users.${asked.kind}Text`)}
        action={t(`admin.users.${asked.kind}`)}
        destructive={asked.kind === 'delete' || asked.kind === 'disable'}
        onClose={() => setAsked((a) => ({ ...a, open: false }))}
        onConfirm={() => act.mutate({ kind: asked.kind })}
      />
      <Reset2faDialog
        user={resetting2fa ? u : null}
        onClose={() => setResetting2fa(false)}
        run={run}
        onDone={(next) => {
          qc.setQueryData(adminKeys.user(id), next);
          void invalidateAdmin(qc);
          setResetting2fa(false);
          toast.success(t('admin.users.reset2faDone'));
        }}
      />
      <TemporaryPasswordDialog value={password} onClose={() => setPassword(null)} />
      <ReauthDialog {...dialogProps} />
    </>
  );
}

/** Space the user's photos and receipts take, and the most they may take. */
function StorageLimit({
  user,
  run,
  onDone,
}: {
  user: AdminUserDto;
  run: <T>(action: () => Promise<T>) => Promise<T>;
  onDone: (u: AdminUserDto) => void;
}) {
  const { t, i18n } = useTranslation();
  const [value, setValue] = useState(user.storageLimitMb === null ? '' : String(user.storageLimitMb));
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (limitMb: number | null) => run(() => adminApi.setStorageLimit(user.id, limitMb)),
    onSuccess: (next) => {
      toast.success(t('admin.users.storageSaved'));
      onDone(next);
    },
    onError: (err) => {
      if (!(err instanceof ReauthCancelled)) toast.error(errorText(t, err));
    },
  });
  return (
    <Card className="mt-4 gap-3 px-5 py-5">
      <h2 className="text-lg font-semibold">{t('admin.users.storage')}</h2>
      <p className="text-sm text-muted-foreground">
        {t('admin.users.storageUsed', { used: formatBytes(user.storageUsedBytes, i18n.resolvedLanguage ?? 'it') })}{' '}
        {t('admin.users.storageNote')}
      </p>
      <form
        className="flex flex-col gap-3 sm:max-w-sm"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const text = value.trim();
          const parsed = storageLimitRequest.safeParse({ limitMb: text === '' ? null : Number(text) });
          setError(parsed.success ? null : t('admin.errors.storage_limit'));
          if (parsed.success) save.mutate(parsed.data.limitMb);
        }}
      >
        <FormField id="storage-limit" label={t('admin.users.storageLimit')} error={error}>
          {(ids) => (
            <Input
              id={ids.id}
              aria-describedby={ids.describedBy}
              aria-invalid={ids.invalid}
              className="h-11"
              inputMode="numeric"
              autoComplete="off"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          )}
        </FormField>
        <Button type="submit" variant="outline" className="h-11 self-start" disabled={save.isPending}>
          {t('admin.users.storageSave')}
        </Button>
      </form>
    </Card>
  );
}

type Action = 'makeAdmin' | 'makeUser' | 'disable' | 'enable' | 'delete' | 'cancelDeletion' | 'resetPassword';
/** Toast after each action; a password reset shows the new password instead. */
const DONE: Record<Action, string> = {
  makeAdmin: 'admin.users.roleChanged',
  makeUser: 'admin.users.roleChanged',
  disable: 'admin.users.disabled',
  enable: 'admin.users.enabled',
  delete: 'admin.users.deleted',
  cancelDeletion: 'admin.users.deletionCancelled',
  resetPassword: 'admin.users.resetPassword',
};

function ActionButton({
  icon: IconCmp,
  destructive,
  children,
  ...props
}: React.ComponentProps<typeof Button> & { icon: typeof Key; destructive?: boolean }) {
  return (
    <Button
      variant="outline"
      className={
        destructive
          ? 'h-11 justify-start border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive dark:bg-background dark:hover:bg-destructive/10'
          : 'h-11 justify-start'
      }
      {...props}
    >
      <IconCmp aria-hidden className="size-5" />
      {children}
    </Button>
  );
}

function Reset2faDialog({
  user,
  onClose,
  onDone,
  run,
}: {
  user: AdminUserDto | null;
  onClose: () => void;
  onDone: (u: AdminUserDto) => void;
  run: <T>(action: () => Promise<T>) => Promise<T>;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const reset = useMutation({
    mutationFn: (r: string) => run(() => adminApi.reset2fa(user!.id, r)),
    onSuccess: (u) => {
      setReason('');
      onDone(u);
    },
    onError: (err) => {
      if (err instanceof ReauthCancelled) return;
      if (err instanceof ApiRequestError && err.fields.reason) setError(t(err.fields.reason));
      else toast.error(errorText(t, err));
    },
  });
  return (
    <Dialog
      open={user !== null}
      onOpenChange={(o) => {
        if (!o) {
          setReason('');
          setError(null);
          onClose();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('admin.users.reset2faTitle', { username: user?.username ?? '' })}</DialogTitle>
          <DialogDescription>{t('admin.users.reset2faText')}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            const parsed = reset2faRequest.safeParse({ reason });
            if (!parsed.success) {
              const key = issuesToFields(parsed.error.issues).reason;
              setError(t(key ?? 'auth.errors.required'));
              return;
            }
            setError(null);
            reset.mutate(parsed.data.reason);
          }}
          className="space-y-3"
        >
          <FormField
            id="reset-2fa-reason"
            label={t('admin.users.reason')}
            hint={t('admin.users.reasonHint')}
            error={error}
            required
          >
            {(ids) => (
              <Textarea
                id={ids.id}
                aria-describedby={ids.describedBy}
                aria-invalid={ids.invalid}
                aria-required={ids.required}
                value={reason}
                maxLength={REASON_MAX}
                onChange={(e) => setReason(e.target.value)}
                rows={2}
              />
            )}
          </FormField>
          <DialogFooter>
            <Button type="submit" variant="destructive" className="h-11" disabled={reset.isPending}>
              {t('admin.users.reset2fa')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Read-only places, loaded only on request: each load is written to the activity log. */
function UserPlaces({ user }: { user: AdminUserDto }) {
  const { t, i18n } = useTranslation();
  const [shown, setShown] = useState(false);
  const nameOf = useCategoryName();
  const places = useQuery({
    queryKey: adminKeys.places(user.id),
    queryFn: () => adminApi.places(user.id),
    enabled: shown,
    // One request per time the administrator asks: never again by itself, and never from memory later
    // (that would be a look at the places with nothing in the log).
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  return (
    <section className="mt-6 space-y-3">
      <h2 className="text-lg font-semibold">{t('admin.users.placesTitle', { username: user.username })}</h2>
      <p className="text-sm text-muted-foreground">{t('admin.users.placesIntro')}</p>
      {!shown ? (
        <Button variant="outline" className="h-11" onClick={() => setShown(true)} disabled={user.places === 0}>
          <Eye aria-hidden className="size-5" />
          {t('admin.users.viewPlaces')}
        </Button>
      ) : places.isPending ? (
        <Skeleton className="h-24 rounded-2xl" />
      ) : places.isLoadingError ? (
        <p>{errorText(t, places.error)}</p>
      ) : places.data.items.length === 0 ? (
        <p className="text-muted-foreground">{t('admin.users.noPlaces')}</p>
      ) : (
        <Card className="gap-0 divide-y p-0">
          {places.data.items.map((p) => (
            <div key={p.id} className="space-y-1 px-5 py-3">
              <p className="flex flex-wrap items-center gap-x-2">
                <span className="font-semibold break-words">{p.name}</span>
                <span className="text-sm text-muted-foreground">
                  {nameOf({ nameKey: p.categoryKey, name: p.categoryName, nameEn: p.categoryNameEn })}
                  {p.city ? ` · ${p.city}` : ''}
                </span>
              </p>
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                {p.status === 'visited' ? t('places.status.visited') : t('places.status.to_visit')}
                {p.rating ? (
                  <span className="inline-flex items-center gap-0.5">
                    · <Star aria-hidden weight="fill" className="size-4 text-star" />
                    {formatRating(p.rating, i18n.language)}
                  </span>
                ) : null}
                {p.photos ? ` · ${t('admin.users.photos', { count: p.photos })}` : ''}
              </p>
              {p.review ? <p className="text-sm text-pretty break-words">{p.review}</p> : null}
            </div>
          ))}
        </Card>
      )}
    </section>
  );
}
