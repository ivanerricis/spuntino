---
title: Installazione
description: "Installa Spuntino con due comandi, conosci le opzioni dello script e fai i primi passi."
---

# Installazione

Qui installi Spuntino sul server, vedi cosa fa lo script e quali opzioni accetta. Per chi gestisce il server. Prima scegli [come raggiungere l'app](/install/reach).

## Installazione rapida

Sul server bastano due comandi: `get.sh` scarica l'ultima release, ne verifica il checksum e avvia `install.sh`, che chiede quello che manca.

```sh
wget https://github.com/ivanerricis/spuntino/releases/latest/download/get.sh
sudo bash get.sh
```

Le [opzioni di `install.sh`](#options) si passano a `get.sh`, per esempio con Cloudflare: `sudo bash get.sh --domain spuntino.esempio.it --cloudflare-tunnel`. Con `--version vX.Y.Z` installa una versione precisa. Se manca `curl`, `get.sh` lo installa.

## Installazione a mano

A mano, passo per passo (sostituisci la versione con quella più recente della [pagina delle release](https://github.com/ivanerricis/spuntino/releases)):

```sh
V=v1.0.0
curl -fLO https://github.com/ivanerricis/spuntino/releases/download/$V/spuntino-$V-linux-x64.tar.gz
curl -fLO https://github.com/ivanerricis/spuntino/releases/download/$V/SHA256SUMS
sha256sum -c SHA256SUMS
tar -xzf spuntino-$V-linux-x64.tar.gz
sudo ./spuntino-$V-linux-x64/deploy/install.sh --domain spuntino.esempio.it
```

Facoltativo: ogni archivio ha un'attestazione di provenienza firmata da GitHub Actions. Con la CLI `gh` installata, la verifichi con `gh attestation verify spuntino-$V-linux-x64.tar.gz --repo ivanerricis/spuntino`.

Lo script chiede quello che manca (come si raggiunge l'app, dominio, firewall) e si può rieseguire: non sovrascrive la configurazione, la chiave né un tunnel già configurato. Con Cloudflare: `sudo ./spuntino-$V-linux-x64/deploy/install.sh --domain spuntino.esempio.it --cloudflare-tunnel`.

## Cosa fa lo script

1. Installa i pacchetti di sistema e crea l'utente di sistema `spuntino`, senza shell.
2. Crea il database `spuntino` in PostgreSQL. L'app ci accede dal socket locale con autenticazione *peer*: **nessuna password** del database esiste da nessuna parte.
3. Copia la release in `/opt/spuntino/releases/vX.Y.Z` (di proprietà di root: il servizio non può modificare il proprio codice) e punta lì il collegamento `current`.
4. Scrive `/etc/spuntino/app.env` con una `APP_SECRET_KEY` casuale.
5. Installa e avvia il servizio `spuntino` (systemd, con sandbox), che al primo avvio crea le tabelle, e le unità dell'[aggiornamento dal pannello](/install/update#panel) (`spuntino-update.path` e `spuntino-update.service`).
6. Configura Caddy per il tuo dominio.
7. Se lo accetti: firewall `ufw` (in ingresso solo SSH dalla tua rete e 80/443 per Caddy), orologio sincronizzato (**indispensabile per la verifica in due passaggi**) e aggiornamenti di sicurezza automatici di Debian.
8. Crea il primo amministratore e ne mostra **una sola volta** la password temporanea.
9. Esegue `spuntino doctor`, che controlla database, strumenti dei backup, cartelle e orologio.

## Opzioni {#options}

| Opzione | Significato |
|---|---|
| `--domain NOME` | Nome di dominio dell'app (obbligatorio, chiesto se manca) |
| `--admin NOME` | Nome del primo amministratore (predefinito `admin`) |
| `--proxy caddy\|none` | `none` per Nginx o un Caddy configurato a mano |
| `--tls internal` | Certificato della CA interna di Caddy invece di Let's Encrypt (solo LAN, vedi il modo (b) in [Solo rete locale](/install/reach#local-network)) |
| `--cloudflare-tunnel` | Crea e avvia il [Cloudflare Tunnel](/install/reach#cloudflare-tunnel), con il record DNS |
| `--cloudflare` | L'app è dietro un Cloudflare Tunnel che configuri tu: `TRUST_PROXY=cloudflare`, senza Caddy. Non si può usare insieme a `--proxy caddy` |
| `--firewall` / `--no-firewall` | Configura o salta `ufw` (predefinito: lo chiede) |
| `--ssh-from RETI` | Reti da cui consentire SSH, separate da virgole (predefinito: la rete da cui sei collegato) |
| `--no-system-tweaks` | Non tocca orologio e aggiornamenti automatici |
| `--release FILE\|vX.Y.Z` | Un altro archivio o un'altra versione (predefinito: la release in cui si trova lo script) |
| `--yes` | Non chiede nulla: usa le opzioni date e i valori predefiniti |

Il firewall apre la porta su cui SSH è in ascolto (anche se non è la 22) e la consente sempre dall'indirizzo da cui stai lanciando lo script, così non resti chiuso fuori.

## Subito dopo

::: warning
**Salva una copia di `APP_SECRET_KEY`** in un password manager: `sudo grep APP_SECRET_KEY /etc/spuntino/app.env`. Cifra la verifica in due passaggi, le password dei NAS e del server SMTP, le configurazioni del cloud e **tutti i backup**: senza, un backup non si può aprire, nemmeno su un server nuovo.
:::

Poi:

1. Apri `https://il-tuo-dominio`, accedi con l'amministratore e la password temporanea: ti verrà chiesto di cambiarla, di aggiungere la tua email e di attivare la verifica in due passaggi.
2. In **Impostazioni → Amministrazione → Backup** controlla l'orario dei backup e aggiungi un [NAS](/admin/nas) o un [cloud](/admin/cloud) per la seconda copia.
3. Se vuoi conferme degli indirizzi e **Password dimenticata?**, configura l'SMTP in **Impostazioni → Amministrazione → Email** (vedi [Email](/admin/email)).
