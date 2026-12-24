---
title: File e percorsi
description: "Dove Spuntino tiene release, configurazione, foto e backup, e i comandi utili del server."
---

# File e percorsi

Dove si trovano i file di un'installazione e quali comandi usare per controllarla. Per chi gestisce il server.

## Percorsi

| Percorso | Contenuto |
|---|---|
| `/opt/spuntino/releases/vX.Y.Z` | Le release installate (le ultime tre) |
| `/opt/spuntino/current` | Collegamento alla release attiva |
| `/opt/spuntino/update-history.tsv` | Storico di aggiornamenti e rollback, con il backup fatto prima di ognuno |
| `/etc/spuntino/app.env` | Configurazione (root:spuntino, 0640). Tutte le variabili sono descritte in [`.env.example`](https://github.com/ivanerricis/spuntino/blob/main/.env.example) |
| `/var/lib/spuntino/uploads` | Foto dei luoghi e immagini del profilo |
| `/var/lib/spuntino/uploads-orphans` | Foto che il database non conosce più: restano qui 7 giorni, poi vengono cancellate |
| `/var/backups/spuntino` | Backup locali cifrati |
| `/var/lib/spuntino/update` | Dove l'app lascia la richiesta di aggiornamento (del servizio, 0750) |
| `/var/lib/spuntino-update` | Esito e log dell'ultimo aggiornamento dal pannello (root:spuntino, 0750) |
| `/etc/spuntino/no-panel-update` | Se esiste, l'[aggiornamento dal pannello](/install/update#panel) resta spento |
| `/usr/local/bin/spuntino` | La CLI: gira sempre come utente `spuntino`, con la stessa configurazione del servizio |

## Comandi utili

```sh
sudo systemctl status spuntino          # stato del servizio
sudo journalctl -u spuntino -f          # log (senza password, codici o token)
sudo spuntino doctor                    # controlli dell'installazione
sudo spuntino backup run                # backup immediato
sudo spuntino backup list               # elenco dei backup
sudo spuntino admin reset-password NOME # nuova password temporanea per un utente
```

Dopo una modifica di `app.env`: `sudo systemctl restart spuntino`.
