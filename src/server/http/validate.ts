import type { Context } from 'hono';
import type { z } from 'zod';
import { ApiException } from './errors';

/** Contract schemas carry i18n keys like "places.errors.name_required"; anything else gets a generic key. */
const I18N_KEY = /^[a-z]+(\.[a-z]+)*\.errors\.[a-z0-9_]+$/;

/** Maps a zod issue to an i18n key. */
function issueKey(issue: z.core.$ZodIssue): string {
  if (I18N_KEY.test(issue.message)) return issue.message;
  return issue.code === 'too_small' ? 'auth.errors.required' : 'auth.errors.invalid';
}

/**
 * Paths of the strings PostgreSQL refuses to store (it answers with an error, hence a 500): NUL characters,
 * and lone surrogates, which jsonb rejects.
 */
function unstorable(value: unknown, path: string[] = []): string[] {
  if (typeof value === 'string') return value.includes('\0') || !value.isWellFormed() ? [path.join('.') || 'body'] : [];
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, v]) => unstorable(v, [...path, key]));
}

function parseWith<S extends z.ZodType>(schema: S, raw: unknown): z.output<S> {
  const parsed = schema.safeParse(raw);
  const fields: Record<string, string> = {};
  if (parsed.success) {
    const bad = unstorable(parsed.data);
    if (bad.length === 0) return parsed.data;
    for (const path of bad) fields[path] = 'auth.errors.invalid';
    throw new ApiException(400, 'validation', { fields });
  }
  for (const issue of parsed.error.issues) {
    const path = issue.path.join('.') || 'body';
    fields[path] ??= issueKey(issue);
  }
  throw new ApiException(400, 'validation', { fields });
}

/** Parses the JSON body with a zod schema; failures become 400 { code: 'validation', fields }. */
export async function parseBody<S extends z.ZodType>(c: Context, schema: S): Promise<z.output<S>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new ApiException(400, 'validation', { fields: { body: 'auth.errors.invalid' } });
  }
  return parseWith(schema, raw);
}

/** Parses the query string (first value of each key) with a zod schema; same 400 behaviour as parseBody. */
export function parseQuery<S extends z.ZodType>(c: Context, schema: S): z.output<S> {
  return parseWith(schema, c.req.query());
}
