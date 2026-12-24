import { ImageSquare, Trash, UploadSimple } from '@phosphor-icons/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { RadioGroup as RadioGroupPrimitive } from 'radix-ui';
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { UPLOAD_ACCEPT } from '@shared/places';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { checkImageFile } from '@/components/places/photo-files';
import { StarRating } from '@/components/places/star-rating';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { errorText } from '@/lib/auth';
import { RATING_SHAPES, ratingImageUrl, setPreferences, type Preferences, type RatingShape } from '@/lib/preferences';
import { PROFILE_KEY, profileApi, useProfile } from '@/lib/profile';
import { SHAPE_ICONS } from '@/lib/rating-icons';
import { useArrowHeld } from '@/lib/use-arrow-held';
import { cn } from '@/lib/utils';

/**
 * Settings → Appearance: the shape drawn for ratings (stars, hearts, pizza slices, forks, flames)
 * or an image of the user's own, stored on the server like the avatar. A live preview shows 4 of 5.
 */
export function RatingShapePicker({ prefs }: { prefs: Preferences }) {
  const { t } = useTranslation();
  const uid = useId();
  const qc = useQueryClient();
  const profile = useProfile();
  const fileInput = useRef<HTMLInputElement>(null);
  const serverKey = profile.data?.ratingImage ?? null;

  const upload = useMutation({
    mutationFn: (file: File) => profileApi.uploadRatingImage(file),
    onSuccess: (saved) => {
      qc.setQueryData(PROFILE_KEY, saved);
      if (saved.ratingImage) setPreferences({ rating: 'custom', ratingImage: saved.ratingImage });
      toast.success(t('appearance.rating.saved'));
    },
    onError: (err) => toast.error(errorText(t, err)),
  });
  const remove = useMutation({
    mutationFn: () => profileApi.removeRatingImage(),
    onSuccess: (saved) => {
      qc.setQueryData(PROFILE_KEY, saved);
      setPreferences({ rating: 'star' });
      toast.success(t('appearance.rating.removed'));
    },
    onError: (err) => toast.error(errorText(t, err)),
  });
  const [asking, setAsking] = useState(false);
  const busy = upload.isPending || remove.isPending;

  const arrows = useArrowHeld();
  const choose = (shape: RatingShape) => {
    if (shape !== 'custom') setPreferences({ rating: shape });
    else if (serverKey) setPreferences({ rating: 'custom', ratingImage: serverKey });
  };
  // No image yet: "my image" asks for one, on click, Space or Enter. The arrows only move onto it.
  const pickFirst = () => {
    if (!serverKey && !arrows.held.current) fileInput.current?.click();
  };

  const option = (shape: RatingShape, content: React.ReactNode) => {
    const selected = prefs.rating === shape;
    return (
      <RadioGroupPrimitive.Item
        key={shape}
        value={shape}
        disabled={busy}
        {...(shape === 'custom'
          ? {
              onClick: pickFirst,
              // Radix blocks Enter on radios, as the pattern asks; here it is how the file picker opens.
              onKeyDown: (e: React.KeyboardEvent) => e.key === 'Enter' && pickFirst(),
            }
          : {})}
        className={cn(
          'flex min-h-11 flex-col items-center justify-center gap-1 rounded-xl border px-2 py-2 text-sm font-medium outline-none',
          'transition-colors hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/60 disabled:opacity-60',
          selected && 'border-primary bg-accent text-accent-foreground ring-2 ring-primary',
        )}
      >
        {content}
        <span className="text-center leading-tight">{t(`appearance.rating.shapes.${shape}`)}</span>
      </RadioGroupPrimitive.Item>
    );
  };

  return (
    <div className="space-y-4">
      <RadioGroupPrimitive.Root
        value={prefs.rating}
        onValueChange={(v) => choose(v as RatingShape)}
        aria-label={t('appearance.rating.label')}
        className="grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-2"
        {...arrows.props}
      >
        {RATING_SHAPES.map((shape) => {
          const Cmp = SHAPE_ICONS[shape];
          return option(shape, <Cmp aria-hidden weight="fill" className="size-7 text-star" />);
        })}
        {option(
          'custom',
          profile.isPending ? (
            <Skeleton className="size-7 rounded-md" />
          ) : serverKey ? (
            <img src={ratingImageUrl(serverKey)} alt="" width={28} height={28} className="size-7 object-contain" />
          ) : (
            <ImageSquare aria-hidden weight="duotone" className="size-7 text-muted-foreground" />
          ),
        )}
      </RadioGroupPrimitive.Root>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="text-sm text-muted-foreground">{t('appearance.rating.preview')}</span>
        <StarRating value={4} size={1.75} />
      </div>

      <div className="flex flex-wrap gap-2">
        <input
          ref={fileInput}
          id={`${uid}-file`}
          type="file"
          accept={UPLOAD_ACCEPT.join(',')}
          className="peer sr-only"
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (!file) return;
            const problem = checkImageFile(file);
            if (problem) toast.error(t(`apiErrors.${problem}`));
            else upload.mutate(file);
          }}
        />
        <label
          htmlFor={`${uid}-file`}
          aria-disabled={busy || undefined}
          className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-md border px-4 font-medium peer-focus-visible:ring-3 peer-focus-visible:ring-ring/60 hover:bg-accent aria-disabled:pointer-events-none aria-disabled:opacity-60"
        >
          <UploadSimple aria-hidden weight="bold" className="size-5" />
          {serverKey ? t('appearance.rating.change') : t('appearance.rating.upload')}
        </label>
        {serverKey ? (
          <Button type="button" variant="ghost" className="h-11" disabled={busy} onClick={() => setAsking(true)}>
            <Trash aria-hidden weight="bold" className="size-5" />
            {t('appearance.rating.remove')}
          </Button>
        ) : null}
      </div>
      <p className="text-sm text-muted-foreground">{t('appearance.rating.hint')}</p>
      <ConfirmDialog
        open={asking}
        title={t('appearance.rating.removeTitle')}
        text={t('appearance.rating.removeText')}
        action={t('appearance.rating.remove')}
        destructive
        onClose={() => setAsking(false)}
        onConfirm={() => remove.mutate()}
      />
    </div>
  );
}
