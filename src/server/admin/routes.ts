import { Hono } from 'hono';
import type { AuthDeps } from '../auth/context';
import { requireAuth } from '../authz/middleware';
import type { AppEnv } from '../http/env';
import type { UpdateChecker } from '../updates';
import { createAuditRoutes } from './audit-routes';
import { createMapSettingsRoutes } from './map-settings-routes';
import { createSummaryRoutes } from './summary-routes';
import type { EmailService } from '../email/service';
import { createUserRoutes } from './user-routes';

/**
 * Administration API (docs/analisi.md §7): users, read-only places of a user, audit log, maps, summary.
 * Every change needs a fresh re-authentication and is written to the audit log.
 * An admin cannot lock themselves out from here (no self-disable, self-demotion or self-deletion),
 * and the last active admin can never be removed.
 */
export function createAdminRoutes(deps: AuthDeps, mail: EmailService, updates?: UpdateChecker) {
  const r = new Hono<AppEnv>();
  r.use('*', requireAuth);
  r.route('/', createUserRoutes(deps, mail));
  r.route('/', createAuditRoutes(deps));
  r.route('/', createMapSettingsRoutes(deps));
  r.route('/', createSummaryRoutes(deps, updates));
  return r;
}
