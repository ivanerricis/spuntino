import type { ReactNode } from 'react';

/** Page title; the subtitle is shown from tablet width up (on phones the screen space goes to content). */
export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mb-6 space-y-1">
      <h1 className="font-heading text-3xl font-semibold text-balance max-lg:pr-10">{title}</h1>
      {children ? <p className="hidden text-pretty text-muted-foreground md:block">{children}</p> : null}
    </div>
  );
}
