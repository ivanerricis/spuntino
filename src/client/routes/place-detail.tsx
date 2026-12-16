import {
  ArrowCounterClockwise,
  ArrowLeft,
  ArrowSquareOut,
  CalendarCheck,
  CheckCircle,
  MapPin,
  MapTrifold,
  PencilSimple,
  Trash,
} from '@phosphor-icons/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { CategoryIcon } from '@/components/places/category-icon';
import { ShareButton } from '@/components/places/share-button';
import { StarRating } from '@/components/places/star-rating';
import { PhotoViewer } from '@/components/places/photo-viewer';
import { VisitDialog } from '@/components/places/visit-dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { LoadingBlock } from '@/components/loading-skeletons';
import { Skeleton } from '@/components/ui/skeleton';
import { errorText } from '@/lib/auth';
import { useCategoryTree } from '@/lib/categories';
import { invalidatePlaces, mapsUrl, placesApi, usePlace, useSetStatus } from '@/lib/places';
import { usePreferences } from '@/lib/preferences';
import { useMapConfig } from '@/lib/profile';

const PlaceMap = lazy(() => import('@/components/places/place-map'));

export function PlaceDetailPage() {
  const { t, i18n } = useTranslation();
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const query = usePlace(id);
  const { tree, nameOf } = useCategoryTree();
  const mapConfig = useMapConfig();
  const { maps } = usePreferences();
  const setStatus = useSetStatus();
  const [visitOpen, setVisitOpen] = useState(false);
  const [confirmUndo, setConfirmUndo] = useState(false);
  /** Index of the photo open full screen, or null. */
  const [viewer, setViewer] = useState<number | null>(null);

  const remove = useMutation({
    mutationFn: (placeId: string) => placesApi.remove(placeId),
    onSuccess: async (_, placeId) => {
      await invalidatePlaces(qc);
      navigate('/', { replace: true });
      toast.success(t('trash.moved', { name: query.data?.name ?? '' }), {
        action: {
          label: t('trash.undo'),
          onClick: () => {
            void placesApi.restore(placeId).then((p) => invalidatePlaces(qc, p));
          },
        },
      });
    },
    onError: (err) => toast.error(errorText(t, err)),
  });
  const restore = useMutation({
    mutationFn: (placeId: string) => placesApi.restore(placeId),
    onSuccess: async (place) => {
      await invalidatePlaces(qc, place);
      toast.success(t('trash.restored', { name: place.name }));
    },
    onError: (err) => toast.error(errorText(t, err)),
  });

  if (query.isPending) {
    return (
      <LoadingBlock>
        <div className="space-y-4">
          <Skeleton className="h-6 w-32" />
          <div className="space-y-2">
            <Skeleton className="h-9 w-2/3" />
            <Skeleton className="h-5 w-40" />
          </div>
          <Skeleton className="aspect-[16/9] w-full rounded-2xl" />
          <div className="flex gap-2">
            <Skeleton className="h-11 w-36 rounded-lg" />
            <Skeleton className="h-11 w-28 rounded-lg" />
          </div>
          <div className="space-y-2">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-5/6" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        </div>
      </LoadingBlock>
    );
  }
  if (query.isError || !query.data) {
    return (
      <div className="space-y-4 text-center">
        <p>{t('places.detail.notFound')}</p>
        <Button asChild variant="secondary">
          <Link to="/">{t('places.detail.backToList')}</Link>
        </Button>
      </div>
    );
  }

  const place = query.data;
  const category = tree.byId.get(place.categoryId);
  const macro = category?.parentId ? tree.byId.get(category.parentId) : undefined;
  const visited = place.status === 'visited';
  const trashed = place.deletedAt !== null;
  const dateFmt = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'long' });

  return (
    <article className="max-w-3xl space-y-5">
      <Link
        to={trashed ? '/cestino' : '/'}
        className="inline-flex min-h-11 items-center gap-2 text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden weight="bold" className="size-5" />
        {trashed ? t('trash.title') : t('places.detail.backToList')}
      </Link>

      {trashed ? (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-2xl bg-destructive/10 p-4">
          <Trash aria-hidden weight="duotone" className="size-6 text-destructive" />
          <p className="flex-1">{t('trash.inTrash')}</p>
          <Button className="h-11" onClick={() => restore.mutate(place.id)} disabled={restore.isPending}>
            <ArrowCounterClockwise aria-hidden weight="bold" className="size-5" />
            {t('trash.restore')}
          </Button>
        </div>
      ) : null}

      {place.photos.length ? (
        <ul
          className="-mx-4 flex snap-x snap-mandatory gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0"
          aria-label={t('photos.title')}
        >
          {place.photos.map((photo, i) => (
            <li key={photo.id} className="w-[85%] shrink-0 snap-center sm:w-[60%]">
              <button
                type="button"
                onClick={() => setViewer(i)}
                aria-label={t('photos.open', { n: i + 1 })}
                className="block w-full rounded-2xl outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
              >
                <img
                  src={photo.url}
                  alt={t('photos.altOf', { n: i + 1, name: place.name })}
                  width={photo.width}
                  height={photo.height}
                  loading={i === 0 ? 'eager' : 'lazy'}
                  decoding="async"
                  className="aspect-[4/3] w-full rounded-2xl bg-muted object-cover"
                />
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <header className="space-y-2">
        <p className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
          <CategoryIcon name={category?.icon} className="size-5 text-primary" />
          {[macro ? nameOf(macro) : null, nameOf(category)].filter(Boolean).join(' › ')}
        </p>
        <h1 className="font-heading text-3xl font-semibold text-balance">{place.name}</h1>
        <div className="flex flex-wrap items-center gap-3">
          {visited ? (
            <>
              <span className="inline-flex items-center gap-1 rounded-full bg-primary px-3 py-1 text-sm font-semibold text-primary-foreground">
                <CheckCircle aria-hidden weight="fill" className="size-4" />
                {t('places.status.visited')}
              </span>
              {place.rating ? <StarRating value={place.rating} size={1.5} /> : null}
            </>
          ) : (
            <span className="rounded-full bg-secondary px-3 py-1 text-sm font-semibold text-secondary-foreground">
              {t('places.status.to_visit')}
            </span>
          )}
        </div>
        {visited && place.visitedOn ? (
          <p className="flex items-center gap-2 text-muted-foreground">
            <CalendarCheck aria-hidden weight="duotone" className="size-5" />
            {t('places.detail.visitedOn', { date: dateFmt.format(new Date(`${place.visitedOn}T12:00:00`)) })}
          </p>
        ) : null}
      </header>

      {!trashed ? (
        <div className="flex flex-wrap gap-2">
          {visited ? (
            <Button variant="outline" className="h-11" onClick={() => setConfirmUndo(true)}>
              <ArrowCounterClockwise aria-hidden weight="bold" className="size-5" />
              {t('places.detail.backToVisit')}
            </Button>
          ) : (
            <Button className="h-11" onClick={() => setVisitOpen(true)}>
              <CheckCircle aria-hidden weight="bold" className="size-5" />
              {t('places.detail.markVisited')}
            </Button>
          )}
          <Button asChild variant="outline" className="h-11">
            <Link to={`/luoghi/${place.id}/modifica`}>
              <PencilSimple aria-hidden weight="bold" className="size-5" />
              {t('places.detail.edit')}
            </Link>
          </Button>
          <ShareButton place={place} category={nameOf(category)} />
        </div>
      ) : null}

      {place.review ? (
        <section className="space-y-1">
          <h2 className="text-lg font-semibold">{visited ? t('places.fields.review') : t('places.fields.notes')}</h2>
          <p className="text-pretty whitespace-pre-line">{place.review}</p>
        </section>
      ) : null}

      {place.address || place.city || place.coords || place.mapUrl ? (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">{t('places.form.where')}</h2>
          {place.address || place.city ? (
            <p className="flex items-start gap-2">
              <MapPin aria-hidden weight="duotone" className="mt-0.5 size-5 shrink-0 text-primary" />
              {[place.address, place.city].filter(Boolean).join(', ')}
            </p>
          ) : null}
          {place.coords && mapConfig.data ? (
            <Suspense fallback={<Skeleton className="h-64 rounded-2xl" />}>
              <PlaceMap
                config={mapConfig.data}
                coords={place.coords}
                label={t('map.viewLabel', { name: place.name })}
                className="h-64 w-full"
              />
            </Suspense>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" className="h-11">
              <a href={mapsUrl(place, maps)} target="_blank" rel="noopener noreferrer">
                <MapTrifold aria-hidden weight="bold" className="size-5" />
                {t('map.openIn', { app: t(`map.apps.${maps}`) })}
                <span className="sr-only">{t('common.newTab')}</span>
              </a>
            </Button>
            {place.mapUrl ? (
              <Button asChild variant="outline" className="h-11">
                <a href={place.mapUrl} target="_blank" rel="noopener noreferrer nofollow">
                  <ArrowSquareOut aria-hidden weight="bold" className="size-5" />
                  {t('map.openLink')}
                  <span className="sr-only">{t('common.newTab')}</span>
                </a>
              </Button>
            ) : null}
          </div>
        </section>
      ) : null}

      {!trashed ? (
        <div className="border-t pt-4">
          <Button
            variant="ghost"
            className="h-11 text-destructive hover:text-destructive"
            onClick={() => remove.mutate(place.id)}
            disabled={remove.isPending}
          >
            <Trash aria-hidden weight="bold" className="size-5" />
            {t('places.detail.delete')}
          </Button>
          <p className="text-sm text-muted-foreground">{t('trash.hint')}</p>
        </div>
      ) : null}

      {visitOpen ? <VisitDialog place={place} open={visitOpen} onOpenChange={setVisitOpen} /> : null}
      {viewer !== null ? (
        <PhotoViewer photos={place.photos} placeName={place.name} start={viewer} onClose={() => setViewer(null)} />
      ) : null}
      <AlertDialog open={confirmUndo} onOpenChange={setConfirmUndo}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('places.detail.backToVisitTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('places.detail.backToVisitText')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11">{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              className="h-11"
              onClick={() =>
                setStatus.mutate(
                  { id: place.id, body: { status: 'to_visit' } },
                  { onError: (err) => toast.error(errorText(t, err)) },
                )
              }
            >
              {t('places.detail.backToVisit')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </article>
  );
}
