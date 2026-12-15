import { CheckCircle, Info, SpinnerGap, WarningCircle, WarningOctagon } from '@phosphor-icons/react';
import type { CSSProperties } from 'react';
import { Toaster as Sonner, type ToasterProps } from 'sonner';
import { useResolvedTheme } from '@/lib/preferences';

/**
 * Sonner toaster themed with Spuntino tokens and Phosphor icons.
 * Toasts are fixed overlays: they never push page content (no layout shift).
 * Dismiss: the close button, or a swipe (touch or mouse drag) sideways or down.
 */
const Toaster = (props: ToasterProps) => {
  const theme = useResolvedTheme();
  return (
    <Sonner
      theme={theme}
      className="toaster group"
      closeButton
      swipeDirections={['left', 'right', 'bottom']}
      icons={{
        success: <CheckCircle weight="fill" className="size-5 text-success" aria-hidden />,
        info: <Info weight="fill" className="size-5 text-primary" aria-hidden />,
        warning: <WarningCircle weight="fill" className="size-5 text-warning" aria-hidden />,
        error: <WarningOctagon weight="fill" className="size-5 text-destructive" aria-hidden />,
        loading: <SpinnerGap className="size-5 animate-spin motion-reduce:animate-none" aria-hidden />,
      }}
      style={
        {
          '--normal-bg': 'var(--popover)',
          '--normal-text': 'var(--popover-foreground)',
          '--normal-border': 'var(--border)',
          '--border-radius': 'var(--radius)',
        } as CSSProperties
      }
      {...props}
    />
  );
};

export { Toaster };
