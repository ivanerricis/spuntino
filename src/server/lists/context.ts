import type { Context } from 'hono';
import type { Database } from '../db/client';
import type { AppEnv } from '../http/env';
import { idParam } from '../places/dto';
import { membership } from './access';

export const me = (c: Context<AppEnv>) => c.get('auth')!.user.id;

/** The caller's membership of the list in the address: before anything else, so outsiders only ever see 404. */
export const memberOf = (db: Pick<Database, 'select'>, c: Context<AppEnv>) =>
  membership(db, me(c), idParam(c.req.param('id')));
