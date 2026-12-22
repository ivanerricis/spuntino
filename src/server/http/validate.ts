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

function parseWith<S extends z.ZodType>(schema: S, raw: unknown): z.output<S> {
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  const fields: Record<string, string> = {};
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
