---
title: Ripristino
description: Riportare database e foto a un backup, anche da un file o su un server nuovo.
---

# Ripristino

Questa pagina spiega agli amministratori come ripristinare un [backup](/admin/backup), dal pannello o dal server.

**Ripristina** riporta database e foto **com'erano al momento del backup**.

## Prima di confermare

::: warning
- Tutto quello che è stato aggiunto o cambiato dopo **va perso**.
- Account, password e 2FA tornano come erano: chi è stato creato dopo non può più entrare. Anche i codici di recupero usati dopo il backup tornano validi.
:::

Sappi anche che:

- prima del ripristino Spuntino crea da solo un **backup di sicurezza** dello stato attuale;
- durante il ripristino l'app mostra **Manutenzione in corso** a tutti, a partire da prima del backup di sicurezza;
- alla fine **tutti**, tu compreso, devono accedere di nuovo;
- i link ricevuti via email (nuova password, conferma dell'indirizzo) non valgono più: vanno richiesti di nuovo;
- il [registro attività](/admin/categories-log) non torna indietro: le voci scritte dopo il backup restano.

## Confermare

Per confermare scrivi **RIPRISTINA**. Se il ripristino del database non riesce, il database non viene modificato. Se invece non riesce un passaggio successivo, la pagina lo dice: accedi e controlla, e se qualcosa non va ripristina il backup di sicurezza creato appena prima.

Se la copia sul server è danneggiata, viene usata quella sul [NAS](/admin/nas) o sul [cloud](/admin/cloud), senza toccare il file danneggiato.

Un backup fatto con una versione più recente di Spuntino viene rifiutato: [aggiorna prima l'app](/admin/updates).

## Ripristinare da un file

Serve per esempio su un server nuovo, o con una copia presa dal [NAS](/admin/nas) o dal [cloud](/admin/cloud).

1. Sul server nuovo [installa Spuntino](/install/install) e metti in `/etc/spuntino/app.env` la **stessa `APP_SECRET_KEY`** del vecchio server, poi `sudo systemctl restart spuntino`.
2. Copia il file in `/var/backups/spuntino/` e rendilo leggibile dal servizio:

   ```sh
   sudo chown spuntino:spuntino /var/backups/spuntino/FILE.tar.age
   sudo spuntino backup restore /var/backups/spuntino/FILE.tar.age
   ```

## NAS, cloud e pianificazione

Il ripristino di solito lascia le destinazioni e la pianificazione che il server ha adesso. Su un server che non ne ha ancora di sue, come uno appena installato, le prende dal backup, ma **spente**:

- se il server non ha NAS né cloud, recupera quelli del backup, con password e chiavi, disattivati;
- se in più la pianificazione e il numero di backup da conservare sono ancora quelli iniziali, recupera anche quelli del backup, con la pianificazione spenta.

Riaccendili da [Amministrazione → Backup](/admin/backup) **solo quando il vecchio server è fermo**: due server che scrivono nella stessa cartella possono sovrascrivere e cancellare i backup l'uno dell'altro.

La cronologia dei backup non viene recuperata: i file già presenti sul NAS o nel cloud restano dove sono, ma Spuntino non li elenca e non li cancella. Per ripristinarne uno, copialo sul server come spiegato qui sopra.

## Prova di ripristino

::: tip
Ogni tanto, per esempio due volte l'anno, ripristina un backup recente su una macchina di prova. È l'unico modo per essere sicuri che i backup servano davvero.
:::
