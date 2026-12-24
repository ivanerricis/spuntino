import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { checkImageFile } from './photo-files';

export interface QueuedPhoto {
  file: File;
  url: string;
}

/** Photos chosen before the place or visit exists: kept in the browser and uploaded after saving. */
export function useQueuedPhotos(max: number, limitMessageKey: string) {
  const { t } = useTranslation();
  const [queued, setQueued] = useState<QueuedPhoto[]>([]);
  // Each preview is released when its photo goes away: the others are still on screen.
  const urls = useRef(new Set<string>());
  const release = (url: string) => {
    URL.revokeObjectURL(url);
    urls.current.delete(url);
  };
  useEffect(() => {
    const open = urls.current;
    return () => open.forEach((url) => URL.revokeObjectURL(url));
  }, []);
  const add = (files: FileList | null) => {
    if (!files) return;
    const room = Math.max(0, max - queued.length);
    const next = [...files].slice(0, room).filter((file) => {
      const problem = checkImageFile(file);
      if (problem) toast.error(t(`apiErrors.${problem}`));
      return !problem;
    });
    if (files.length > room) toast.error(t(limitMessageKey));
    const added = next.map((file) => ({ file, url: URL.createObjectURL(file) }));
    added.forEach((q) => urls.current.add(q.url));
    setQueued((q) => [...q, ...added]);
  };
  const remove = (item: QueuedPhoto) => {
    release(item.url);
    setQueued((list) => list.filter((x) => x !== item));
  };
  const clear = () => {
    [...urls.current].forEach(release);
    setQueued([]);
  };
  return { queued, add, remove, clear };
}
