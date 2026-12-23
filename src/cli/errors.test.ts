import { describe, expect, it, vi } from 'vitest';
import { BACKUP_ERROR_CODES } from '@shared/backup';
import { BackupError } from '../server/backup/tools';
import { cliLogger, failureReason, reasonFor } from './errors';

const SECRET = 'Failed query: select * from users where email = $1\nparams: mario@example.com,hunter2';
const up = async () => true;

describe('CLI error reasons', () => {
  it('has its own sentence for every code and falls back to unknown', () => {
    const sentences = BACKUP_ERROR_CODES.map((code) => reasonFor(code));
    expect(new Set(sentences).size).toBe(BACKUP_ERROR_CODES.length);
    for (const other of ['nope', 'toString', null, undefined]) expect(reasonFor(other)).toBe(reasonFor('unknown'));
  });

  it('never repeats the error message or detail', async () => {
    expect(await failureReason(new Error(SECRET), up)).toBe(reasonFor('unknown'));
    expect(await failureReason(new BackupError('database', SECRET), up)).toBe(reasonFor('database'));
    expect(await failureReason(Object.assign(new Error(SECRET), { code: 'ENOSPC' }), up)).toBe(reasonFor('disk_full'));
  });

  it('says when the database does not answer', async () => {
    expect(await failureReason(new Error(SECRET), async () => false)).toMatch(/database non raggiungibile/);
  });

  it('logs the message and the reason, never the other fields', () => {
    const lines: string[] = [];
    const logger = cliLogger((line) => lines.push(line));
    logger.info();
    logger.error({ code: 'database', detail: SECRET }, 'backup non riuscito');
    logger.error({ err: new Error(SECRET) }, 'copie remote non riuscite');
    logger.warn('avviso');
    logger.warn({});
    expect(lines).toEqual([
      `backup non riuscito: ${reasonFor('database')}`,
      'copie remote non riuscite',
      'avviso',
      'errore',
    ]);
  });

  it('writes to stderr by default', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    cliLogger().error({}, 'x');
    expect(spy).toHaveBeenCalledWith('x');
    spy.mockRestore();
  });
});
