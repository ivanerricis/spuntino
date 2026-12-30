import {
  ArrowSquareOut,
  BookmarkSimple,
  CalendarCheck,
  CheckCircle,
  Globe,
  LinkSimple,
  MapPin,
  MapTrifold,
  PencilSimple,
  Phone,
  Trash,
} from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { phoneHref } from '@shared/contacts';
import type { ListMember, ListOpinion, ListPlaceDetail } from '@shared/lists';
import { onlyMyOpinions } from '@shared/local-lists';
import type { VisitInput } from '@shared/visits';
import { Avatar } from '@/components/avatar';
import { TextBackLink } from '@/components/back-link';
import { FormField } from '@/components/form-field';
import { LoadError } from '@/components/load-error';
import { LoadingBlock } from '@/components/loading-skeletons';
import { NeedsConnection, NeedsServer } from '@/components/offline';
import { CategoryIcon } from '@/components/places/category-icon';
import { CategorySelect } from '@/components/places/category-select';
import { PhotoViewer } from '@/components/places/photo-viewer';
import { StarRating } from '@/components/places/star-rating';
import { VisitDialog } from '@/components/places/visit-dialog';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiRequestError } from '@/lib/api';
import { errorText, useMe } from '@/lib/auth';
import { useCategoryTree } from '@/lib/categories';
import { useFormat } from '@/lib/format';
import { invalidateLists, listDetailKey, listPlaceKey, listsApi, isGone } from '@/lib/lists';
import { FROM_COPY, NotInCopyError } from '@/lib/offline';
import { invalidatePlaces, mapsUrl } from '@/lib/places';
import { usePreferences } from '@/lib/preferences';
import { ListGone } from './gone';
import { OwnOnlyNote } from './own-only';
import { useHasOthers, useOwnOnly } from './use-own-only';
import { restoreListPlace } from './restore-place';
import { SharingSwitch } from './sharing';
import { useLeaveList } from './use-new-places';
import { useReturnFocus } from './use-return-focus';

export function ListPlacePage() {
  const { id = '', placeId = '' } = useParams();
  return <PlaceView key={`${id}/${placeId}`} id={id} placeId={placeId} />;
}

function PlaceView({ id, placeId }: { id: string; placeId: string }) {
  const { t } = useTranslation();
  useLeaveList(id);
  const list = useQuery({ queryKey: listDetailKey(id), queryFn: () => listsApi.detail(id), ...FROM_COPY });
  const query = useQuery({
    queryKey: listPlaceKey(id, placeId),
    queryFn: () => listsApi.place(id, placeId),
    refetchOnMount: 'always',
    ...FROM_COPY,
  });
  const ownOnly = useOwnOnly(list.data, query.data);
  const hasOthers = useHasOthers(list.data?.members);
  const { tree, nameOf } = useCategoryTree();
  const me = useMe().data?.id;

  if (isGone(list.error)) return <ListGone />;
  const back = (
    <TextBackLink to={`/liste/${id}`} className="mb-1">
      {list.data?.name ?? t('lists.title')}
    </TextBackLink>
  );
  if ([list, query].some((q) => q.isLoadingError && q.error instanceof NotInCopyError)) {
    return <NeedsConnection back={back} />;
  }
  if (isGone(query.error)) {
    return (
      <>
        {back}
        <p>{t('lists.place.gone')}</p>
      </>
    );
  }
  if (query.isPending || list.isPending) {
    return (
      <>
        {back}
        <LoadingBlock>
          <div className="space-y-4">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-28 w-full rounded-2xl" />
          </div>
        </LoadingBlock>
      </>
    );
  }
  if (query.isLoadingError || list.isLoadingError) {
    return (
      <>
        {back}
        <LoadError onRetry={() => void Promise.all([query.refetch(), list.refetch()])}>
          {t('lists.detail.error')}
        </LoadError>
      </>
    );
  }

  // Without a connection the others' opinions go at once, those already in memory too.
  const place = ownOnly && me ? onlyMyOpinions(query.data, me) : query.data;
  const category = tree.byId.get(place.categoryId);
  return (
    <article className="max-w-3xl space-y-5">
      {back}
      <header className="flex items-center gap-3">
        <span className="grid size-16 shrink-0 place-items-center rounded-xl bg-accent text-primary">
          <CategoryIcon name={category?.icon} className="size-8" />
        </span>
        <div className="min-w-0">
          <h1 className="font-heading text-2xl font-semibold text-balance wrap-anywhere lg:text-3xl">{place.name}</h1>
          <p className="text-sm wrap-anywhere text-muted-foreground">
            {[nameOf(category), place.address, place.city].filter(Boolean).join(' · ')}
          </p>
        </div>
      </header>
      {place.addedBy ? (
        <p className="text-sm text-muted-foreground">
          {place.addedBy.userId === me
            ? t('lists.place.addedByYou')
            : t('lists.place.addedBy', { name: place.addedBy.name })}
        </p>
      ) : null}

      <Contacts place={place} />
      <Actions listId={id} place={place} />
      <Opinions place={place} members={ownOnly && hasOthers ? list.data.members : undefined} />
      <SharingSwitch list={list.data} />
      <Manage listId={id} place={place} />
    </article>
  );
}

function Contacts({ place }: { place: ListPlaceDetail }) {
  const { t } = useTranslation();
  const { maps } = usePreferences();
  const outside = <span className="sr-only">{t('common.newTab')}</span>;
  return (
    <div className="flex flex-wrap gap-2">
      <NeedsServer internet>
        <Button asChild variant="outline" className="h-11 flex-1">
          <a href={mapsUrl(place, maps)} target="_blank" rel="noopener noreferrer">
            <MapTrifold aria-hidden weight="duotone" className="size-5" />
            {t('lists.place.map')}
            {outside}
          </a>
        </Button>
      </NeedsServer>
      {place.phone ? (
        <Button asChild variant="outline" className="h-11 flex-1">
          <a href={phoneHref(place.phone)}>
            <Phone aria-hidden weight="duotone" className="size-5" />
            {t('lists.place.call')}
          </a>
        </Button>
      ) : null}
      {place.website ? (
        <NeedsServer internet>
          <Button asChild variant="outline" className="h-11 flex-1">
            <a href={place.website} target="_blank" rel="noopener noreferrer nofollow">
              <Globe aria-hidden weight="duotone" className="size-5" />
              {t('lists.place.website')}
              {outside}
            </a>
          </Button>
        </NeedsServer>
      ) : null}
      {place.mapUrl ? (
        <NeedsServer internet>
          <Button asChild variant="outline" className="h-11 flex-1">
            <a href={place.mapUrl} target="_blank" rel="noopener noreferrer nofollow">
              <ArrowSquareOut aria-hidden weight="bold" className="size-5" />
              {t('lists.place.mapLink')}
              {outside}
            </a>
          </Button>
        </NeedsServer>
      ) : null}
    </div>
  );
}

/** Mine: to my own page of it. Not mine yet: link the one I have, keep it, or mark it visited. */
function Actions({ listId, place }: { listId: string; place: ListPlaceDetail }) {
  const { t } = useTranslation();
  const uid = useId();
  const qc = useQueryClient();
  const { tree, data: categories } = useCategoryTree();
  const mine = useRef<HTMLAnchorElement>(null);
  const takeFocus = useRef(false);
  const visitButton = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState(false);
  const [visiting, setVisiting] = useState(false);
  const [categoryId, setCategoryId] = useState('');
  const [categoryError, setCategoryError] = useState<string>();
  // Set when the server refuses the category of the row, which looked usable.
  const [refused, setRefused] = useState(false);

  // A place of my own goes under a subcategory in use; the row may have a macro, or an archived one.
  const category = tree.byId.get(place.categoryId);
  const macro = category?.parentId ? tree.byId.get(category.parentId) : undefined;
  const needsCategory = refused || Boolean(categories && (!macro || macro.archived || category?.archived));

  useEffect(() => {
    if (!takeFocus.current || !mine.current) return;
    takeFocus.current = false;
    mine.current.focus();
  }, [place.myPlaceId]);

  const save = useMutation({
    mutationFn: (chosen: string | undefined) => listsApi.save(listId, place.id, chosen),
    onSuccess: async () => {
      setAsking(false);
      takeFocus.current = true;
      toast.success(t('lists.place.saved', { name: place.name }));
      await invalidatePlaces(qc);
    },
    onError: (err) => {
      if (err instanceof ApiRequestError && err.fields.categoryId) {
        setRefused(true);
        setCategoryError(t(err.fields.categoryId));
        setAsking(true);
      } else toast.error(errorText(t, err));
    },
  });
  const link = useMutation({
    mutationFn: (ownId: string) => listsApi.linkPlace(listId, place.id, ownId),
    onSuccess: async (saved) => {
      takeFocus.current = true;
      qc.setQueryData(listPlaceKey(listId, place.id), saved);
      toast.success(t('lists.place.linked'));
      await invalidateLists(qc);
    },
    onError: (err) => toast.error(errorText(t, err)),
  });

  const checkCategory = () => {
    if (!needsCategory || categoryId) return true;
    setCategoryError(t('places.errors.category_required'));
    requestAnimationFrame(() => document.getElementById(uid)?.focus());
    return false;
  };
  // Place, visit and link are made together: nothing is left behind if the dialog is cancelled.
  const visit = async (input: VisitInput) => {
    try {
      const res = await listsApi.visit(listId, place.id, { ...(categoryId ? { categoryId } : {}), visit: input });
      takeFocus.current = true;
      return { visit: { id: res.visitId } };
    } catch (err) {
      if (!(err instanceof ApiRequestError)) throw err;
      if (err.fields.categoryId) {
        setRefused(true);
        setCategoryError(t(err.fields.categoryId));
      }
      // The dialog knows the fields of a visit by their plain names.
      const fields = Object.fromEntries(Object.entries(err.fields).map(([k, v]) => [k.replace(/^visit\./, ''), v]));
      throw new ApiRequestError(err.status, err.code, err.message, err.requestId, fields, err.retryAfter);
    }
  };

  const picker = (
    <FormField id={uid} label={t('places.fields.category')} error={categoryError} required>
      {({ id, describedBy, invalid, required }) => (
        <CategorySelect
          id={id}
          value={categoryId}
          onChange={(v) => {
            setCategoryId(v);
            setCategoryError(undefined);
          }}
          required={required}
          invalid={invalid}
          describedBy={describedBy}
        />
      )}
    </FormField>
  );

  return (
    <>
      {place.myPlaceId ? (
        <Button asChild variant="outline" className="h-11 w-full">
          <Link ref={mine} to={`/luoghi/${place.myPlaceId}`}>
            <MapPin aria-hidden weight="duotone" className="size-5" />
            {t('lists.place.openMine')}
          </Link>
        </Button>
      ) : (
        <>
          {place.suggestion ? (
            <section className="space-y-2 rounded-2xl border border-primary/40 bg-accent p-4">
              <p className="font-semibold wrap-anywhere">
                {t('lists.place.suggestion', {
                  name: [place.suggestion.name, place.suggestion.city].filter(Boolean).join(', '),
                })}
              </p>
              <p className="text-sm text-muted-foreground">{t('lists.place.suggestionHint')}</p>
              <NeedsServer>
                <Button
                  className="h-11"
                  onClick={() => link.mutate(place.suggestion!.placeId)}
                  disabled={link.isPending}
                >
                  <LinkSimple aria-hidden weight="bold" className="size-5" />
                  {t('lists.place.link')}
                </Button>
              </NeedsServer>
            </section>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <NeedsServer>
              <Button
                variant="outline"
                className="h-11 flex-1"
                onClick={() => (needsCategory ? setAsking(true) : save.mutate(undefined))}
                disabled={save.isPending || !categories}
              >
                <BookmarkSimple aria-hidden weight="duotone" className="size-5" />
                {t('lists.place.save')}
              </Button>
            </NeedsServer>
            <NeedsServer>
              <Button
                ref={visitButton}
                className="h-11 flex-1"
                onClick={() => setVisiting(true)}
                disabled={!categories}
              >
                <CheckCircle aria-hidden weight="fill" className="size-5" />
                {t('places.detail.markVisited')}
              </Button>
            </NeedsServer>
          </div>
        </>
      )}
      {asking ? (
        <SaveDialog
          name={place.name}
          pending={save.isPending}
          onSave={() => checkCategory() && save.mutate(categoryId)}
          onClose={() => setAsking(false)}
        >
          {picker}
        </SaveDialog>
      ) : null}
      {visiting ? (
        <VisitDialog
          // Not the id of a place of mine: there is none yet.
          place={{ id: place.id, name: place.name, status: 'to_visit' }}
          open
          onOpenChange={(open) => !open && setVisiting(false)}
          save={visit}
          extra={needsCategory ? picker : null}
          check={checkCategory}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            // Saved: to the new link (or the page, while it is not there yet). Cancelled: back to the button.
            const back = mine.current ?? (takeFocus.current ? null : visitButton.current);
            (back ?? document.getElementById('main'))?.focus();
          }}
        />
      ) : null}
    </>
  );
}

function SaveDialog({
  name,
  pending,
  onSave,
  onClose,
  children,
}: {
  name: string;
  pending: boolean;
  onSave: () => void;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const returnFocus = useReturnFocus();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md" onCloseAutoFocus={returnFocus}>
        <DialogHeader>
          <DialogTitle>{t('lists.place.saveTitle')}</DialogTitle>
          <DialogDescription className="wrap-anywhere">{t('lists.place.saveText', { name })}</DialogDescription>
        </DialogHeader>
        {children}
        <DialogFooter className="gap-2">
          <Button type="button" variant="ghost" className="h-11" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="button" className="h-11" onClick={onSave} disabled={pending}>
            {t('common.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** `members`: given when the others' opinions are left out, which is then said. */
function Opinions({ place, members }: { place: ListPlaceDetail; members: ListMember[] | undefined }) {
  const { t } = useTranslation();
  return (
    <section aria-labelledby="opinions-title" className="space-y-3">
      <h2 id="opinions-title" className="font-heading text-lg font-semibold">
        {t('lists.place.opinions')}
      </h2>
      {members ? <OwnOnlyNote /> : null}
      {place.opinions.length ? (
        <ul className="space-y-3">
          {place.opinions.map((opinion) => (
            <Opinion key={opinion.person.userId} opinion={opinion} placeName={place.name} />
          ))}
        </ul>
      ) : members ? null : (
        <p className="text-muted-foreground">{t('lists.detail.noOpinion')}</p>
      )}
    </section>
  );
}

function Opinion({ opinion, placeName }: { opinion: ListOpinion; placeName: string }) {
  const { t } = useTranslation();
  const format = useFormat();
  const me = useMe().data?.id;
  const [viewer, setViewer] = useState<{ visit: number; photo: number } | null>(null);
  const { person, rating, visits } = opinion;
  return (
    <li className="rounded-2xl border bg-card p-4 shadow-xs">
      <div className="flex flex-wrap items-center gap-3">
        <Avatar avatar={person.avatar} name={person.name} />
        {/* The stars go under a name that would not fit whole next to them. */}
        <h3 className="max-w-full min-w-min flex-1 font-semibold wrap-break-word">
          {person.userId === me ? t('lists.you') : person.name}
        </h3>
        <span className="flex items-center gap-2">
          <StarRating value={rating} size={1.1} />
          <span aria-hidden className="text-sm font-semibold tabular-nums">
            {format.rating(rating)}
          </span>
        </span>
      </div>
      <ul className="divide-y">
        {visits.map((visit, i) => (
          <li key={visit.id} className="space-y-2 py-2 last:pb-0">
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <CalendarCheck aria-hidden weight="duotone" className="size-4" />
              {visit.visitedOn ? format.date(visit.visitedOn) : t('visits.noDate')}
              {visits.length > 1 ? (
                <>
                  <span aria-hidden>· {format.rating(visit.rating)}</span>
                  <span className="sr-only">
                    {t('places.rating.label')} {format.rating(visit.rating)}
                  </span>
                </>
              ) : null}
            </p>
            {visit.review ? <p className="text-pretty wrap-anywhere whitespace-pre-line">{visit.review}</p> : null}
            {visit.photos.length ? (
              <ul className="flex flex-wrap gap-2">
                {visit.photos.map((photo, n) => (
                  <li key={photo.id}>
                    <button
                      type="button"
                      onClick={() => setViewer({ visit: i, photo: n })}
                      aria-label={t('photos.open', { n: n + 1 })}
                      className="block size-16 overflow-hidden rounded-xl bg-muted outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
                    >
                      <img
                        src={photo.thumbUrl}
                        alt=""
                        width={64}
                        height={64}
                        loading="lazy"
                        className="size-full object-cover"
                      />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>
      {viewer ? (
        <PhotoViewer
          photos={visits[viewer.visit]!.photos}
          placeName={placeName}
          start={viewer.photo}
          onClose={() => setViewer(null)}
        />
      ) : null}
    </li>
  );
}

/** For everyone in the list: correct the common data, or take the place out. */
function Manage({ listId, place }: { listId: string; place: ListPlaceDetail }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const remove = useMutation({
    mutationFn: () => listsApi.removePlace(listId, place.id),
    onSuccess: async () => {
      // Away first: the page of a removed place would ask for it again.
      await navigate(`/liste/${listId}`, { replace: true });
      qc.removeQueries({ queryKey: listPlaceKey(listId, place.id) });
      void invalidateLists(qc);
      toast.success(t('lists.place.removed', { name: place.name }), {
        action: { label: t('trash.undo'), onClick: () => restoreListPlace(qc, t, listId, place.id, place.name) },
      });
    },
    onError: (err) => toast.error(errorText(t, err)),
  });
  return (
    <div className="flex flex-wrap gap-2 border-t pt-4">
      <NeedsServer>
        <Button asChild variant="outline" className="h-11 flex-1">
          <Link to={`/liste/${listId}/luoghi/${place.id}/modifica`}>
            <PencilSimple aria-hidden weight="bold" className="size-5" />
            {t('lists.place.edit')}
          </Link>
        </Button>
      </NeedsServer>
      <NeedsServer>
        <Button
          variant="ghost"
          className="h-11 flex-1 text-destructive hover:text-destructive"
          onClick={() => remove.mutate()}
          disabled={remove.isPending}
        >
          <Trash aria-hidden weight="bold" className="size-5" />
          {t('lists.place.remove')}
        </Button>
      </NeedsServer>
    </div>
  );
}
