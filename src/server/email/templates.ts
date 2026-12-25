import type { AccountLocale } from '../../shared/auth';
import { RESET_PASSWORD_TTL_MINUTES, VERIFY_EMAIL_TTL_HOURS } from '../../shared/auth';

/** --primary of the light theme (src/client/styles/tokens.css, oklch(0.533 0.153 44.7)) as hex. */
export const BRAND_COLOR = '#b14700';
export const LOGO_CID = 'spuntino-logo';

/** Notices sent after something about the access to an account changed. */
export type SecurityEmailKind =
  | 'password_changed'
  | 'password_reset_admin'
  | 'email_changed_old'
  | 'email_changed_new'
  | 'totp_enabled'
  | 'totp_disabled'
  | 'totp_replaced'
  | 'totp_reset';

/** Problems nobody was looking at, sent to the admins. */
export type AdminEmailKind = 'backup_failed' | 'backup_copy_failed';

export type EmailKind = 'verify_email' | 'reset_password' | 'test' | SecurityEmailKind | AdminEmailKind;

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
    backup_failed: {
      subject: 'Il backup automatico di Spuntino non è riuscito',
      title: 'Backup non riuscito',
      body: 'Il backup automatico di Spuntino non è riuscito, nemmeno riprovando. Il prossimo tentativo è all’orario previsto.',
      button: 'Vedi il motivo',
      note: 'Ricevi questo messaggio perché amministri Spuntino.',
    },
    backup_copy_failed: {
      subject: 'Il backup di Spuntino non è stato copiato fuori dal server',
      title: 'Copia non riuscita',
      body: 'Il backup di Spuntino è pronto sul server, ma almeno una copia sul NAS o sul cloud non è riuscita. Puoi rifarla dalla pagina dei backup.',
      button: 'Vedi il motivo',
      note: 'Ricevi questo messaggio perché amministri Spuntino.',
    },
    password_changed: {
      subject: 'La password di Spuntino è cambiata',
      title: 'Password cambiata',
      body: 'La password del tuo account Spuntino è stata cambiata.',
      note: 'Se non sei stato tu, cambia subito la password da un dispositivo sicuro oppure chiedi all’amministratore di reimpostarla.',
    },
    password_reset_admin: {
      subject: 'Un amministratore ha reimpostato la tua password di Spuntino',
      title: 'Password reimpostata',
      body: 'Un amministratore ha reimpostato la password del tuo account Spuntino: ora ne hai una temporanea, da sostituire al prossimo accesso.',
      note: 'Se non te lo aspettavi, parlane subito con l’amministratore.',
    },
    email_changed_old: {
      subject: 'L’email del tuo account Spuntino è cambiata',
      title: 'Indirizzo cambiato',
      body: 'Il tuo account Spuntino ora usa un altro indirizzo email: questo non serve più per accedere né per recuperare la password.',
      note: 'Se non sei stato tu, cambia subito la password da un dispositivo sicuro e avvisa l’amministratore.',
    },
    email_changed_new: {
      subject: 'Nuova email per il tuo account Spuntino',
      title: 'Indirizzo cambiato',
      body: 'Da ora il tuo account Spuntino usa questo indirizzo email, al posto di quello di prima.',
      note: 'Se non sei stato tu, chiedi all’amministratore di controllare l’account.',
    },
    totp_enabled: {
      subject: 'Verifica in due passaggi attivata su Spuntino',
      title: 'Verifica in due passaggi attivata',
      body: 'Sul tuo account Spuntino è stata attivata la verifica in due passaggi: per accedere serve anche il codice del telefono.',
      note: 'Se non sei stato tu, chiedi all’amministratore di reimpostare la verifica, poi cambia la password da un dispositivo sicuro.',
    },
    totp_disabled: {
      subject: 'Verifica in due passaggi disattivata su Spuntino',
      title: 'Verifica in due passaggi disattivata',
      body: 'Sul tuo account Spuntino è stata disattivata la verifica in due passaggi: per accedere ora basta la password.',
      note: 'Se non sei stato tu, cambia subito la password da un dispositivo sicuro e riattiva la verifica.',
    },
    totp_replaced: {
      subject: 'Cambio del telefono per la verifica di Spuntino',
      title: 'Cambio del telefono',
      body: 'Sul tuo account Spuntino è stato avviato il cambio del telefono per la verifica in due passaggi: quello di prima e i vecchi codici di recupero non funzionano più.',
      note: 'Se non sei stato tu, chiedi subito all’amministratore di reimpostare la password e la verifica.',
    },
    totp_reset: {
      subject: 'Un amministratore ha reimpostato la verifica di Spuntino',
      title: 'Verifica in due passaggi reimpostata',
      body: 'Un amministratore ha reimpostato la verifica in due passaggi del tuo account Spuntino: il telefono e i codici di recupero di prima non funzionano più.',
      note: 'Se non te lo aspettavi, parlane subito con l’amministratore.',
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
    backup_failed: {
      subject: 'The automatic Spuntino backup failed',
      title: 'Backup failed',
      body: 'The automatic Spuntino backup failed, even after trying again. The next attempt is at the scheduled time.',
      button: 'See the reason',
      note: 'You get this message because you are an administrator of Spuntino.',
    },
    backup_copy_failed: {
      subject: 'The Spuntino backup was not copied off the server',
      title: 'Copy failed',
      body: 'The Spuntino backup is ready on the server, but at least one copy on the NAS or in the cloud failed. You can make it again from the backup page.',
      button: 'See the reason',
      note: 'You get this message because you are an administrator of Spuntino.',
    },
    password_changed: {
      subject: 'Your Spuntino password was changed',
      title: 'Password changed',
      body: 'The password of your Spuntino account was changed.',
      note: 'If this was not you, change your password right away from a device you trust, or ask the administrator to reset it.',
    },
    password_reset_admin: {
      subject: 'An administrator reset your Spuntino password',
      title: 'Password reset',
      body: 'An administrator reset the password of your Spuntino account: you now have a temporary one, to be replaced at your next sign-in.',
      note: 'If you did not expect this, talk to the administrator right away.',
    },
    email_changed_old: {
      subject: 'The email of your Spuntino account was changed',
      title: 'Address changed',
      body: 'Your Spuntino account now uses a different email address: this one no longer works to sign in or to recover your password.',
      note: 'If this was not you, change your password right away from a device you trust and tell the administrator.',
    },
    email_changed_new: {
      subject: 'New email for your Spuntino account',
      title: 'Address changed',
      body: 'From now on your Spuntino account uses this email address instead of the previous one.',
      note: 'If this was not you, ask the administrator to check the account.',
    },
    totp_enabled: {
      subject: 'Two-step verification turned on in Spuntino',
      title: 'Two-step verification turned on',
      body: 'Two-step verification was turned on for your Spuntino account: signing in now also needs the code from the phone.',
      note: 'If this was not you, ask the administrator to reset two-step verification, then change your password from a device you trust.',
    },
    totp_disabled: {
      subject: 'Two-step verification turned off in Spuntino',
      title: 'Two-step verification turned off',
      body: 'Two-step verification was turned off for your Spuntino account: the password alone is now enough to sign in.',
      note: 'If this was not you, change your password right away from a device you trust and turn two-step verification back on.',
    },
    totp_replaced: {
      subject: 'Phone change for Spuntino two-step verification',
      title: 'Phone change',
      body: 'A phone change for two-step verification was started on your Spuntino account: the previous phone and the old recovery codes no longer work.',
      note: 'If this was not you, ask the administrator right away to reset your password and two-step verification.',
    },
    totp_reset: {
      subject: 'An administrator reset your Spuntino two-step verification',
      title: 'Two-step verification reset',
      body: 'An administrator reset two-step verification for your Spuntino account: the previous phone and recovery codes no longer work.',
      note: 'If you did not expect this, talk to the administrator right away.',
    },
  },
};

/** The line that says when it happened, in the server's time zone (named, so it can be read anywhere). */
const whenLine = (locale: AccountLocale, at: Date): string => {
  const when = new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'it-IT', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(at);
  return `${locale === 'en' ? 'When' : 'Quando'}: ${when}.`;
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
  opts: { locale: AccountLocale | null; link?: string; logo: boolean; at?: Date },
): RenderedEmail {
  const locale = opts.locale ?? 'it';
  const copy = COPY[locale][kind];
  const link = copy.button ? opts.link : undefined;

  const body = opts.at ? `${copy.body} ${whenLine(locale, opts.at)}` : copy.body;

  const text = [copy.title, body, ...(link ? [`${copy.button}:\n${link}`] : []), copy.note, '— Spuntino'].join('\n\n');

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
${row(escapeHtml(body), 'font-size:16px;line-height:1.5;')}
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
