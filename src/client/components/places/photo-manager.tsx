import { ArrowLeft, ArrowRight, Camera, Trash } from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { PLACE_PHOTOS_MAX, UPLOAD_ACCEPT, UPLOAD_MAX_BYTES, type PhotoDto } from '@shared/places';
import { VISIT_PHOTOS_MAX } from '@shared/visits';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { errorText } from '@/lib/auth';
import { invalidatePlaces, placeKey, placesApi } from '@/lib/places';

/** Client-side checks before uploading (the server checks again, on the real bytes). */
export function checkImageFile(file: File): 'unsupported_media_type' | 'payload_too_large' | null {
  if (!(UPLOAD_ACCEPT as readonly string[]).includes(file.type)) return 'unsupported_media_type';
  if (file.size > UPLOAD_MAX_BYTES) return 'payload_too_large';
  return null;
}

/**
 * Photos of a saved place, or of one of its visits (`visitId`): add (up to 10), remove, move left/right.
 * Every tile has a fixed square size, uploads in progress keep their slot with a spinner: nothing jumps while
 * photos arrive. `accept` lists only JPEG/PNG/WebP so iPhones convert HEIC on upload.
 */
export function PhotoManager({
  placeId,
  visitId,
  photos,
  headingLevel = 2,
}: {
  placeId: string;
  /** Photos of this visit instead of the place's own. */
  visitId?: string | undefined;
  photos: PhotoDto[];
  headingLevel?: 2 | 3;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(0);
  const [busy, setBusy] = useState(false);
  const max = visitId ? VISIT_PHOTOS_MAX : PLACE_PHOTOS_MAX;
  const free = max - photos.length - uploading;
  const Heading = `h${headingLevel}` as const;

  const upload = (file: Blob) =>
    visitId ? placesApi.uploadVisitPhoto(visitId, file) : placesApi.uploadPhoto(placeId, file);
  const remove = (photoId: string) =>
    visitId ? placesApi.removeVisitPhoto(photoId) : placesApi.removePhoto(placeId, photoId);
  const reorder = (ids: string[]) =>
    visitId ? placesApi.reorderVisitPhotos(visitId, ids) : placesApi.reorderPhotos(placeId, ids);

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: placeKey(placeId) });
    await invalidatePlaces(qc);
  };

  const addFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    const list = [...files].slice(0, Math.max(0, free));
    if (files.length > list.length) toast.error(t(visitId ? 'apiErrors.visit_photos_limit' : 'apiErrors.photos_limit'));
    const valid = list.filter((file) => {
      const problem = checkImageFile(file);
      if (problem) toast.error(t(`apiErrors.${problem}`));
      return !problem;
    });
    setUploading((n) => n + valid.length);
    for (const file of valid) {
      try {
        await upload(file);
      } catch (err) {
        toast.error(errorText(t, err));
      } finally {
        setUploading((n) => n - 1);
      }
    }
    if (valid.length) {
      await refresh();
      toast.success(t('photos.added', { count: valid.length }));
    }
    if (input.current) input.current.value = '';
  };

  const run = async (action: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try {
      await action();
      await refresh();
      if (done) toast.success(done);
    } catch (err) {
      toast.error(errorText(t, err));
    } finally {
      setBusy(false);
    }
  };

  const move = (index: number, delta: -1 | 1) => {
    const ids = photos.map((p) => p.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + delta, 0, moved!);
    void run(() => reorder(ids));
  };

  return (
    <section aria-labelledby={`${uid}-title`} className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <Heading id={`${uid}-title`} className="text-lg font-semibold">
          {t('photos.title')}
        </Heading>
        <span className="text-sm text-muted-foreground">{t('photos.count', { count: photos.length, max })}</span>
      </div>
      <p className="text-sm text-muted-foreground">{t('photos.hint', { max })}</p>
      <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
        {photos.map((photo, index) => (
          <li key={photo.id} className="relative aspect-square overflow-hidden rounded-xl bg-muted">
            <img
              src={photo.thumbUrl}
              alt={t('photos.alt', { n: index + 1 })}
              width={160}
              height={160}
              loading="lazy"
              decoding="async"
              className="size-full object-cover"
            />
            <div className="absolute inset-x-1 bottom-1 flex justify-between gap-1">
              <div className="flex gap-1">
                {index > 0 ? (
                  <PhotoAction
                    label={t('photos.moveLeft', { n: index + 1 })}
                    onClick={() => move(index, -1)}
                    disabled={busy}
                  >
                    <ArrowLeft aria-hidden weight="bold" className="size-4" />
                  </PhotoAction>
                ) : null}
                {index < photos.length - 1 ? (
                  <PhotoAction
                    label={t('photos.moveRight', { n: index + 1 })}
                    onClick={() => move(index, 1)}
                    disabled={busy}
                  >
                    <ArrowRight aria-hidden weight="bold" className="size-4" />
                  </PhotoAction>
                ) : null}
              </div>
              <PhotoAction
                label={t('photos.remove', { n: index + 1 })}
                onClick={() => void run(() => remove(photo.id), t('photos.removed'))}
                disabled={busy}
              >
                <Trash aria-hidden weight="bold" className="size-4" />
              </PhotoAction>
            </div>
          </li>
        ))}
        {Array.from({ length: uploading }, (_, i) => (
          <li key={`up-${i}`} className="relative aspect-square" aria-busy="true">
            <Skeleton className="absolute inset-0 rounded-xl" />
            <span className="sr-only">{t('photos.uploading')}</span>
          </li>
        ))}
        {free > 0 ? (
          <li className="aspect-square">
            <input
              ref={input}
              id={`${uid}-file`}
              type="file"
              accept={UPLOAD_ACCEPT.join(',')}
              multiple
              className="peer sr-only"
              onChange={(e) => void addFiles(e.currentTarget.files)}
            />
            <label
              htmlFor={`${uid}-file`}
              className="flex size-full cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed text-sm font-medium text-muted-foreground transition-colors peer-focus-visible:ring-3 peer-focus-visible:ring-ring/60 hover:bg-accent/60 hover:text-foreground"
            >
              <Camera aria-hidden weight="duotone" className="size-7" />
              {t('photos.add')}
            </label>
          </li>
        ) : null}
      </ul>
    </section>
  );
}

export interface QueuedPhoto {
  file: File;
  url: string;
}

/** Photos chosen before the place or visit exists: kept in the browser and uploaded after saving. */
export function useQueuedPhotos(max: number, limitMessageKey: string) {
  const { t } = useTranslation();
  const [queued, setQueued] = useState<QueuedPhoto[]>([]);
  useEffect(() => () => queued.forEach((q) => URL.revokeObjectURL(q.url)), [queued]);
  const add = (files: FileList | null) => {
    if (!files) return;
    const room = Math.max(0, max - queued.length);
    const next = [...files].slice(0, room).filter((file) => {
      const problem = checkImageFile(file);
      if (problem) toast.error(t(`apiErrors.${problem}`));
      return !problem;
    });
    if (files.length > room) toast.error(t(limitMessageKey));
    setQueued((q) => [...q, ...next.map((file) => ({ file, url: URL.createObjectURL(file) }))]);
  };
  const remove = (item: QueuedPhoto) => setQueued((list) => list.filter((x) => x !== item));
  return { queued, add, remove, clear: () => setQueued([]) };
}

/** The grid of queued photos with the "add" tile (same look as PhotoManager, without the server). */
export function QueuedPhotoGrid({
  queue,
  max,
  headingLevel = 2,
}: {
  queue: ReturnType<typeof useQueuedPhotos>;
  max: number;
  headingLevel?: 2 | 3;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const Heading = `h${headingLevel}` as const;
  return (
    <section className="space-y-3" aria-labelledby={`${uid}-photos`}>
      <div className="flex items-center justify-between gap-2">
        <Heading id={`${uid}-photos`} className="text-lg font-semibold">
          {t('photos.title')}
        </Heading>
        <span className="text-sm text-muted-foreground">{t('photos.count', { count: queue.queued.length, max })}</span>
      </div>
      <p className="text-sm text-muted-foreground">{t('photos.hint', { max })}</p>
      <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
        {queue.queued.map((q, i) => (
          <li key={q.url} className="relative aspect-square overflow-hidden rounded-xl bg-muted">
            <img src={q.url} alt={t('photos.alt', { n: i + 1 })} className="size-full object-cover" />
            <Button
              type="button"
              size="icon"
              variant="secondary"
              className="absolute right-1 bottom-1 size-8 rounded-full bg-background/90 shadow"
              aria-label={t('photos.remove', { n: i + 1 })}
              onClick={() => queue.remove(q)}
            >
              <Trash aria-hidden weight="bold" className="size-4" />
            </Button>
          </li>
        ))}
        {queue.queued.length < max ? (
          <li className="aspect-square">
            <input
              id={`${uid}-file`}
              type="file"
              accept={UPLOAD_ACCEPT.join(',')}
              multiple
              className="peer sr-only"
              onChange={(e) => {
                queue.add(e.currentTarget.files);
                e.currentTarget.value = '';
              }}
            />
            <label
              htmlFor={`${uid}-file`}
              className="flex size-full cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed text-sm font-medium text-muted-foreground transition-colors peer-focus-visible:ring-3 peer-focus-visible:ring-ring/60 hover:bg-accent/60 hover:text-foreground"
            >
              <Camera aria-hidden weight="duotone" className="size-7" />
              {t('photos.add')}
            </label>
          </li>
        ) : null}
      </ul>
    </section>
  );
}

function PhotoAction({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Button
      type="button"
      size="icon"
      variant="secondary"
      className="size-8 rounded-full bg-background/90 shadow"
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </Button>
  );
}
