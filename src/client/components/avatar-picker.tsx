import { Camera } from '@phosphor-icons/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { UPLOAD_ACCEPT } from '@shared/places';
import { AVATAR_ILLUSTRATIONS, type AvatarIllustration, type ProfileDto } from '@shared/profile';
import { Avatar } from '@/components/avatar';
import { AVATAR_ART } from '@/components/avatar-art';
import { checkImageFile } from '@/components/places/photo-files';
import { Button } from '@/components/ui/button';
import { ME_KEY, errorText } from '@/lib/auth';
import { PROFILE_KEY, profileApi } from '@/lib/profile';
import { cn } from '@/lib/utils';

type Choice = { kind: 'illustration'; key: AvatarIllustration } | { kind: 'initials' } | { kind: 'photo'; file: File };

/**
 * Avatar choice: 12 food illustrations, a photo (cropped and cleaned on the server) or the initials.
 * Each choice is saved at once; used in the Profile dialog and in the welcome step.
 */
export function AvatarPicker({ profile, onSaved }: { profile: ProfileDto; onSaved?: (saved: ProfileDto) => void }) {
  const { t } = useTranslation();
  const uid = useId();
  const qc = useQueryClient();
  const current = profile.avatar.kind === 'illustration' ? profile.avatar.illustration : null;
  const mutation = useMutation({
    mutationFn: async (a: Choice) => {
      if (a.kind === 'photo') return profileApi.uploadPhoto(a.file);
      return profileApi.setAvatar(a.kind === 'initials' ? { kind: 'initials' } : { kind: 'illustration', key: a.key });
    },
    onSuccess: async (saved) => {
      qc.setQueryData(PROFILE_KEY, saved);
      await qc.invalidateQueries({ queryKey: ME_KEY });
      toast.success(t('profile.avatarSaved'));
      onSaved?.(saved);
    },
    onError: (err) => toast.error(errorText(t, err)),
  });
  const name = profile.displayName ?? profile.username;
  return (
    <fieldset disabled={mutation.isPending} className="space-y-4">
      <legend className="sr-only">{t('profile.illustrations')}</legend>
      <ul className="grid grid-cols-4 gap-3">
        {AVATAR_ILLUSTRATIONS.map((key) => {
          const art = AVATAR_ART[key];
          const Cmp = art.icon;
          const selected = current === key;
          return (
            <li key={key}>
              <button
                type="button"
                aria-pressed={selected}
                aria-label={t(`profile.art.${key}`)}
                onClick={() => mutation.mutate({ kind: 'illustration', key })}
                className={cn(
                  'grid aspect-square w-full place-items-center rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/60',
                  selected && 'ring-3 ring-primary ring-offset-2 ring-offset-background',
                )}
                style={{ background: art.bg, color: art.fg }}
              >
                <Cmp aria-hidden weight="duotone" className="size-[55%]" />
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap gap-2 border-t pt-4">
        <input
          id={`${uid}-photo`}
          type="file"
          accept={UPLOAD_ACCEPT.join(',')}
          className="peer sr-only"
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (!file) return;
            const problem = checkImageFile(file);
            if (problem) toast.error(t(`apiErrors.${problem}`));
            else mutation.mutate({ kind: 'photo', file });
          }}
        />
        <label
          htmlFor={`${uid}-photo`}
          className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-md border px-4 font-medium peer-focus-visible:ring-3 peer-focus-visible:ring-ring/60 hover:bg-accent"
        >
          <Camera aria-hidden weight="duotone" className="size-5" />
          {t('profile.uploadPhoto')}
        </label>
        <Button
          type="button"
          variant="ghost"
          className="h-11"
          aria-pressed={profile.avatar.kind === 'initials'}
          onClick={() => mutation.mutate({ kind: 'initials' })}
        >
          <Avatar avatar={{ kind: 'initials', illustration: null, photoUrl: null }} name={name} className="size-7" />
          {t('profile.useInitials')}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{t('profile.photoPrivacy')}</p>
    </fieldset>
  );
}
