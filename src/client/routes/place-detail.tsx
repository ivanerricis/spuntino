import {
  ArrowCounterClockwise,
  ArrowSquareOut,
  CalendarCheck,
  CheckCircle,
  Coins,
  MapPin,
  MapTrifold,
  PencilSimple,
  Plus,
  Trash,
} from '@phosphor-icons/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { TextBackLink } from '@/components/back-link';
import { NeedsServer } from '@/components/offline';
import { CategoryIcon } from '@/components/places/category-icon';
import { ContactList } from '@/components/places/contacts';
import { ShareButton } from '@/components/places/share-button';
import { StarRating } from '@/components/places/star-rating';
import { TagLinks } from '@/components/places/tags';
import { PhotoCarousel } from '@/components/places/photo-carousel';
import { VisitCard } from '@/components/places/visit-card';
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
import type { VisitDto } from '@shared/visits';
import { ApiRequestError } from '@/lib/api';
import { errorText } from '@/lib/auth';
import { useCategoryTree } from '@/lib/categories';
import { useLastList } from '@/lib/last-list';
import { useFormat } from '@/lib/format';
import { NotInCopyError, useReadOnly } from '@/lib/offline';
import { invalidatePlaces, mapsUrl, placesApi, useClearVisits, useDeleteVisit, usePlace } from '@/lib/places';
import { usePreferences } from '@/lib/preferences';
import { undoRemove } from '@/lib/undo-remove';
import { useMapConfig } from '@/lib/profile';

const PlaceMap = lazy(() => import('@/components/places/place-map'));

export function PlaceDetailPage() {
  const { t } = useTranslation();
  const back = useLastList();
  const format = useFormat();
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const query = usePlace(id);
  const { tree, nameOf } = useCategoryTree();
  const mapConfig = useMapConfig();
  const readOnly = useReadOnly();
  const { maps } = usePreferences();
  const clearVisits = useClearVisits();
  const deleteVisit = useDeleteVisit();
  // The visit dialog: a new visit (visitId null) or the one being edited.
  const [dialog, setDialog] = useState<{ visitId: string | null } | null>(null);
  const [deleting, setDeleting] = useState<VisitDto | null>(null);
  const [confirmUndo, setConfirmUndo] = useState(false);

  const remove = useMutation({
    mutationFn: (placeId: string) => placesApi.remove(placeId),
    onSuccess: async (_, placeId) => {
      await invalidatePlaces(qc);
      void navigate(back.to, { replace: true });
      toast.success(t('trash.moved', { name: query.data?.name ?? '' }), {
        action: {
          label: t('trash.undo'),
          onClick: () => undoRemove(qc, t, placeId),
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
  // A failed refetch keeps the page, unless the answer is that the place no longer exists.
  const gone = query.error instanceof ApiRequestError && query.error.status === 404;
  if (!query.data || gone) {
    return (
      <div className="space-y-4 text-center">
        <p>{t(query.error instanceof NotInCopyError ? 'offline.notHere' : 'places.detail.notFound')}</p>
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
  // Every photo of the place: the visits' (newest visit first), then the ones added while it was still to visit.
  const allPhotos = [...place.visits.flatMap((v) => v.photos), ...place.photos];
  const editedVisit = dialog?.visitId ? place.visits.find((v) => v.id === dialog.visitId) : undefined;

  return (
    <article className="max-w-3xl space-y-5">
      {/* The link is taller than its text: without this the gap below looks double. */}
      <TextBackLink to={trashed ? '/cestino' : back.to} className="mb-1">
        {trashed ? t('trash.title') : back.to === '/' ? t('places.detail.backToList') : t(back.titleKey)}
      </TextBackLink>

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

      {allPhotos.length ? <PhotoCarousel photos={allPhotos} placeName={place.name} /> : null}

      <header className="space-y-2">
        <p className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
          <CategoryIcon name={category?.icon} className="size-5 text-primary" />
          {[macro ? nameOf(macro) : null, nameOf(category)].filter(Boolean).join(' › ')}
        </p>
        <h1 className="font-heading text-3xl font-semibold text-balance">{place.name}</h1>
        <div className="flex flex-wrap items-center gap-3">
          {visited ? (
            <>
              <span className="inline-flex items-center gap-1 rounded-full bg-primary-fill px-3 py-1 text-sm font-semibold text-primary-foreground">
                <CheckCircle aria-hidden weight="fill" className="size-4" />
                {t('places.status.visited')}
              </span>
              {place.rating ? (
                <span className="flex items-center gap-2">
                  <StarRating value={place.rating} size={1.5} />
                  <span aria-hidden className="text-lg font-semibold tabular-nums">
                    {format.rating(place.rating)}
                  </span>
                </span>
              ) : null}
              {place.visitCount > 1 ? (
                <span className="rounded-full bg-accent px-3 py-1 text-sm font-semibold text-accent-foreground">
                  {t('visits.count', { count: place.visitCount })}
                </span>
              ) : null}
            </>
          ) : (
            <span className="rounded-full bg-secondary px-3 py-1 text-sm font-semibold text-secondary-foreground">
              {t('places.status.to_visit')}
            </span>
          )}
        </div>
        {visited && place.lastVisitedOn ? (
          <p className="flex items-center gap-2 text-muted-foreground">
            <CalendarCheck aria-hidden weight="duotone" className="size-5" />
            {t(place.visitCount > 1 ? 'places.detail.lastVisitedOn' : 'places.detail.visitedOn', {
              date: format.date(place.lastVisitedOn),
            })}
          </p>
        ) : null}
        {place.spending.length ? (
          <p className="flex items-center gap-2 text-muted-foreground">
            <Coins aria-hidden weight="duotone" className="size-5" />
            {t('visits.averageSpent', {
              amount: place.spending.map((s) => format.money(s.average, s.currency)).join(' · '),
            })}
          </p>
        ) : null}
        <TagLinks tags={place.tags} />
      </header>

      {/* On phones the buttons fill the row; without room for all, "Modifica" and share (an icon) go below together. */}
      {!trashed ? (
        <div className="flex flex-wrap gap-2">
          {visited ? (
            <NeedsServer>
              <Button className="h-11 max-sm:grow" onClick={() => setDialog({ visitId: null })}>
                <Plus aria-hidden weight="bold" className="size-5" />
                {t('visits.add')}
              </Button>
            </NeedsServer>
          ) : (
            <NeedsServer>
              <Button className="h-11 max-sm:grow" onClick={() => setDialog({ visitId: null })}>
                <CheckCircle aria-hidden weight="bold" className="size-5" />
                {t('places.detail.markVisited')}
              </Button>
            </NeedsServer>
          )}
          <div className="flex gap-2 max-sm:grow">
            <NeedsServer>
              <Button asChild variant="outline" className="h-11 max-sm:grow">
                <Link to={`/luoghi/${place.id}/modifica`}>
                  <PencilSimple aria-hidden weight="bold" className="size-5" />
                  {t('places.detail.edit')}
                </Link>
              </Button>
            </NeedsServer>
            <ShareButton place={place} category={nameOf(category)} />
          </div>
        </div>
      ) : null}

      {!trashed ? <ContactList place={place} /> : null}

      {place.notes ? (
        <section className="space-y-1">
          <h2 className="text-lg font-semibold">{t('places.fields.notes')}</h2>
          <p className="text-pretty whitespace-pre-line">{place.notes}</p>
        </section>
      ) : null}

      {place.visits.length ? (
        <section aria-labelledby="visits-title" className="space-y-3">
          <h2 id="visits-title" className="text-lg font-semibold">
            {t('visits.title')}
          </h2>
          <ul className="space-y-3">
            {place.visits.map((visit) => (
              <VisitCard
                key={visit.id}
                visit={visit}
                placeName={place.name}
                readOnly={trashed}
                onEdit={() => setDialog({ visitId: visit.id })}
                onDelete={() => setDeleting(visit)}
              />
            ))}
          </ul>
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
          {place.coords && mapConfig.data && !readOnly ? (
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
            <NeedsServer internet>
              <Button asChild variant="outline" className="h-11">
                <a href={mapsUrl(place, maps)} target="_blank" rel="noopener noreferrer">
                  <MapTrifold aria-hidden weight="bold" className="size-5" />
                  {t('map.openIn', { app: t(`map.apps.${maps}`) })}
                  <span className="sr-only">{t('common.newTab')}</span>
                </a>
              </Button>
            </NeedsServer>
            {place.mapUrl ? (
              <NeedsServer internet>
                <Button asChild variant="outline" className="h-11">
                  <a href={place.mapUrl} target="_blank" rel="noopener noreferrer nofollow">
                    <ArrowSquareOut aria-hidden weight="bold" className="size-5" />
                    {t('map.openLink')}
                    <span className="sr-only">{t('common.newTab')}</span>
                  </a>
                </Button>
              </NeedsServer>
            ) : null}
          </div>
        </section>
      ) : null}

      {!trashed ? (
        <div className="border-t pt-4">
          {/* Rarely needed, and it deletes the visits: down here with the trash. */}
          {visited ? (
            <div>
              <NeedsServer>
                <Button variant="ghost" className="h-11" onClick={() => setConfirmUndo(true)}>
                  <ArrowCounterClockwise aria-hidden weight="bold" className="size-5" />
                  {t('places.detail.backToVisit')}
                </Button>
              </NeedsServer>
            </div>
          ) : null}
          <NeedsServer>
            <Button
              variant="ghost"
              className="h-11 text-destructive hover:text-destructive"
              onClick={() => remove.mutate(place.id)}
              disabled={remove.isPending}
            >
              <Trash aria-hidden weight="bold" className="size-5" />
              {t('places.detail.delete')}
            </Button>
          </NeedsServer>
          <p className="text-sm text-muted-foreground">{t('trash.hint')}</p>
        </div>
      ) : null}

      {dialog && (dialog.visitId === null || editedVisit) ? (
        <VisitDialog
          key={dialog.visitId ?? 'new'}
          place={place}
          visit={editedVisit}
          open
          onOpenChange={(open) => !open && setDialog(null)}
        />
      ) : null}
      <AlertDialog open={deleting !== null} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('visits.deleteTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t(place.visitCount === 1 ? 'visits.deleteLastText' : 'visits.deleteText')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11">{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              className="h-11"
              onClick={() =>
                deleting &&
                deleteVisit.mutate(deleting.id, {
                  onSuccess: () => toast.success(t('visits.deleted')),
                  onError: (err) => toast.error(errorText(t, err)),
                })
              }
            >
              {t('visits.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={confirmUndo} onOpenChange={setConfirmUndo}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('places.detail.backToVisitTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('places.detail.backToVisitText', { count: place.visitCount })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11">{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              className="h-11"
              onClick={() => clearVisits.mutate(place.id, { onError: (err) => toast.error(errorText(t, err)) })}
            >
              {t('places.detail.backToVisit')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </article>
  );
}
