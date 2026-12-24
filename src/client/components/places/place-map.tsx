import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { MapConfig } from '@shared/profile';
import { safeAttribution } from '@/lib/attribution';

export interface Coords {
  lat: number;
  lng: number;
}

/** Pin drawn in CSS (no image requests), coloured with the user's main colour. */
const pinIcon = L.divIcon({
  className: 'map-pin',
  html: '<span class="map-pin__dot"></span>',
  iconSize: [32, 40],
  iconAnchor: [16, 40],
});

/**
 * Leaflet map with one pin. Loaded lazily (React.lazy) so Leaflet stays out of the main bundle.
 * Editable: drag the pin or tap the map to move it; the parent receives the new coordinates.
 * Keyboard: Leaflet pans with the arrow keys and zooms with +/- once the map has focus.
 */
export default function PlaceMap({
  config,
  coords,
  label,
  editable = false,
  onChange,
  className,
  zoom = 16,
}: {
  config: MapConfig;
  coords: Coords;
  label: string;
  editable?: boolean;
  onChange?: (coords: Coords) => void;
  className?: string;
  /** Initial zoom (16 = street level). */
  zoom?: number;
}) {
  const { t } = useTranslation();
  const zoomInTitle = t('map.zoomIn');
  const zoomOutTitle = t('map.zoomOut');
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    if (!container.current) return;
    const map = L.map(container.current, {
      center: [coords.lat, coords.lng],
      zoom,
      scrollWheelZoom: false,
      // Added below, with translated names.
      zoomControl: false,
      attributionControl: true,
    });
    map.attributionControl.setPrefix(false);
    L.tileLayer(config.tileUrl, { attribution: safeAttribution(config.attribution), maxZoom: 19 }).addTo(map);
    const marker = L.marker([coords.lat, coords.lng], {
      icon: pinIcon,
      draggable: editable,
      keyboard: false,
      alt: '',
    }).addTo(map);
    if (editable) {
      marker.on('dragend', () => {
        const p = marker.getLatLng();
        onChangeRef.current?.({ lat: round(p.lat), lng: round(p.lng) });
      });
      map.on('click', (e: L.LeafletMouseEvent) => {
        marker.setLatLng(e.latlng);
        onChangeRef.current?.({ lat: round(e.latlng.lat), lng: round(e.latlng.lng) });
      });
    }
    mapRef.current = map;
    markerRef.current = marker;
    // Inside a dialog the container gets its final size after the open animation.
    const resize = new ResizeObserver(() => map.invalidateSize());
    resize.observe(container.current);
    return () => {
      resize.disconnect();
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
    // The map is created once per config; coordinate changes are applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.tileUrl, config.attribution, editable]);

  // Its own effect: a change of language renames the buttons without rebuilding the map.
  useEffect(() => {
    if (!mapRef.current) return;
    const control = L.control.zoom({ zoomInTitle, zoomOutTitle }).addTo(mapRef.current);
    return () => {
      control.remove();
    };
  }, [zoomInTitle, zoomOutTitle, config.tileUrl, config.attribution, editable]);

  useEffect(() => {
    const marker = markerRef.current;
    const map = mapRef.current;
    if (!marker || !map) return;
    const current = marker.getLatLng();
    if (current.lat !== coords.lat || current.lng !== coords.lng) {
      marker.setLatLng([coords.lat, coords.lng]);
      map.setView([coords.lat, coords.lng], Math.max(map.getZoom(), 15));
    }
  }, [coords.lat, coords.lng]);

  return <div ref={container} role="region" aria-label={label} className={className} />;
}

/** ~1 m precision is plenty and keeps the stored values short. */
function round(value: number): number {
  return Math.round(value * 1e5) / 1e5;
}
