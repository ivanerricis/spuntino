import { createWriteStream } from 'node:fs';
import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import type { z } from 'zod';
import {
  parseRcloneSection,
  type backupDestinationRequest,
  type backupDestinationTestRequest,
  type BackupDestinationDto,
  type BackupErrorCode,
  type CloudBackend,
} from '@shared/backup';
import { decrypt, encrypt } from '../auth/secret-box';
import { backupDestinations, backupRuns } from '../db/schema';
import type { BackupContext } from './context';
import type { CloudTarget } from './rclone';
import type { SmbTarget, UploadState } from './smb';
import { BackupError, classifyError } from './tools';

const LOCAL_DESTINATION = 'Locale';

/** A destination form, already validated by backupDestinationRequest. */
export type DestinationInput = z.output<typeof backupDestinationRequest>;

/** The "test connection" form (backupDestinationTestRequest). */
export type DestinationTestInput = z.output<typeof backupDestinationTestRequest>;
type SmbInput = Extract<DestinationTestInput, { kind: 'smb' }>;
type CloudInput = Extract<DestinationTestInput, { kind: 'cloud' }>;
export type DestinationRow = typeof backupDestinations.$inferSelect;

/** What copies, retention and restores need from a remote destination, whatever its kind. */
interface Remote {
  upload(file: string, name: string, sha256: string, state: UploadState): Promise<void>;
  download(name: string, file: string): Promise<void>;
  remove(name: string): Promise<void>;
}

export const REMOTE_KINDS: Array<DestinationRow['kind']> = ['smb', 'cloud'];

/** A form value the service refuses: shown next to `field` as the translated `key`. */
export class DestinationInputError extends Error {
  constructor(
    readonly field: 'password' | 'name' | 'config' | 'path',
    readonly key: string,
  ) {
    super(key);
    this.name = 'DestinationInputError';
  }
}

/** The shared parser also refuses keys that would make rclone read files or credentials of this server. */
function cloudSection(raw: string) {
  const parsed = parseRcloneSection(raw);
  if (!parsed.ok) throw new DestinationInputError('config', parsed.error);
  return parsed;
}

/** Name for the local destination row: names are unique across kinds. */
export function freeLocalName(taken: string[]): string {
  let name = LOCAL_DESTINATION;
  for (let i = 2; taken.includes(name); i++) name = `${LOCAL_DESTINATION} ${i}`;
  return name;
}

/**
 * Makes sure the local destination row exists and points at BACKUP_DIR. Found by kind: a NAS or cloud may
 * be called like it (saved by an older release, or before this row existed).
 */
export async function localDestinationId(ctx: BackupContext): Promise<string> {
  const find = async () => {
    const [row] = await ctx.deps.db
      .select({ id: backupDestinations.id, localPath: backupDestinations.localPath })
      .from(backupDestinations)
      .where(eq(backupDestinations.kind, 'local'))
      .orderBy(backupDestinations.createdAt, backupDestinations.id)
      .limit(1);
    return row;
  };
  const row = await find();
  if (row) {
    if (row.localPath !== ctx.deps.backupDir) {
      await ctx.deps.db
        .update(backupDestinations)
        .set({ localPath: ctx.deps.backupDir })
        .where(eq(backupDestinations.id, row.id));
    }
    return row.id;
  }
  const names = await ctx.deps.db.select({ name: backupDestinations.name }).from(backupDestinations);
  const [created] = await ctx.deps.db
    .insert(backupDestinations)
    .values({ kind: 'local', name: freeLocalName(names.map((n) => n.name)), localPath: ctx.deps.backupDir })
    .onConflictDoNothing()
    .returning({ id: backupDestinations.id });
  // Nothing inserted: another process made it in the meantime.
  const id = created?.id ?? (await find())?.id;
  if (!id) throw new BackupError('database', 'destinazione locale non creata');
  // Runs recorded on a remote of that name by an older release are local files: retention must see them.
  const remotes = ctx.deps.db
    .select({ id: backupDestinations.id })
    .from(backupDestinations)
    .where(inArray(backupDestinations.kind, REMOTE_KINDS));
  await ctx.deps.db
    .update(backupRuns)
    .set({ destinationId: id })
    .where(or(isNull(backupRuns.destinationId), inArray(backupRuns.destinationId, remotes)));
  return id;
}

// ─── Remote destinations (SMB/NAS and cloud) ───────────────────────────────
// ─── Remote destinations (SMB/NAS and cloud) ───────────────────────────────
export async function remoteDestinations(ctx: BackupContext) {
  return ctx.deps.db
    .select()
    .from(backupDestinations)
    .where(inArray(backupDestinations.kind, REMOTE_KINDS))
    .orderBy(backupDestinations.name);
}

export function destinationDto(d: DestinationRow): BackupDestinationDto {
  const base = {
    id: d.id,
    name: d.name,
    enabled: d.enabled,
    lastTestAt: d.lastTestAt?.toISOString() ?? null,
    lastTestOk: d.lastTestOk,
    lastTestError: (d.lastTestError as BackupErrorCode | null) ?? null,
  };
  if (d.kind === 'cloud') {
    return {
      ...base,
      kind: 'cloud',
      backend: d.cloudBackend as CloudBackend,
      provider: d.cloudProvider,
      path: d.cloudPath ?? '',
      configSet: d.cloudConfigEnc !== null,
    };
  }
  return {
    ...base,
    kind: 'smb',
    host: d.smbHost ?? '',
    share: d.smbShare ?? '',
    path: d.smbPath ?? '',
    domain: d.smbDomain ?? '',
    username: d.smbUsername ?? '',
    passwordSet: d.smbPasswordEnc !== null,
  };
}

/** Connection values of a saved NAS, with the password decrypted (in memory only). */
function smbTarget(ctx: BackupContext, d: DestinationRow): SmbTarget {
  if (d.kind !== 'smb' || !d.smbHost || !d.smbShare) throw new BackupError('not_found', 'destinazione non SMB');
  return {
    host: d.smbHost,
    share: d.smbShare,
    path: d.smbPath ?? '',
    domain: d.smbDomain ?? '',
    username: d.smbUsername ?? '',
    password: d.smbPasswordEnc ? decrypt(ctx.deps.secretKey, d.smbPasswordEnc) : '',
  };
}

/**
 * A saved cloud destination, with the configuration decrypted (in memory only). A refreshed token is saved
 * only if the stored configuration is still the one it came from: a long upload must not undo an edit.
 */
function cloudTarget(ctx: BackupContext, d: DestinationRow): CloudTarget {
  if (d.kind !== 'cloud' || !d.cloudConfigEnc || !d.cloudPath)
    throw new BackupError('not_found', 'destinazione non cloud');
  return {
    config: decrypt(ctx.deps.secretKey, d.cloudConfigEnc),
    backend: d.cloudBackend as CloudBackend,
    path: d.cloudPath,
    onConfigChange: async (config) => {
      const next = encrypt(ctx.deps.secretKey, config);
      const rows = await ctx.deps.db
        .update(backupDestinations)
        .set({ cloudConfigEnc: next })
        .where(and(eq(backupDestinations.id, d.id), eq(backupDestinations.cloudConfigEnc, d.cloudConfigEnc!)))
        .returning({ id: backupDestinations.id })
        .catch((err: unknown) => {
          // The service may have replaced the old token: without this line a later cloud_auth has no trace.
          ctx.deps.logger.warn({ destination: d.name }, 'token rinnovato del cloud non salvato');
          throw err;
        });
      if (rows.length > 0) d.cloudConfigEnc = next;
    },
  };
}

export function openRemote(ctx: BackupContext, d: DestinationRow): Remote {
  if (d.kind === 'cloud') {
    const target = cloudTarget(ctx, d);
    return {
      upload: (file, name, _sha256, state) => ctx.cloud.upload(target, file, name, state),
      download: (name, file) => ctx.cloud.download(target, name, file),
      remove: (name) => ctx.cloud.remove(target, name),
    };
  }
  const target = smbTarget(ctx, d);
  return {
    upload: (file, name, sha256, state) => ctx.smb.upload(target, file, name, sha256, state),
    download: (name, file) => ctx.smb.download(target, name, createWriteStream(file)),
    remove: (name) => ctx.smb.remove(target, name),
  };
}

export async function findDestination(ctx: BackupContext, id: string) {
  const [row] = await ctx.deps.db
    .select()
    .from(backupDestinations)
    .where(and(eq(backupDestinations.id, id), inArray(backupDestinations.kind, REMOTE_KINDS)));
  return row ?? null;
}

/**
 * Password to use for a form: the typed one, or the stored one when the connection still points at the same
 * place. Changing host, share, user or domain needs the password again, so a stored password is never sent
 * to a new server (DestinationInputError on field "password").
 */
function resolvePassword(
  ctx: BackupContext,
  row: DestinationRow | null,
  input: Omit<SmbInput, 'destinationId'>,
): string {
  if (input.password) return input.password;
  if (!row?.smbPasswordEnc) throw new DestinationInputError('password', 'admin.errors.smb_password');
  const same =
    row.smbHost === input.host &&
    row.smbShare === input.share &&
    (row.smbUsername ?? '') === input.username &&
    (row.smbDomain ?? '') === input.domain;
  if (!same) throw new DestinationInputError('password', 'admin.errors.smb_password_again');
  return decrypt(ctx.deps.secretKey, row.smbPasswordEnc);
}

/** Columns to store for a form. `row` = the destination being edited (its secret is kept when not typed). */
function columns(ctx: BackupContext, input: DestinationInput, row: DestinationRow | null) {
  const common = { name: input.name, enabled: input.enabled };
  if (input.kind === 'smb') {
    const password = resolvePassword(ctx, row, input);
    return {
      ...common,
      smbHost: input.host,
      smbShare: input.share,
      smbPath: input.path,
      smbDomain: input.domain || null,
      smbUsername: input.username,
      smbPasswordEnc: encrypt(ctx.deps.secretKey, password),
    };
  }
  if (!input.config) {
    if (!row?.cloudConfigEnc) throw new DestinationInputError('config', 'admin.errors.cloud_config');
    return { ...common, cloudPath: input.path };
  }
  const section = cloudSection(input.config);
  return {
    ...common,
    cloudPath: input.path,
    cloudConfigEnc: encrypt(ctx.deps.secretKey, section.text),
    cloudBackend: section.backend,
    cloudProvider: section.provider,
  };
}

export async function createDestination(ctx: BackupContext, input: DestinationInput): Promise<BackupDestinationDto> {
  // Kept for the server's own folder, whose row may not exist yet.
  if (input.name === LOCAL_DESTINATION) throw new DestinationInputError('name', 'admin.errors.smb_name_taken');
  const [row] = await ctx.deps.db
    .insert(backupDestinations)
    .values({ kind: input.kind, ...columns(ctx, input, null) })
    .onConflictDoNothing()
    .returning();
  if (!row) throw new DestinationInputError('name', 'admin.errors.smb_name_taken');
  return destinationDto(row);
}

/** Null when there is no destination of that id and kind: the kind of a destination never changes. */
export async function updateDestination(
  ctx: BackupContext,
  id: string,
  input: DestinationInput,
): Promise<{ dto: BackupDestinationDto; changed: string[] } | null> {
  const before = await findDestination(ctx, id);
  if (!before || before.kind !== input.kind) return null;
  const values = { ...columns(ctx, input, before), updatedAt: ctx.now() };
  const conflict = await ctx.deps.db
    .select({ id: backupDestinations.id })
    .from(backupDestinations)
    .where(eq(backupDestinations.name, values.name));
  // A destination already called like the local one can still be edited.
  const reserved = values.name === LOCAL_DESTINATION && before.name !== LOCAL_DESTINATION;
  if (reserved || conflict.some((c) => c.id !== id))
    throw new DestinationInputError('name', 'admin.errors.smb_name_taken');
  const [row] = await ctx.deps.db
    .update(backupDestinations)
    .set(values)
    .where(eq(backupDestinations.id, id))
    .returning();
  const fields =
    input.kind === 'smb'
      ? (['name', 'enabled', 'smbHost', 'smbShare', 'smbPath', 'smbDomain', 'smbUsername'] as const)
      : (['name', 'enabled', 'cloudPath'] as const);
  const changed: string[] = fields.filter((k) => before[k] !== row![k]);
  if (input.kind === 'smb' && input.password) changed.push('password');
  if (input.kind === 'cloud' && input.config) changed.push('config');
  return { dto: destinationDto(row!), changed };
}

/** Removes the destination and its copy records. Files already on the NAS or the cloud stay there. */
export async function deleteDestination(ctx: BackupContext, id: string): Promise<boolean> {
  const rows = await ctx.deps.db
    .delete(backupDestinations)
    .where(and(eq(backupDestinations.id, id), inArray(backupDestinations.kind, REMOTE_KINDS)))
    .returning({ id: backupDestinations.id });
  return rows.length > 0;
}

/** "Testa connessione": log in, write, check, delete. Records the result on a saved destination. */
export async function testDestination(
  ctx: BackupContext,
  id: string | null | undefined,
  input: SmbInput | CloudInput,
): Promise<BackupErrorCode | null> {
  const row = id ? await findDestination(ctx, id) : null;
  if (id && row?.kind !== input.kind) throw new BackupError('not_found');
  // Form problems are thrown here (400), connection problems are the result.
  let run: () => Promise<void>;
  if (input.kind === 'smb') {
    const password = resolvePassword(ctx, row, input);
    const { host, share, path: folder, domain, username } = input;
    run = () => ctx.smb.test({ host, share, path: folder, domain, username, password });
  } else {
    let target: CloudTarget;
    if (input.config) {
      // A pasted configuration is only tried: a token refreshed during the test is not saved.
      const section = cloudSection(input.config);
      target = { config: section.text, backend: section.backend, path: input.path };
    } else {
      if (!row?.cloudConfigEnc) throw new DestinationInputError('config', 'admin.errors.cloud_config');
      target = { ...cloudTarget(ctx, row), path: input.path };
    }
    run = () => ctx.cloud.test(target);
  }
  let error: BackupErrorCode | null = null;
  try {
    await run();
  } catch (err) {
    const e = classifyError(err);
    error = e.code;
    ctx.deps.logger.warn(
      { destinationId: id ?? null, code: e.code, detail: e.detail },
      'test della destinazione non riuscito',
    );
  }
  if (id) {
    await ctx.deps.db
      .update(backupDestinations)
      .set({ lastTestAt: ctx.now(), lastTestOk: error === null, lastTestError: error })
      .where(eq(backupDestinations.id, id));
  }
  return error;
}
