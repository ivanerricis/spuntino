import type { ListMember } from '@shared/lists';
import { useMe } from '@/lib/auth';
import { useReadOnly } from '@/lib/offline';

/**
 * True when only the user's own opinions may be on screen: there is no connection, or what is shown still comes from
 * the copy on the device.
 */
export function useOwnOnly(...answers: ({ fromCopy?: true } | undefined)[]): boolean {
  const readOnly = useReadOnly();
  return readOnly || answers.some((a) => a?.fromCopy);
}

/** Whether there are opinions that are being left out. */
export function useHasOthers(members: ListMember[] | undefined): boolean {
  const me = useMe().data?.id;
  return Boolean(members?.some((m) => m.userId !== me));
}
