import { ArrowSquareOut, CaretRight, Clock, Globe, MagnifyingGlass, Phone, Storefront } from '@phosphor-icons/react';
import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { PHONE_MAX, phoneHref, WEBSITE_MAX, websiteLabel } from '@shared/contacts';
import type { PlaceDto } from '@shared/places';
import type { GeocodeResult } from '@shared/profile';
import { FormField } from '@/components/form-field';
import { NeedsServer } from '@/components/offline';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { errorText } from '@/lib/auth';
import type { Draft, SetDraft } from '@/lib/place-draft';
import { googleMapsUrl } from '@/lib/places';
import { mapApi, useMapConfig } from '@/lib/profile';

const ROW =
  'flex min-h-14 items-center gap-3 px-4 py-2 outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/60 focus-visible:ring-inset';

function RowText({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block text-sm text-muted-foreground">{label}</span>
      <span className="block font-medium wrap-anywhere">{children}</span>
    </span>
  );
}

/** Phone, website and opening hours: the hours are not saved (they change), Google Maps has them. */
export function ContactList({ place }: { place: PlaceDto }) {
  const { t } = useTranslation();
  const outside = (
    <>
      <span className="sr-only">{t('common.newTab')}</span>
      <ArrowSquareOut aria-hidden weight="bold" className="size-4 shrink-0 text-muted-foreground" />
    </>
  );
  return (
    <ul className="divide-y overflow-hidden rounded-2xl border bg-card">
      {place.phone ? (
        <li>
          <a href={phoneHref(place.phone)} className={ROW}>
            <Phone aria-hidden weight="duotone" className="size-6 shrink-0 text-primary" />
            <RowText label={t('places.fields.phone')}>{place.phone}</RowText>
            <CaretRight aria-hidden weight="bold" className="size-4 shrink-0 text-muted-foreground" />
          </a>
        </li>
      ) : null}
      {place.website ? (
        <li>
          <NeedsServer internet>
            <a href={place.website} target="_blank" rel="noopener noreferrer nofollow" className={ROW}>
              <Globe aria-hidden weight="duotone" className="size-6 shrink-0 text-primary" />
              <RowText label={t('places.fields.website')}>
                <span className="line-clamp-2">{websiteLabel(place.website)}</span>
              </RowText>
              {outside}
            </a>
          </NeedsServer>
        </li>
      ) : null}
      <li>
        <NeedsServer internet>
          <a href={googleMapsUrl(place)} target="_blank" rel="noopener noreferrer" className={ROW}>
            <Clock aria-hidden weight="duotone" className="size-6 shrink-0 text-primary" />
            <RowText label={t('places.contacts.hours')}>{t('places.contacts.hoursOnGoogle')}</RowText>
            {outside}
          </a>
        </NeedsServer>
      </li>
    </ul>
  );
}

/** The two fields of the form; for a place already saved, also a search of the venue to fill them in. */
export function ContactFields({
  draft,
  set,
  err,
  fid,
  editing,
  filled,
}: {
  draft: Draft;
  set: SetDraft;
  err: (key: string) => string | null;
  fid: (key: string) => string;
  editing: boolean;
  /** A lookup wrote them: the user is asked to check. */
  filled: boolean;
}) {
  const { t } = useTranslation();
  const config = useMapConfig();
  const [results, setResults] = useState<GeocodeResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  // The values taken from a result here, as the lookup of a new place does.
  const [picked, setPicked] = useState<{ phone?: string; website?: string }>({});
  const resultsRef = useRef<HTMLDivElement>(null);
  const missing = (['phone', 'website'] as const).filter((k) => draft[k].trim() === '');
  const toCheck =
    filled ||
    (picked.phone !== undefined && picked.phone === draft.phone) ||
    (picked.website !== undefined && picked.website === draft.website);
  const canSearch = editing && config.data?.geocodingEnabled && missing.length > 0;

  const search = async () => {
    const query = [draft.name, draft.city]
      .map((v) => v.trim())
      .filter(Boolean)
      .join(' ');
    if (query.length < 3) {
      toast.error(t('map.lookupTooShort'));
      return;
    }
    setSearching(true);
    try {
      const res = await mapApi.geocode(query, draft.coords ?? undefined);
      setResults(res.results.filter((r) => missing.some((k) => r[k])));
      requestAnimationFrame(() => resultsRef.current?.focus());
    } catch (e) {
      toast.error(errorText(t, e));
    } finally {
      setSearching(false);
    }
  };

  const pick = (r: GeocodeResult) => {
    // Only the empty fields: what is already there may be newer than the archive.
    const found = missing.filter((k) => r[k]);
    for (const k of found) set(k, r[k]!);
    setPicked(Object.fromEntries(found.map((k) => [k, r[k]!])));
    setResults(null);
    toast.success(t('map.filledFrom', { name: r.name ?? r.label }));
    if (found[0]) document.getElementById(fid(found[0]))?.focus();
  };

  return (
    <section className="space-y-2 py-2" aria-labelledby={`${fid('contacts')}-title`}>
      <h2 id={`${fid('contacts')}-title`} className="text-lg font-semibold">
        {t('places.contacts.title')}
      </h2>
      {toCheck ? <p className="pb-1 text-sm text-muted-foreground">{t('places.contacts.check')}</p> : null}
      {canSearch ? (
        <div className="pb-2">
          <Button type="button" variant="outline" className="h-11" onClick={() => void search()} disabled={searching}>
            <MagnifyingGlass aria-hidden weight="bold" className="size-5" />
            {searching ? t('map.searching') : t('places.contacts.search')}
          </Button>
        </div>
      ) : null}
      {results ? (
        <div ref={resultsRef} tabIndex={-1} className="mb-4 space-y-2 rounded-xl border p-3 outline-none">
          <p className="text-sm font-medium" role="status">
            {results.length ? t('map.results', { count: results.length }) : t('places.contacts.none')}
          </p>
          {results.length ? (
            <ul className="space-y-1">
              {results.map((r) => (
                <li key={`${r.lat},${r.lng}`}>
                  <button
                    type="button"
                    onClick={() => pick(r)}
                    className="flex min-h-11 w-full items-start gap-2 rounded-lg px-2 py-2 text-left text-sm outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/60"
                  >
                    <Storefront aria-hidden weight="duotone" className="mt-0.5 size-5 shrink-0 text-primary" />
                    <span className="min-w-0 wrap-anywhere">
                      <span className="block">{r.label}</span>
                      <span className="block text-muted-foreground">
                        {[r.phone, r.website ? websiteLabel(r.website) : null].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <p className="text-xs text-muted-foreground">
            {t(results.some((r) => r.source === 'overture') ? 'map.osmOvertureCredit' : 'map.osmCredit')}
          </p>
        </div>
      ) : null}
      <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
        <FormField id={fid('phone')} label={t('places.fields.phone')} error={err('phone')}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              type="tel"
              className="h-11 text-base"
              maxLength={PHONE_MAX}
              autoComplete="off"
              value={draft.phone}
              onChange={(e) => set('phone', e.target.value)}
              aria-invalid={invalid}
              aria-describedby={describedBy}
            />
          )}
        </FormField>
        <FormField id={fid('website')} label={t('places.fields.website')} error={err('website')}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              type="url"
              inputMode="url"
              className="h-11 text-base"
              maxLength={WEBSITE_MAX}
              autoComplete="off"
              spellCheck={false}
              value={draft.website}
              onChange={(e) => set('website', e.target.value)}
              aria-invalid={invalid}
              aria-describedby={describedBy}
            />
          )}
        </FormField>
      </div>
    </section>
  );
}
