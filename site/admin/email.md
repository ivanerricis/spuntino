---
title: Email (SMTP)
description: Collegare Spuntino a un servizio SMTP per confermare le email e recuperare le password.
---

# Email (SMTP)

Questa pagina spiega agli amministratori come attivare l'invio delle email. Spuntino le usa per confermare gli indirizzi, per **Password dimenticata?** e per gli avvisi di sicurezza (cambio di password, email o 2FA). Non ha un server di posta suo: si appoggia a un servizio SMTP che scegli tu. Va bene qualunque servizio SMTP.

**Senza SMTP** l'app funziona lo stesso: gli utenti salvano l'email senza conferma e, se dimenticano la password, chiedono all'amministratore.

## Configurare

Vai in **Impostazioni → Amministrazione → Email**:

- **Invio email attivo:** accende o spegne l'invio. Spento, i valori restano salvati;
- **Server:** il nome del server SMTP;
- **Sicurezza** e **Porta:** STARTTLS (587), TLS (465) oppure nessuna. Senza cifratura utente, password e link viaggiano in chiaro: usala solo su una rete locale fidata;
- **Utente** e **Password:** quelli del servizio SMTP. La password viene salvata cifrata (AES-256-GCM) e non viene mai mostrata. Lascia il campo vuoto per tenere quella salvata. Se cambi **Server** va scritta di nuovo, così non viene mai mandata a un server diverso;
- **Indirizzo mittente** e **Nome mittente:** indirizzo e nome che vedono i destinatari.

Salvare e mandare l'email di prova chiedono di confermare di nuovo password e codice.

::: warning
Gli indirizzi salvati prima di attivare l'SMTP, o scritti da te creando l'utente, restano non confermati: finché l'utente non li conferma, il reset via email per lui non funziona.
:::

## Email di prova

Per usare **Manda email di prova**, salva prima le impostazioni, poi scrivi un indirizzo e invia. La prova usa i valori salvati. Se non riesce, leggi il messaggio di errore. Se dice che è partita ma non la vedi, controlla lo spam.

I link nelle email usano l'indirizzo pubblico di Spuntino (`APP_BASE_URL`): controlla che sia quello giusto.

## Evitare lo spam

Perché le email non finiscano nello spam:

- usa un mittente su un tuo dominio, per esempio `noreply@<dominio>`;
- aggiungi nel DNS del dominio i record **SPF** e **DKIM** indicati dal servizio;
- non installare un server di posta tuo a casa: gli indirizzi IP residenziali finiscono quasi sempre nello spam.

## Esempi di servizi gratuiti

Limiti e condizioni cambiano: controllali sul sito del fornitore.

### Brevo

- server `smtp-relay.brevo.com`, porta 587, STARTTLS;
- utente: il login SMTP mostrato da Brevo;
- password: una chiave SMTP creata in **SMTP e API**;
- verifica il tuo dominio con i record DNS che ti dà Brevo (per esempio su Cloudflare, con il proxy spento);
- crea un mittente, per esempio `noreply@<dominio>`.

### Gmail

- server `smtp.gmail.com`, porta 587, STARTTLS;
- utente: il tuo indirizzo Gmail;
- password: una **password per le app** (serve la verifica in due passaggi sull'account Google), non quella dell'account.

### La tua casella di posta

Usa i dati SMTP indicati dal tuo fornitore.
