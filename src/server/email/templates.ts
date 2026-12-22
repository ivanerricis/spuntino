import type { AccountLocale } from '../../shared/auth';
import { RESET_PASSWORD_TTL_MINUTES, VERIFY_EMAIL_TTL_HOURS } from '../../shared/auth';

/** --primary of the light theme (src/client/styles/tokens.css, oklch(0.533 0.153 44.7)) as hex. */
export const BRAND_COLOR = '#b14700';
export const LOGO_CID = 'spuntino-logo';

export type EmailKind = 'verify_email' | 'reset_password' | 'test';

interface Copy {
  subject: string;
  title: string;
  body: string;
  button?: string;
  note: string;
}

const COPY: Record<AccountLocale, Record<EmailKind, Copy>> = {
  it: {
    verify_email: {
      subject: 'Conferma la tua email per Spuntino',
      title: 'Conferma la tua email',
      body: 'Questo indirizzo è stato aggiunto a un account Spuntino. Confermalo per usarlo per accedere e per recuperare la password.',
      button: 'Conferma email',
      note: `Il link vale ${VERIFY_EMAIL_TTL_HOURS} ore. Se non sei stato tu, ignora questo messaggio.`,
    },
    reset_password: {
      subject: 'Reimposta la password di Spuntino',
      title: 'Reimposta la password',
      body: 'È stata chiesta una nuova password per il tuo account Spuntino.',
      button: 'Scegli una nuova password',
      note: `Il link vale ${RESET_PASSWORD_TTL_MINUTES} minuti. Se non sei stato tu, ignora questo messaggio: la password non cambia.`,
    },
    test: {
      subject: 'Email di prova da Spuntino',
      title: 'Funziona!',
      body: 'Se leggi questo messaggio, Spuntino riesce a inviare email con le impostazioni salvate.',
      note: 'Messaggio di prova chiesto dal pannello di amministrazione.',
    },
  },
  en: {
    verify_email: {
      subject: 'Confirm your email for Spuntino',
      title: 'Confirm your email',
      body: 'This address was added to a Spuntino account. Confirm it to sign in with it and to recover your password.',
      button: 'Confirm email',
      note: `The link works for ${VERIFY_EMAIL_TTL_HOURS} hours. If this was not you, ignore this message.`,
    },
    reset_password: {
      subject: 'Reset your Spuntino password',
      title: 'Reset your password',
      body: 'A new password was requested for your Spuntino account.',
      button: 'Choose a new password',
      note: `The link works for ${RESET_PASSWORD_TTL_MINUTES} minutes. If this was not you, ignore this message: your password stays the same.`,
    },
    test: {
      subject: 'Test email from Spuntino',
      title: 'It works!',
      body: 'If you can read this, Spuntino can send email with the saved settings.',
      note: 'Test message requested from the administration panel.',
    },
  },
};

const LINK_HINT: Record<AccountLocale, string> = {
  it: 'Se il pulsante non funziona, copia questo indirizzo nel browser:',
  en: 'If the button does not work, copy this address into your browser:',
};

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

export function renderEmail(
  kind: EmailKind,
  opts: { locale: AccountLocale | null; link?: string; logo: boolean },
): RenderedEmail {
  const locale = opts.locale ?? 'it';
  const copy = COPY[locale][kind];
  const link = copy.button ? opts.link : undefined;

  const text = [copy.title, copy.body, ...(link ? [`${copy.button}:\n${link}`] : []), copy.note, '— Spuntino'].join(
    '\n\n',
  );

  const font = "font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";
  const row = (content: string, style = '') => `<tr><td style="padding:0 32px 20px;${style}">${content}</td></tr>`;
  const brand = opts.logo
    ? `<img src="cid:${LOGO_CID}" width="64" height="64" alt="Spuntino" style="display:block;margin:0 auto;border:0;">`
    : `<span style="font-size:28px;font-weight:700;color:${BRAND_COLOR};">Spuntino</span>`;
  const button = link
    ? row(
        `<a href="${escapeHtml(link)}" style="display:inline-block;background-color:${BRAND_COLOR};color:#ffffff;font-size:17px;font-weight:700;text-decoration:none;padding:14px 28px;border-radius:12px;">${escapeHtml(copy.button!)}</a>`,
        'text-align:center;',
      ) +
      row(
        `${escapeHtml(LINK_HINT[locale])}<br><a href="${escapeHtml(link)}" style="color:${BRAND_COLOR};word-break:break-all;">${escapeHtml(link)}</a>`,
        'font-size:13px;line-height:1.5;color:#6b5a52;',
      )
    : '';

  const html = `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(copy.subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#fff4ec;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#fff4ec;">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background-color:#ffffff;border-radius:16px;${font}color:#2a1a14;text-align:left;">
<tr><td style="padding:32px 32px 20px;text-align:center;">${brand}</td></tr>
${row(`<h1 style="margin:0;font-size:22px;line-height:1.3;">${escapeHtml(copy.title)}</h1>`, 'text-align:center;')}
${row(escapeHtml(copy.body), 'font-size:16px;line-height:1.5;')}
${button}
${row(escapeHtml(copy.note), 'font-size:13px;line-height:1.5;color:#6b5a52;padding-bottom:32px;')}
</table>
</td></tr>
</table>
</body>
</html>
`;
  return { subject: copy.subject, text, html };
}
