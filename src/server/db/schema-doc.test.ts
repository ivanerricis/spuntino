import { readdirSync, readFileSync } from 'node:fs';
import { getTableName, is, Table } from 'drizzle-orm';
import { expect, it } from 'vitest';
import * as schema from './schema';

/** docs/schema-db.md is written by hand: these say when it falls behind. */
const doc = readFileSync('docs/schema-db.md', 'utf8');
/** First cell of the rows of the tables whose first column is a database table. */
const documented = [...doc.matchAll(/^\| `([a-z_0-9]+)` \|/gm)].map((m) => m[1]!).filter((n) => !n.endsWith('_idx'));

it('docs/schema-db.md describes every table, and no other', () => {
  const tables = Object.values(schema)
    .filter((x) => is(x, Table))
    .map((x) => getTableName(x));
  expect(tables.length).toBeGreaterThan(15);
  expect(documented.sort()).toEqual(tables.sort());
});

it('docs/schema-db.md names every migration', () => {
  const missing = readdirSync('drizzle')
    .filter((f) => f.endsWith('.sql'))
    .filter((f) => !doc.includes(f.slice(0, 4)));
  expect(missing).toEqual([]);
});
