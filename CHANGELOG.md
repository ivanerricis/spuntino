# Changelog

Formato: [Keep a Changelog](https://keepachangelog.com/it/1.1.0/). Versionamento: [SemVer](https://semver.org/lang/it/).

## [Non rilasciato]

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
