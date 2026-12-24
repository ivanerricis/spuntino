import { Crosshair, MagnifyingGlass, MapPinArea, MapTrifold, X } from '@phosphor-icons/react';
import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { GeocodeResult } from '@shared/profile';
import { FormField } from '@/components/form-field';
import { MapPickerDialog } from '@/components/places/map-picker';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { errorText } from '@/lib/auth';
import type { Draft, SetDraft } from '@/lib/place-draft';
import { mapApi, useMapConfig } from '@/lib/profile';

const PlaceMap = lazy(() => import('@/components/places/place-map'));

export function LocationSection({
  draft,
  set,
  err,
  fid,
  onPick,
}: {
  draft: Draft;
  set: SetDraft;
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
