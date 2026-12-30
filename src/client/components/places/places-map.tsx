import { Crosshair, X } from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { CategoryDto } from '@shared/categories';
import type { MapConfig } from '@shared/profile';
import { Button } from '@/components/ui/button';
import { safeAttribution } from '@/lib/attribution';
import { groupPins, type PinGroup } from '@/lib/map-groups';
import { readPosition } from '@/lib/use-position';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { CategoryIcon } from './category-icon';

const MAX_ZOOM = 19;
/** Pins closer than this (px) are drawn as one. */
const PIN_SPACE = 40;

/** One place on the map, in the words of who shows it: "I tuoi luoghi" or a shared list. */
export interface MapPin {
  id: string;
  categoryId: string;
  coords: { lat: number; lng: number };
  /** A filled pin: visited, or tried. */
  filled: boolean;
  /** Its name and state, for who does not see the pin. */
  title: string;
}

/** What the map was showing, so that coming back from a place finds it as it was. In memory only. */
interface SavedView {
  lat: number;
  lng: number;
  zoom: number;
  selected: string[];
}

const boundsOf = (pins: readonly MapPin[]) => L.latLngBounds(pins.map((p) => [p.coords.lat, p.coords.lng]));
const project = (zoom: number) => (c: MapPin['coords']) => L.CRS.EPSG3857.latLngToPoint(L.latLng(c.lat, c.lng), zoom);

/** Leaflet animates by itself: not for who asked for less movement, in the system or in the app. */
const still = () =>
  document.documentElement.dataset.motion === 'reduce' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Every place of the list on one map (loaded lazily, with Leaflet). Filled pins are visited (or tried) places, hollow
 * ones are still to go to; close pins become one with a number, that opens by zooming in. A pin shows its place in a
 * card. `viewKey` names the filters in force: a new set of places is framed again, the same one keeps its view.
 */
export default function PlacesMap({
  config,
  pins,
  viewKey,
  withoutPosition,
  categoryOf,
  renderCard,
  label,
  filledLabel,
  hollowLabel,
  className,
}: {
  config: MapConfig;
  pins: MapPin[];
  viewKey: string;
  withoutPosition: number;
  categoryOf: (id: string) => CategoryDto | undefined;
  /** The row of a chosen place, a `li` with the link to its page. */
  renderCard: (id: string) => ReactNode;
  /** What the map is of, and the two words of the legend. */
  label: string;
  filledLabel: string;
  hollowLabel: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const savedKey = useMemo(() => ['places-map-view', viewKey], [viewKey]);
  const container = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  // Unknown until the map has framed the places: no pin is drawn before, to be thrown away at once.
  const [zoom, setZoom] = useState<number | null>(null);
  const [selected, setSelected] = useState<string[]>(
    () => qc.getQueryData<SavedView>(['places-map-view', viewKey])?.selected ?? [],
  );
  const [locating, setLocating] = useState(false);
  const [me, setMe] = useState<{ lat: number; lng: number } | null>(null);

  // One element per pin: Leaflet places it, React draws inside it.
  const markers = useMemo(
    () =>
      (zoom === null ? [] : groupPins(pins, project(zoom), PIN_SPACE)).map((group) => ({
        group,
        el: document.createElement('span'),
      })),
    [pins, zoom],
  );
  const chosen = pins.filter((p) => selected.includes(p.id));

  // Read by the Leaflet handlers, which are attached once.
  const latest = useRef({ pins, savedKey, selected });
  useEffect(() => {
    latest.current = { pins, savedKey, selected };
  });

  const zoomInTitle = t('map.zoomIn');
  const zoomOutTitle = t('map.zoomOut');
  useEffect(() => {
    if (!container.current) return;
    const map = L.map(container.current, { zoomControl: false, maxZoom: MAX_ZOOM });
    map.attributionControl.setPrefix(false);
    L.tileLayer(config.tileUrl, { attribution: safeAttribution(config.attribution), maxZoom: MAX_ZOOM }).addTo(map);
    // The first view fires no zoomend.
    map.on('load zoomend', () => setZoom(map.getZoom()));
    map.on('click', () => setSelected([]));
    mapRef.current = map;
    const resize = new ResizeObserver(() => map.invalidateSize());
    resize.observe(container.current);
    return () => {
      resize.disconnect();
      const { savedKey: key, selected: ids } = latest.current;
      const { lat, lng } = map.getCenter();
      qc.setQueryData<SavedView>(key, { lat, lng, zoom: map.getZoom(), selected: ids });
      // A zoom still moving would end on a map that is gone, and throw (Leaflet 1.9).
      (map as L.Map & { _animatingZoom?: boolean })._animatingZoom = false;
      map.remove();
      mapRef.current = null;
    };
  }, [config.tileUrl, config.attribution, qc]);

  // Its own effect: a change of language renames the buttons without rebuilding the map.
  useEffect(() => {
    if (!mapRef.current) return;
    const control = L.control.zoom({ zoomInTitle, zoomOutTitle }).addTo(mapRef.current);
    return () => {
      control.remove();
    };
  }, [zoomInTitle, zoomOutTitle, config.tileUrl, config.attribution]);

  // Frames the places when they change, not when one of them is only ticked off or renamed.
  const ids = pins
    .map((p) => p.id)
    .sort()
    .join();
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const saved = qc.getQueryData<SavedView>(savedKey);
    if (saved) {
      qc.removeQueries({ queryKey: savedKey });
      map.setView([saved.lat, saved.lng], saved.zoom, { animate: false });
      return;
    }
    map.fitBounds(boundsOf(latest.current.pins), {
      // Room for the pin above its point, and for the buttons.
      paddingTopLeft: [32, 72],
      paddingBottomRight: [32, 32],
      maxZoom: 16,
      animate: false,
    });
  }, [ids, savedKey, qc, config.tileUrl, config.attribution]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const layer = L.layerGroup().addTo(map);
    for (const { group, el } of markers) {
      const [first] = group.items;
      const name =
        group.items.length === 1 && first ? first.title : t('places.mapView.group', { count: group.items.length });
      const marker = L.marker([group.lat, group.lng], {
        icon: L.divIcon({ className: 'map-pin', html: el, iconSize: [44, 48], iconAnchor: [22, 48] }),
        title: name,
      });
      const choose = () => {
        const box = boundsOf(group.items);
        // Zooming cannot part places in the same building: their cards are listed together.
        const apart = groupPins(group.items, project(MAX_ZOOM), PIN_SPACE).length > 1;
        if (group.items.length > 1 && apart) {
          setSelected([]);
          map.fitBounds(box, { padding: [56, 72], maxZoom: MAX_ZOOM, animate: !still() });
        } else {
          setSelected(group.items.map((p) => p.id));
          // Out from under the card.
          map.panInside([group.lat, group.lng], {
            paddingTopLeft: [32, 72],
            paddingBottomRight: [32, 190],
            animate: !still(),
          });
        }
      };
      marker.on('click', choose);
      // Leaflet does not turn these keys into a click, and the pin is a button.
      marker.on('keydown', (event) => {
        const key = (event as L.LeafletKeyboardEvent).originalEvent;
        if (key.key !== 'Enter' && key.key !== ' ') return;
        // Or the same key press would follow the link that takes the focus, or scroll the page.
        key.preventDefault();
        choose();
      });
      marker.addTo(layer);
      marker.getElement()?.setAttribute('aria-label', name);
    }
    return () => {
      layer.remove();
    };
  }, [markers, t, config.tileUrl, config.attribution]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !me) return;
    const dot = L.marker([me.lat, me.lng], {
      icon: L.divIcon({ className: 'map-pin', html: '<span class="places-me"></span>', iconSize: [22, 22] }),
      interactive: false,
      keyboard: false,
      zIndexOffset: -1000,
    }).addTo(map);
    return () => {
      dot.remove();
    };
  }, [me, config.tileUrl, config.attribution]);

  const openId = selected.join();
  const shownOnce = useRef(openId);
  useEffect(() => {
    // Keyboard and screen reader users go straight to the place they chose (not when the page is only restored).
    if (openId && openId !== shownOnce.current) card.current?.querySelector('a')?.focus({ preventScroll: true });
    shownOnce.current = openId;
  }, [openId]);

  const close = () => {
    const marker = markers.find((m) => m.group.items.some((p) => selected.includes(p.id)));
    setSelected([]);
    marker?.el.closest<HTMLElement>('.leaflet-marker-icon')?.focus({ preventScroll: true });
  };

  const locate = () => {
    setLocating(true);
    readPosition(
      (position) => {
        setLocating(false);
        setMe(position);
        setSelected([]);
        mapRef.current?.setView([position.lat, position.lng], 15, { animate: !still() });
      },
      () => {
        setLocating(false);
        toast.error(t('map.positionDenied'));
      },
    );
  };

  return (
    <div className="space-y-2">
      <div className={cn('relative isolate min-h-80 overflow-hidden rounded-2xl border', className)}>
        <div ref={container} role="region" aria-label={label} className="absolute inset-0" />
        {markers.map(({ group, el }) =>
          createPortal(
            <Pin
              group={group}
              icon={categoryOf(group.items[0]!.categoryId)?.icon}
              // A mixed group is filled as soon as one of its places is.
              filled={group.items.some((p) => p.filled)}
              on={group.items.some((p) => selected.includes(p.id))}
            />,
            el,
            group.key,
          ),
        )}
        <Button
          type="button"
          variant="outline"
          className="absolute top-3 right-3 z-10 h-11 rounded-full bg-card shadow-md dark:bg-card"
          onClick={locate}
          disabled={locating}
        >
          <Crosshair aria-hidden weight="bold" className="size-5" />
          {locating ? t('map.locating') : t('places.mapView.nearMe')}
        </Button>
        {chosen.length ? (
          <div
            ref={card}
            role="group"
            aria-label={t('places.mapView.selected')}
            className="absolute inset-x-3 bottom-7 z-10 mx-auto max-w-md"
            onKeyDown={(e) => {
              if (e.key === 'Escape') close();
            }}
          >
            <ul className="grid max-h-52 gap-2 overflow-y-auto rounded-2xl shadow-lg">
              {chosen.map((place) => renderCard(place.id))}
            </ul>
            <button
              type="button"
              aria-label={t('places.mapView.closeCard')}
              onClick={close}
              className="absolute -top-5 -right-2 grid size-11 place-items-center rounded-full border bg-card shadow-md outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
            >
              <X aria-hidden weight="bold" className="size-4" />
            </button>
          </div>
        ) : null}
      </div>
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="size-3.5 rounded-full bg-primary-fill" />
          {filledLabel}
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="size-3.5 rounded-full border-2 border-primary bg-card" />
          {hollowLabel}
        </span>
        {withoutPosition ? <span>{t('places.mapView.without', { count: withoutPosition })}</span> : null}
      </p>
    </div>
  );
}

function Pin({
  group,
  icon,
  filled,
  on,
}: {
  group: PinGroup<MapPin>;
  icon: string | undefined;
  filled: boolean;
  on: boolean;
}) {
  return (
    <span aria-hidden className={cn('places-pin', filled && 'is-visited', on && 'is-on')}>
      {group.items.length > 1 ? group.items.length : <CategoryIcon name={icon} weight="fill" />}
    </span>
  );
}
