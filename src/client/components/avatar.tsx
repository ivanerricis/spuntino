import type { AvatarDto } from '@shared/profile';
import { cn } from '@/lib/utils';
import { AVATAR_ART, initials } from './avatar-art';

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
        '@container grid size-10 shrink-0 place-items-center rounded-full bg-primary-fill font-heading font-semibold text-primary-foreground',
        className,
      )}
    >
      <span className="text-[40cqw] leading-none">{initials(name)}</span>
    </span>
  );
}
