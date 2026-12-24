import { cn } from '@/lib/utils';

/**
 * Full-page wait: the icon of the app (public/icon-512.png: cream pin on the orange tile, same proportions), whose pin
 * bounces with its shadow. The brand colours, not the accent: it must be the icon people tapped to open the app.
 * It shows up after 300 ms, so a quick answer doesn't flash it. Decorative: the caller gives the status text.
 * Animations live in index.css (spuntino-loader*); with reduced motion the pin stands still, right away.
 */
export function SpuntinoLoader({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 512 512"
      className={cn('spuntino-loader size-20', className)}
      data-testid="spuntino-loader"
    >
      <rect width="512" height="512" rx="112" fill="#E8571F" />
      <ellipse className="spuntino-loader__shadow" cx="256" cy="414" rx="62" ry="11" fill="#7A2608" />
      <g className="spuntino-loader__pin">
        <path
          transform="translate(82.7 78.6) scale(1.354)"
          fillRule="evenodd"
          fill="#FFF4EC"
          d="M57.8 151 A88 88 0 0 1 167.4 19.3 A40 40 0 0 0 211.3 69.6 A88 88 0 0 1 198.2 151 L128 244 Z M86 100 A34 34 0 1 0 154 100 A34 34 0 1 0 86 100 Z"
        />
      </g>
    </svg>
  );
}
