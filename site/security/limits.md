---
title: Limiti noti
description: I punti che le contromisure di Spuntino non coprono e cosa puoi fare tu.
---

# Limiti noti

Cosa le [contromisure](/security/) di Spuntino non coprono: da leggere se installi o amministri un'istanza.

- **`APP_SECRET_KEY` è sul server.** Chi ottiene accesso root può leggere la chiave, e quindi decifrare backup, segreti 2FA, password dei NAS e del server SMTP e configurazioni del cloud. Proteggi il server (vedi [Sicurezza del server](/install/server-security)) e tieni una copia della chiave nel password manager.
- **Non c'è una procedura per cambiare `APP_SECRET_KEY`.** Se la chiave viene esposta, la strada più sicura è una nuova installazione: nuovo server con una chiave nuova, account ricreati e 2FA riconfigurate.
- **Un amministratore ha molto potere.** Può reimpostare password e 2FA di chiunque e ripristinare backup: affida il ruolo solo a persone fidate e controlla il registro.
- **Il recupero via email riguarda solo la password.** Chi perde telefono e codici di recupero ha bisogno di un amministratore; se è l'ultimo admin, serve l'accesso al server ([Emergenze e controlli](/admin/emergencies)). Lo stesso vale per la password se l'SMTP non è configurato.
- **La posta passa da un servizio esterno.** Il fornitore SMTP vede destinatari e contenuto delle email, link compresi. Con la sicurezza "Nessuna" viaggiano anche in chiaro.
- **Niente passkey (WebAuthn)** in questa versione.
- **Tessere e ricerca indirizzi** arrivano da servizi esterni configurabili: per default OpenStreetMap, che vede l'IP di chi guarda la mappa (tessere) o del server (ricerca).
- Le contromisure sono pensate per una piccola istanza privata, non per un servizio pubblico con migliaia di utenti.

## Riferimenti

Il modello delle minacce completo e la checklist ispirata a OWASP ASVS sono in [analisi.md](https://github.com/ivanerricis/spuntino/blob/main/docs/analisi.md), nella sezione "Sicurezza e threat model leggero".
