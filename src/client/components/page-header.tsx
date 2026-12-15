import type { ReactNode } from 'react';

export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mb-6 space-y-1">
      <h1 className="font-heading text-3xl font-semibold text-balance">{title}</h1>
      {children ? <p className="text-pretty text-muted-foreground">{children}</p> : null}
    </div>
  );
}
