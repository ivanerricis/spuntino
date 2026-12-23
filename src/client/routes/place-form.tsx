import { Crosshair, MagnifyingGlass, MapPinArea, MapTrifold, Warning, X } from '@phosphor-icons/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import {
  PLACE_NAME_MAX,
  PLACE_NOTES_MAX,
  PLACE_PHOTOS_MAX,
  placeCreateInput,
  placeUpdateInput,
  type PlaceDto,
  type PlaceStatus,
} from '@shared/places';
import { DEFAULT_CURRENCY, REVIEW_MAX, VISIT_PHOTOS_MAX } from '@shared/visits';
import type { GeocodeResult } from '@shared/profile';
import { FormField } from '@/components/form-field';
import { issuesToFields } from '@/components/form-issues';
import { PageHeader } from '@/components/page-header';
import { CategorySelect } from '@/components/places/category-select';
import { LeaveGuard } from '@/components/places/leave-guard';
import { MapPickerDialog } from '@/components/places/map-picker';
import { PhotoManager, QueuedPhotoGrid } from '@/components/places/photo-manager';
import { PlaceLookup } from '@/components/places/place-lookup';
import { SpentFields } from '@/components/places/spent-fields';
import { StarRatingInput } from '@/components/places/star-rating';
import { useQueuedPhotos } from '@/components/places/use-queued-photos';
import { todayIso } from '@/components/places/visit-date';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { LoadingBlock } from '@/components/loading-skeletons';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { ApiRequestError } from '@/lib/api';
import { errorText } from '@/lib/auth';
import { useCategoryTree } from '@/lib/categories';
import { parseAmount } from '@/lib/format';
import { guessCategory, isVenue } from '@/lib/osm-category';
import { invalidatePlaces, placesApi, uploadAll, usePlace } from '@/lib/places';
import { mapApi, useMapConfig, useProfile } from '@/lib/profile';
import { useDebounced } from '@/lib/use-debounced';

const PlaceMap = lazy(() => import('@/components/places/place-map'));

interface Draft {
  name: string;
  categoryId: string;
  status: PlaceStatus;
  notes: string;
  /** First visit (only when creating a place that is already visited). */
  rating: number | null;
  visitedOn: string;
  review: string;
  spent: string;
  currency: string;
  address: string;
  city: string;
  mapUrl: string;
  coords: { lat: number; lng: number } | null;
}

function draftFrom(place: PlaceDto | undefined, homeCity: string | null): Draft {
  return {
    name: place?.name ?? '',
    categoryId: place?.categoryId ?? '',
    status: place?.status ?? 'to_visit',
    notes: place?.notes ?? '',
    rating: null,
    visitedOn: '',
    review: '',
    spent: '',
    currency: DEFAULT_CURRENCY,
    address: place?.address ?? '',
    city: place?.city ?? homeCity ?? '',
    mapUrl: place?.mapUrl ?? '',
    coords: place?.coords ?? null,
  };
}

/** The place's own fields, as sent to the API. */
function placeFields(d: Draft) {
  return {
    name: d.name,
    categoryId: d.categoryId,
    notes: d.notes,
    address: d.address,
    city: d.city,
    mapUrl: d.mapUrl,
    coords: d.coords,
  };
}

/** The request body to create a place (also validated on the client with the same contract). */
function toCreateInput(d: Draft) {
  if (d.status === 'to_visit') return { ...placeFields(d), status: 'to_visit' as const };
  const spent = d.spent.trim() === '' ? null : (parseAmount(d.spent) ?? Number.NaN);
  return {
    ...placeFields(d),
    status: 'visited' as const,
    firstVisit: {
      rating: d.rating ?? Number.NaN,
      visitedOn: d.visitedOn || null,
      review: d.review,
      spent,
      currency: spent === null ? null : d.currency,
    },
  };
}

/** Order used to focus the first invalid field. */
const FIELD_ORDER = [
  'name',
  'categoryId',
  'rating',
  'visitedOn',
  'review',
  'spent',
  'currency',
  'notes',
  'address',
  'city',
  'mapUrl',
];

/** Errors about the first visit come as "firstVisit.rating": the form knows them by their plain name. */
const plainFields = (fields: Record<string, string>) =>
  Object.fromEntries(Object.entries(fields).map(([k, v]) => [k.replace(/^firstVisit\./, ''), v]));
export function AddPlacePage() {
  const profile = useProfile();
  // The lookup box at the top depends on the map settings: waiting for them keeps it from pushing the form down.
  const mapConfig = useMapConfig();
  // Only the first answer: asking again after an error goes back to "pending" and would replace the open form.
  if (!profile.isFetched || !mapConfig.isFetched) return <FormSkeleton />;
  return <PlaceForm homeCity={profile.data?.homeCity ?? null} />;
}

export function EditPlacePage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const place = usePlace(id);
  if (place.isPending) return <FormSkeleton />;
  // With data the form stays even if reading again fails (404 too): saving will report it.
  if (!place.data) {
    return (
      <div className="space-y-4 text-center">
        <p>{t('places.detail.notFound')}</p>
        <Button asChild variant="secondary">
          <Link to="/">{t('places.detail.backToList')}</Link>
        </Button>
      </div>
    );
  }
  return <PlaceForm place={place.data} homeCity={null} />;
}

function FormSkeleton() {
  return (
    <LoadingBlock>
      <div className="space-y-5">
        <Skeleton className="h-9 w-56" />
        {[0, 1, 2].map((i) => (
          <div key={i} className="space-y-2">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-11" />
          </div>
        ))}
        <div className="space-y-2">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-32" />
        </div>
      </div>
    </LoadingBlock>
  );
}

function PlaceForm({ place, homeCity }: { place?: PlaceDto; homeCity: string | null }) {
  const { t } = useTranslation();
  const uid = useId();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const editing = Boolean(place);
  // The form as it opened: a later refetch of the place does not count as something typed.
  const [initial] = useState<Draft>(() => draftFrom(place, homeCity));
  const [draft, setDraft] = useState<Draft>(initial);
  const savedRef = useRef(false);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Photos picked before saving: they go to the place itself, or to the first visit when the place is visited.
  const queue = useQueuedPhotos(
    draft.status === 'visited' ? VISIT_PHOTOS_MAX : PLACE_PHOTOS_MAX,
    draft.status === 'visited' ? 'apiErrors.visit_photos_limit' : 'apiErrors.photos_limit',
  );

  const dirty = queue.queued.length > 0 || JSON.stringify(draft) !== JSON.stringify(initial);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    if (fields[key]) setFields(({ [key]: _, ...rest }) => rest);
  };

  const mapConfig = useMapConfig();
  const categories = useCategoryTree().data?.categories ?? [];
  // The name last written by a lookup: a later lookup may replace it, a name typed by the user is kept.
  const autoName = useRef<string | null>(null);
  /** A venue or point chosen on the map: fills everything it knows (name, address, city, position, category). */
  const fillFrom = (r: GeocodeResult | null, coords?: { lat: number; lng: number }) => {
    const guessed = r && isVenue(r) ? guessCategory(r, categories) : null;
    setDraft((d) => {
      const typedName = d.name.trim() !== '' && d.name !== autoName.current;
      const venue = r && isVenue(r) ? r.name : null;
      const name = !typedName && venue ? venue.slice(0, PLACE_NAME_MAX) : d.name;
      if (name !== d.name) autoName.current = name;
      return {
        ...d,
        coords: coords ?? (r ? { lat: r.lat, lng: r.lng } : d.coords),
        name,
        address: r?.address ?? d.address,
        city: r?.city ?? d.city,
        categoryId: d.categoryId || guessed?.id || '',
      };
    });
    setFields(({ name: _n, coords: _c, address: _a, city: _ci, categoryId: _k, ...rest }) => rest);
    toast.success(r && isVenue(r) ? t('map.filledFrom', { name: r.name }) : t('map.positionSet'));
  };

  const err = (key: string) => (fields[key] ? t(fields[key], { max: REVIEW_MAX }) : null);
  const fid = (key: string) => `${uid}-${key}`;

  const focusFirst = (f: Record<string, string>) => {
    const first = FIELD_ORDER.find((k) => f[k]) ?? Object.keys(f)[0];
    if (first) document.getElementById(fid(first.split('.')[0]!))?.focus();
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);
    const spentBad =
      draft.status === 'visited' && !editing && draft.spent.trim() !== '' && parseAmount(draft.spent) === null;
    const parsed = place
      ? placeUpdateInput.safeParse(placeFields(draft))
      : placeCreateInput.safeParse(toCreateInput(draft));
    if (!parsed.success || spentBad) {
      const next = plainFields(parsed.success ? {} : issuesToFields(parsed.error.issues));
      if (next.rating) next.rating = 'places.errors.rating_required';
      if (spentBad) next.spent = 'places.errors.spent_invalid';
      setFields(next);
      focusFirst(next);
      return;
    }
    setSaving(true);
    try {
      const saved = place
        ? await placesApi.update(place.id, placeFields(draft))
        : await placesApi.create(toCreateInput(draft));
      let failed = 0;
      const files = queue.queued.map((q) => q.file);
      const firstVisit = saved.visits[0];
      if (files.length && !place) {
        failed = await uploadAll(files, (file) =>
          firstVisit ? placesApi.uploadVisitPhoto(firstVisit.id, file) : placesApi.uploadPhoto(saved.id, file),
        );
      }
      savedRef.current = true;
      await invalidatePlaces(qc, saved);
      if (files.length) await qc.invalidateQueries({ queryKey: ['places', 'detail', saved.id] });
      if (failed) toast.error(t('photos.someFailed', { count: failed }));
      toast.success(t(place ? 'places.form.saved' : 'places.form.created', { name: saved.name }));
      navigate(`/luoghi/${saved.id}`, { replace: !place });
    } catch (e) {
      if (e instanceof ApiRequestError && Object.keys(e.fields).length) {
        const fields = plainFields(e.fields);
        setFields(fields);
        focusFirst(fields);
      } else {
        setFormError(errorText(t, e));
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <LeaveGuard dirty={dirty} saved={savedRef} />
      <PageHeader title={editing ? t('places.form.editTitle') : t('pages.add.title')}>
        {editing ? null : t('places.form.intro')}
      </PageHeader>
      <form onSubmit={(e) => void submit(e)} noValidate className="max-w-2xl space-y-2">
        {!editing && mapConfig.data?.geocodingEnabled ? (
          <div className="mb-4 rounded-2xl border bg-card p-4">
            <PlaceLookup
              label={t('map.lookupLabel')}
              hint={t('map.lookupHint')}
              onPick={(r) => fillFrom(r)}
              autoFocus
            />
          </div>
        ) : null}
        <p className="pb-2 text-sm text-muted-foreground">{t('common.requiredLegend')}</p>
        <FormField
          id={fid('name')}
          label={t('places.fields.name')}
          error={err('name')}
          required
          note={<SimilarPlaces name={draft.name} city={draft.city} excludeId={place?.id} />}
        >
          {({ id, describedBy, invalid, required }) => (
            <Input
              id={id}
              className="h-11 text-base"
              maxLength={120}
              autoComplete="off"
              // With the lookup box on screen the focus goes there instead.
              autoFocus={!editing && !mapConfig.data?.geocodingEnabled}
              value={draft.name}
              onChange={(e) => set('name', e.target.value)}
              aria-required={required}
              aria-invalid={invalid}
              aria-describedby={describedBy}
            />
          )}
        </FormField>

        <FormField id={fid('categoryId')} label={t('places.fields.category')} error={err('categoryId')} required>
          {({ id, describedBy, invalid, required }) => (
            <CategorySelect
              id={id}
              value={draft.categoryId}
              onChange={(v) => set('categoryId', v)}
              required={required}
              invalid={invalid}
              describedBy={describedBy}
            />
          )}
        </FormField>

        {editing && place ? (
          <p className="pb-4 text-sm text-muted-foreground">
            {t('places.form.visitsHint')}{' '}
            <Link to={`/luoghi/${place.id}`} className="text-foreground underline underline-offset-2">
              {t('places.form.visitsLink')}
            </Link>
          </p>
        ) : (
          <div className="space-y-2 pb-5">
            <span id={fid('status')} className="block text-base font-medium">
              {t('places.fields.status')}
            </span>
            <ToggleGroup
              type="single"
              variant="outline"
              aria-labelledby={fid('status')}
              className="grid w-full grid-cols-2 sm:max-w-md"
              value={draft.status}
              onValueChange={(v) => v && set('status', v as PlaceStatus)}
            >
              <ToggleGroupItem value="to_visit" className="h-11 w-full text-base">
                {t('places.status.to_visit')}
              </ToggleGroupItem>
              <ToggleGroupItem value="visited" className="h-11 w-full text-base">
                {t('places.status.visited')}
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
        )}

        {draft.status === 'visited' && !editing ? (
          <div className="grid grid-cols-1 gap-x-6 sm:grid-cols-[auto_minmax(0,1fr)]">
            <FormField id={fid('rating')} label={t('places.fields.rating')} error={err('rating')} required>
              {({ id, describedBy, invalid, required }) => (
                <StarRatingInput
                  id={id}
                  value={draft.rating}
                  onChange={(v) => set('rating', v)}
                  required={required}
                  invalid={invalid}
                  describedBy={describedBy}
                />
              )}
            </FormField>
            <FormField id={fid('visitedOn')} label={t('places.fields.visitedOn')} error={err('visitedOn')}>
              {({ id, describedBy, invalid }) => (
                <div className="flex gap-2">
                  <Input
                    id={id}
                    type="date"
                    className="h-11 w-auto text-base"
                    max={todayIso()}
                    value={draft.visitedOn}
                    onChange={(e) => set('visitedOn', e.target.value)}
                    aria-invalid={invalid}
                    aria-describedby={describedBy}
                  />
                  {draft.visitedOn ? null : (
                    <Button
                      type="button"
                      variant="outline"
                      className="h-11"
                      onClick={() => set('visitedOn', todayIso())}
                    >
                      {t('places.form.today')}
                    </Button>
                  )}
                </div>
              )}
            </FormField>
          </div>
        ) : null}

        {draft.status === 'visited' && !editing ? (
          <>
            <FormField
              id={fid('review')}
              label={t('places.fields.review')}
              hint={t('places.form.reviewHint')}
              error={err('review')}
            >
              {({ id, describedBy, invalid }) => (
                <>
                  <Textarea
                    id={id}
                    rows={3}
                    maxLength={REVIEW_MAX}
                    className="field-sizing-content min-h-24 text-base"
                    value={draft.review}
                    onChange={(e) => set('review', e.target.value)}
                    aria-invalid={invalid}
                    aria-describedby={[describedBy, `${id}-count`].filter(Boolean).join(' ')}
                  />
                  <p id={`${id}-count`} className="text-right text-xs text-muted-foreground">
                    {t('places.form.charCount', { count: draft.review.length, max: REVIEW_MAX })}
                  </p>
                </>
              )}
            </FormField>
            <SpentFields
              idPrefix={uid}
              spent={draft.spent}
              onSpent={(v) => set('spent', v)}
              currency={draft.currency}
              onCurrency={(v) => set('currency', v)}
              spentError={err('spent')}
              currencyError={err('currency')}
            />
          </>
        ) : null}

        <FormField
          id={fid('notes')}
          label={t('places.fields.notes')}
          hint={t('places.form.notesHint')}
          error={err('notes')}
        >
          {({ id, describedBy, invalid }) => (
            <>
              <Textarea
                id={id}
                rows={4}
                maxLength={PLACE_NOTES_MAX}
                className="field-sizing-content min-h-28 text-base"
                value={draft.notes}
                onChange={(e) => set('notes', e.target.value)}
                aria-invalid={invalid}
                aria-describedby={[describedBy, `${id}-count`].filter(Boolean).join(' ')}
              />
              <p id={`${id}-count`} className="text-right text-xs text-muted-foreground">
                {t('places.form.charCount', { count: draft.notes.length, max: PLACE_NOTES_MAX })}
              </p>
            </>
          )}
        </FormField>

        <LocationSection draft={draft} set={set} err={err} fid={fid} onPick={fillFrom} />

        {editing && place ? (
          <div className="py-3">
            <PhotoManager placeId={place.id} photos={place.photos} />
          </div>
        ) : (
          <div className="py-3">
            <QueuedPhotoGrid queue={queue} max={draft.status === 'visited' ? VISIT_PHOTOS_MAX : PLACE_PHOTOS_MAX} />
            {draft.status === 'visited' ? (
              <p className="pt-2 text-sm text-muted-foreground">{t('photos.toFirstVisit')}</p>
            ) : null}
          </div>
        )}
        <p role="alert" className="line-clamp-2 h-10 text-sm text-destructive">
          {formError ?? ''}
        </p>
        <div className="grid grid-cols-2 gap-3 sm:max-w-md">
          <Button type="submit" className="h-11 w-full text-base" disabled={saving}>
            {saving ? t('places.form.saving') : editing ? t('common.save') : t('places.form.create')}
          </Button>
          <Button type="button" variant="outline" className="h-11 w-full text-base" onClick={() => navigate(-1)}>
            {t('common.cancel')}
          </Button>
        </div>
      </form>
    </>
  );
}

/** "Hai già…?": similar names in the user's list. A warning only: duplicates are allowed. */
function SimilarPlaces({ name, city, excludeId }: { name: string; city: string; excludeId?: string | undefined }) {
  const { t } = useTranslation();
  const q = useDebounced(name.trim(), 400);
  const c = useDebounced(city.trim(), 400);
  const similar = useQuery({
    queryKey: ['places', 'similar', q, c, excludeId],
    queryFn: () => placesApi.similar(q, c || null, excludeId),
    enabled: q.length >= 2,
  });
  const items = q.length >= 2 ? (similar.data?.items ?? []) : [];
  if (items.length === 0) return null;
  const first = items[0]!;
  // One line in the field's reserved row: the first match as a link, the others counted.
  return (
    <p role="status" className="flex items-center gap-1.5 truncate text-muted-foreground">
      <Warning aria-hidden weight="duotone" className="size-4 shrink-0 text-primary" />
      <span className="truncate">
        {t('places.form.similarShort')}{' '}
        <Link
          to={`/luoghi/${first.id}`}
          target="_blank"
          rel="noopener"
          className="text-foreground underline underline-offset-2"
        >
          {[first.name, first.city].filter(Boolean).join(' · ')}
        </Link>
        {items.length > 1 ? ` ${t('places.form.similarMore', { count: items.length - 1 })}` : ''}
      </span>
    </p>
  );
}

function LocationSection({
  draft,
  set,
  err,
  fid,
  onPick,
}: {
  draft: Draft;
  set: <K extends keyof Draft>(key: K, value: Draft[K]) => void;
  err: (key: string) => string | null;
  fid: (key: string) => string;
  onPick: (r: GeocodeResult | null, coords?: { lat: number; lng: number }) => void;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const { t } = useTranslation();
  const config = useMapConfig();
  const [results, setResults] = useState<GeocodeResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);
  const resultsRef = useRef<HTMLDivElement>(null);

  const geocodeQuery = useMemo(() => {
    const parts = draft.address.trim() ? [draft.address, draft.city] : [draft.name, draft.city];
    return parts
      .map((p) => p.trim())
      .filter(Boolean)
      .join(', ');
  }, [draft.address, draft.city, draft.name]);

  const findOnMap = async () => {
    if (geocodeQuery.length < 3) {
      toast.error(t('map.needAddress'));
      return;
    }
    setSearching(true);
    try {
      const res = await mapApi.geocode(geocodeQuery);
      setResults(res.results);
      requestAnimationFrame(() => resultsRef.current?.focus());
    } catch (e) {
      toast.error(errorText(t, e));
    } finally {
      setSearching(false);
    }
  };

  const useMyPosition = () => {
    if (!('geolocation' in navigator)) {
      toast.error(t('map.noGeolocation'));
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        set('coords', {
          lat: Math.round(pos.coords.latitude * 1e5) / 1e5,
          lng: Math.round(pos.coords.longitude * 1e5) / 1e5,
        });
        toast.success(t('map.positionSet'));
      },
      () => {
        setLocating(false);
        toast.error(t('map.positionDenied'));
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  };

  const pick = (r: GeocodeResult) => {
    set('coords', { lat: r.lat, lng: r.lng });
    if (!draft.address.trim() && r.address) set('address', r.address);
    if (!draft.city.trim() && r.city) set('city', r.city);
    setResults(null);
    toast.success(t('map.positionSet'));
  };

  return (
    <section className="space-y-2 py-2" aria-labelledby={`${fid('loc')}-title`}>
      <h2 id={`${fid('loc')}-title`} className="text-lg font-semibold">
        {t('places.form.where')}
      </h2>
      <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <FormField id={fid('address')} label={t('places.fields.address')} error={err('address')}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              className="h-11 text-base"
              maxLength={200}
              autoComplete="off"
              value={draft.address}
              onChange={(e) => set('address', e.target.value)}
              aria-invalid={invalid}
              aria-describedby={describedBy}
            />
          )}
        </FormField>
        <FormField id={fid('city')} label={t('places.fields.city')} error={err('city')}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              className="h-11 text-base"
              maxLength={100}
              autoComplete="off"
              value={draft.city}
              onChange={(e) => set('city', e.target.value)}
              aria-invalid={invalid}
              aria-describedby={describedBy}
            />
          )}
        </FormField>
      </div>

      <div className="flex flex-wrap gap-2">
        {config.data?.geocodingEnabled ? (
          <Button
            type="button"
            variant="outline"
            className="h-11"
            onClick={() => void findOnMap()}
            disabled={searching}
          >
            <MagnifyingGlass aria-hidden weight="bold" className="size-5" />
            {searching ? t('map.searching') : t('map.find')}
          </Button>
        ) : null}
        {config.data ? (
          <Button type="button" variant="outline" className="h-11" onClick={() => setPickerOpen(true)}>
            <MapTrifold aria-hidden weight="bold" className="size-5" />
            {t('map.pickOnMap')}
          </Button>
        ) : null}
        <Button type="button" variant="outline" className="h-11" onClick={useMyPosition} disabled={locating}>
          <Crosshair aria-hidden weight="bold" className="size-5" />
          {locating ? t('map.locating') : t('map.myPosition')}
        </Button>
        {draft.coords ? (
          <Button type="button" variant="ghost" className="h-11" onClick={() => set('coords', null)}>
            <X aria-hidden weight="bold" className="size-5" />
            {t('map.removePosition')}
          </Button>
        ) : null}
      </div>

      {results ? (
        <div ref={resultsRef} tabIndex={-1} className="space-y-2 rounded-xl border p-3 outline-none">
          <p className="text-sm font-medium" role="status">
            {results.length ? t('map.results', { count: results.length }) : t('map.noResults')}
          </p>
          <ul className="space-y-1">
            {results.map((r) => (
              <li key={`${r.lat},${r.lng}`}>
                <button
                  type="button"
                  onClick={() => pick(r)}
                  className="flex min-h-11 w-full items-start gap-2 rounded-lg px-2 py-2 text-left text-sm outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/60"
                >
                  <MapPinArea aria-hidden weight="duotone" className="mt-0.5 size-5 shrink-0 text-primary" />
                  {r.label}
                </button>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">{t('map.osmCredit')}</p>
        </div>
      ) : null}

      {config.data && pickerOpen ? (
        <MapPickerDialog
          open
          onOpenChange={setPickerOpen}
          config={config.data}
          start={draft.coords}
          onPick={({ coords, place }) => onPick(place, coords)}
        />
      ) : null}

      {draft.coords && config.data ? (
        <div className="space-y-1">
          <Suspense fallback={<Skeleton className="h-56 rounded-2xl" />}>
            <PlaceMap
              config={config.data}
              coords={draft.coords}
              editable
              onChange={(c) => set('coords', c)}
              label={t('map.editLabel')}
              className="h-56 w-full"
            />
          </Suspense>
          <p className="text-sm text-muted-foreground">{t('map.dragHint')}</p>
        </div>
      ) : null}

      <FormField
        id={fid('mapUrl')}
        label={t('places.fields.mapUrl')}
        hint={t('places.form.mapUrlHint')}
        error={err('mapUrl')}
        className="pt-2"
      >
        {({ id, describedBy, invalid }) => (
          <Input
            id={id}
            type="url"
            inputMode="url"
            className="h-11 text-base"
            autoComplete="off"
            spellCheck={false}
            value={draft.mapUrl}
            onChange={(e) => set('mapUrl', e.target.value)}
            aria-invalid={invalid}
            aria-describedby={describedBy}
          />
        )}
      </FormField>
    </section>
  );
}
