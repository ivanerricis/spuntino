import { ArrowLeft } from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { cn } from '@/lib/utils';

/** "Back to…" as a plain line of text above a page. The admin pages have their own, shaped like a button. */
export function TextBackLink({ to, className, children }: { to: string; className?: string; children: ReactNode }) {
  return (
    <Link
      to={to}
      className={cn('inline-flex min-h-11 items-center gap-2 text-muted-foreground hover:text-foreground', className)}
    >
      <ArrowLeft aria-hidden weight="bold" className="size-5" />
      {children}
    </Link>
  );
}
