import { cn } from '@/lib/utils';

/**
 * Full-page wait: the Spuntino pin (the logo, with its bite) bounces and its shadow follows.
 * It shows up after 300 ms, so a quick answer doesn't flash it. Decorative: the caller gives the status text.
 * Animations live in index.css (spuntino-loader*); with reduced motion the pin stands still, right away.
 */
export function SpuntinoLoader({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 -60 256 330"
      className={cn('spuntino-loader h-20 w-16 text-primary', className)}
      data-testid="spuntino-loader"
    >
      <ellipse className="spuntino-loader__shadow" cx="128" cy="252" rx="46" ry="9" fill="currentColor" />
      <g className="spuntino-loader__pin">
        <path
          transform="translate(-6.44 -7.93) scale(1.05)"
          fillRule="evenodd"
          fill="currentColor"
          d="M57.8 151 A88 88 0 0 1 167.4 19.3 A40 40 0 0 0 211.3 69.6 A88 88 0 0 1 198.2 151 L128 244 Z M86 100 A34 34 0 1 0 154 100 A34 34 0 1 0 86 100 Z"
        />
      </g>
    </svg>
  );
}
