import { describe, expect, it } from 'vitest';
import { assertLocalDatabase } from './local-db';

describe('assertLocalDatabase', () => {
  it.each(['localhost', '127.0.0.1:5434', '[::1]:5432', 'localhost/x?host=127.0.0.1'])('accepts %s', (host) => {
    expect(() => assertLocalDatabase(`postgres://u:p@${host}`, 'prova')).not.toThrow();
  });

  it.each([
    'postgres://u:p@db.example.com/x',
    'postgres://u:p@localhost/x?host=db.example.com',
    // The local socket is where an installed server has its real database.
    'postgres://u:p@localhost/x?host=/var/run/postgresql',
    'postgres:///x',
  ])('refuses %s', (url) => {
    expect(() => assertLocalDatabase(url, 'prova')).toThrow(/prova scrive solo su un database locale/);
  });
});
