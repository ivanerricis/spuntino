import { CaretRight, MagnifyingGlass, UserPlus } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from 'sonner';
import {
  USER_STATUSES,
  createUserRequest,
  type CreateUserRequest,
  type UserRole,
  type UserStatus,
} from '@shared/admin';
import { ReauthDialog } from '@/components/auth/reauth-dialog';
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
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { ADMIN_KEY, adminApi, adminKeys, useDateFormat } from '@/lib/admin';
import { ApiRequestError } from '@/lib/api';
import { errorText } from '@/lib/auth';
import { useDebounced } from '@/lib/use-debounced';
import { ReauthCancelled, useReauth } from '@/lib/use-reauth';
import { ADMIN_PATH, AdminOnly, BackLink, TemporaryPasswordDialog, UserBadges } from './shared';

export function AdminUsersPage() {
  const { t } = useTranslation();
  return (
    <>
      <BackLink to="/impostazioni">{t('admin.backSettings')}</BackLink>
      <PageHeader title={t('admin.users.title')}>{t('admin.users.intro')}</PageHeader>
      <AdminOnly>
        <Users />
      </AdminOnly>
    </>
  );
}

const ALL = 'all';

function Users() {
  const { t } = useTranslation();
  const searchId = useId();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<UserStatus | typeof ALL>(ALL);
  const q = useDebounced(search.trim(), 250);
  const query = { ...(q ? { q } : {}), ...(status !== ALL ? { status } : {}) };
  const list = useQuery({ queryKey: adminKeys.users(query), queryFn: () => adminApi.users(query) });
  const [creating, setCreating] = useState(false);
  const [password, setPassword] = useState<{ username: string; password: string } | null>(null);
  const lastLogin = useDateFormat({ dateStyle: 'medium', timeStyle: 'short' });

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_12rem_auto] sm:items-end">
        <div className="space-y-2">
          <label htmlFor={searchId} className="text-base font-medium">
            {t('admin.users.search')}
          </label>
          <div className="relative">
            <MagnifyingGlass
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              id={searchId}
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('admin.users.searchPlaceholder')}
              className="h-11 pl-10"
              autoComplete="off"
            />
          </div>
        </div>
        <Select value={status} onValueChange={(v) => setStatus(v as UserStatus | typeof ALL)}>
          <SelectTrigger className="h-11 w-full" aria-label={t('admin.users.filterStatus')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('admin.users.filterAll')}</SelectItem>
            {USER_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {t(`admin.users.status.${s}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button className="h-11" onClick={() => setCreating(true)}>
          <UserPlus aria-hidden className="size-5" />
          {t('admin.users.new')}
        </Button>
      </div>

      {list.isPending ? (
        <LoadingBlock>
          <Card className="gap-0 divide-y p-0">
            {[0, 1, 2].map((i) => (
              <div key={i} className="space-y-2 px-5 py-4">
                <Skeleton className="h-5 w-40" />
                <Skeleton className="h-4 w-64" />
              </div>
            ))}
          </Card>
        </LoadingBlock>
      ) : list.isLoadingError ? (
        <p>{errorText(t, list.error)}</p>
      ) : list.data.items.length === 0 ? (
        <p className="py-6 text-center text-muted-foreground">{t('admin.users.empty')}</p>
      ) : (
        <Card className="gap-0 divide-y p-0">
          {list.data.items.map((u) => (
            <Link
              key={u.id}
              to={`${ADMIN_PATH}/utenti/${u.id}`}
              className="flex min-h-16 items-center gap-3 px-5 py-3 outline-none first:rounded-t-[inherit] last:rounded-b-[inherit] hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/60"
            >
              <span className="min-w-0 flex-1 space-y-1">
                <span className="flex flex-wrap items-center gap-x-2">
                  <span className="truncate font-semibold">{u.displayName ?? u.username}</span>
                  <span className="truncate text-sm text-muted-foreground">
                    @{u.username}
                    {u.isSelf ? ` · ${t('admin.users.you')}` : ''}
                  </span>
                </span>
                <UserBadges user={u} />
                <span className="block text-sm text-muted-foreground">
                  {t('admin.users.placesCount', { count: u.places })} ·{' '}
                  {u.lastLoginAt
                    ? t('admin.users.lastLogin', { when: lastLogin(u.lastLoginAt) })
                    : t('admin.users.neverLogged')}
                </span>
              </span>
              <CaretRight aria-hidden className="size-5 shrink-0 text-muted-foreground" />
            </Link>
          ))}
        </Card>
      )}

      <CreateUserDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(username, pwd) => {
          setCreating(false);
          setPassword({ username, password: pwd });
        }}
      />
      <TemporaryPasswordDialog value={password} onClose={() => setPassword(null)} />
    </div>
  );
}

function CreateUserDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (username: string, password: string) => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { run, dialogProps } = useReauth();
  const [username, setUsername] = useState('');
  const [role, setRole] = useState<UserRole>('user');
  const [email, setEmail] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const reset = () => {
    setUsername('');
    setRole('user');
    setEmail('');
    setErrors({});
    setFormError(null);
  };
  const create = useMutation({
    mutationFn: (body: CreateUserRequest) => run(() => adminApi.create(body)),
    onSuccess: async (res) => {
      await qc.invalidateQueries({ queryKey: ADMIN_KEY });
      toast.success(t('admin.users.created'));
      reset();
      onCreated(res.user.username, res.temporaryPassword);
    },
    onError: (err) => {
      if (err instanceof ReauthCancelled) return;
      if (err instanceof ApiRequestError && Object.keys(err.fields).length) setErrors(err.fields);
      else if (err instanceof ApiRequestError && err.code === 'auth.email_taken')
        setErrors({ email: 'auth.errors.email_taken' });
      else setFormError(errorText(t, err));
    },
  });

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(o) => {
          if (!o) {
            reset();
            onClose();
          }
        }}
      >
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t('admin.users.createTitle')}</DialogTitle>
            <DialogDescription>{t('admin.users.createText')}</DialogDescription>
          </DialogHeader>
          <form
            noValidate
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              setFormError(null);
              const parsed = createUserRequest.safeParse({ username, role, ...(email.trim() ? { email } : {}) });
              if (!parsed.success) {
                setErrors(issuesToFields(parsed.error.issues));
                return;
              }
              setErrors({});
              create.mutate(parsed.data);
            }}
          >
            <FormField
              id="new-username"
              label={t('admin.users.username')}
              hint={t('admin.users.usernameHint')}
              error={errors.username ? t(errors.username) : null}
              required
            >
              {(ids) => (
                <Input
                  id={ids.id}
                  aria-describedby={ids.describedBy}
                  aria-invalid={ids.invalid}
                  aria-required={ids.required}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  className="h-11"
                />
              )}
            </FormField>
            <FormField
              id="new-email"
              label={t('admin.users.emailOptional')}
              hint={t('admin.users.emailHint')}
              error={errors.email ? t(errors.email) : null}
            >
              {(ids) => (
                <Input
                  id={ids.id}
                  type="email"
                  inputMode="email"
                  aria-describedby={ids.describedBy}
                  aria-invalid={ids.invalid}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  className="h-11"
                />
              )}
            </FormField>
            <fieldset className="space-y-2">
              <legend className="text-base font-medium">{t('admin.users.roleLabel')}</legend>
              <RadioGroup value={role} onValueChange={(v) => setRole(v as UserRole)} className="gap-1">
                {(['user', 'admin'] as const).map((r) => (
                  <label key={r} className="flex min-h-11 cursor-pointer items-center gap-3">
                    <RadioGroupItem value={r} />
                    {t(`admin.users.role.${r}`)}
                  </label>
                ))}
              </RadioGroup>
              <p className="h-5 truncate text-sm text-muted-foreground">
                {role === 'admin' ? t('admin.users.adminRoleHint') : ''}
              </p>
            </fieldset>
            <p role="alert" className="line-clamp-2 h-10 text-sm text-destructive">
              {formError ?? ''}
            </p>
            <DialogFooter>
              <Button type="submit" className="h-11" disabled={create.isPending}>
                {t('admin.users.create')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <ReauthDialog {...dialogProps} />
    </>
  );
}
