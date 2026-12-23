import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadTestEnv } from './test-env';

const dir = mkdtempSync(path.join(tmpdir(), 'spuntino-env-'));
const file = path.join(dir, '.env');
afterEach(() => rmSync(file, { force: true }));

describe('loadTestEnv', () => {
  it('takes only the test variables from .env', () => {
    writeFileSync(file, 'DATABASE_URL=dev\nAPP_SECRET_KEY=dev\nTEST_DATABASE_URL=t\nPG_TOOLS_DOCKER=c\n');
    const env: NodeJS.ProcessEnv = {};
    loadTestEnv(file, env);
    expect(env).toEqual({ TEST_DATABASE_URL: 't', PG_TOOLS_DOCKER: 'c' });
  });

  it('leaves what the shell already set, even when empty', () => {
    writeFileSync(file, 'TEST_DATABASE_URL=file\nSMB_TOOLS_DOCKER=file\n');
    const env: NodeJS.ProcessEnv = { TEST_DATABASE_URL: 'shell', SMB_TOOLS_DOCKER: '' };
    loadTestEnv(file, env);
    expect(env).toEqual({ TEST_DATABASE_URL: 'shell', SMB_TOOLS_DOCKER: '' });
  });

  it('works without a .env file', () => {
    const env: NodeJS.ProcessEnv = {};
    loadTestEnv(file, env);
    expect(env).toEqual({});
  });
});
