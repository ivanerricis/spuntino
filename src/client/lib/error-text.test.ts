import { describe, expect, it } from 'vitest';
import { initI18n } from '@/i18n';
import { ApiRequestError } from './api';
import { errorText } from './auth';

const i18n = initI18n('it');
const text = (status: number, code = 'http_error', requestId?: string) =>
  errorText(i18n.t, new ApiRequestError(status, code, '', requestId));

describe('an error whose code has no text of its own', () => {
  it('gives the code to look for in the log when the server failed', () => {
    expect(text(500, 'internal_error', '3f2a9c1e-77aa-4c0b-9a55-000000000000')).toMatch(
      /amministratore.*: 3f2a9c1e\.$/,
    );
    expect(text(500, 'internal_error')).toBe('Il server ha avuto un problema. Riprova tra poco.');
  });

  it('says that Spuntino does not answer when the proxy speaks for it', () => {
    expect(text(502)).toContain('non risponde (errore 502)');
    expect(text(504)).toContain('non risponde (errore 504)');
  });

  it('names the status of any other refusal, and a file that is too large', () => {
    expect(text(418)).toContain('(errore 418)');
    expect(text(413)).toContain('troppo grande');
  });

  it('keeps the text of the codes that have one', () => {
    expect(text(503, 'database_busy')).toContain('molto occupato');
    expect(errorText(i18n.t, new Error('bug'))).toBe('Qualcosa è andato storto. Riprova.');
  });
});
