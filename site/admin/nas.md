---
title: Copie sul NAS
description: Copiare ogni backup su uno o più NAS con una cartella condivisa SMB.
---

# Copie sul NAS

Questa pagina spiega agli amministratori come copiare i [backup](/admin/backup) su un NAS, per averne una copia fuori dal server.

Ogni backup può essere copiato, e riletto per controllo, su uno o più NAS con una cartella condivisa SMB (Synology, QNAP, TrueNAS, Windows…). Si può usare insieme al [cloud](/admin/cloud).

## Aggiungere un NAS

Premi **Aggiungi una destinazione**, poi scegli **NAS** e compila:

- **Server:** nome o IP del NAS, per esempio `nas.local` o `192.168.1.20`;
- **Cartella condivisa:** il nome della condivisione, senza barre;
- **Percorso nella cartella:** facoltativo, per esempio `backup/spuntino`; le cartelle mancanti vengono create;
- **Dominio o gruppo di lavoro:** di solito vuoto;
- **Utente** e **Password:** usa un utente del NAS dedicato a Spuntino, con permessi solo su quella cartella.

La password viene salvata cifrata (AES-256-GCM) e non viene mai mostrata. Se cambi server, cartella o utente, va riscritta.

## Provare la connessione

**Prova la connessione** scrive, rilegge e cancella un file di prova. Se non riesce, il messaggio dice il motivo: NAS spento o non raggiungibile, utente o password rifiutati, cartella o percorso inesistenti.

## Quante copie restano

Il numero di **Backup da tenere** vale anche per ogni NAS attivo: i più vecchi vengono cancellati sia dal server sia dal NAS. Se il NAS non è raggiungibile, le sue copie vecchie restano fino alla volta successiva.

## Se il file sul server non c'è più

Nella cronologia il backup compare come **Solo nelle copie** e si può [ripristinare](/admin/restore) comunque: Spuntino lo riprende dal NAS.

## Eliminare un NAS

Eliminare un NAS ferma le copie future; i file già sul NAS restano dove sono.
