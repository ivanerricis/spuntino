# Installazione e aggiornamento

Questa guida porta Spuntino su un server tuo: installazione, HTTPS, aggiornamenti, rollback e cambio di dominio.
Tutto avviene con tre script inclusi in ogni release: `install.sh`, `update.sh` e `rollback.sh`.

## 1. Cosa serve

- **Una macchina Debian 13** (anche Ubuntu 24.04 va bene), x86_64, con systemd. Su Proxmox consiglio una VM, non un container LXC.
  - 1-2 vCPU, 1-2 GB di RAM, 10-20 GB di disco (più lo spazio per foto e backup).
- **Un nome di dominio** (es. `spuntino.esempio.it`), anche per l'uso solo in casa: la PWA e i cookie sicuri richiedono HTTPS.
- **Accesso SSH** alla macchina con un utente che può usare `sudo`.

Lo script installa da solo il resto: PostgreSQL 17, Caddy, gli strumenti dei backup (`pg_dump`, `age`, `tar`, `smbclient`, `rclone`). Node.js è incluso nella release: non va installato.

## 2. Come raggiungere l'app

Scegli prima come l'app sarà raggiungibile: `install.sh` te lo chiede, oppure lo dici con un'opzione.

| Modo | Quando sceglierlo | Opzioni di `install.sh` |
|---|---|---|
| **Caddy con porte aperte** (consigliato) | Hai un IP pubblico e puoi aprire le porte 80 e 443 sul router | nessuna (predefinito) |
| **Cloudflare Tunnel** | Il dominio è su Cloudflare, oppure il provider usa CGNAT e le porte in ingresso non funzionano | `--cloudflare-tunnel` (tunnel e DNS creati dallo script) |
| **Solo rete locale** | Nessun accesso da fuori (o solo tramite VPN, es. WireGuard o Tailscale) | vedi § 2.3 |
| **Nginx** | Hai già Nginx sul server | `--proxy none` |

Nessuna riga di codice dipende da Cloudflare o da Caddy: cambia solo `TRUST_PROXY` in `app.env`.

### 2.1 Caddy con porte aperte

1. **DNS:** crea un record `A` (e `AAAA` se hai IPv6) del dominio verso l'IP pubblico di casa. Con un IP che cambia serve un DDNS.
2. **Router:** inoltra le porte 80 e 443 (TCP) verso l'IP della VM.
3. Installa (§ 3). Caddy ottiene e rinnova da solo il certificato Let's Encrypt e reindirizza da HTTP a HTTPS.

La porta 80 resta aperta: serve per il certificato e per il redirect.

### 2.2 Cloudflare Tunnel

Nessuna porta aperta sul router: il traffico arriva tramite il tunnel, che parte dalla VM. Cloudflare gestisce anche il certificato.

**Serve solo:** il dominio aggiunto al tuo account Cloudflare (con i nameserver di Cloudflare). Il record DNS **non** va creato: lo crea lo script.

1. Lancia `install.sh` (§ 3) e alla domanda "Come si raggiunge Spuntino da fuori?" scegli **1) Cloudflare Tunnel**. Senza domande: `--cloudflare-tunnel`.
2. Lo script installa `cloudflared` e mostra un link: aprilo nel browser del PC, accedi a Cloudflare e scegli il dominio. Lo script va avanti da solo.
3. Crea il tunnel `spuntino-<dominio>`, il record DNS del dominio verso il tunnel e il servizio `cloudflared`, poi controlla che `https://il-tuo-dominio` risponda.

Cosa resta sul server: `/etc/cloudflared/config.yml` e le credenziali del solo tunnel (`/etc/cloudflared/<ID>.json`, leggibili solo da root). L'autorizzazione dell'account, che permetterebbe di creare tunnel e record su tutto il dominio, viene cancellata subito dopo l'uso.

Se il nome ha già un record A, AAAA o CNAME, lo script si ferma senza toccarlo: cancellalo nel pannello DNS di Cloudflare e rilancia `install.sh` (il tunnel già creato viene riusato).

**Tunnel creato a mano:** installa con `--cloudflare` (l'app ascolta su `127.0.0.1:3000`, senza Caddy) e configura `cloudflared` da te. C'è un esempio commentato in `deploy/examples/cloudflared.yml`.

Facoltativo: Cloudflare Access come livello di accesso in più.

### 2.3 Solo rete locale

Ci sono due modi per avere HTTPS senza esporre l'app:

- **(a) Consigliato:** un dominio reale che punta all'IP **privato** della VM, con certificato Let's Encrypt ottenuto con la **challenge DNS-01**. Il certificato è valido ovunque e non va installato nulla sui telefoni. Serve una build di Caddy con il plugin del tuo provider DNS: esempio in `deploy/examples/Caddyfile`. Installa con `--proxy none`, poi configura Caddy a mano.
- **(b)** `--tls internal`: Caddy usa una sua autorità di certificazione, e il suo certificato radice va installato e reso attendibile su **ogni** dispositivo. Su iPhone e Android è macchinoso.

### 2.4 Nginx

Installa con `--proxy none`, poi segui l'esempio in `deploy/examples/nginx.conf` (certificato con `certbot`).
Due regole importanti, già nell'esempio:
- `Host` e `Origin` devono arrivare all'app **senza modifiche**: l'app confronta `Origin` con `APP_BASE_URL` e rifiuta le richieste che non corrispondono;
- `X-Forwarded-For` va **sostituito** con l'indirizzo del client, non accodato.

## 3. Installazione

Sul server bastano due comandi: `get.sh` scarica l'ultima release, ne verifica il checksum e avvia `install.sh`, che chiede quello che manca.

```sh
wget https://github.com/ivanerricis/spuntino/releases/latest/download/get.sh
sudo bash get.sh
```

Le opzioni di `install.sh` (§ 3.2) si passano a `get.sh`, per esempio con Cloudflare: `sudo bash get.sh --domain spuntino.esempio.it --cloudflare-tunnel`. Con `--version vX.Y.Z` installa una versione precisa. Se manca `curl`, `get.sh` lo installa.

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

### 3.1 Cosa fa

1. Installa i pacchetti di sistema e crea l'utente di sistema `spuntino`, senza shell.
2. Crea il database `spuntino` in PostgreSQL. L'app ci accede dal socket locale con autenticazione *peer*: **nessuna password** del database esiste da nessuna parte.
3. Copia la release in `/opt/spuntino/releases/vX.Y.Z` (di proprietà di root: il servizio non può modificare il proprio codice) e punta lì il collegamento `current`.
4. Scrive `/etc/spuntino/app.env` con una `APP_SECRET_KEY` casuale.
5. Installa e avvia il servizio `spuntino` (systemd, con sandbox), che al primo avvio crea le tabelle, e le unità dell'aggiornamento dal pannello (`spuntino-update.path` e `spuntino-update.service`, vedi § 5.1).
6. Configura Caddy per il tuo dominio.
7. Se lo accetti: firewall `ufw` (in ingresso solo SSH dalla tua rete e 80/443 per Caddy), orologio sincronizzato (**indispensabile per la verifica in due passaggi**) e aggiornamenti di sicurezza automatici di Debian.
8. Crea il primo amministratore e ne mostra **una sola volta** la password temporanea.
9. Esegue `spuntino doctor`, che controlla database, strumenti dei backup, cartelle e orologio.

### 3.2 Opzioni

| Opzione | Significato |
|---|---|
| `--domain NOME` | Nome di dominio dell'app (obbligatorio, chiesto se manca) |
| `--admin NOME` | Nome del primo amministratore (predefinito `admin`) |
| `--proxy caddy\|none` | `none` per Nginx o un Caddy configurato a mano |
| `--tls internal` | Certificato della CA interna di Caddy invece di Let's Encrypt (solo LAN, § 2.3 b) |
| `--cloudflare-tunnel` | Crea e avvia il Cloudflare Tunnel, con il record DNS (§ 2.2) |
| `--cloudflare` | L'app è dietro un Cloudflare Tunnel che configuri tu: `TRUST_PROXY=cloudflare`, senza Caddy |
| `--firewall` / `--no-firewall` | Configura o salta `ufw` (predefinito: lo chiede) |
| `--ssh-from RETI` | Reti da cui consentire SSH, separate da virgole (predefinito: la rete da cui sei collegato) |
| `--no-system-tweaks` | Non tocca orologio e aggiornamenti automatici |
| `--release FILE\|vX.Y.Z` | Un altro archivio o un'altra versione (predefinito: la release in cui si trova lo script) |
| `--yes` | Non chiede nulla: usa le opzioni date e i valori predefiniti |

Il firewall consente sempre SSH dall'indirizzo da cui stai lanciando lo script, così non resti chiuso fuori.

### 3.3 Subito dopo

1. **Salva una copia di `APP_SECRET_KEY`** in un password manager: `sudo grep APP_SECRET_KEY /etc/spuntino/app.env`. Cifra la verifica in due passaggi, le password dei NAS e del server SMTP, le configurazioni del cloud e **tutti i backup**: senza, un backup non si può aprire, nemmeno su un server nuovo.
2. Apri `https://il-tuo-dominio`, accedi con l'amministratore e la password temporanea: ti verrà chiesto di cambiarla, di aggiungere la tua email e di attivare la verifica in due passaggi.
3. In **Impostazioni → Amministrazione → Backup** controlla l'orario dei backup e aggiungi un NAS o un cloud ([admin.md](admin.md#copie-sul-cloud)) per la seconda copia.
4. Se vuoi conferme degli indirizzi e **Password dimenticata?**, configura l'SMTP in **Impostazioni → Amministrazione → Email** ([admin.md](admin.md#8-email-smtp)).

## 4. File e percorsi

| Percorso | Contenuto |
|---|---|
| `/opt/spuntino/releases/vX.Y.Z` | Le release installate (le ultime tre) |
| `/opt/spuntino/current` | Collegamento alla release attiva |
| `/opt/spuntino/update-history.tsv` | Storico di aggiornamenti e rollback, con il backup fatto prima di ognuno |
| `/etc/spuntino/app.env` | Configurazione (root:spuntino, 0640). Tutte le variabili sono descritte in `.env.example` |
| `/var/lib/spuntino/uploads` | Foto dei luoghi e immagini del profilo |
| `/var/backups/spuntino` | Backup locali cifrati |
| `/var/lib/spuntino/update` | Dove l'app lascia la richiesta di aggiornamento (del servizio, 0750) |
| `/var/lib/spuntino-update` | Esito e log dell'ultimo aggiornamento dal pannello (root:spuntino, 0750) |
| `/etc/spuntino/no-panel-update` | Se esiste, l'aggiornamento dal pannello resta spento (§ 5.1) |
| `/usr/local/bin/spuntino` | La CLI: gira sempre come utente `spuntino`, con la stessa configurazione del servizio |

Comandi utili:

```sh
sudo systemctl status spuntino          # stato del servizio
sudo journalctl -u spuntino -f          # log (senza password, codici o token)
sudo spuntino doctor                    # controlli dell'installazione
sudo spuntino backup run                # backup immediato
sudo spuntino backup list               # elenco dei backup
sudo spuntino admin reset-password NOME # nuova password temporanea per un utente
```

Dopo una modifica di `app.env`: `sudo systemctl restart spuntino`.

## 5. Aggiornare

Quando esce una versione nuova, gli amministratori vedono **"È disponibile la versione X.Y.Z"** nel Riepilogo dell'amministrazione, con il link alle novità. Il server controlla una volta al giorno le release su GitHub, senza inviare nulla che riguardi l'installazione. Si disattiva con `UPDATE_CHECK_REPO=off` in `app.env`.

Si aggiorna in due modi:
- **dal pannello**: Impostazioni → Amministrazione → Aggiornamenti, con **Aggiorna ora** o con l'aggiornamento programmato (vedi [admin.md](admin.md#13-aggiornamenti));
- **dal terminale**, con lo script.

In entrambi i casi gira lo stesso `update.sh`. Il pannello installa sempre l'ultima versione pubblicata; una versione precisa si sceglie solo dal terminale:

```sh
sudo /opt/spuntino/current/deploy/update.sh            # ultima versione
sudo /opt/spuntino/current/deploy/update.sh v1.2.0     # una versione precisa
```

Cosa succede:
1. scarica l'archivio e `SHA256SUMS` e verifica il checksum (se non torna, si ferma senza toccare nulla);
2. ferma il servizio e fa un **backup `pre_update`** con la versione ancora installata;
3. passa alla nuova versione e la avvia, che applica le migrazioni del database;
4. controlla che risponda su `/readyz`;
5. **se la nuova versione non parte, torna da sola alla precedente**. Se nel frattempo aveva modificato il database, ripristina il backup del punto 2.

Le note di ogni release dicono se le migrazioni sono compatibili con la versione precedente.

### 5.1 Come funziona l'aggiornamento dal pannello
L'app gira come utente `spuntino` e non può diventare root. Il pulsante crea solo un file vuoto, `/var/lib/spuntino/update/request`. Un'unità di systemd, `spuntino-update.path`, lo vede e avvia `spuntino-update.service`, che gira come root e lancia `deploy/update-runner.sh`:
1. cancella la richiesta e ne ignora il contenuto;
2. lancia `update.sh` senza argomenti, cioè l'ultima release pubblicata;
3. scrive l'esito e le ultime righe dell'output in `/var/lib/spuntino-update/` (di root, leggibile dal gruppo `spuntino`), dove la pagina li legge.

Le unità le installano `install.sh` e `update.sh`. Chi aggiorna dalla 1.1 o da prima lo fa con il vecchio `update.sh`, che non le conosce: dopo l'aggiornamento lancia di nuovo `sudo /opt/spuntino/current/deploy/update.sh`. Trova la versione già installata e aggiunge il servizio.

Per spegnere l'aggiornamento dal pannello, anche per gli aggiornamenti successivi (attenzione: `update.sh` installa anche l'eventuale versione nuova):

```sh
sudo touch /etc/spuntino/no-panel-update
sudo /opt/spuntino/current/deploy/update.sh
```

La pagina Aggiornamenti torna a mostrare il comando da terminale. Per riaccenderlo cancella il file e lancia di nuovo `update.sh`.

## 6. Rollback

Per tornare alla versione precedente (deve essere ancora in `/opt/spuntino/releases`):

```sh
sudo /opt/spuntino/current/deploy/rollback.sh            # la versione da cui si era aggiornato
sudo /opt/spuntino/current/deploy/rollback.sh v1.1.0     # una versione precisa
```

Se la versione attuale aveva aggiunto migrazioni, il database torna allo stato del backup `pre_update` fatto prima di quell'aggiornamento. **Quello che è stato salvato dopo l'aggiornamento va perso**, e lo script chiede conferma.

Se manca il backup, lo script si ferma. In quel caso scegli tu un backup da `sudo spuntino backup list` e ripristinalo con `sudo spuntino backup restore /var/backups/spuntino/FILE` dopo il rollback, oppure dall'app in **Amministrazione → Backup**.

## 7. Cambiare dominio

Il dominio si cambia **solo dalla configurazione**. Una schermata dell'app che cambia il dominio rischierebbe di chiudere fuori tutti in caso di errore, e il dominio dipende comunque da DNS e proxy.

1. **DNS:** crea il record del nuovo dominio: `A`/`AAAA`. Con il tunnel creato dallo script: `sudo cloudflared tunnel login`, poi `sudo cloudflared tunnel route dns <ID> nuovo-dominio` (l'ID è in `/etc/cloudflared/config.yml`), cambia `hostname` nello stesso file, `sudo systemctl restart cloudflared` e infine `sudo rm /root/.cloudflared/cert.pem`.
2. **Proxy:** in `/etc/caddy/Caddyfile` sostituisci il nome (`sudo systemctl reload caddy`), oppure cambia `server_name` e certificato in Nginx. Con Cloudflare il certificato è automatico.
3. **App:** cambia `APP_BASE_URL` in `/etc/spuntino/app.env` e riavvia (`sudo systemctl restart spuntino`). Origini consentite, link assoluti e intestazioni derivano tutti da qui.
4. Facoltativo: un redirect 301 dal vecchio dominio al nuovo per un periodo di transizione.

Effetti sugli utenti:
- **tutti devono rifare il login**: i cookie sono legati al dominio;
- **l'app installata sul telefono va reinstallata** dal nuovo dominio, e quella vecchia rimossa;
- la **verifica in due passaggi continua a funzionare**: nell'app authenticator cambia solo l'etichetta.

Verifica finale: login, verifica in due passaggi, installazione e aggiornamento dell'app sul telefono, `https://nuovo-dominio/readyz`.

## 8. Sicurezza della macchina

Lo script copre firewall, orologio e aggiornamenti di sicurezza. Restano da fare a mano un paio di cose, che lo script non tocca perché un errore potrebbe chiuderti fuori dal server.

**SSH solo con chiave e senza root.** Prima di tutto verifica di riuscire a entrare con la tua chiave (`ssh-copy-id utente@server` dal tuo computer, poi un nuovo login). Poi crea `/etc/ssh/sshd_config.d/10-spuntino.conf`:

```
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
```

Applica con `sudo systemctl reload ssh`, **tenendo aperta la sessione attuale** finché un nuovo login con la chiave non funziona.

**Facoltativo:** `fail2ban` sull'SSH (`sudo apt install fail2ban`), utile se SSH è raggiungibile da fuori casa.

Il servizio gira con una sandbox systemd: utente senza privilegi, file di sistema in sola lettura, scrittura solo nelle cartelle dei dati, nessuna capability. Verifica con `systemd-analyze security spuntino`.

## 9. Problemi comuni

| Problema | Cosa controllare |
|---|---|
| Il certificato non arriva | Il DNS punta all'IP giusto? Le porte 80 e 443 arrivano alla VM? `sudo journalctl -u caddy` |
| Da fuori casa non si raggiunge | Il provider potrebbe usare CGNAT: in quel caso serve il Cloudflare Tunnel o una VPN |
| "Richiesta non valida" al login | `APP_BASE_URL` deve essere esattamente l'indirizzo che apri nel browser, e il proxy non deve cambiare `Origin` |
| I codici della verifica in due passaggi vengono rifiutati | Orologio non sincronizzato: `timedatectl`, poi `sudo spuntino doctor` |
| Il servizio non parte | `sudo journalctl -u spuntino -n 50` e `sudo spuntino doctor` |
| Backup sul NAS non riusciti | **Amministrazione → Backup → Prova la connessione**: il messaggio dice se è un problema di rete, di credenziali o di cartella |
| Copie sul cloud non riuscite | La stessa prova, poi la tabella in [admin.md](admin.md#copie-sul-cloud). Se manca il programma: `sudo apt install rclone` |
