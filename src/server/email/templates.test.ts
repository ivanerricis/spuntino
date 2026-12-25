import { describe, expect, it } from 'vitest';
import { BRAND_COLOR, LOGO_CID, escapeHtml, renderEmail } from './templates';

const link = 'https://spuntino.test/conferma-email#token=abc&x="<y>';

describe('email templates', () => {
  it('escapes everything that goes into the HTML', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
    const { html, text } = renderEmail('verify_email', { locale: 'it', link, logo: false });
    expect(html).not.toContain('<y>');
    expect(html).toContain('token=abc&amp;x=&quot;&lt;y&gt;');
    // The plain-text part carries the address as it is.
    expect(text).toContain(link);
  });

  it.each([
    ['verify_email', 'it', 'Conferma la tua email per Spuntino'],
    ['reset_password', 'it', 'Reimposta la password di Spuntino'],
    ['test', 'it', 'Email di prova da Spuntino'],
    ['verify_email', 'en', 'Confirm your email for Spuntino'],
    ['reset_password', 'en', 'Reset your Spuntino password'],
    ['test', 'en', 'Test email from Spuntino'],
  ] as const)('%s in %s', (kind, locale, subject) => {
    const mail = renderEmail(kind, { locale, link: 'https://spuntino.test/x#token=t', logo: true });
    expect(mail.subject).toBe(subject);
    expect(mail.html).toContain(`lang="${locale}"`);
    expect(mail.html).toContain(`cid:${LOGO_CID}`);
    expect(mail.html).toContain('max-width:600px');
    // The test message has nothing to click.
    expect(mail.html.includes('https://spuntino.test/x#token=t')).toBe(kind !== 'test');
    expect(mail.text.includes('https://spuntino.test/x#token=t')).toBe(kind !== 'test');
  });

  const NOTICES = [
    'password_changed',
    'password_reset_admin',
    'email_changed_old',
    'email_changed_new',
    'totp_enabled',
    'totp_disabled',
    'totp_replaced',
    'totp_reset',
  ] as const;

  it.each(['it', 'en'] as const)('writes every security notice in %s, with when it happened', (locale) => {
    const at = new Date('2026-03-04T12:00:00Z');
    const bodies = NOTICES.map((kind) => {
      const mail = renderEmail(kind, { locale, at, logo: false });
      expect(mail.text).toContain(locale === 'it' ? 'Quando: 4 marzo 2026' : 'When: 4 March 2026');
      expect(mail.html).toContain(locale === 'it' ? 'Quando: 4 marzo 2026' : 'When: 4 March 2026');
      // Nothing to click, and no em dashes besides the signature.
      expect(mail.html).not.toContain('<a ');
      expect(mail.subject + mail.text.replace('— Spuntino', '')).not.toContain('—');
      return mail.text;
    });
    expect(new Set(bodies).size).toBe(NOTICES.length);
  });

  it('falls back to Italian and to a text wordmark', () => {
    const mail = renderEmail('reset_password', { locale: null, link: 'https://spuntino.test/r', logo: false });
    expect(mail.subject).toBe('Reimposta la password di Spuntino');
    expect(mail.html).not.toContain('cid:');
    expect(mail.html).toContain(`color:${BRAND_COLOR};">Spuntino</span>`);
    expect(mail.html).toContain(`background-color:${BRAND_COLOR}`);
  });
});
