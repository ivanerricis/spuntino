import { useCallback, useEffect, useState } from 'react';

export interface Nearby {
  lat: number;
  lng: number;
}

/** About 1 km: enough to put the closest results first, without saying where exactly the user is. */
const round = (v: number) => Math.round(v * 100) / 100;

/**
 * Where the user is, to sort search results. Never prompts by itself: read at once when the browser already
 * has the permission, otherwise `ask` (from a button) opens the browser's request. Nothing is stored.
 */
export function useNearby(): { near: Nearby | undefined; canAsk: boolean; ask: () => void } {
  const [near, setNear] = useState<Nearby>();
  const [canAsk, setCanAsk] = useState(false);

  const locate = useCallback(() => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCanAsk(false);
        setNear({ lat: round(pos.coords.latitude), lng: round(pos.coords.longitude) });
      },
      // Denied or not found: the search works without it.
      () => setCanAsk(false),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 10 * 60_000 },
    );
  }, []);

  useEffect(() => {
    if (!('geolocation' in navigator)) return;
    let gone = false;
    const query = navigator.permissions?.query({ name: 'geolocation' }) ?? Promise.reject(new Error('unsupported'));
    query.then(
      ({ state }) => {
        if (gone) return;
        if (state === 'granted') locate();
        else setCanAsk(state === 'prompt');
      },
      () => {
        if (!gone) setCanAsk(true);
      },
    );
    return () => {
      gone = true;
    };
  }, [locate]);

  return { near, canAsk, ask: locate };
}
