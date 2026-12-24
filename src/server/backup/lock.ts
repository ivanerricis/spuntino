import { sql } from 'drizzle-orm';

/**
 * One key for every backup and restore, in every process (server and CLI). Also taken by maintenance while it
 * moves unknown photo files away. Held until the transaction ends; `ok` is false when someone else holds it.
 */
export const LOCK_SQL = sql`select pg_try_advisory_xact_lock(hashtext('spuntino:backup')) as ok`;

/** Folders a restore puts next to the uploads folder: the extracted backup, and the photos of before. */
export const RESTORE_STAGING = '.spuntino-restore-';
export const PREVIOUS_UPLOADS = '.pre-restore-';
