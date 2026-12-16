import type { ComponentType, ReactNode } from 'react';

/** Friendly empty state: a small theme-coloured illustration, a title and one sentence. */
export function EmptyState({
  art: Art,
  title,
  children,
  action,
}: {
  /** One of the scenes in illustrations.tsx: decorative, the title says what it means. */
  art: ComponentType<{ className?: string }>;
  title: string;
  children: ReactNode;
  /** Optional call to action under the text (e.g. "New category"). */
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed px-6 py-10 text-center">
      <Art className="aspect-4/3 w-44 shrink-0" />
      <h2 className="font-heading text-xl font-semibold text-balance">{title}</h2>
      <p className="max-w-sm text-pretty text-muted-foreground">{children}</p>
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
