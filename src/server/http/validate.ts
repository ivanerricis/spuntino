import type { Context } from 'hono';
import type { z } from 'zod';
import { ApiException } from './errors';

/** Maps a zod issue to an i18n key: contract schemas already carry auth.errors.* keys, the rest gets a generic one. */
function issueKey(issue: z.core.$ZodIssue): string {
  if (issue.message.startsWith('auth.errors.')) return issue.message;
  return issue.code === 'too_small' ? 'auth.errors.required' : 'auth.errors.invalid';
}

/** Parses the JSON body with a zod schema; failures become 400 { code: 'validation', fields }. */
export async function parseBody<S extends z.ZodType>(c: Context, schema: S): Promise<z.output<S>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new ApiException(400, 'validation', { fields: { body: 'auth.errors.invalid' } });
  }
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  const fields: Record<string, string> = {};
  for (const issue of parsed.error.issues) {
    const path = issue.path.join('.') || 'body';
    fields[path] ??= issueKey(issue);
  }
  throw new ApiException(400, 'validation', { fields });
}
