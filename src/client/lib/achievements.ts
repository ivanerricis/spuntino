import { useQuery } from '@tanstack/react-query';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import type { AchievementsCheckResponse, AchievementsResponse } from '@shared/achievements';
import { apiFetch, apiSend } from './api';

export const ACHIEVEMENTS_KEY = ['achievements'] as const;

export function useAchievements() {
  return useQuery({
    queryKey: [...ACHIEVEMENTS_KEY, 'page'],
    queryFn: () => apiFetch<AchievementsResponse>('/api/achievements'),
  });
}

/**
 * Asks the server to store the badges just reached: when the app opens, then after every change to the places
 * (invalidatePlaces marks these queries as stale). The first answer only takes note of what was already reached, so
 * that a long-time user does not get a pile of messages. A failed check is silent: the next one catches up.
 */
export function useAchievementCheck() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const noted = useRef(false);
  useQuery({
    queryKey: [...ACHIEVEMENTS_KEY, 'check'],
    // The message goes out here, when the answer arrives: from the cached data it would come back at every render.
    queryFn: async () => {
      const res = await apiSend<AchievementsCheckResponse>('POST', '/api/achievements/check', {
        announce: noted.current,
      });
      noted.current = true;
      const [first, ...others] = res.unlocked;
      if (first) {
        const title = t(`achievements.badges.${first}.title`);
        toast.success(
          others.length ? t('achievements.unlockedMany', { count: res.unlocked.length }) : t('achievements.unlocked'),
          {
            ...(others.length ? {} : { description: title }),
            action: { label: t('achievements.show'), onClick: () => void navigate('/traguardi') },
          },
        );
      }
      return res;
    },
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}
