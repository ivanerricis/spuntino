---
title: Panoramica
description: Cosa può fare un amministratore di Spuntino, le regole per gli admin e la schermata Riepilogo.
---

# Panoramica

Questa sezione spiega le schermate di **Impostazioni → Amministrazione** e cosa fare dal server quando l'app non basta. È per chi amministra un'istanza di Spuntino. Per installare e aggiornare Spuntino vedi [Installare](/install/); per le funzioni di tutti i giorni vedi [Usare Spuntino](/guide/first-access).

## Cosa può fare un amministratore

- Creare account, cambiare ruoli, disattivare, reimpostare password e 2FA, eliminare account.
- Gestire le categorie comuni.
- Consultare in sola lettura i luoghi di un utente (ogni consultazione resta nel registro).
- Leggere il registro attività, configurare mappe, email e backup, ripristinare un backup.
- Aggiornare Spuntino all'ultima versione pubblicata, subito o a un orario programmato.

Cosa **non** può fare:

- leggere le password degli utenti: sono salvate solo come hash Argon2id;
- leggere le password dei NAS e del server SMTP e le configurazioni del cloud dopo averle salvate: sono cifrate e non tornano mai al browser;
- entrare nell'account di un altro utente: non esiste l'impersonazione;
- modificare i luoghi degli altri.

## Regole per gli amministratori

- la **verifica in due passaggi è obbligatoria** e non si può disattivare;
- le azioni delicate (ruoli, reset, eliminazione degli account, backup, ripristino, NAS e cloud, mappe, email, aggiornamento) chiedono di confermare di nuovo password e codice; la conferma vale 10 minuti. Le modifiche alle categorie comuni non la chiedono;
- deve restare **almeno un amministratore attivo**: non si può togliere il ruolo, disattivare o eliminare l'ultimo;
- il tuo account lo gestisci da **Impostazioni → Sicurezza**, non dalla pagina Utenti.

La sessione dura come quella degli utenti: 14 giorni dall'ultimo uso, al massimo 30.

## Riepilogo

La pagina **Riepilogo** mostra lo stato dell'istanza in breve:

- utenti attivi, amministratori, disattivati e in cancellazione;
- utenti **senza 2FA**;
- luoghi, foto e spazio occupato;
- accessi falliti nelle ultime 24 ore;
- voci nel registro attività.

### Avvisi

Qui compaiono anche gli avvisi:

- **l'ultimo backup non è riuscito**, oppure non è stato copiato sul NAS o sul cloud: apri [Backup](/admin/backup) e leggi il motivo;
- **Aggiornamento disponibile**: c'è una nuova versione su GitHub. Il link **Novità** apre le note di rilascio, **Apri gli aggiornamenti** porta alla pagina per [installarla](/admin/updates).

Il controllo legge solo l'ultima release pubblicata su GitHub, una volta al giorno, senza mandare dati dell'istanza. Si spegne con `UPDATE_CHECK_REPO=off` in `/etc/spuntino/app.env`.
