import {
  Avocado,
  Bread,
  Cake,
  Cheese,
  Coffee,
  Cookie,
  Fish,
  Hamburger,
  IceCream,
  OrangeSlice,
  Pepper,
  Pizza,
  type Icon,
} from '@phosphor-icons/react';
import type { AvatarDto, AvatarIllustration } from '@shared/profile';
import { cn } from '@/lib/utils';

/** Food illustrations: a Phosphor icon on a tinted disc, each with its own colours (both themes). */
export const AVATAR_ART: Record<AvatarIllustration, { icon: Icon; bg: string; fg: string }> = {
  pizza: { icon: Pizza, bg: 'oklch(0.9 0.07 60)', fg: 'oklch(0.45 0.15 40)' },
  gelato: { icon: IceCream, bg: 'oklch(0.9 0.06 350)', fg: 'oklch(0.45 0.15 350)' },
  caffe: { icon: Coffee, bg: 'oklch(0.88 0.04 60)', fg: 'oklch(0.38 0.06 50)' },
  torta: { icon: Cake, bg: 'oklch(0.9 0.06 320)', fg: 'oklch(0.45 0.15 320)' },
  biscotto: { icon: Cookie, bg: 'oklch(0.9 0.06 75)', fg: 'oklch(0.45 0.1 60)' },
  pane: { icon: Bread, bg: 'oklch(0.9 0.07 85)', fg: 'oklch(0.45 0.1 70)' },
  formaggio: { icon: Cheese, bg: 'oklch(0.93 0.09 95)', fg: 'oklch(0.48 0.11 85)' },
  avocado: { icon: Avocado, bg: 'oklch(0.9 0.08 130)', fg: 'oklch(0.42 0.12 135)' },
  hamburger: { icon: Hamburger, bg: 'oklch(0.89 0.07 50)', fg: 'oklch(0.42 0.13 40)' },
  pesce: { icon: Fish, bg: 'oklch(0.9 0.06 230)', fg: 'oklch(0.42 0.13 240)' },
  peperoncino: { icon: Pepper, bg: 'oklch(0.89 0.07 25)', fg: 'oklch(0.48 0.18 27)' },
  arancia: { icon: OrangeSlice, bg: 'oklch(0.91 0.08 65)', fg: 'oklch(0.52 0.16 50)' },
};

/** Up to two initials from the display name, or from the username. */
export function initials(name: string): string {
  const parts = name
    .replace(/[._-]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const letters = parts.length > 1 ? [parts[0]![0], parts[1]![0]] : [...(parts[0] ?? '?')].slice(0, 2);
  return letters.join('').toUpperCase();
}

/** Profile picture: photo, food illustration or initials on the main colour. Decorative (name shown next to it). */
export function Avatar({ avatar, name, className }: { avatar: AvatarDto; name: string; className?: string }) {
  if (avatar.kind === 'photo' && avatar.photoUrl) {
    return (
      <img
        src={avatar.photoUrl}
        alt=""
        className={cn('size-10 shrink-0 rounded-full bg-muted object-cover', className)}
      />
    );
  }
  if (avatar.kind === 'illustration' && avatar.illustration) {
    const art = AVATAR_ART[avatar.illustration];
    const Cmp = art.icon;
    return (
      <span
        aria-hidden
        className={cn('grid size-10 shrink-0 place-items-center rounded-full', className)}
        style={{ background: art.bg, color: art.fg }}
      >
        <Cmp weight="duotone" className="size-[60%]" />
      </span>
    );
  }
  return (
    <span
      aria-hidden
      className={cn(
        '@container grid size-10 shrink-0 place-items-center rounded-full bg-primary font-heading font-semibold text-primary-foreground',
        className,
      )}
    >
      <span className="text-[40cqw] leading-none">{initials(name)}</span>
    </span>
  );
}
