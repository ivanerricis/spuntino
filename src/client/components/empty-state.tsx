import type { Icon } from '@phosphor-icons/react';
import type { ReactNode } from 'react';

/** Friendly empty state: duotone icon on an accent-tinted disc, a title and one sentence. */
export function EmptyState({
  icon: IconCmp,
  title,
  children,
  action,
}: {
  icon: Icon;
  title: string;
  children: ReactNode;
  /** Optional call to action under the text (e.g. "New category"). */
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed px-6 py-12 text-center">
      <span className="grid size-20 place-items-center rounded-full bg-accent text-primary">
        <IconCmp aria-hidden weight="duotone" className="size-10" />
      </span>
      <h2 className="font-heading text-xl font-semibold text-balance">{title}</h2>
      <p className="max-w-sm text-pretty text-muted-foreground">{children}</p>
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
