import type { ListMember } from '@shared/lists';
import { Avatar } from '@/components/avatar';
import { cn } from '@/lib/utils';

/** Overlapping pictures of the people of a list; the names are always written or said next to them. */
export function Faces({ people, className = 'size-7' }: { people: ListMember[]; className?: string }) {
  const shown = people.slice(0, 4);
  return (
    <span aria-hidden className="flex shrink-0 -space-x-2">
      {shown.map((p) => (
        <Avatar key={p.userId} avatar={p.avatar} name={p.name} className={cn('text-xs ring-2 ring-card', className)} />
      ))}
    </span>
  );
}
