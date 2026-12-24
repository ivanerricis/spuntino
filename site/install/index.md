---
title: Cosa serve
description: "Cosa serve per installare Spuntino su un server tuo: macchina, dominio, accesso SSH."
---

# Cosa serve

Questa sezione porta Spuntino su un server tuo: installazione, HTTPS, aggiornamenti, rollback e cambio di dominio. È per chi gestisce il server.

Tutto avviene con tre script inclusi in ogni release: `install.sh`, `update.sh` e `rollback.sh`.

## Requisiti

- **Una macchina Debian 13** (anche Ubuntu 24.04 va bene), x86_64, con systemd. Su Proxmox consiglio una VM, non un container LXC.
  - 1-2 vCPU, 1-2 GB di RAM, 10-20 GB di disco (più lo spazio per foto e backup).
- **Un nome di dominio** (es. `spuntino.esempio.it`), anche per l'uso solo in casa: la PWA e i cookie sicuri richiedono HTTPS.
- **Accesso SSH** alla macchina con un utente che può usare `sudo`.

Lo script installa da solo il resto: PostgreSQL (la versione della distribuzione: 17 su Debian 13, 16 su Ubuntu 24.04), Caddy, gli strumenti dei backup (`pg_dump`, `age`, `tar`, `smbclient`, `rclone`). Node.js è incluso nella release: non va installato.

## Prossimi passi

1. [Raggiungere l'app](/install/reach): scegli come sarà raggiungibile.
2. [Installazione](/install/install): installa e fai i primi passi.
3. [File e percorsi](/install/files): dove sta tutto e i comandi utili.
4. [Aggiornare e tornare indietro](/install/update)
5. [Cambiare dominio](/install/domain)
6. [Sicurezza del server](/install/server-security)
7. [Problemi comuni](/install/troubleshooting)
