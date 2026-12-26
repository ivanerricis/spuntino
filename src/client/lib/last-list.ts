import { useState } from 'react';

const KEY = 'spuntino:last-list';
const LISTS = {
  all: { to: '/', titleKey: 'pages.places.title' },
  to_visit: { to: '/da-visitare', titleKey: 'pages.toVisit.title' },
} as const;

/** The list being looked at: the pages opened from it (a place, the trash) go back there. Lasts as long as the tab. */
export function rememberList(mode: keyof typeof LISTS) {
  try {
    sessionStorage.setItem(KEY, mode);
  } catch {
    /* storage blocked: the way back is "I tuoi luoghi" */
  }
}

export function useLastList() {
  const [list] = useState(() => {
    try {
      return sessionStorage.getItem(KEY) === 'to_visit' ? LISTS.to_visit : LISTS.all;
    } catch {
      return LISTS.all;
    }
  });
  return list;
}
