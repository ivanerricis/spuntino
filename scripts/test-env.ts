import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

/** The only names the tests take from .env: never the development database or its secret key. */
const TEST_VARS = ['TEST_DATABASE_URL', 'PG_TOOLS_DOCKER', 'SMB_TOOLS_DOCKER', 'RCLONE_TOOLS_DOCKER'] as const;

/**
 * Vitest and Playwright do not read .env by themselves, so the integration tests used to be skipped even with
 * TEST_DATABASE_URL written there. Variables already set in the shell (or by CI) win.
 */
export function loadTestEnv(
  file = fileURLToPath(new URL('../.env', import.meta.url)),
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (!existsSync(file)) return;
  const values = parseEnv(readFileSync(file, 'utf8'));
  for (const name of TEST_VARS) if (env[name] === undefined && values[name]) env[name] = values[name];
}
