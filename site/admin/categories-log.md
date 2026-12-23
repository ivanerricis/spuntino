---
title: Categorie e registro
description: Gestire le categorie comuni e consultare il registro attività degli ultimi 90 giorni.
---

# Categorie e registro

Questa pagina spiega come un amministratore gestisce le categorie che vedono tutti e cosa trova nel registro attività.

## Categorie comuni

In **Impostazioni → Categorie comuni** gestisci le categorie che vedono tutti:

- macro-categorie (per esempio Cibo) e categorie dentro di esse;
- nome in italiano e, se vuoi, in inglese (vuoto = si vede quello italiano);
- icona e ordine nei menu;
- **Archivia:** la categoria resta sui luoghi che ce l'hanno, ma non si sceglie più per quelli nuovi;
- **Sposta i luoghi:** porta tutti i luoghi, di tutti gli utenti, in un'altra categoria;
- **Elimina:** solo quando non contiene più luoghi, e sparisce per tutti. Non si può annullare.

Gli utenti possono creare categorie loro dentro quelle comuni: quelle le vedono solo loro.

## Registro attività

Accessi e operazioni sensibili degli ultimi **90 giorni**: chi, cosa, su chi, quando, con quale esito e da quale rete.

- Puoi filtrare per utente, tipo (**Accessi e sicurezza**, **Gestione utenti**, **Categorie**, **Mappe**, **Consultazioni**, **Backup**, **Aggiornamenti**, **Locali in più**, **Email**) ed esito (**Riuscito**, **Negato**, **Errore**).
- La **rete** è l'indirizzo IP accorciato (per esempio `203.0.113.0/24`): basta a riconoscere tentativi ripetuti senza conservare l'IP esatto.
- Le operazioni fatte dal server ([comandi `spuntino`](/admin/commands), backup automatici) compaiono come **Sistema**.
- Per le email il registro annota: email aggiunta, email confermata, richiesta di reset, password reimpostata via email, impostazioni email cambiate, email di prova.
- Gli accessi falliti con nomi utente o email che non esistono hanno un limite comune di 50 ogni 10 minuti; quelli sugli account veri sono sempre registrati.
- Il registro non contiene mai password, codici 2FA, token, password dei NAS o del server SMTP, configurazioni del cloud.

### Cosa guardare

**Accesso bloccato** (una voce per ogni blocco, non per ogni richiesta rifiutata) o molti **Codice 2FA errato** sullo stesso utente, **2FA reimpostata** o **Password reimpostata** che non ricordi di aver fatto, **Luoghi consultati da un admin** inattesi.
