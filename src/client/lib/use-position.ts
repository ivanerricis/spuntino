import { useEffect, useState } from 'react';

export interface Position {
  lat: number;
  lng: number;
}

/** About 100 m: enough to order the places by distance, without the exact spot. */
const round = (v: number) => Math.round(v * 1000) / 1000;

export function readPosition(onRead: (position: Position) => void, onError: () => void): void {
  if (!('geolocation' in navigator)) return onError();
  navigator.geolocation.getCurrentPosition(
    (p) => onRead({ lat: p.coords.latitude, lng: p.coords.longitude }),
    onError,
    { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
  );
}

/**
 * Where the user is, rounded, read only while `active` (the user chose the order by distance). `failed`: no
 * permission, or not found. Kept only in memory, for as long as the page is open.
 */
export function usePosition(active: boolean): { position: Position | undefined; failed: boolean } {
  const [state, setState] = useState<{ position?: Position; failed: boolean }>({ failed: false });
  useEffect(() => {
    if (!active) return;
    let gone = false;
    readPosition(
      (p) => !gone && setState({ position: { lat: round(p.lat), lng: round(p.lng) }, failed: false }),
      () => !gone && setState({ failed: true }),
    );
    return () => {
      gone = true;
    };
  }, [active]);
  return { position: state.position, failed: state.failed };
}
