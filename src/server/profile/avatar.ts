import { AVATAR_ILLUSTRATIONS, type AvatarDto, type AvatarIllustration, type AvatarKind } from '../../shared/profile';

/** Builds the avatar shown by the client from the users.avatar_kind / avatar_key columns. */
export function avatarDto(kind: AvatarKind, key: string | null): AvatarDto {
  if (kind === 'illustration' && key && (AVATAR_ILLUSTRATIONS as readonly string[]).includes(key)) {
    return { kind, illustration: key as AvatarIllustration, photoUrl: null };
  }
  if (kind === 'photo' && key) {
    return { kind, illustration: null, photoUrl: `/api/profile/avatar/photo?v=${encodeURIComponent(key)}` };
  }
  return { kind: 'initials', illustration: null, photoUrl: null };
}
