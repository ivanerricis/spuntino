# Changelog

Formato: [Keep a Changelog](https://keepachangelog.com/it/1.1.0/). Versionamento: [SemVer](https://semver.org/lang/it/).

## [Non rilasciato]
### Aggiunto
- **Schema del database** PostgreSQL con Drizzle: 15 tabelle, vincoli `CHECK` sulle regole dei luoghi, indici per utente, ricerca trigram (`pg_trgm`) e cestino dei luoghi di 30 giorni. Dettagli in `docs/schema-db.md`.
- **Migrazioni:** si applicano in avanti all'avvio dell'app o con `spuntino db migrate`. Un lock impedisce due migrazioni in parallelo.
- **Dati iniziali:** categoria "Cibo" con 15 sottocategorie.
- **Avvio e controlli:** `/readyz` controlla il database. In produzione `DATABASE_URL` è obbligatoria.
- **Sviluppo e test:** PostgreSQL di sviluppo in Docker (`pnpm db:up`) e test di integrazione su un PostgreSQL reale, sia in locale sia in CI.

### Note di migrazione
- Serve PostgreSQL 13 o successivo (consigliato 17). La migrazione `0000` crea l'estensione `pg_trgm`, inclusa nei pacchetti PostgreSQL di Debian.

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
