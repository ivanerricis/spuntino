import type { ReactNode } from 'react';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

export interface FieldIds {
  id: string;
  /** Hint (if any) then error, for aria-describedby. The error id is referenced only while it shows text. */
  describedBy: string | undefined;
  invalid: true | undefined;
  /** Pass to the control as aria-required: the visible asterisk is hidden from screen readers. */
  required: true | undefined;
}

/**
 * Label, optional hint above the control (keyboards and autofill popovers never cover it),
 * the control, and a reserved error row so messages never shift the layout.
 * Only required fields are marked (an asterisk next to the label); optional ones carry no marker.
 */
export function FormField({
  id,
  label,
  hint,
  error,
  required,
  note,
  hintBelow,
  className,
  children,
}: {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: string | null | undefined;
  required?: boolean;
  /** Non-blocking note shown in the reserved row when there is no error (e.g. "you already have…"). */
  note?: ReactNode;
  /** Hint under the control instead of above it: keeps side-by-side fields aligned when only some have a hint. */
  hintBelow?: boolean;
  className?: string;
  children: (ids: FieldIds) => ReactNode;
}) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errId = `${id}-err`;
  const describedBy = [hintId, error ? errId : undefined].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cn('space-y-2', className)}>
      <Label id={`${id}-label`} htmlFor={id} className="text-base">
        {label}
        {required ? (
          <span aria-hidden className="-ml-1 text-primary">
            *
          </span>
        ) : null}
      </Label>
      {hint && !hintBelow ? (
        <p id={hintId} className="text-sm text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {children({ id, describedBy, invalid: error ? true : undefined, required: required ? true : undefined })}
      {hint && hintBelow ? (
        <p id={hintId} className="text-sm text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {/* One fixed line for error or note: messages never move the fields below. */}
      {error || !note ? (
        <p id={errId} className="h-5 truncate text-sm text-destructive">
          {error ?? ''}
        </p>
      ) : (
        <div className="h-5 truncate text-sm">{note}</div>
      )}
    </div>
  );
}

/** zod issues → { "path": "i18n key" }, first issue per field (same shape as the API's `fields`). */
export function issuesToFields(issues: readonly { path: readonly PropertyKey[]; message: string }[]) {
  const fields: Record<string, string> = {};
  for (const issue of issues) {
    const key = issue.path.map(String).join('.') || 'body';
    fields[key] ??= issue.message;
  }
  return fields;
}
