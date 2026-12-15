import { describe, expect, it } from 'vitest';
import { dbErrorCode } from './errors';

describe('dbErrorCode', () => {
  it('finds the SQLSTATE directly or on a wrapped cause', () => {
    expect(dbErrorCode({ code: '23514' })).toBe('23514');
    expect(dbErrorCode(Object.assign(new Error('wrapped'), { cause: { code: '23505' } }))).toBe('23505');
  });
  it('ignores everything else', () => {
    expect(dbErrorCode(new Error('x'))).toBeUndefined();
    expect(dbErrorCode({ code: 'ECONNRESET' })).toBeUndefined();
    expect(dbErrorCode(null)).toBeUndefined();
    expect(dbErrorCode('23514')).toBeUndefined();
  });
});
