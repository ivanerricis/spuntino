import { describe, expect, it } from 'vitest';
import { ACTIONS, can, requiresElevation, type Action } from './can';

const user = { id: 'u1', role: 'user' as const };
const admin = { id: 'a1', role: 'admin' as const };
const mine = { ownerId: 'u1' };
const others = { ownerId: 'someone-else' };
const adminOwn = { ownerId: 'a1' };

// [action, resource for the user, visitor, user, admin] one row per line of the matrix (docs/analisi.md §7)
type Row = [Action, 'mine' | 'other' | 'none', boolean, boolean];
const rows: Row[] = [
  ['self.profile.manage', 'none', true, true],
  ['self.sessions.manage', 'none', true, true],
  ['self.2fa.enable', 'none', true, true],
  ['self.2fa.disable', 'none', true, false], // admins cannot
  ['self.data.export', 'none', true, true],
  ['self.account.delete', 'none', true, true],
  ['play.view', 'none', true, true],
  ['place.create', 'none', true, true],
  ['place.read', 'mine', true, true],
  ['place.read', 'other', false, true], // admin: read-only
  ['place.update', 'mine', true, true],
  ['place.update', 'other', false, false],
  ['place.delete', 'mine', true, true],
  ['place.delete', 'other', false, false],
  ['category.read', 'none', true, true],
  ['category.common.manage', 'none', false, true],
  ['category.personal.create', 'none', true, true],
  ['category.personal.read', 'mine', true, true],
  ['category.personal.read', 'other', false, true],
  ['category.personal.manage', 'mine', true, true],
  ['category.personal.manage', 'other', false, false],
  ['list.use', 'none', true, true],
  ['user.create', 'none', false, true],
  ['user.disable', 'none', false, true],
  ['user.change_role', 'none', false, true],
  ['user.reset_password', 'none', false, true],
  ['user.delete', 'none', false, true],
  ['user.reset_2fa', 'none', false, true],
  ['user.set_storage_limit', 'none', false, true],
  ['audit.read', 'none', false, true],
  ['maps.configure', 'none', false, true],
  ['email.read', 'none', false, true],
  ['email.configure', 'none', false, true],
  ['backup.read', 'none', false, true],
  ['backup.manage', 'none', false, true],
  ['backup.download', 'none', false, true],
  ['backup.restore', 'none', false, true],
  ['update.read', 'none', false, true],
  ['update.start', 'none', false, true],
];

describe('can()', () => {
  it.each(rows)('%s on %s: user=%s admin=%s', (action, which, userOk, adminOk) => {
    const resFor = (subject: typeof user | typeof admin) =>
      which === 'none' ? undefined : which === 'mine' ? (subject === user ? mine : adminOwn) : others;
    expect(can(user, action, resFor(user))).toBe(userOk);
    expect(can(admin, action, resFor(admin))).toBe(adminOk);
    expect(can(null, action, resFor(user))).toBe(false);
  });

  it('covers every declared action', () => {
    expect(new Set(rows.map((r) => r[0]))).toEqual(new Set(ACTIONS));
  });

  it('denies disabled and pending-deletion accounts and unknown actions', () => {
    expect(can({ ...admin, status: 'disabled' }, 'audit.read')).toBe(false);
    expect(can({ ...user, status: 'pending_deletion' }, 'place.create')).toBe(false);
    expect(can(admin, 'nope' as Action)).toBe(false);
  });

  it('denies resource actions without a resource', () => {
    expect(can(user, 'place.update')).toBe(false);
    expect(can(admin, 'place.read')).toBe(false);
  });

  it('marks sensitive actions as needing re-authentication', () => {
    for (const a of ['user.create', 'backup.restore', 'update.start', 'self.2fa.disable'] as const) {
      expect(requiresElevation(a)).toBe(true);
    }
    expect(requiresElevation('place.create')).toBe(false);
    for (const a of ['audit.read', 'email.read', 'backup.read', 'update.read'] as const) {
      expect(requiresElevation(a)).toBe(false);
    }
  });
});
