import type { Role } from '../auth/types';

/** Actions from the RBAC matrix (docs/analisi.md §7). Anything not listed here is denied. */
export const ACTIONS = [
  // own account
  'self.profile.manage',
  'self.sessions.manage',
  'self.2fa.enable',
  'self.2fa.disable',
  'self.data.export',
  'self.account.delete',
  'play.view',
  // places
  'place.create',
  'place.read',
  'place.update',
  'place.delete',
  // categories
  'category.read',
  'category.common.manage',
  'category.personal.create',
  'category.personal.read',
  'category.personal.manage',
  // shared lists (who sees which list is decided in lists/access.ts)
  'list.use',
  // administration
  'user.create',
  'user.disable',
  'user.change_role',
  'user.reset_password',
  'user.delete',
  'user.reset_2fa',
  'user.set_storage_limit',
  // reading the admin area: users, their places, audit log, settings
  'audit.read',
  'maps.configure',
  'email.read',
  'email.configure',
  'backup.read',
  'backup.manage',
  'backup.download',
  'backup.restore',
  'update.read',
  'update.start',
] as const;
export type Action = (typeof ACTIONS)[number];

export interface Subject {
  id: string;
  role: Role;
  status?: 'active' | 'disabled' | 'pending_deletion';
}
/** For actions on something owned by a user. */
export interface Resource {
  ownerId: string;
}

const ADMIN_ONLY: ReadonlySet<Action> = new Set([
  'category.common.manage',
  'user.create',
  'user.disable',
  'user.change_role',
  'user.reset_password',
  'user.delete',
  'user.reset_2fa',
  'user.set_storage_limit',
  'audit.read',
  'maps.configure',
  'email.read',
  'email.configure',
  'backup.read',
  'backup.manage',
  'backup.download',
  'backup.restore',
  'update.read',
  'update.start',
]);

/** Actions that need a fresh re-authentication (the lock icon in the matrix). */
const NEEDS_ELEVATION: ReadonlySet<Action> = new Set<Action>([
  'self.2fa.disable',
  'self.account.delete',
  'user.create',
  'user.disable',
  'user.change_role',
  'user.reset_password',
  'user.delete',
  'user.reset_2fa',
  'user.set_storage_limit',
  'maps.configure',
  'email.configure',
  'backup.manage',
  'backup.download',
  'backup.restore',
  'update.start',
]);

export const requiresElevation = (action: Action): boolean => NEEDS_ELEVATION.has(action);

const SELF: ReadonlySet<Action> = new Set([
  'self.profile.manage',
  'self.sessions.manage',
  'self.2fa.enable',
  'self.data.export',
  'self.account.delete',
  'play.view',
  'place.create',
  'category.read',
  'category.personal.create',
  'list.use',
]);

/** Deny by default: only an active user matching an explicit rule gets true. */
export function can(subject: Subject | null | undefined, action: Action, resource?: Resource): boolean {
  if (!subject || (subject.status ?? 'active') !== 'active') return false;
  const isAdmin = subject.role === 'admin';
  const owns = resource !== undefined && resource.ownerId === subject.id;
  switch (action) {
    case 'self.2fa.disable':
      return !isAdmin; // mandatory for admins
    case 'place.read':
    case 'category.personal.read':
      return owns || (isAdmin && resource !== undefined); // admins read others' data, read-only
    case 'place.update':
    case 'place.delete':
    case 'category.personal.manage':
      return owns; // nobody edits somebody else's data, admins included
    default:
      if (ADMIN_ONLY.has(action)) return isAdmin;
      return SELF.has(action);
  }
}
