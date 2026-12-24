import { cn } from '@/lib/utils';

/**
 * Full-page wait: the Spuntino pin bounces and its shadow follows. Same shape and orange as the symbol
 * (public/brand/spuntino-symbol.svg), whatever the accent chosen in Aspetto.
 * It shows up after 300 ms, so a quick answer doesn't flash it. Decorative: the caller gives the status text.
 * Animations live in index.css (spuntino-loader*); with reduced motion the pin stands still, right away.
 */
export function SpuntinoLoader({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 -60 256 330"
      className={cn('spuntino-loader h-20 w-16 text-[#E8571F]', className)}
      data-testid="spuntino-loader"
    >
      <ellipse className="spuntino-loader__shadow" cx="128" cy="252" rx="46" ry="9" fill="currentColor" />
      <g className="spuntino-loader__pin">
        <path
          transform="translate(-19.84 -24.28) scale(1.155)"
          fillRule="evenodd"
          fill="currentColor"
          d="M63.3 147.1 A80 80 0 0 1 162.1 27.6 A30 30 0 0 0 195.7 59.8 A26 26 0 0 0 208 100.7 A80 80 0 0 1 192.7 147.1 L128 236 Z M92 104 A30 30 0 1 0 152 104 A30 30 0 1 0 92 104 Z"
        />
      </g>
    </svg>
  );
}
