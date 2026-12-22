---
title: Sicurezza del server
description: "SSH solo con chiave, fail2ban e sandbox del servizio: cosa completare a mano sul server."
---

# Sicurezza del server

Lo script di installazione copre firewall, orologio e aggiornamenti di sicurezza. Restano da fare a mano un paio di cose, che lo script non tocca perché un errore potrebbe chiuderti fuori dal server. Per chi gestisce il server.

## SSH solo con chiave e senza root

Prima di tutto verifica di riuscire a entrare con la tua chiave (`ssh-copy-id utente@server` dal tuo computer, poi un nuovo login). Poi crea `/etc/ssh/sshd_config.d/10-spuntino.conf`:

```ini
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
```

::: warning
Applica con `sudo systemctl reload ssh`, **tenendo aperta la sessione attuale** finché un nuovo login con la chiave non funziona.
:::

## fail2ban

**Facoltativo:** `fail2ban` sull'SSH (`sudo apt install fail2ban`), utile se SSH è raggiungibile da fuori casa.

## Sandbox del servizio

Il servizio gira con una sandbox systemd: utente senza privilegi, file di sistema in sola lettura, scrittura solo nelle cartelle dei dati, nessuna capability. Verifica con `systemd-analyze security spuntino`.
