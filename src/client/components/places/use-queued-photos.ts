import { useEffect, useState } from 'react';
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
  useEffect(() => () => queued.forEach((q) => URL.revokeObjectURL(q.url)), [queued]);
  const add = (files: FileList | null) => {
    if (!files) return;
    const room = Math.max(0, max - queued.length);
    const next = [...files].slice(0, room).filter((file) => {
      const problem = checkImageFile(file);
      if (problem) toast.error(t(`apiErrors.${problem}`));
      return !problem;
    });
    if (files.length > room) toast.error(t(limitMessageKey));
    setQueued((q) => [...q, ...next.map((file) => ({ file, url: URL.createObjectURL(file) }))]);
  };
  const remove = (item: QueuedPhoto) => setQueued((list) => list.filter((x) => x !== item));
  return { queued, add, remove, clear: () => setQueued([]) };
}
