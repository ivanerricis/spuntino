import { CheckCircle, Info, SpinnerGap, WarningCircle, WarningOctagon } from '@phosphor-icons/react';
import type { CSSProperties } from 'react';
import { Toaster as Sonner, type ToasterProps } from 'sonner';
import { useResolvedTheme } from '@/lib/preferences';

/**
 * Sonner toaster themed with Spuntino tokens and Phosphor icons.
 * Toasts are fixed overlays: they never push page content (no layout shift).
 * Dismiss: a swipe (touch or mouse drag) sideways or down, or the close button. On touch screens the button is not
 * shown, only kept for screen readers and keyboards, which cannot swipe.
 */
const Toaster = (props: ToasterProps) => {
  const theme = useResolvedTheme();
  return (
    <Sonner
      theme={theme}
      className="toaster group"
      closeButton
      swipeDirections={['left', 'right', 'bottom']}
      // Above the bottom navigation bar while it is on screen: see --toast-bottom in index.css.
      offset={{ bottom: 'var(--toast-bottom)' }}
      mobileOffset={{ bottom: 'var(--toast-bottom-mobile)' }}
      // Sonner's own styles win without the "!": the app's font, buttons in the accent colour and tall enough for a
      // finger, and a 24 px close button (20 by default; WCAG 2.2 minimum target size).
      toastOptions={{
        classNames: {
          toast: '!font-sans',
          title: '!font-semibold',
          closeButton: '!size-6 pointer-coarse:not-focus-visible:!opacity-0',
          actionButton:
            '!h-9 !rounded-lg !bg-primary-fill !px-3 !text-sm !font-semibold !text-primary-foreground hover:!brightness-95 focus-visible:!ring-3 focus-visible:!ring-ring/60',
        },
      }}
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
