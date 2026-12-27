import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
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
import { REVIEW_MAX, VISIT_PHOTOS_MAX } from '@shared/visits';
import type { GeocodeResult } from '@shared/profile';
import { FormField } from '@/components/form-field';
import { issuesToFields } from '@/components/form-issues';
import { PageHeader } from '@/components/page-header';
import { CategorySelect } from '@/components/places/category-select';
import { ContactFields } from '@/components/places/contacts';
import { FirstVisitFields } from '@/components/places/first-visit-fields';
import { LeaveGuard } from '@/components/places/leave-guard';
import { LocationSection } from '@/components/places/location-section';
import { PhotoManager, QueuedPhotoGrid } from '@/components/places/photo-manager';
import { PlaceLookup } from '@/components/places/place-lookup';
import { SimilarPlaces } from '@/components/places/similar-places';
import { TagsField } from '@/components/places/tags';
import { useQueuedPhotos } from '@/components/places/use-queued-photos';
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
import {
  draftFrom,
  FIELD_ORDER,
  placeFields,
  plainFields,
  toCreateInput,
  withShared,
  type Draft,
} from '@/lib/place-draft';
import { invalidatePlaces, placesApi, uploadAll, uploadReason, usePlace } from '@/lib/places';
import { useMapConfig, useProfile } from '@/lib/profile';
import { readShared, type SharedPlace } from '@/lib/shared-place';

export function AddPlacePage() {
  const profile = useProfile();
  // The lookup box at the top depends on the map settings: waiting for them keeps it from pushing the form down.
  const mapConfig = useMapConfig();
  // Sent by "Condividi" in another app. Read once, then taken out of the address: it would come back on a reload.
  const [params, setParams] = useSearchParams();
  const [shared] = useState(() => readShared(params));
  const hasParams = params.size > 0;
  useEffect(() => {
    if (hasParams) setParams({}, { replace: true });
  }, [hasParams, setParams]);
  // Only the first answer: asking again after an error goes back to "pending" and would replace the open form.
  if (!profile.isFetched || !mapConfig.isFetched) return <FormSkeleton />;
  return <PlaceForm homeCity={profile.data?.homeCity ?? null} shared={shared} />;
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

function PlaceForm({
  place,
  homeCity,
  shared = null,
}: {
  place?: PlaceDto;
  homeCity: string | null;
  shared?: SharedPlace | null;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const editing = Boolean(place);
  // The form as it opened: a later refetch of the place does not count as something typed.
  const [initial] = useState<Draft>(() => draftFrom(place, homeCity));
  const [draft, setDraft] = useState<Draft>(() => withShared(initial, shared));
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
  const autoName = useRef<string | null>(shared?.name ?? null);
  // The same for phone and website.
  const [autoContacts, setAutoContacts] = useState({ phone: '', website: '' });
  /** A venue or point chosen on the map: fills everything it knows (name, address, city, position, category). */
  const fillFrom = (r: GeocodeResult | null, coords?: { lat: number; lng: number }) => {
    const guessed = r && isVenue(r) ? guessCategory(r, categories) : null;
    const contacts = r && isVenue(r) ? { phone: r.phone ?? '', website: r.website ?? '' } : autoContacts;
    const contact = (d: Draft, key: 'phone' | 'website') =>
      d[key].trim() === '' || d[key] === autoContacts[key] ? contacts[key] : d[key];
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
        phone: contact(d, 'phone'),
        website: contact(d, 'website'),
      };
    });
    setAutoContacts(contacts);
    setFields(
      ({ name: _n, coords: _c, address: _a, city: _ci, categoryId: _k, phone: _p, website: _w, ...rest }) => rest,
    );
    toast.success(r && isVenue(r) ? t('map.filledFrom', { name: r.name }) : t('map.positionSet'));
  };

  const err = (key: string) => (fields[key] ? t(fields[key], { max: REVIEW_MAX }) : null);
  const fid = (key: string) => `${uid}-${key}`;

  const focusFirst = (f: Record<string, string>) => {
    const first = FIELD_ORDER.find((k) => f[k]) ?? Object.keys(f)[0];
    if (first) document.getElementById(fid(first.split('.')[0]!))?.focus();
  };

  const submit = async (event: React.SubmitEvent) => {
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
      let errors: unknown[] = [];
      const files = queue.queued.map((q) => q.file);
      const firstVisit = saved.visits[0];
      if (files.length && !place) {
        errors = await uploadAll(files, (file) =>
          firstVisit ? placesApi.uploadVisitPhoto(firstVisit.id, file) : placesApi.uploadPhoto(saved.id, file),
        );
      }
      savedRef.current = true;
      await invalidatePlaces(qc, saved);
      if (files.length) await qc.invalidateQueries({ queryKey: ['places', 'detail', saved.id] });
      if (errors.length) toast.error(t('photos.someFailed', { count: errors.length }), uploadReason(t, errors));
      toast.success(t(place ? 'places.form.saved' : 'places.form.created', { name: saved.name }));
      void navigate(`/luoghi/${saved.id}`, { replace: !place });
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
          <FirstVisitFields uid={uid} draft={draft} set={set} err={err} fid={fid} />
        ) : null}

        <TagsField value={draft.tags} onChange={(tags) => set('tags', tags)} />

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

        <ContactFields
          draft={draft}
          set={set}
          err={err}
          fid={fid}
          editing={editing}
          filled={(['phone', 'website'] as const).some((k) => autoContacts[k] !== '' && draft[k] === autoContacts[k])}
        />

        {editing && place ? (
          <div className="py-3">
            <PhotoManager placeId={place.id} photos={place.photos} />
          </div>
        ) : (
          <div className="py-3">
            <QueuedPhotoGrid queue={queue} max={draft.status === 'visited' ? VISIT_PHOTOS_MAX : PLACE_PHOTOS_MAX} />
          </div>
        )}
        <p role="alert" className="min-h-10 text-sm text-destructive">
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
