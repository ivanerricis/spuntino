import { CheckCircle, MapPinArea, Storefront } from '@phosphor-icons/react';
import { isVenue } from '@/lib/osm-category';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { GeocodeResult, MapConfig } from '@shared/profile';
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
import { mapApi } from '@/lib/profile';
import type { Coords } from './place-map';
import { MAX_RETRY_WAIT_S, PlaceLookup, type PlaceLookupHandle } from './place-lookup';

const PlaceMap = lazy(() => import('./place-map'));

/** Centre of Italy, zoomed out, when there is no point yet. */
const FALLBACK = { coords: { lat: 41.9, lng: 12.5 }, zoom: 6 };
const REVERSE_DELAY_MS = 700;

export interface MapPick {
  coords: Coords;
  place: GeocodeResult | null;
}

/**
 * Full-screen map to choose a point: search to move there, tap or drag the pin, and the address of
 * the point is looked up (reverse geocoding, after the pin stops for a moment). "Use this point" fills the form.
 */
export function MapPickerDialog({
  open,
  onOpenChange,
  config,
  start,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  config: MapConfig;
  start: Coords | null;
  onPick: (pick: MapPick) => void;
}) {
  const { t } = useTranslation();
  const [coords, setCoords] = useState<Coords>(start ?? FALLBACK.coords);
  const [chosen, setChosen] = useState(start !== null);
  const [place, setPlace] = useState<GeocodeResult | null>(null);
  const [looking, setLooking] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const request = useRef(0);
  const lookup = useRef<PlaceLookupHandle>(null);

  useEffect(() => () => clearTimeout(timer.current), []);

  const lookUp = (c: Coords, attempt = 0) => {
    const id = ++request.current;
    setLooking(true);
    mapApi
      .reverse(c.lat, c.lng)
      .then((res) => id === request.current && setPlace(res.result))
      .catch((e) => {
        // The proxy allows one upstream call a second: try once more after the wait it asks for, if short.
        const wait = e instanceof ApiRequestError && e.status === 429 ? (e.retryAfter ?? 1) : Infinity;
        if (wait <= MAX_RETRY_WAIT_S && attempt === 0 && id === request.current) {
          timer.current = setTimeout(() => lookUp(c, 1), wait * 1000);
          return;
        }
        if (id === request.current) setPlace(null);
      })
      .finally(() => id === request.current && setLooking(false));
  };

  const moveTo = (c: Coords, known: GeocodeResult | null = null) => {
    setCoords(c);
    setChosen(true);
    clearTimeout(timer.current);
    // A pending answer is about the previous point: without this it would arrive as the address of the new one.
    request.current += 1;
    if (known) {
      setPlace(known);
      setLooking(false);
      return;
    }
    setPlace(null);
    timer.current = setTimeout(() => lookUp(c), REVERSE_DELAY_MS);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex max-h-[95dvh] flex-col gap-3 overflow-y-auto sm:max-w-2xl"
        // Radix hears Escape first, on the document: with results open it only closes those.
        onEscapeKeyDown={(e) => {
          if (lookup.current?.closeResults()) e.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('map.pickTitle')}</DialogTitle>
          <DialogDescription>{t('map.pickHint')}</DialogDescription>
        </DialogHeader>
        <PlaceLookup ref={lookup} label={t('map.pickSearch')} onPick={(r) => moveTo({ lat: r.lat, lng: r.lng }, r)} />
        <Suspense fallback={<Skeleton className="h-[45dvh] rounded-2xl" />}>
          <PlaceMap
            config={config}
            coords={coords}
            zoom={start ? 16 : FALLBACK.zoom}
            editable
            onChange={(c) => moveTo(c)}
            label={t('map.editLabel')}
            className="h-[45dvh] min-h-64 w-full rounded-2xl"
          />
        </Suspense>
        <div className="min-h-16 rounded-xl border p-3" role="status" aria-live="polite">
          {!chosen ? (
            <p className="text-sm text-muted-foreground">{t('map.pickTap')}</p>
          ) : looking ? (
            <div className="space-y-2" aria-busy="true">
              <span className="sr-only">{t('map.lookingUp')}</span>
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-3 w-3/4" />
            </div>
          ) : place ? (
            <p className="flex items-start gap-2">
              {isVenue(place) ? (
                <Storefront aria-hidden weight="duotone" className="mt-0.5 size-5 shrink-0 text-primary" />
              ) : (
                <MapPinArea aria-hidden weight="duotone" className="mt-0.5 size-5 shrink-0 text-primary" />
              )}
              <span className="min-w-0">
                {isVenue(place) ? <span className="block font-medium">{place.name}</span> : null}
                <span className="block text-sm text-muted-foreground">{place.label}</span>
              </span>
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">{t('map.pickNoAddress')}</p>
          )}
        </div>
        <DialogFooter className="grid grid-cols-2 gap-3 sm:flex">
          <Button type="button" variant="outline" className="h-auto min-h-11" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            disabled={!chosen}
            className="h-auto min-h-11 whitespace-normal"
            onClick={() => {
              onPick({ coords, place });
              onOpenChange(false);
            }}
          >
            <CheckCircle aria-hidden weight="bold" className="size-5" />
            {t('map.pickConfirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
