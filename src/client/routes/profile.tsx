import { CheckCircle, ListBullets, PencilSimple, Bookmarks, SignOut, Tag, Trophy } from '@phosphor-icons/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { profileRequest, type ProfileDto } from '@shared/profile';
import { AccountSection } from '@/components/account-section';
import { Avatar } from '@/components/avatar';
import { AvatarPicker } from '@/components/avatar-picker';
import { EmailSection } from '@/components/email-section';
import { FormField } from '@/components/form-field';
import { issuesToFields } from '@/components/form-issues';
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
import { LoadingBlock } from '@/components/loading-skeletons';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiRequestError } from '@/lib/api';
import { errorText, ME_KEY } from '@/lib/auth';
import { usePreferences } from '@/lib/preferences';
import { PROFILE_KEY, profileApi, useProfile } from '@/lib/profile';
import { useLogout } from '@/lib/use-logout';

/** Profile: avatar, optional names and home city, a few numbers. Visible only to the user and to admins. */
export function ProfilePage() {
  const { t } = useTranslation();
  const profile = useProfile();
  const [avatarOpen, setAvatarOpen] = useState(false);

  return (
    <>
      <PageHeader title={t('pages.profile.title')} />
      {profile.isPending ? (
        <LoadingBlock>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] lg:items-start">
            <div className="space-y-4">
              <div className="flex items-center gap-4 rounded-2xl border bg-card px-5 py-5">
                <Skeleton className="size-20 shrink-0 rounded-full" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-7 w-2/3" />
                  <Skeleton className="h-4 w-1/3" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {[0, 1, 2, 3].map((i) => (
                  <Skeleton key={i} className="h-28 rounded-2xl" />
                ))}
              </div>
            </div>
            <Skeleton className="h-96 rounded-2xl" />
          </div>
        </LoadingBlock>
      ) : profile.isLoadingError ? (
        <p>{errorText(t, profile.error)}</p>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] lg:grid-rows-[auto_auto_1fr] lg:items-start">
          {/* Su mobile l'ordine è profilo, numeri, dati, account; su desktop i dati stanno a destra. */}
          <div className="space-y-4 lg:col-start-1">
            <Card className="flex-row items-center gap-4 px-5 py-5">
              <button
                type="button"
                onClick={() => setAvatarOpen(true)}
                className="group relative shrink-0 rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
                aria-label={t('profile.changeAvatar')}
              >
                <Avatar
                  avatar={profile.data.avatar}
                  name={profile.data.displayName ?? profile.data.username}
                  className="size-20"
                />
                <span className="absolute -right-1 -bottom-1 grid size-8 place-items-center rounded-full border-2 border-card bg-secondary text-secondary-foreground">
                  <PencilSimple aria-hidden weight="bold" className="size-4" />
                </span>
              </button>
              <div className="min-w-0">
                <p className="truncate font-heading text-2xl font-semibold">
                  {profile.data.displayName ?? profile.data.username}
                </p>
                <p className="truncate text-muted-foreground">
                  @{profile.data.username}
                  {profile.data.role === 'admin' ? ` · ${t('profile.admin')}` : ''}
                </p>
              </div>
            </Card>
            <Stats profile={profile.data} />
            <AchievementsLink />
          </div>
          <div className="lg:col-start-2 lg:row-span-3 lg:row-start-1">
            <ProfileForm profile={profile.data} />
          </div>
          <div className="space-y-4 lg:col-start-1">
            <EmailSection />
            <AccountSection username={profile.data.username} storage={profile.data.storage} />
          </div>
        </div>
      )}
      {/* Outside the data: signing out works even when the profile does not load. */}
      <div className="mt-4">
        <LogoutButton />
      </div>
      {avatarOpen && profile.data ? <AvatarDialog profile={profile.data} onClose={() => setAvatarOpen(false)} /> : null}
    </>
  );
}

/** With the achievements out of the bottom bar, phones and tablets reach them from here. */
function AchievementsLink() {
  const { t } = useTranslation();
  const { navSecond, navFourth } = usePreferences();
  if (navSecond === 'achievements' || navFourth === 'achievements') return null;
  return (
    <Link
      to="/traguardi"
      className="flex min-h-14 items-center gap-3 rounded-2xl border bg-card px-4 font-medium outline-none hover:bg-accent/60 focus-visible:ring-3 focus-visible:ring-ring/60 lg:hidden"
    >
      <Trophy aria-hidden weight="duotone" className="size-6 text-primary" />
      {t('nav.achievements')}
    </Link>
  );
}

function Stats({ profile }: { profile: ProfileDto }) {
  const { t } = useTranslation();
  const items: { to: string; icon: typeof ListBullets; value: number; label: string }[] = [
    {
      to: '/',
      icon: ListBullets,
      value: profile.stats.places,
      label: t('profile.stats.places', { count: profile.stats.places }),
    },
    { to: '/da-visitare', icon: Bookmarks, value: profile.stats.toVisit, label: t('profile.stats.toVisit') },
    { to: '/?stato=visited', icon: CheckCircle, value: profile.stats.visited, label: t('profile.stats.visited') },
    {
      to: '/impostazioni/categorie',
      icon: Tag,
      value: profile.stats.personalCategories,
      label: t('profile.stats.categories', { count: profile.stats.personalCategories }),
    },
  ];
  return (
    <ul className="grid grid-cols-2 gap-3">
      {items.map(({ to, icon: IconCmp, value, label }) => (
        <li key={to}>
          <Link
            to={to}
            className="flex h-full flex-col gap-1 rounded-2xl border bg-card p-4 outline-none hover:bg-accent/60 focus-visible:ring-3 focus-visible:ring-ring/60"
          >
            <IconCmp aria-hidden weight="duotone" className="size-6 text-primary" />
            <span className="font-heading text-3xl font-semibold tabular-nums">{value}</span>
            <span className="text-sm text-muted-foreground">{label}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

type FieldKey = 'displayName' | 'firstName' | 'lastName' | 'homeCity';

function ProfileForm({ profile }: { profile: ProfileDto }) {
  const { t } = useTranslation();
  const uid = useId();
  const qc = useQueryClient();
  const [values, setValues] = useState<Record<FieldKey, string>>({
    displayName: profile.displayName ?? '',
    firstName: profile.firstName ?? '',
    lastName: profile.lastName ?? '',
    homeCity: profile.homeCity ?? '',
  });
  const [fields, setFields] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () => profileApi.update(values),
    onSuccess: async (saved) => {
      qc.setQueryData(PROFILE_KEY, saved);
      await qc.invalidateQueries({ queryKey: ME_KEY });
      toast.success(t('profile.saved'));
    },
    onError: (err) => {
      if (err instanceof ApiRequestError && Object.keys(err.fields).length) setFields(err.fields);
      else toast.error(errorText(t, err));
    },
  });
  const submit = (event: React.SubmitEvent) => {
    event.preventDefault();
    const parsed = profileRequest.safeParse(values);
    if (!parsed.success) {
      setFields(issuesToFields(parsed.error.issues));
      return;
    }
    setFields({});
    save.mutate();
  };
  const field = (key: FieldKey, label: string, max: number, extra: { autoComplete: string; hint?: ReactNode }) => (
    <FormField id={`${uid}-${key}`} label={label} hint={extra.hint} error={fields[key] ? t(fields[key]) : null}>
      {({ id, describedBy, invalid }) => (
        <Input
          id={id}
          className="h-11 text-base"
          maxLength={max}
          autoComplete={extra.autoComplete}
          value={values[key]}
          onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))}
          aria-invalid={invalid}
          aria-describedby={describedBy}
        />
      )}
    </FormField>
  );
  return (
    <Card className="gap-2 px-5 py-5">
      <h2 className="text-lg font-semibold">{t('profile.details')}</h2>
      <p className="text-sm text-muted-foreground">{t('profile.detailsHint')}</p>
      <form onSubmit={submit} noValidate className="mt-2">
        {field('displayName', t('profile.fields.displayName'), 40, {
          autoComplete: 'nickname',
          hint: t('profile.fields.displayNameHint'),
        })}
        <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
          {field('firstName', t('profile.fields.firstName'), 60, { autoComplete: 'given-name' })}
          {field('lastName', t('profile.fields.lastName'), 60, { autoComplete: 'family-name' })}
        </div>
        {field('homeCity', t('profile.fields.homeCity'), 100, {
          autoComplete: 'address-level2',
          hint: t('profile.fields.homeCityHint'),
        })}
        <Button type="submit" className="h-11" disabled={save.isPending}>
          {t('common.save')}
        </Button>
      </form>
    </Card>
  );
}

function AvatarDialog({ profile, onClose }: { profile: ProfileDto; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('profile.changeAvatar')}</DialogTitle>
          <DialogDescription>{t('profile.avatarHint')}</DialogDescription>
        </DialogHeader>
        <AvatarPicker profile={profile} onSaved={onClose} />
        <DialogFooter>
          <Button variant="ghost" className="h-11" onClick={onClose}>
            {t('common.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function LogoutButton() {
  const { t } = useTranslation();
  const { pending, logout } = useLogout();
  return (
    <Button variant="outline" className="h-11 w-full sm:w-auto" disabled={pending} onClick={logout}>
      <SignOut aria-hidden className="size-5" />
      {t('auth.ui.logout')}
    </Button>
  );
}
