---
title: Cambiare dominio
description: "Cambia il dominio di Spuntino dalla configurazione: DNS, proxy, app ed effetti sugli utenti."
---

# Cambiare dominio

Come spostare Spuntino su un nuovo dominio e cosa cambia per gli utenti. Per chi gestisce il server.

Il dominio si cambia **solo dalla configurazione**. Una schermata dell'app che cambia il dominio rischierebbe di chiudere fuori tutti in caso di errore, e il dominio dipende comunque da DNS e proxy.

## I passaggi

1. **DNS:** crea il record del nuovo dominio: `A`/`AAAA`. Con il tunnel creato dallo script: `sudo cloudflared tunnel login`, poi `sudo cloudflared tunnel route dns <ID> nuovo-dominio` (l'ID è in `/etc/cloudflared/config.yml`), cambia `hostname` nello stesso file, `sudo systemctl restart cloudflared` e infine `sudo rm /root/.cloudflared/cert.pem`.
2. **Proxy:** in `/etc/caddy/Caddyfile` sostituisci il nome (`sudo systemctl reload caddy`), oppure cambia `server_name` e certificato in Nginx. Con Cloudflare il certificato è automatico.
3. **App:** cambia `APP_BASE_URL` in `/etc/spuntino/app.env` e riavvia (`sudo systemctl restart spuntino`). Origini consentite, link assoluti e intestazioni derivano tutti da qui.
4. Facoltativo: un redirect 301 dal vecchio dominio al nuovo per un periodo di transizione.

## Effetti sugli utenti

- **tutti devono rifare il login**: i cookie sono legati al dominio;
- **l'app installata sul telefono va reinstallata** dal nuovo dominio, e quella vecchia rimossa;
- la **verifica in due passaggi continua a funzionare**: nell'app authenticator cambia solo l'etichetta.

## Verifica finale

Login, verifica in due passaggi, installazione e aggiornamento dell'app sul telefono, `https://nuovo-dominio/readyz`.
