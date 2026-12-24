import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { getPreferences, setPreferences, usePreferences } from './preferences';
import { PROFILE_KEY, profileApi } from './profile';

/**
 * The rating image lives on the server, the choice of using it on this device: keep them in step (image
 * changed or removed elsewhere). Mounted once for the signed-in app. The profile is asked only while the
 * choice is "my image"; without an answer nothing changes.
 */
export function useRatingImageSync() {
  const { rating } = usePreferences();
  const { data, dataUpdatedAt } = useQuery({
    queryKey: PROFILE_KEY,
    queryFn: profileApi.get,
    enabled: rating === 'custom',
  });
  // Only when the server answers, never because the preference changed: two tabs with different cached
  // profiles would otherwise keep overwriting each other.
  useEffect(() => {
    if (!data) return;
    const prefs = getPreferences();
    if (prefs.rating !== 'custom' || prefs.ratingImage === data.ratingImage) return;
    setPreferences(data.ratingImage ? { ratingImage: data.ratingImage } : { rating: 'star' });
  }, [data, dataUpdatedAt]);
}
