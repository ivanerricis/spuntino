---
title: Problemi comuni
description: "Certificato, accesso da fuori, login, codici 2FA, servizio e backup: cosa controllare."
---

# Problemi comuni

I problemi più frequenti di un'installazione e cosa controllare. Per chi gestisce il server.

| Problema | Cosa controllare |
|---|---|
| Il certificato non arriva | Il DNS punta all'IP giusto? Le porte 80 e 443 arrivano alla VM? `sudo journalctl -u caddy` |
| Da fuori casa non si raggiunge | Il provider potrebbe usare CGNAT: in quel caso serve il [Cloudflare Tunnel](/install/reach#cloudflare-tunnel) o una VPN |
| "Richiesta non valida" al login | `APP_BASE_URL` deve essere esattamente l'indirizzo che apri nel browser, e il proxy non deve cambiare `Origin` |
| I codici della verifica in due passaggi vengono rifiutati | Orologio non sincronizzato: `timedatectl`, poi `sudo spuntino doctor` |
| Il servizio non parte | `sudo journalctl -u spuntino -n 50` e `sudo spuntino doctor`. Con una configurazione sbagliata resta fermo: correggi `app.env`, poi `sudo systemctl restart spuntino` |
| Backup sul NAS non riusciti | **Amministrazione → Backup → Prova la connessione**: il messaggio dice se è un problema di rete, di credenziali o di cartella |
| Copie sul cloud non riuscite | La stessa prova, poi la tabella in [Copie sul cloud](/admin/cloud). Se manca il programma: `sudo apt install rclone` |
