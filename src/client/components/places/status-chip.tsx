import type { ReactNode } from 'react';
import { ToggleGroupItem } from '@/components/ui/toggle-group';

/** One choice of a row of states, with how many places it holds. Inside a ToggleGroup. */
export function StatusChip({
  value,
  count,
  children,
}: {
  value: string;
  count: number | undefined;
  children: ReactNode;
}) {
  return (
    <ToggleGroupItem
      value={value}
      className="relative h-9 w-auto shrink-0 rounded-full bg-card shadow-none after:absolute after:inset-x-0 after:-inset-y-1 data-[state=on]:border-transparent data-[state=on]:bg-foreground data-[state=on]:text-background"
    >
      {children}
      {count === undefined ? null : <span className="opacity-75">{count}</span>}
    </ToggleGroupItem>
  );
}
