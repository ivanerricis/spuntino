---
title: Aggiornamenti
description: Controllare e installare le nuove versioni di Spuntino dal pannello, anche a un orario programmato.
---

# Aggiornamenti

Questa pagina spiega agli amministratori come aggiornare Spuntino dall'app. La schermata mostra la versione installata, l'eventuale versione nuova con le sue note e com'è andato l'ultimo aggiornamento, con i dettagli dello script.

<Shot name="updates" alt="Pagina Aggiornamenti con la versione installata, il controllo delle nuove versioni e l'aggiornamento programmato" wide />

## Controlla ora {#check-now}

**Controlla ora** (dalla 1.4) cerca subito una versione nuova su GitHub. Senza premerlo, Spuntino controlla da solo un minuto dopo l'avvio e poi ogni 24 ore: per questo una versione appena uscita può non comparire subito. Se GitHub non risponde, la pagina lo dice.

## Aggiorna ora

**Aggiorna ora** installa l'ultima versione pubblicata su GitHub. Chiede una conferma, poi password e codice. Il pulsante non installa codice suo: scrive soltanto una richiesta vuota, e sul server un servizio di sistema separato lancia lo stesso `update.sh` che useresti dal terminale. Quindi:

1. scarica l'archivio e verifica il checksum `SHA256SUMS`;
2. fa un backup `pre_update` con la versione ancora installata;
3. passa alla nuova versione e controlla che risponda;
4. se non parte, torna da solo alla precedente.

Se il server non prende in carico la richiesta entro 5 minuti (servizio spento o guasto), la richiesta viene annullata: la pagina lo dice e puoi riprovare. Se succede ancora, controlla sul server con `sudo systemctl status spuntino-update.path`.

::: warning
Per qualche minuto l'app non risponde, per tutti.
:::

Da quando parte l'aggiornamento nessuno può fare modifiche, nemmeno gli amministratori: chi sta usando l'app vede la schermata "Aggiornamento in corso", e quello che stava scrivendo resta lì. Alla fine l'app si ricarica da sola con la versione nuova. Se c'è qualcosa di non salvato aspetta, e mostra l'avviso con il pulsante **Aggiorna**. Chi la apre proprio in quei minuti vede "Non riesco a raggiungere Spuntino. Controlla la connessione e riprova." e può riprovare. Quando il server torna, la pagina Aggiornamenti mostra l'esito.

## Aggiornamento programmato

Con **Aggiornamento programmato** scegli se ogni giorno o una volta a settimana, e l'orario (del server). A quell'ora Spuntino controlla se c'è una versione nuova e, se c'è, si aggiorna come col pulsante.

- Serve il controllo delle nuove versioni: con `UPDATE_CHECK_REPO=off` la programmazione non parte.
- Se in quel momento è in corso un backup o un ripristino, aspetta che finisca.
- Scegli un orario in cui nessuno lo usa e lontano da quello dei backup automatici.

Nel [registro attività](/admin/categories-log) finiscono la richiesta (con chi l'ha fatta, o "programmato"), l'esito e ogni modifica della programmazione.

## Aggiornamento dal terminale

Se la pagina dice **Aggiornamento dal terminale**, sul server manca il servizio che esegue le richieste: succede dopo un aggiornamento dalla 1.1 o da prima. Lancia una volta il comando che vedi nella pagina (vedi [Aggiornare e tornare indietro](/install/update)): anche se Spuntino è già all'ultima versione, installa il servizio.
