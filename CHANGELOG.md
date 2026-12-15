# Changelog

Formato: [Keep a Changelog](https://keepachangelog.com/it/1.1.0/). Versionamento: [SemVer](https://semver.org/lang/it/).

## [Non rilasciato]
### Aggiunto
- **Accesso:** login con nome utente e password (Argon2id), sessioni con cookie `HttpOnly`/`SameSite=Lax` (`__Host-` su https), scadenze diverse per utenti (14 giorni di inattività, 30 al massimo) e admin (30 minuti, 12 ore), protezione CSRF sull'origine.
- **Verifica in due passaggi (TOTP):** obbligatoria per gli admin, facoltativa per gli utenti con un promemoria ogni 7 giorni. QR, chiave da copiare, link diretto all'app sul telefono, 10 codici di recupero mostrati una sola volta. Il codice si invia da solo appena completo. Nell'app authenticator compare il nome "Spuntino" e, su https e nelle app che lo supportano, il logo.
- **Primo accesso guidato:** lingua (salvata sull'account), sostituzione della password temporanea, verifica in due passaggi.
- **Regole della password:** almeno 12 caratteri, niente nome utente, diversa dalla precedente, non facile da indovinare (zxcvbn) e non trapelata (Have I Been Pwned, k-anonymity, disattivabile con `HIBP_ENABLED=false`). I requisiti si spuntano mentre si scrive.
- **Blocco dei tentativi:** dopo 5 errori in 10 minuti (per utente e per rete) l'accesso si blocca per 10 minuti con risposta 429.
- **Sicurezza nelle Impostazioni:** cambio password, attivazione e disattivazione della verifica in due passaggi, nuovi codici di recupero, elenco dei dispositivi collegati con chiusura delle sessioni. Le operazioni delicate chiedono di nuovo password e codice (valido 10 minuti).
- **Ruoli e registro:** permessi per ruolo (utente, admin) e audit log degli eventi di accesso, conservato 90 giorni.
- **Manutenzione automatica:** il server rimuove ogni 6 ore sessioni scadute, blocchi vecchi e audit oltre 90 giorni. A mano: `spuntino sessions purge`.
- **CLI:** `spuntino admin create <utente>` e `spuntino admin reset-password <utente>` generano una password temporanea mostrata una sola volta.
- **Guscio dell'app:** barra in basso sul telefono, barra laterale da 1024px con Profilo e Impostazioni in fondo, pagine Luoghi, Da visitare, Aggiungi, Traguardi, Profilo e Impostazioni.
- **Aspetto:** tema (sistema, chiaro, scuro), 10 colori principali più uno personalizzato corretto automaticamente per restare leggibile, dimensione del testo, densità, alto contrasto, riduzione delle animazioni, font ad alta leggibilità. Tutto si applica prima del primo render, senza spostamenti della pagina.
- **Schema del database** PostgreSQL con Drizzle: 15 tabelle, vincoli `CHECK` sulle regole dei luoghi, indici per utente, ricerca trigram (`pg_trgm`) e cestino dei luoghi di 30 giorni. Dettagli in `docs/schema-db.md`.
- **Migrazioni:** si applicano in avanti all'avvio dell'app o con `spuntino db migrate`. Un lock impedisce due migrazioni in parallelo.
- **Dati iniziali:** categoria "Cibo" con 15 sottocategorie.
- **Avvio e controlli:** `/readyz` controlla il database. In produzione `DATABASE_URL` è obbligatoria.
- **Sviluppo e test:** PostgreSQL di sviluppo in Docker (`pnpm db:up`) e test di integrazione su un PostgreSQL reale, sia in locale sia in CI. Gli e2e usano un database proprio e un utente creato a ogni esecuzione.

### Note di migrazione
- Serve PostgreSQL 13 o successivo (consigliato 17). La migrazione `0000` crea l'estensione `pg_trgm`, inclusa nei pacchetti PostgreSQL di Debian.
- Nuova variabile obbligatoria con un database: `APP_SECRET_KEY` (32 byte casuali in base64, per esempio `openssl rand -base64 32`). Non va mai cambiata senza riconfigurare la verifica in due passaggi: cifra i segreti TOTP salvati.
- Nessuna credenziale predefinita: il primo admin si crea con `spuntino admin create <utente>`.

## [0.1.0] - Fase 1
### Aggiunto
- **Struttura del progetto:** client React + Vite, server Hono, codice condiviso, CLI.
- **Configurazione:** validata con Zod (`APP_BASE_URL`, `HOST`, `PORT`, `TRUST_PROXY`, `LOG_LEVEL`). L'app rifiuta di partire con una configurazione non valida o con http in produzione.
- **Endpoint di base:** `/healthz`, `/readyz` (con controlli registrabili), `/api/version` con header `X-App-Version`, request id su ogni risposta, 404 JSON per le API sconosciute.
- **Header di sicurezza:** CSP con `script-src 'self'`, HSTS solo in produzione, `frame-ancestors 'none'`.
- **Log:** JSON con pino, con redazione di password, codici 2FA, token, cookie e credenziali SMB.
- **Design system:** token OKLCH chiaro/scuro, 10 colori principali, font Fredoka, Nunito e Atkinson Hyperlegible Next ospitati in locale, preferenze applicate prima del primo render.
- **Interfaccia:** componenti shadcn/ui, Sonner con icone Phosphor, italiano e inglese, logo e icone PWA.
- **Strumenti:** ESLint (Lucide bloccato), Prettier, Vitest (unit, DOM, integrazione), Playwright con controlli axe e layout shift, controllo dei domini hardcodati.
- **Repository:** CI GitHub Actions, workflow di release con checksum e attestazione, Dependabot, template per issue e PR, licenza AGPL-3.0.

### Note di migrazione
- Nessuna: prima versione.
