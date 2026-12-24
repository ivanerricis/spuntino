---
title: Utenti
description: Creare account, cambiare ruoli, reimpostare password e 2FA, disattivare ed eliminare utenti.
---

# Utenti

Qui trovi come un amministratore crea e gestisce gli account. Non c'è registrazione pubblica: gli account si creano solo qui.

## Creare un utente

Premi **Nuovo utente**, poi:

1. scegli il nome utente (3-32 caratteri: lettere minuscole, numeri, punto, trattino, trattino basso) e il ruolo. Puoi aggiungere anche la sua email (facoltativa): viene salvata senza conferma;
2. Spuntino mostra una **password temporanea una sola volta**: comunicala all'utente in modo sicuro (di persona, o con un messaggio che poi cancelli), mai insieme al nome utente nello stesso canale pubblico. Vale **7 giorni**: se scade, l'elenco utenti lo segnala e puoi usare **Reimposta password**;
3. al primo accesso l'utente sceglie la sua password e, se non l'hai scritta tu, aggiunge la sua email; gli amministratori devono anche attivare la 2FA.

## Azioni su un account

| Azione | Cosa succede |
|---|---|
| **Rendi amministratore / Rendi utente** | Cambia il ruolo e scollega tutti i dispositivi dell'utente |
| **Disattiva / Riattiva** | L'utente non può più entrare; i suoi dati restano |
| **Reimposta password** | La password attuale smette di funzionare, l'utente riceve una nuova password temporanea, tutti i dispositivi vengono scollegati |
| **Reimposta 2FA** | Toglie app di autenticazione e codici di recupero, scollega tutti i dispositivi. Va indicato un **Motivo** (es. "telefono perso"), che finisce nel registro. Al prossimo accesso l'utente configura di nuovo la 2FA (obbligatoria se è admin) |
| **Elimina account** | L'account viene disattivato subito e **cancellato con tutti i suoi dati dopo 30 giorni**. Fino ad allora c'è **Annulla cancellazione**: l'account torna com'era, quindi se era disattivato resta disattivato |
| **Spazio per foto e scontrini** | Mostra lo spazio usato e permette un limite in MB. Vuoto (com'è all'inizio) = nessun limite. Un limite sotto lo spazio già usato non cancella niente, blocca solo i nuovi caricamenti |
| **Vedi i luoghi** | Sola lettura; ogni consultazione resta nel registro attività |

::: warning
Prima di reimpostare password o 2FA, accertati che a chiederlo sia davvero l'utente: chi ruba un account di solito prova proprio da qui.
:::

## Password dimenticata

Con le [email attive](/admin/email) l'utente può reimpostarla da solo. Tu puoi sempre farlo con **Reimposta password**.
