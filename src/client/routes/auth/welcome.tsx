import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { profileRequest } from '@shared/profile';
import { AuthLayout } from '@/components/auth/auth-layout';
import { WelcomeArt } from '@/components/illustrations';
import { Avatar } from '@/components/avatar';
import { AvatarPicker } from '@/components/avatar-picker';
import { FormField } from '@/components/form-field';
import { issuesToFields } from '@/components/form-issues';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiRequestError } from '@/lib/api';
import { ME_KEY, errorText } from '@/lib/auth';
import { PROFILE_KEY, profileApi, useProfile } from '@/lib/profile';

/**
 * Optional last step of the first access: picture, display name, home city. Everything can be
 * skipped and changed later from Profile. Shown once, right after the password (and 2FA) step.
 */
export function WelcomeStep({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const uid = useId();
  const qc = useQueryClient();
  const profile = useProfile();
  const [displayName, setDisplayName] = useState('');
  const [homeCity, setHomeCity] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});

  const save = useMutation({
    mutationFn: () =>
      profileApi.update({
        displayName,
        homeCity,
        firstName: profile.data?.firstName ?? '',
        lastName: profile.data?.lastName ?? '',
      }),
    onSuccess: async (saved) => {
      qc.setQueryData(PROFILE_KEY, saved);
      await qc.invalidateQueries({ queryKey: ME_KEY });
      onDone();
    },
    onError: (err) => {
      if (err instanceof ApiRequestError && Object.keys(err.fields).length) setFields(err.fields);
      else toast.error(errorText(t, err));
    },
  });

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!displayName.trim() && !homeCity.trim()) {
      onDone(); // nothing typed: same as skipping
      return;
    }
    const parsed = profileRequest.safeParse({ displayName, homeCity });
    if (!parsed.success) {
      setFields(issuesToFields(parsed.error.issues));
      return;
    }
    save.mutate();
  };

  return (
    <AuthLayout art={WelcomeArt} title={t('welcome.title')} intro={t('welcome.intro')}>
      {profile.data ? (
        <div className="space-y-6">
          <div className="flex items-center gap-4">
            <Avatar
              avatar={profile.data.avatar}
              name={displayName.trim() || profile.data.username}
              className="size-16"
            />
            <p className="text-pretty text-muted-foreground">{t('welcome.avatarHint')}</p>
          </div>
          <AvatarPicker profile={profile.data} />
          <form onSubmit={submit} noValidate>
            <FormField
              id={`${uid}-name`}
              label={t('profile.fields.displayName')}
              hint={t('profile.fields.displayNameHint')}
              error={fields.displayName ? t(fields.displayName) : null}
            >
              {({ id, describedBy, invalid }) => (
                <Input
                  id={id}
                  maxLength={40}
                  autoComplete="nickname"
                  className="text-base"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  aria-invalid={invalid}
                  aria-describedby={describedBy}
                />
              )}
            </FormField>
            <FormField
              id={`${uid}-city`}
              label={t('profile.fields.homeCity')}
              hint={t('profile.fields.homeCityHint')}
              error={fields.homeCity ? t(fields.homeCity) : null}
            >
              {({ id, describedBy, invalid }) => (
                <Input
                  id={id}
                  maxLength={100}
                  autoComplete="address-level2"
                  className="text-base"
                  value={homeCity}
                  onChange={(e) => setHomeCity(e.target.value)}
                  aria-invalid={invalid}
                  aria-describedby={describedBy}
                />
              )}
            </FormField>
            <div className="grid grid-cols-2 gap-3">
              <Button type="submit" className="w-full text-base" disabled={save.isPending}>
                {t('welcome.start')}
              </Button>
              <Button type="button" variant="outline" className="w-full text-base" onClick={onDone}>
                {t('welcome.skip')}
              </Button>
            </div>
          </form>
        </div>
      ) : (
        <div className="space-y-4" aria-busy="true">
          <Skeleton className="h-16 w-full rounded-2xl" />
          <Skeleton className="h-40 w-full rounded-2xl" />
        </div>
      )}
    </AuthLayout>
  );
}
