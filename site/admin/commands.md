---
title: Comandi del server
description: I comandi spuntino da lanciare sul server con sudo, per account, backup e diagnosi.
---

# Comandi del server

Questa pagina elenca i comandi `spuntino` per chi ha accesso al server, da usare quando l'app non basta. Sul server, lanciali con `sudo`.

| Comando | A cosa serve |
|---|---|
| `spuntino version` | Versione installata |
| `spuntino doctor` | Controlla database, migrazioni, strumenti dei backup, cartelle, orologio e, dietro Cloudflare, il tunnel |
| `spuntino admin create <utente>` | Crea un amministratore con password temporanea (mostrata una volta, vale 7 giorni) |
| `spuntino admin reset-password <utente>` | Nuova password temporanea per qualunque utente, dispositivi scollegati |
| `spuntino backup run` | Backup immediato |
| `spuntino backup list` | Elenco dei backup |
| `spuntino backup restore <file>` | Ripristino da un file (prima fa un backup di sicurezza) |
| `spuntino backup identity` | Chiave per aprire a mano un backup scaricato |
| `spuntino sessions purge` | Fa subito la pulizia che il server fa da solo ogni 6 ore. Oltre a sessioni scadute e registro oltre 90 giorni, **elimina per sempre** i luoghi nel cestino da più di 30 giorni e gli account la cui cancellazione è scaduta, e sposta le foto non più collegate |
| `spuntino db migrate` | Applica le migrazioni (lo fa già il servizio all'avvio) |

Le operazioni fatte da qui finiscono nel [registro attività](/admin/categories-log) come **Sistema**.
