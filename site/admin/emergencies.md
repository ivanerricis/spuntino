---
title: Emergenze e controlli
description: Cosa fare se perdi l'accesso o sospetti un'intrusione, e i controlli periodici consigliati.
---

# Emergenze e controlli

Questa pagina aiuta gli amministratori quando qualcosa va storto e suggerisce i controlli da fare con regolarità.

## Un utente ha perso il telefono e i codici di recupero

Verifica che sia davvero lui, poi **Utenti → l'utente → Reimposta 2FA**, con un motivo.

## Hai dimenticato la tua password

Con le [email attive](/admin/email) e un indirizzo confermato usa **Password dimenticata?**. Altrimenti, se c'è un altro amministratore, chiedigli di reimpostarla. Se sei solo, sul server:

```sh
sudo spuntino admin reset-password <il-tuo-utente>
```

## Sei l'unico amministratore e hai perso telefono e codici di recupero

Dal server crea un secondo amministratore, entra con quello e reimposta la 2FA del tuo account:

```sh
sudo spuntino admin create soccorso
```

Poi, se non ti serve più, elimina l'account `soccorso` o toglili il ruolo.

::: tip
Tieni **due amministratori** fin dall'inizio, e i codici di recupero nel password manager.
:::

## Pensi che un account admin sia stato compromesso

1. Da un altro admin: **Reimposta password** e **Reimposta 2FA** (scollegano tutti i dispositivi), oppure **Disattiva**.
2. Controlla il [Registro attività](/admin/categories-log): cosa ha fatto quell'account, e da quale rete.
3. Se ha toccato i backup o le destinazioni, cambia la password dell'utente del NAS dal NAS stesso e aggiornala in Spuntino. Per il cloud revoca l'accesso di rclone (o elimina il token R2) e incolla una configurazione nuova.
4. Se temi che sia stato letto anche il server (non solo l'app), considera compromessa `APP_SECRET_KEY`: chiedi aiuto aprendo una segnalazione privata (vedi [Segnalare una vulnerabilità](/security/report)).

## L'app non risponde

Sul server:

```sh
sudo spuntino doctor
systemctl status spuntino
journalctl -u spuntino -n 100
```

Altri casi in [Problemi comuni](/install/troubleshooting).

## Controlli periodici consigliati

- **Ogni settimana:** il [Riepilogo](/admin/) non mostra avvisi sui backup; gli utenti senza 2FA sono quelli che ti aspetti.
- **Ogni mese:** dai un'occhiata al Registro attività; scarica un backup e conservalo fuori casa; installa gli [aggiornamenti](/admin/updates) di Spuntino.
- **Due volte l'anno:** prova di [ripristino](/admin/restore) su una macchina di prova; controlla che `APP_SECRET_KEY` salvata nel password manager sia ancora quella giusta (confrontala con `/etc/spuntino/app.env`).
