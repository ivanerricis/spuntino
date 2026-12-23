---
title: Aggiornare e tornare indietro
description: "Aggiorna Spuntino dal pannello o dal terminale e torna alla versione precedente."
---

# Aggiornare e tornare indietro

Come si passa a una versione nuova, dal pannello o dal terminale, e come si torna a quella precedente. Per amministratori e per chi gestisce il server.

## Aggiornare

Quando esce una versione nuova, gli amministratori vedono **"È disponibile la versione X.Y.Z"** nel Riepilogo dell'amministrazione, con il link alle novità. Il server controlla una volta al giorno le release su GitHub, senza inviare nulla che riguardi l'installazione. Si disattiva con `UPDATE_CHECK_REPO=off` in `app.env`.

Si aggiorna in due modi:

- **dal pannello**: Impostazioni → Amministrazione → Aggiornamenti, con **Aggiorna ora** o con l'aggiornamento programmato (vedi [Aggiornamenti](/admin/updates));
- **dal terminale**, con lo script.

In entrambi i casi gira lo stesso `update.sh`. Il pannello installa sempre l'ultima versione pubblicata; una versione precisa si sceglie solo dal terminale:

```sh
sudo /opt/spuntino/current/deploy/update.sh            # ultima versione
sudo /opt/spuntino/current/deploy/update.sh v1.2.0     # una versione precisa
```

### Cosa succede

1. scarica l'archivio e `SHA256SUMS` e verifica il checksum (se non torna, si ferma senza toccare nulla);
2. ferma il servizio e fa un **backup `pre_update`** con la versione ancora installata;
3. passa alla nuova versione e la avvia, che applica le migrazioni del database;
4. controlla che risponda su `/readyz`;
5. **se la nuova versione non parte, torna da sola alla precedente**. Se nel frattempo aveva modificato il database, ripristina il backup del punto 2.

Se qualcos'altro va storto dopo l'arresto (per esempio il disco è pieno o cade la connessione SSH), lo script rimette in servizio la versione di prima. Spuntino resta fermo, con un messaggio, solo se il database va ripristinato e il ripristino non riesce.

Parte un solo aggiornamento o rollback alla volta, anche tra pannello e terminale: il secondo si ferma subito con un messaggio e non cambia nulla.

Una versione più vecchia di quella installata viene rifiutata. Per tornare indietro usa il [rollback](#rollback). Se devi installarla comunque, aggiungi `--allow-downgrade`: il database **non** torna indietro.

Le note di ogni release dicono se le migrazioni sono compatibili con la versione precedente.

## Come funziona l'aggiornamento dal pannello {#panel}

L'app gira come utente `spuntino` e non può diventare root. Il pulsante crea solo un file vuoto, `/var/lib/spuntino/update/request`. Un'unità di systemd, `spuntino-update.path`, lo vede e avvia `spuntino-update.service`, che gira come root e lancia `deploy/update-runner.sh`:

1. cancella la richiesta e ne ignora il contenuto;
2. lancia `update.sh` senza argomenti, cioè l'ultima release pubblicata;
3. scrive l'esito e le ultime righe dell'output in `/var/lib/spuntino-update/` (di root, leggibile dal gruppo `spuntino`), dove la pagina li legge.

Le unità le installano `install.sh` e `update.sh`. Chi aggiorna dalla 1.1 o da prima lo fa con il vecchio `update.sh`, che non le conosce: dopo l'aggiornamento lancia di nuovo `sudo /opt/spuntino/current/deploy/update.sh`. Trova la versione già installata e aggiunge il servizio.

### Spegnere l'aggiornamento dal pannello

Per spegnere l'aggiornamento dal pannello, anche per gli aggiornamenti successivi (attenzione: `update.sh` installa anche l'eventuale versione nuova):

```sh
sudo touch /etc/spuntino/no-panel-update
sudo /opt/spuntino/current/deploy/update.sh
```

La pagina Aggiornamenti torna a mostrare il comando da terminale. Per riaccenderlo cancella il file e lancia di nuovo `update.sh`.

## Rollback {#rollback}

Per tornare alla versione precedente (deve essere ancora in `/opt/spuntino/releases`):

```sh
sudo /opt/spuntino/current/deploy/rollback.sh            # la versione da cui si era aggiornato
sudo /opt/spuntino/current/deploy/rollback.sh v1.1.0     # una versione precisa
```

Ripetendo il comando si va ancora più indietro: i rollback precedenti non contano come aggiornamenti. Per rifare l'ultimo passo in avanti usa `update.sh` con il numero di versione.

::: warning
Se la versione attuale aveva aggiunto migrazioni, il database torna allo stato del backup `pre_update` fatto prima di quell'aggiornamento. **Quello che è stato salvato dopo l'aggiornamento va perso**, e lo script chiede conferma.
:::

Se manca il backup, lo script si ferma. In quel caso scegli tu un backup da `sudo spuntino backup list` e ripristinalo con `sudo spuntino backup restore /var/backups/spuntino/FILE` dopo il rollback, oppure dall'app in **Amministrazione → Backup**.
