---
title: Sicurezza e dati
description: 2FA, password, dispositivi collegati, email, esportazione dei dati ed eliminazione dell'account.
---

# Sicurezza e dati

Qui trovi come tenere al sicuro il tuo account e come scaricare o cancellare i tuoi dati.

## Sicurezza dell'account

In **Impostazioni → Sicurezza** trovi:

- **2FA:** attivarla, disattivarla (gli amministratori non possono), cambiare telefono e creare nuovi codici di recupero;
- **Password:** cambiarla. Gli altri dispositivi vengono scollegati;
- **Dispositivi collegati:** dove sei entrato e quando hai usato Spuntino l'ultima volta. Puoi chiudere una sessione oppure **Esci da tutti gli altri dispositivi**.

Prima di chiudere sessioni, creare nuovi codici di recupero o disattivare la 2FA, Spuntino ti chiede conferma.

::: warning
Se vedi un dispositivo che non riconosci, chiudi la sessione e cambia subito la password.
:::

## Avvisi per email

Con le email attive e un indirizzo confermato, Spuntino ti avvisa quando la password cambia (anche se l'ha reimpostata un amministratore), quando cambia l'email (scrive sia al vecchio sia al nuovo indirizzo) e quando la verifica in due passaggi viene attivata, disattivata, spostata su un altro telefono o reimpostata. Se non sei stato tu, segui le indicazioni del messaggio.

## Email

L'email si cambia dal tuo profilo: ti chiediamo di confermare di nuovo password e codice, anche se l'indirizzo di prima non è ancora confermato. Con le email attive il nuovo indirizzo vale solo dopo che hai aperto il link di conferma; nel frattempo continua a funzionare quello vecchio. Se prima di aprire il link cambi o reimposti la password, la richiesta viene annullata: ripeti il cambio dell'email.

## Cosa resta sul dispositivo

Solo se accendi [Leggi senza rete](./install-app#senza-connessione): i tuoi luoghi con note, visite e foto piccole, e delle liste condivise il nome, le persone (senza foto profilo), i dati dei luoghi e il nome di chi li ha aggiunti, anche se intanto ha lasciato la lista. Di quello che pensano gli altri non viene salvato nulla: né voti, né recensioni, né foto, né dove sono stati. Scontrini e foto grandi non ci sono mai.

La copia si cancella quando esci dall'account, quando spegni l'opzione e dopo 30 giorni senza collegarti al server.

## I tuoi dati

In **Profilo → Il tuo account**:

- **Foto e scontrini:** quanto spazio occupano, compresi quelli dei luoghi nel cestino. Se l'amministratore ha messo un limite, vedi anche quello; quando è finito non puoi caricare altre foto, ma tutto il resto funziona.
- **Esporta i miei dati:** scarichi un file JSON con profilo, email, luoghi, visite (con voti, recensioni e spese) e categorie.
- **Esporta con foto e scontrini:** scarichi un archivio ZIP con lo stesso file (`dati.json`) e le immagini, in una cartella per ogni luogo.
- **Elimina il mio account:** esci subito da tutti i dispositivi. Dopo 30 giorni l'account viene cancellato con luoghi, visite, foto e scontrini. Per annullare prima, chiedi a un amministratore.

Gli amministratori non possono leggere la tua password: è salvata solo in forma non reversibile.
