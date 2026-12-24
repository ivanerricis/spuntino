---
title: Raggiungere l'app
description: "Caddy, Cloudflare Tunnel, sola rete locale o Nginx: scegli come raggiungere Spuntino."
---

# Raggiungere l'app

Qui scegli come l'app sarà raggiungibile, prima di installarla. `install.sh` te lo chiede, oppure lo dici con un'opzione. Per chi gestisce il server.

| Modo | Quando sceglierlo | Opzioni di `install.sh` |
|---|---|---|
| **Caddy con porte aperte** (consigliato) | Hai un IP pubblico e puoi aprire le porte 80 e 443 sul router | nessuna (predefinito) |
| **Cloudflare Tunnel** | Il dominio è su Cloudflare, oppure il provider usa CGNAT e le porte in ingresso non funzionano | `--cloudflare-tunnel` (tunnel e DNS creati dallo script) |
| **Solo rete locale** | Nessun accesso da fuori (o solo tramite VPN, es. WireGuard o Tailscale) | vedi [Solo rete locale](#local-network) |
| **Nginx** | Hai già Nginx sul server | `--proxy none` |

Nessuna riga di codice dipende da Cloudflare o da Caddy: cambia solo `TRUST_PROXY` in `app.env`.

## Caddy con porte aperte {#caddy}

1. **DNS:** crea un record `A` (e `AAAA` se hai IPv6) del dominio verso l'IP pubblico di casa. Con un IP che cambia serve un DDNS.
2. **Router:** inoltra le porte 80 e 443 (TCP) verso l'IP della VM.
3. [Installa](/install/install). Caddy ottiene e rinnova da solo il certificato Let's Encrypt e reindirizza da HTTP a HTTPS.

La porta 80 resta aperta: serve per il certificato e per il redirect.

## Cloudflare Tunnel {#cloudflare-tunnel}

Nessuna porta aperta sul router: il traffico arriva tramite il tunnel, che parte dalla VM. Cloudflare gestisce anche il certificato.

**Serve solo:** il dominio aggiunto al tuo account Cloudflare (con i nameserver di Cloudflare). Il record DNS **non** va creato: lo crea lo script.

1. Lancia [`install.sh`](/install/install) e alla domanda "Come si raggiunge Spuntino da fuori?" scegli **1) Cloudflare Tunnel**. Senza domande: `--cloudflare-tunnel`.
2. Lo script installa `cloudflared` e mostra un link: aprilo nel browser del PC, accedi a Cloudflare e scegli il dominio. Lo script va avanti da solo.
3. Crea il tunnel `spuntino-<dominio>`, il record DNS del dominio verso il tunnel e il servizio `cloudflared`, poi controlla che `https://il-tuo-dominio` risponda.

Cosa resta sul server: `/etc/cloudflared/config.yml` e le credenziali del solo tunnel (`/etc/cloudflared/<ID>.json`, leggibili solo da root). L'autorizzazione dell'account, che permetterebbe di creare tunnel e record su tutto il dominio, viene cancellata subito dopo l'uso.

Se lo script si ferma prima della fine, rilancia `install.sh`: riprende da dove serve, anche quando il tunnel è configurato ma il servizio non parte. Un `config.yml` scritto da te o per un altro dominio non viene toccato.

::: warning
Se il nome ha già un record A, AAAA o CNAME, lo script si ferma senza toccarlo: cancellalo nel pannello DNS di Cloudflare e rilancia `install.sh` (il tunnel già creato viene riusato).
:::

**Tunnel creato a mano:** installa con `--cloudflare` (l'app ascolta su `127.0.0.1:3000`, senza Caddy) e configura `cloudflared` da te. C'è un esempio commentato in [`deploy/examples/cloudflared.yml`](https://github.com/ivanerricis/spuntino/blob/main/deploy/examples/cloudflared.yml).

Facoltativo: Cloudflare Access come livello di accesso in più.

::: warning
Con il tunnel **non mettere Caddy davanti all'app**: Caddy inoltra l'intestazione `CF-Connecting-IP` scritta da chi si collega, che così può falsificare il proprio indirizzo e aggirare i limiti di tentativi. `install.sh` rifiuta `--cloudflare` insieme a `--proxy caddy`, e anche Caddy su un server che ha già `TRUST_PROXY=cloudflare`.

Se il server è già così (`sudo spuntino doctor` segnala **proxy davanti all'app**):

- **Usi il tunnel:** fallo puntare a `http://127.0.0.1:3000` (in `/etc/cloudflared/config.yml`), poi `sudo systemctl restart cloudflared` e `sudo systemctl disable --now caddy`. Se il tunnel lo gestisci dal pannello di Cloudflare, cambia lì l'indirizzo del servizio e poi disattiva Caddy.
- **Non usi il tunnel** (si arriva direttamente a Caddy): scrivi `TRUST_PROXY=loopback` in `/etc/spuntino/app.env`, poi `sudo systemctl restart spuntino`.
:::

## Solo rete locale {#local-network}

Ci sono due modi per avere HTTPS senza esporre l'app:

- **(a) Consigliato:** un dominio reale che punta all'IP **privato** della VM, con certificato Let's Encrypt ottenuto con la **challenge DNS-01**. Il certificato è valido ovunque e non va installato nulla sui telefoni. Serve una build di Caddy con il plugin del tuo provider DNS: esempio in [`deploy/examples/Caddyfile`](https://github.com/ivanerricis/spuntino/blob/main/deploy/examples/Caddyfile). Installa con `--proxy none`, poi configura Caddy a mano.
- **(b)** `--tls internal`: Caddy usa una sua autorità di certificazione, e il suo certificato radice va installato e reso attendibile su **ogni** dispositivo. Su iPhone e Android è macchinoso.

## Nginx {#nginx}

Installa con `--proxy none`, poi segui l'esempio in [`deploy/examples/nginx.conf`](https://github.com/ivanerricis/spuntino/blob/main/deploy/examples/nginx.conf) (certificato con `certbot`).

Due regole importanti, già nell'esempio:

- `Host` e `Origin` devono arrivare all'app **senza modifiche**: l'app confronta `Origin` con `APP_BASE_URL` e rifiuta le richieste che non corrispondono;
- `X-Forwarded-For` va **sostituito** con l'indirizzo del client, non accodato.
