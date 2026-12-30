import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { listPlaceInput, type ListPlaceDetail } from '@shared/lists';
import { PLACE_NAME_MAX } from '@shared/places';
import { TextBackLink } from '@/components/back-link';
import { FormField } from '@/components/form-field';
import { issuesToFields } from '@/components/form-issues';
import { LoadError } from '@/components/load-error';
import { LoadingBlock, RowsSkeleton } from '@/components/loading-skeletons';
import { PageHeader } from '@/components/page-header';
import { CategoryIcon } from '@/components/places/category-icon';
import { ContactFields } from '@/components/places/contacts';
import { LeaveGuard } from '@/components/places/leave-guard';
import { LocationSection } from '@/components/places/location-section';
import { PlaceLookup } from '@/components/places/place-lookup';
import { useVenueFill } from '@/components/places/use-venue-fill';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ApiRequestError } from '@/lib/api';
import { errorText } from '@/lib/auth';
import { useCategoryTree } from '@/lib/categories';
import { invalidateLists, listPlaceKey, listsApi, isGone } from '@/lib/lists';
import { FROM_COPY } from '@/lib/offline';
import { draftFrom, FIELD_ORDER, placeFields, type Draft } from '@/lib/place-draft';
import { useMapConfig } from '@/lib/profile';
import { ListGone } from './gone';
import { useLeaveList } from './use-new-places';

/** Editing the common data of a place of a list; anyone in the list may. */
export function EditListPlacePage() {
  const { id = '', placeId = '' } = useParams();
  return <EditPlace key={`${id}/${placeId}`} id={id} placeId={placeId} />;
}

function EditPlace({ id, placeId }: { id: string; placeId: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  useLeaveList(id);
  const place = useQuery({
    queryKey: listPlaceKey(id, placeId),
    queryFn: () => listsApi.place(id, placeId),
    refetchOnMount: 'always',
    ...FROM_COPY,
  });
  // The fields are filled once: never from the copy on the device, which may be weeks old.
  const [start, setStart] = useState<ListPlaceDetail>();
  if (!start && place.data && !place.data.fromCopy) setStart(place.data);
  const back = `/liste/${id}/luoghi/${placeId}`;
  if (!start && (place.isPending || place.isFetching)) {
    return (
      <LoadingBlock>
        <RowsSkeleton rows={4} />
      </LoadingBlock>
    );
  }
  // With data the form stays even if reading again fails: saving will report it.
  if (!start) {
    return isGone(place.error) ? (
      <ListGone />
    ) : (
      <LoadError onRetry={() => void place.refetch()}>{t('lists.detail.error')}</LoadError>
    );
  }
  return (
    <>
      <TextBackLink to={back} className="mb-1">
        {start.name}
      </TextBackLink>
      <PageHeader title={t('lists.place.editTitle')}>{t('lists.place.editIntro')}</PageHeader>
      <p className="-mt-4 mb-4 text-sm text-muted-foreground md:hidden">{t('lists.place.editIntro')}</p>
      <ListPlaceForm listId={id} place={start} onCancel={() => void navigate(back)} />
    </>
  );
}

/**
 * The common data of a place: name, category, where it is and contacts, with the same lookup as an own place. No
 * notes, tags, visits or photos: those belong to each person.
 */
export function ListPlaceForm({
  listId,
  place,
  onCancel,
}: {
  listId: string;
  place?: ListPlaceDetail;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const mapConfig = useMapConfig();
  const { tree, nameOf, data } = useCategoryTree();
  const [initial] = useState<Draft>(() => ({
    ...draftFrom(undefined, null),
    ...(place
      ? {
          name: place.name,
          categoryId: place.categoryId,
          address: place.address ?? '',
          city: place.city ?? '',
          mapUrl: place.mapUrl ?? '',
          phone: place.phone ?? '',
          website: place.website ?? '',
          coords: place.coords,
        }
      : {}),
  }));
  const [draft, setDraft] = useState(initial);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const saved = useRef(false);
  const { fillFrom, autoContacts } = useVenueFill({
    // Only common ones: a personal category means nothing to the others, and the server refuses it.
    categories: (data?.categories ?? []).filter((c) => c.kind === 'common'),
    initialName: null,
    setDraft,
    setFields,
  });

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    if (fields[key]) setFields(({ [key]: _, ...rest }) => rest);
  };
  const err = (key: string) => (fields[key] ? t(fields[key]) : null);
  const fid = (key: string) => `${uid}-${key}`;
  const showErrors = (next: Record<string, string>) => {
    setFields(next);
    const first = FIELD_ORDER.find((k) => next[k]) ?? Object.keys(next)[0];
    if (first) document.getElementById(fid(first.split('.')[0]!))?.focus();
  };

  const submit = async (event: React.SubmitEvent) => {
    event.preventDefault();
    // The form also sits inside the "add places" page.
    event.stopPropagation();
    setFormError(null);
    const { notes: _n, tags: _t, ...body } = placeFields(draft);
    const parsed = listPlaceInput.safeParse(body);
    if (!parsed.success) return showErrors(issuesToFields(parsed.error.issues));
    setSaving(true);
    try {
      const done = place ? await listsApi.updatePlace(listId, place.id, body) : await listsApi.addPlace(listId, body);
      saved.current = true;
      qc.setQueryData(listPlaceKey(listId, done.id), done);
      await invalidateLists(qc);
      toast.success(t(place ? 'lists.place.updated' : 'lists.place.created', { name: done.name }));
      void navigate(`/liste/${listId}/luoghi/${done.id}`, { replace: true });
    } catch (e) {
      if (e instanceof ApiRequestError && Object.keys(e.fields).length) showErrors(e.fields);
      else setFormError(errorText(t, e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <LeaveGuard dirty={JSON.stringify(draft) !== JSON.stringify(initial)} saved={saved} />
      <form onSubmit={(e) => void submit(e)} noValidate className="max-w-2xl space-y-2">
        {!place && mapConfig.data?.geocodingEnabled ? (
          <div className="mb-4 rounded-2xl border bg-card p-4">
            <PlaceLookup label={t('map.lookupLabel')} hint={t('map.lookupHint')} onPick={(r) => fillFrom(r)} />
          </div>
        ) : null}
        <p className="pb-2 text-sm text-muted-foreground">{t('common.requiredLegend')}</p>
        <FormField id={fid('name')} label={t('places.fields.name')} error={err('name')} required>
          {({ id, describedBy, invalid, required }) => (
            <Input
              id={id}
              className="h-11 text-base"
              maxLength={PLACE_NAME_MAX}
              autoComplete="off"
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
            <Select value={draft.categoryId || undefined} onValueChange={(v) => set('categoryId', v)}>
              <SelectTrigger
                id={id}
                className="h-11 w-full text-base *:data-[slot=select-value]:truncate"
                aria-required={required}
                aria-invalid={invalid}
                aria-describedby={describedBy}
              >
                <SelectValue placeholder={t('places.form.categoryPlaceholder')} />
              </SelectTrigger>
              <SelectContent>
                {tree.macros
                  // An archived one stays on the place that has it.
                  .filter((m) => m.kind === 'common' && (!m.archived || m.id === initial.categoryId))
                  .map((macro) => (
                    <SelectGroup key={macro.id}>
                      <SelectLabel>{nameOf(macro)}</SelectLabel>
                      <SelectItem value={macro.id}>
                        <CategoryIcon name={macro.icon} className="size-4" />
                        {t('lists.place.generic', { name: nameOf(macro) })}
                      </SelectItem>
                      {tree
                        .childrenOf(macro.id)
                        .filter((c) => c.kind === 'common' && (!c.archived || c.id === initial.categoryId))
                        .map((sub) => (
                          <SelectItem key={sub.id} value={sub.id}>
                            <CategoryIcon name={sub.icon} className="size-4" />
                            {nameOf(sub)}
                          </SelectItem>
                        ))}
                    </SelectGroup>
                  ))}
              </SelectContent>
            </Select>
          )}
        </FormField>

        <LocationSection draft={draft} set={set} err={err} fid={fid} onPick={fillFrom} />
        <ContactFields
          draft={draft}
          set={set}
          err={err}
          fid={fid}
          editing={Boolean(place)}
          filled={(['phone', 'website'] as const).some((k) => autoContacts[k] !== '' && draft[k] === autoContacts[k])}
        />

        <p role="alert" className="min-h-10 text-sm text-destructive">
          {formError ?? ''}
        </p>
        {/* One under the other when large text does not fit two in a row. */}
        <div className="flex flex-wrap gap-3 sm:max-w-md">
          <Button type="submit" className="h-11 flex-1 text-base" disabled={saving}>
            {saving ? t('places.form.saving') : place ? t('common.save') : t('lists.place.create')}
          </Button>
          <Button type="button" variant="outline" className="h-11 flex-1 text-base" onClick={onCancel}>
            {t('common.cancel')}
          </Button>
        </div>
      </form>
    </>
  );
}
