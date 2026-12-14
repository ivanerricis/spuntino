<p align="center"><img src="public/brand/spuntino-horizontal.svg" alt="Spuntino" width="320"></p>

# Spuntino

**I tuoi posti, assaggiati e da assaggiare.** Spuntino è una PWA self-hosted per salvare luoghi di interesse, a partire da dove mangiare. Ogni luogo ha una categoria, un voto da 1 a 5, una recensione e uno stato: "da visitare" o "visitato". È installabile su telefono e desktop, gira su un piccolo container Debian (LXC su Proxmox) e funziona con o senza Cloudflare.

> **Stato:** in sviluppo. Completate la Fase 1 (struttura, strumenti e CI) e la Fase 2 (schema del database e migrazioni). Login, luoghi, admin e backup arrivano nelle fasi successive. Il piano completo è in [docs/analisi.md](docs/analisi.md).

## Stack
- **Linguaggio:** TypeScript
- **Interfaccia:** React 19, Vite, Tailwind CSS v4, shadcn/ui (Radix), Sonner, icone Phosphor, i18next (italiano e inglese)
- **Server:** Hono su Node.js 24, Zod, pino
- **Dati:** PostgreSQL con Drizzle ORM (dalla Fase 2)
- **Test:** Vitest, Testing Library, Playwright, axe-core

## Sviluppo in locale
Requisiti: Node.js 24, pnpm, Docker (solo per il database di sviluppo). In alternativa a Docker va bene un PostgreSQL 13 o successivo già installato.

```bash
pnpm install
cp .env.example .env   # poi togli il commento a DATABASE_URL e TEST_DATABASE_URL
pnpm db:up             # PostgreSQL 17 di sviluppo in Docker, porta 5434
pnpm dev               # server su 127.0.0.1:3000 (applica le migrazioni), client Vite su http://localhost:5173
```

| Comando | Cosa fa |
|---|---|
| `pnpm lint` | ESLint e Prettier |
| `pnpm typecheck` | Controllo dei tipi TypeScript |
| `pnpm test` | Test unitari, DOM e di integrazione (Vitest) |
| `pnpm test:coverage` | Test con copertura |
| `pnpm build` | Build del client (`dist/client`) e del server (`dist/server`) |
| `pnpm test:e2e` | Test end-to-end Playwright sulla build. La prima volta: `pnpm exec playwright install chromium` |
| `pnpm db:generate` | Genera una nuova migrazione dopo una modifica a `src/server/db/schema.ts` |
| `pnpm db:migrate` | Applica le migrazioni al database di `DATABASE_URL` |
| `pnpm db:up` / `pnpm db:down` | Avvia o ferma il PostgreSQL di sviluppo (Docker, solo sviluppo) |
| `pnpm check:domain` | Verifica che il codice non contenga domini scritti a mano |

> **Windows:** se la cartella del progetto ha un percorso molto lungo, `esbuild.exe` può non partire (errore `ENOENT`, limite MAX_PATH). Sposta il progetto in un percorso più corto, oppure imposta `ESBUILD_BINARY_PATH` verso una copia di `esbuild.exe` in una cartella breve.

## Configurazione
Tutta la configurazione arriva da variabili d'ambiente, validate all'avvio: con valori mancanti o non sicuri l'app non parte. Il dominio pubblico è **solo** `APP_BASE_URL`, quindi per cambiare dominio non serve toccare il codice. Vedi [.env.example](.env.example).

## Documentazione
- [Analisi e decisioni di progetto](docs/analisi.md)
- [Schema del database](docs/schema-db.md)
- [Design system](docs/brand/design-system.md) · [Guida d'uso del logo](docs/brand/linee-guida-logo.md)
- Guide utente, installazione (Debian/Proxmox, con e senza Cloudflare) e admin: in arrivo nelle fasi 8-9

## Contribuire e sicurezza
Vedi [CONTRIBUTING.md](CONTRIBUTING.md) e [SECURITY.md](SECURITY.md).

## Licenza
[GNU Affero General Public License v3.0](LICENSE). Chi offre Spuntino come servizio in rete deve rendere disponibile il codice sorgente, comprese le modifiche.
