---
title: Contromisure
description: Cosa protegge Spuntino, da chi, e quali contromisure usa per account, sessioni, dati, backup e server.
---

# Contromisure

Come Spuntino protegge account, dati e backup: per chi usa o amministra un'istanza e vuole sapere come è protetta. I punti che restano scoperti sono tra i [limiti noti](/security/limits).

Per segnalare una vulnerabilità vedi [Segnalare una vulnerabilità](/security/report). Per mettere in sicurezza il server vedi [Sicurezza del server](/install/server-security).

## Cosa proteggiamo, e da chi

**Da proteggere:**

- password, segreti della 2FA e codici di recupero;
- sessioni;
- luoghi, recensioni, foto e profili degli utenti;
- i backup, che contengono tutto;
- le password dei NAS e del server SMTP, e le chiavi di accesso al cloud;
- gli indirizzi email e i link mandati per email;
- `APP_SECRET_KEY`, la chiave da cui derivano le altre cifrature;
- il ruolo di amministratore.

**Da chi:**

- bot su Internet: password provate in massa, scanner;
- un utente autenticato che prova a leggere i dati altrui o a diventare admin;
- un amministratore compromesso;
- chi ottiene accesso al server, al NAS, all'account cloud o a un backup.

## Accesso

| Rischio | Cosa fa Spuntino |
|---|---|
| Password indovinate o provate in massa | Password di almeno 12 caratteri (fino a 128, nessun troncamento, Unicode normalizzato NFKC); rifiutate se contengono il nome utente o se sono comuni. Controllo facoltativo su Have I Been Pwned con k-anonimato: escono dal server solo 5 caratteri dell'hash SHA-1 (`HIBP_ENABLED`, attivo per default) |
| Hash delle password rubati | Argon2id (19 MiB, 2 passaggi, parallelismo 1), ricalcolato al login se i parametri cambiano. Nessuno, admin compreso, può leggere le password |
| Brute force | 5 tentativi falliti in 10 minuti bloccano per 10 minuti, per utente e per rete; risposta 429 con `Retry-After`. Messaggi d'errore generici, anche se l'utente non esiste |
| Furto della password | Verifica in due passaggi TOTP (RFC 6238: 6 cifre, 30 secondi, tolleranza di ±1 passo), con anti-replay e al massimo 5 codici per tentativo di accesso. Obbligatoria per gli admin, anche dopo che un altro admin l'ha reimpostata (gli utenti invece ricevono solo il promemoria). 10 codici di recupero monouso, salvati come hash Argon2id |
| Account senza 2FA | Promemoria periodico agli utenti; il Riepilogo admin mostra quanti sono |

## Email e reset della password

| Rischio | Cosa fa Spuntino |
|---|---|
| Scoprire se un account esiste | "Password dimenticata?" risponde sempre allo stesso modo |
| Link indovinato o riusato | Token casuale e monouso. Il link per la password vale 30 minuti, quello di conferma 24 ore. Una nuova richiesta di reset annulla il link precedente |
| Database letto | Dei token si salva solo l'hash |
| Token nei log del server | Il link porta il token nel frammento dell'indirizzo (`#token=…`), che il browser non invia al server con la richiesta della pagina |
| Raffiche di richieste | Le richieste hanno un limite di frequenza |
| Sessione rubata prima del reset | Impostata la nuova password, tutte le sessioni vengono chiuse |
| Casella email violata | La 2FA resta: all'accesso serve ancora il codice |
| Indirizzo sbagliato o di altri | Con l'SMTP attivo un indirizzo aggiunto o cambiato dall'utente vale solo dopo il link di conferma. Cambiarlo richiede password e, con la 2FA, il codice. L'indirizzo scritto dall'amministratore quando crea l'account fa eccezione: vale subito per l'accesso, senza conferma, ma non riceve link per reimpostare la password finché non è confermato |
| Accesso di un estraneo che cambia password, email o 2FA | Con l'SMTP attivo il proprietario riceve un avviso al suo indirizzo confermato (al cambio di email anche a quello vecchio). Le password temporanee scadono dopo 7 giorni |
| Cambio di indirizzo chiesto da chi conosceva la vecchia password | Cambiando o reimpostando la password, l'indirizzo in attesa di conferma viene scartato e il suo link non vale più |

::: warning
**La casella email conta.** Per gli account con la 2FA (obbligatoria per gli admin) l'email da sola non basta per entrare. Per gli account **senza 2FA**, invece, chi controlla la casella può reimpostare la password ed entrare. Attiva la 2FA e proteggi la casella.
:::

## Sessioni e richieste

| Rischio | Cosa fa Spuntino |
|---|---|
| Furto della sessione | Token casuale da 256 bit, salvato sul server solo come hash. Cookie `__Host-` con `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`. Token nuovo a ogni login, dopo la 2FA, dopo la riconferma e dopo il cambio password |
| Sessioni dimenticate | Scadenza dopo 14 giorni di inattività e al massimo dopo 30. Elenco dei dispositivi con chiusura singola o di tutti gli altri. Cambio password, reset, disattivazione e cambio di ruolo scollegano tutto; l'attivazione della 2FA chiude le altre sessioni |
| Azioni delicate con una sessione rubata | Riconferma con password e codice (o codice di recupero monouso), valida 10 minuti, per le azioni sensibili (compresi l'attivazione della 2FA e il cambio dell'email) e per le modifiche degli admin, tranne quelle alle categorie comuni |
| CSRF | Ogni richiesta che modifica dati deve arrivare con un `Origin` uguale ad `APP_BASE_URL`; API solo JSON |
| XSS | React fa l'escaping; nessun HTML inserito a mano; testi solo semplici. CSP `default-src 'self'` senza script inline, `frame-ancestors 'none'` |
| Header di sicurezza | HSTS, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`; le risposte dell'API non vanno in cache, tranne le foto, che il browser conserva per non riscaricarle |
| Foto rimaste nel browser dopo l'uscita | All'uscita, all'eliminazione dell'account e quando il server rifiuta una sessione chiusa o scaduta, chiede al browser di svuotare la cache. Funziona solo su HTTPS (o `localhost`) e nei browser che lo supportano; una sessione lasciata scadere senza riaprire l'app non la svuota. Su un dispositivo condiviso cancella anche la cache dal browser |
| Richieste enormi | Limite alla dimensione delle richieste e delle foto (10 MB) |
| IP falsificato per aggirare i limiti | `TRUST_PROXY` esplicito: `none`, `loopback` (Caddy o Nginx sulla stessa macchina) o `cloudflare` (solo da cloudflared in locale). Dietro un proxy conta solo l'ultimo indirizzo aggiunto dal proxy |

## Dati

| Rischio | Cosa fa Spuntino |
|---|---|
| Leggere o modificare i dati altrui | Autorizzazione sul server, negata per default; ogni query filtrata per proprietario; test d'accesso per ogni rotta e ruolo |
| SQL injection | Solo query parametrizzate (Drizzle); l'SQL grezzo è limitato e revisionato |
| Admin curioso | Gli admin vedono i luoghi degli utenti solo in sola lettura, e ogni consultazione resta nel registro attività. Nessuna impersonazione |
| Posizione nelle foto | Dati EXIF e GPS tolti a ogni foto caricata |
| Segreti salvati nel database | Segreti 2FA, password dei NAS, password SMTP e configurazioni del cloud cifrati con AES-256-GCM, chiave derivata da `APP_SECRET_KEY`. Password e configurazioni non tornano mai al browser |
| Segreti nei log | Password, codici, cookie, token e credenziali SMB vengono oscurati; un test lo verifica. Anche le configurazioni del cloud vengono oscurate |
| Tracciabilità | Registro di accessi e operazioni sensibili per 90 giorni, con la rete (`/24` per IPv4, `/48` per IPv6) invece dell'IP esatto |
| Diritto all'oblio | Esportazione dei propri dati in JSON, o in ZIP con foto e scontrini; eliminazione dell'account con 30 giorni per ripensarci, poi cancellazione di tutto |
| Foto rimaste sul disco senza più un luogo o un utente | La manutenzione (ogni 6 ore) le sposta in `uploads-orphans`, fuori dai backup, e le cancella dopo 7 giorni, con una riga nei log. Se non riconosce nessuna foto, o gli sconosciuti sono troppi, non tocca nulla e lo scrive nei log |

## Backup

- Ogni backup è un archivio cifrato con [age](https://age-encryption.org), con una chiave derivata da `APP_SECRET_KEY`, in una cartella leggibile solo dal servizio.
- Prima di salvare un backup Spuntino lo rilegge e lo verifica; sui NAS scrive, rilegge e confronta ogni copia.
- Un ripristino controlla checksum e contenuto dell'archivio, rifiuta backup di versioni più recenti, avviene in una sola transazione (se fallisce non cambia nulla), crea prima un backup di sicurezza e alla fine scollega tutti.
- Le password dei NAS non passano mai sulla riga di comando di `smbclient`, e i comandi inviati al NAS accettano solo nomi di file controllati.

### Copie sul cloud

Le copie sul cloud usano rclone.

- Gli archivi escono dal server già cifrati con age: il fornitore non può leggerli.
- La configurazione di rclone è cifrata nel database come la password del NAS. L'API non la restituisce mai e non finisce nei log. rclone la riceve in un file temporaneo leggibile solo dal servizio.
- Sono accettati solo i tipi `drive`, `onedrive`, `dropbox` e `s3`. Sono rifiutati `local`, `alias`, `sftp`, `crypt` e gli altri, che potrebbero raggiungere il disco del server o altri host.
- Si accetta una sola sezione, e Spuntino ne riscrive il nome.
- rclone gira dentro la stessa sandbox del servizio.

Dai a ogni servizio il minimo indispensabile:

| Servizio | Accesso consigliato |
|---|---|
| Google Drive | Ambito `drive.file`: solo i file creati da rclone e Spuntino |
| Cloudflare R2 | Token **Object Read & Write** limitato a un solo bucket |
| OneDrive, Dropbox | La configurazione standard di rclone dà accesso a tutti i file dell'account: se non vuoi, usa un account dedicato |

## Server e distribuzione

- Il servizio gira con un utente dedicato, in una sandbox systemd: file di sistema in sola lettura, scrittura solo su uploads e backup, nessun privilegio aggiuntivo, chiamate di sistema filtrate.
- Il database è raggiungibile solo dal socket locale, senza password e senza porte aperte.
- Le release hanno checksum SHA-256 e un'attestazione di provenienza di GitHub; `update.sh` verifica il checksum prima di installare. Il Node.js incluso è il binario ufficiale, verificato con le firme del progetto Node.js.
- Aggiornamento dal pannello: l'app non diventa mai root. Crea solo un file vuoto; un servizio di systemd separato lo cancella senza leggerlo e lancia `update.sh` sull'ultima release pubblicata. Un'app compromessa può quindi al massimo far installare l'ultima release ufficiale, non una versione o un archivio scelti da lei. L'esito sta in una cartella di root che il servizio può solo leggere. Si spegne con `/etc/spuntino/no-panel-update`.
- Ogni release elenca i componenti npm che contiene in un file SBOM (formato CycloneDX), da dare a uno strumento che cerca le vulnerabilità note.
- In CI: lint, controllo dei tipi, test, analisi del codice con CodeQL, `pnpm audit`; Dependabot aggiorna le dipendenze.
- Il controllo degli aggiornamenti chiede solo l'ultima release a GitHub, senza dominio, versione o cookie dell'istanza.
