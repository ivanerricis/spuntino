---
title: Backup
description: Backup cifrati di database e foto, manuali e automatici, e come aprirli a mano.
---

# Backup

Questa pagina spiega agli amministratori come creare, programmare, scaricare e aprire i backup di Spuntino.

Un backup è un unico file cifrato (`.tar.age`) con il database e tutte le foto. È cifrato con una chiave ricavata da `APP_SECRET_KEY`.

::: danger
**Conserva `APP_SECRET_KEY` fuori dal server**, per esempio nel password manager. Senza quella chiave i backup non si possono aprire, e 2FA, password dei NAS e del server SMTP e configurazioni del cloud diventano illeggibili.
:::

<Shot name="backup" alt="Pagina Backup con il pulsante per il backup manuale, la pianificazione automatica e la cronologia" wide />

## Backup adesso

**Esegui backup ora** crea subito un backup. Uno solo per volta: se ne sta già girando uno, o un ripristino, Spuntino te lo dice.

## Backup automatici

- Frequenza ogni giorno o ogni settimana (con il giorno), all'orario indicato nell'ora del server.
- **Backup da tenere:** quanti backup riusciti conservare, sul server e su ogni destinazione ([NAS](/admin/nas) e [cloud](/admin/cloud)); i più vecchi vengono eliminati da soli. Di default sono 7. I [backup di sicurezza](/admin/restore) creati prima di un ripristino non contano: restano gli ultimi 3, solo sul server.
- Il server li fa anche quando nessuno usa l'app.
- Se un backup automatico non riesce, il server riprova dopo 15 minuti e poi dopo un'ora. Se non riesce nemmeno la terza volta, gli amministratori ricevono un'email; lo stesso quando fallisce una copia sul NAS o sul cloud. Serve l'[invio di email](/admin/email) attivo e un indirizzo confermato.
- Prima di cominciare Spuntino controlla lo spazio: se sul disco non ce n'è abbastanza, il backup si ferma subito invece di riempirlo.

## Cronologia

Ogni backup compare con data, tipo (manuale, automatico, prima di un ripristino, prima di un aggiornamento), esito, dimensione e copie sul NAS e sul cloud.

- **Scarica** salva il file cifrato sul tuo computer: è una buona terza copia, fuori casa.
- **Prova** apre il backup come farebbe un ripristino e controlla che sia completo, senza cambiare nulla. Se il file non è più sul server usa una copia sul NAS o sul cloud. Falla ogni tanto.
- **Riprova copia** compare quando una copia non è riuscita, e la rifà senza creare un altro backup.
- Un backup non riuscito mostra il motivo, per esempio spazio su disco esaurito o un programma mancante sul server.

Per tornare a un backup vedi [Ripristino](/admin/restore).

## Prima di ogni aggiornamento

Lo script `update.sh` fa un backup da solo, con la versione ancora installata. Le copie sul NAS e sul cloud partono dopo, quando Spuntino è di nuovo attivo, così l'app resta ferma meno: nella Cronologia per un momento sono **in attesa**.

## Aprire a mano un backup scaricato

Solo se serve, per esempio per recuperare una foto.

```sh
(umask 077; sudo spuntino backup identity > chiave.txt)   # la chiave segreta: trattala come APP_SECRET_KEY
mkdir -m 700 estratto
age -d -i chiave.txt spuntino-AAAAMMGG-hhmmss-manual.tar.age | tar -x -C estratto
shred -u chiave.txt
```

`umask 077` e `mkdir -m 700` servono perché gli altri utenti del computer non leggano la chiave e i dati. Quando hai finito, cancella la cartella `estratto`. Nella cartella `estratto` trovi `manifest.json`, `db.dump` (formato di `pg_dump`) e la cartella `uploads/`.
