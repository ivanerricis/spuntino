import { hash, parseOptions, verify } from '@node-rs/argon2';

/** Argon2id (the library default algorithm), m = 19 MiB, t = 2, p = 1 (docs/analisi.md §22.6). */
export const ARGON2_PARAMS = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

/** Each hash allocates 19 MiB: at most 2 run at once so a login burst cannot exhaust a 512 MB machine. */
class Semaphore {
  private waiting: (() => void)[] = [];
  private active = 0;
  constructor(private readonly limit: number) {}
  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) await new Promise<void>((resolve) => this.waiting.push(resolve));
    else this.active++;
    try {
      return await task();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.active--;
    }
  }
}
const gate = new Semaphore(2);

/** NFKC so the same visible password always hashes the same; no truncation, no case folding. */
const prepare = (password: string) => password.normalize('NFKC');

export function hashPassword(password: string): Promise<string> {
  return gate.run(() => hash(prepare(password), ARGON2_PARAMS));
}

export function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  return gate.run(() => verify(passwordHash, prepare(password))).catch(() => false);
}

/** True when the stored hash was made with different parameters than the current ones. */
export function needsRehash(passwordHash: string): boolean {
  try {
    const p = parseOptions(passwordHash);
    return (
      p.memoryCost !== ARGON2_PARAMS.memoryCost ||
      p.timeCost !== ARGON2_PARAMS.timeCost ||
      p.parallelism !== ARGON2_PARAMS.parallelism ||
      !passwordHash.startsWith('$argon2id$')
    );
  } catch {
    return true;
  }
}

let dummy: Promise<string> | undefined;
/** Verifies against a throwaway hash so unknown usernames cost the same time as wrong passwords. */
export async function verifyDummy(password: string): Promise<void> {
  dummy ??= hashPassword(`dummy-${Math.random()}`);
  await verifyPassword(await dummy, password);
}
