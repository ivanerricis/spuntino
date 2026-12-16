import { useImperativeHandle, useRef, useState, type Ref } from 'react';
import { TOTP_DIGITS } from '@shared/auth';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

export interface OtpFieldHandle {
  /** Clears the field and puts the focus back (after a wrong code). */
  reset: () => void;
}

interface Props {
  id: string;
  label: string;
  hint?: string;
  error?: string | undefined;
  disabled?: boolean;
  autoFocus?: boolean;
  /** Called once per complete code: typing, paste and autofill all end here. */
  onComplete: (code: string) => void;
  ref?: Ref<OtpFieldHandle>;
}

/**
 * One input, not six boxes: one-time-code autofill, paste and screen readers all work.
 * Digits only (spaces and dashes from a paste are dropped); submits by itself at 6 digits.
 */
export function OtpField({ id, label, hint, error, disabled, autoFocus, onComplete, ref }: Props) {
  const [value, setValue] = useState('');
  const submitted = useRef<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useImperativeHandle(ref, () => ({
    reset() {
      setValue('');
      submitted.current = null;
      requestAnimationFrame(() => input.current?.focus());
    },
  }));

  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className="space-y-2">
      <Label htmlFor={id} className="text-base">
        {label}
      </Label>
      {/* Hint above the field: the keyboard and autofill bar never cover it. */}
      {hint ? (
        <p id={hintId} className="text-sm text-muted-foreground">
          {hint}
        </p>
      ) : null}
      <Input
        ref={input}
        id={id}
        name="code"
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="\d{6}"
        maxLength={TOTP_DIGITS + 2}
        required
        spellCheck={false}
        autoFocus={autoFocus}
        disabled={disabled}
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={[hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ') || undefined}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D/g, '').slice(0, TOTP_DIGITS);
          setValue(digits);
          if (digits.length < TOTP_DIGITS) submitted.current = null;
          else if (submitted.current !== digits) {
            submitted.current = digits;
            onComplete(digits);
          }
        }}
        className={cn(
          'h-14 text-center font-mono text-2xl tracking-[0.5em] tabular-nums',
          error && 'border-destructive',
        )}
      />
      {/* Reserved line: a one-line error never pushes the layout down (a longer one wraps rather than being cut). */}
      <p id={errorId} role="alert" className="min-h-5 text-sm text-destructive">
        {error ?? ''}
      </p>
    </div>
  );
}
