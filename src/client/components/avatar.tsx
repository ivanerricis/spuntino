import type { AvatarDto } from '@shared/profile';
import { useState } from 'react';
import { cn } from '@/lib/utils';
import { AVATAR_ART, initials } from './avatar-art';

/** Profile picture: photo, food illustration or initials on the main colour. Decorative (name shown next to it). */
export function Avatar({ avatar, name, className }: { avatar: AvatarDto; name: string; className?: string }) {
  // Without a connection the photo may not load: the initials, not a broken image.
  const [failed, setFailed] = useState<string | null>(null);
  if (avatar.kind === 'photo' && avatar.photoUrl && avatar.photoUrl !== failed) {
    return (
      <img
        src={avatar.photoUrl}
        onError={() => setFailed(avatar.photoUrl)}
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
        '@container grid size-10 shrink-0 place-items-center rounded-full bg-primary-fill font-heading font-semibold text-primary-foreground',
        className,
      )}
    >
      <span className="text-[40cqw] leading-none">{initials(name)}</span>
    </span>
  );
}
