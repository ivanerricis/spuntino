<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/brand/spuntino-horizontal-dark.svg">
    <img src="public/brand/spuntino-horizontal.svg" alt="Spuntino" width="320">
  </picture>
</p>

# Spuntino

[![CI](https://github.com/ivanerricis/spuntino/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/ivanerricis/spuntino/actions/workflows/ci.yml)
[![Copertura dei test](https://codecov.io/gh/ivanerricis/spuntino/graph/badge.svg)](https://codecov.io/gh/ivanerricis/spuntino)
[![Ultima versione](https://img.shields.io/github/v/release/ivanerricis/spuntino?include_prereleases&sort=semver&label=versione)](https://github.com/ivanerricis/spuntino/releases)
[![Licenza AGPL-3.0](https://img.shields.io/github/license/ivanerricis/spuntino?label=licenza)](LICENSE)
[![Node 24+](https://img.shields.io/badge/node-%3E%3D24-5FA04E?logo=nodedotjs&logoColor=white)](https://nodejs.org/)

**I tuoi posti, assaggiati e da assaggiare.** Spuntino è una PWA self-hosted per salvare luoghi di interesse, a partire da dove mangiare. Ogni luogo ha una categoria, un voto da 0,5 a 5 stelle, una recensione e uno stato: "da visitare" o "visitato". È installabile su telefono e desktop, gira su una piccola macchina Debian (ad esempio una VM su Proxmox) e funziona con o senza Cloudflare.

**[Leggi la documentazione](https://ivanerricis.github.io/spuntino/)**: guide per usarlo, amministrarlo e installarlo, in italiano e in inglese.

## Stack
- **Linguaggio:** TypeScript
- **Interfaccia:** React 19, Vite, Tailwind CSS v4, shadcn/ui (Radix), Sonner, icone Phosphor, i18next (italiano e inglese)
- **Server:** Hono su Node.js 24, Zod, pino
- **Dati:** PostgreSQL con Drizzle ORM
- **Test:** Vitest, Testing Library, Playwright, axe-core

## Sviluppo in locale
Requisiti: Node.js 24, pnpm, Docker (solo per il database di sviluppo). In alternativa a Docker va bene un PostgreSQL 13 o successivo già installato.

```bash
pnpm install
cp .env.example .env   # poi compila .env, vedi sotto
pnpm db:up             # PostgreSQL 17 di sviluppo in Docker, porta 5434
pnpm dev               # server su 127.0.0.1:3000 (applica le migrazioni), client Vite su http://localhost:5173
```

In `.env`, prima di `pnpm dev`:

1. togli il commento alla riga `DATABASE_URL` con la porta 5434 e a `TEST_DATABASE_URL`;
2. togli il commento ad `APP_SECRET_KEY` e scrivi dopo l'uguale una chiave tua, generata con `node -p "crypto.randomBytes(32).toString('base64')"`.

Lascia acceso `pnpm dev` e in un altro terminale crea il primo admin:

```bash
pnpm cli admin create <utente>   # stampa una password temporanea, una sola volta
```

Al primo accesso l'admin sceglie la lingua, sostituisce la password temporanea, aggiunge la sua email e attiva la verifica in due passaggi (obbligatoria per gli admin). Se resta chiuso fuori: `pnpm cli admin reset-password <utente>`.

Per provare le email c'è Mailpit in `compose.dev.yaml`: SMTP su `127.0.0.1:1026`, posta ricevuta su http://127.0.0.1:8026.

| Comando | Cosa fa |
|---|---|
| `pnpm lint` | ESLint e Prettier |
| `pnpm typecheck` | Controllo dei tipi TypeScript |
| `pnpm test` | Test unitari, DOM e di integrazione (Vitest). Quelli di integrazione usano `TEST_DATABASE_URL` di `.env`: se manca vengono saltati, con un avviso. I test dei backup usano i programmi veri (`pg_dump` 17, `psql`, `age`, `tar`): senza il client PostgreSQL 17 imposta `PG_TOOLS_DOCKER=spuntino-postgres-1` per usare quello del container; se mancano vengono saltati (in CI sono obbligatori) |
| `pnpm test:coverage` | Test con copertura |
| `pnpm build` | Build del client (`dist/client`) e del server (`dist/server`) |
| `pnpm test:e2e` | Test end-to-end Playwright sulla build, con un database proprio (`<nome>_e2e`, ricavato da `TEST_DATABASE_URL`, che quindi è obbligatoria) e un server sulla porta 4174. La prima volta: `pnpm exec playwright install chromium` |
| `pnpm db:generate` | Genera una nuova migrazione dopo una modifica a `src/server/db/schema.ts` |
| `pnpm db:migrate` | Applica le migrazioni al database di `DATABASE_URL` |
| `pnpm db:up` / `pnpm db:down` | Avvia o ferma il PostgreSQL di sviluppo (Docker, solo sviluppo) |
| `pnpm dev:seed` | Riempie il database di sviluppo (solo locale) con utenti e luoghi finti. Le password degli utenti finti non si vedono: per entrare come uno di loro, reimpostala da Amministrazione → Utenti. Si può rilanciare: aggiunge solo ciò che manca |
| `pnpm nas:up` / `pnpm nas:down` | Avvia o ferma il NAS di prova (Samba in Docker) per le copie dei backup. Con `SMB_TOOLS_DOCKER=spuntino-samba-1` anche i test SMB usano smbclient del container; senza vengono saltati (in CI sono obbligatori) |
| `pnpm docs:dev` / `pnpm docs:build` | Sito della documentazione in locale, o la sua build (fallisce se un link interno è rotto) |
| `pnpm docs:screenshots` | Rifà gli screenshot del sito dalla build dell'app, su un database temporaneo con dati inventati. Serve `TEST_DATABASE_URL` |
| `pnpm check:domain` | Verifica che il codice non contenga domini scritti a mano |
| `pnpm check:unused` | Cerca file, funzioni e dipendenze non più usati (knip) |
| `pnpm cli sessions purge` | Rimuove subito sessioni scadute, blocchi vecchi e audit oltre 90 giorni (il server lo fa da solo ogni 6 ore) |

> **Windows:** se la cartella del progetto ha un percorso molto lungo, `esbuild.exe` può non partire (errore `ENOENT`, limite MAX_PATH). Sposta il progetto in un percorso più corto, oppure imposta `ESBUILD_BINARY_PATH` verso una copia di `esbuild.exe` in una cartella breve.

## Installazione su un server
Ogni [release](https://github.com/ivanerricis/spuntino/releases) contiene tutto, Node.js compreso, e lo script `deploy/install.sh` prepara una macchina Debian 13 con PostgreSQL, servizio systemd, HTTPS con Caddy e primo amministratore. Aggiornamenti e rollback si fanno con `deploy/update.sh` e `deploy/rollback.sh`; gli amministratori vedono nell'app quando esce una versione nuova. Per installare bastano due comandi sul server (con Cloudflare aggiungi `--cloudflare-tunnel`: tunnel e record DNS li crea lo script):

```sh
wget https://github.com/ivanerricis/spuntino/releases/latest/download/get.sh
sudo bash get.sh
```

Guida completa: [Installare Spuntino](https://ivanerricis.github.io/spuntino/install/).

## Configurazione
Tutta la configurazione arriva da variabili d'ambiente, validate all'avvio: con valori mancanti o non sicuri l'app non parte. Il dominio pubblico è **solo** `APP_BASE_URL`, quindi per cambiare dominio non serve toccare il codice. Con un database serve anche `APP_SECRET_KEY` (32 byte casuali in base64, cifra i segreti della verifica in due passaggi). Vedi [.env.example](.env.example).

## Documentazione
Sul [sito della documentazione](https://ivanerricis.github.io/spuntino/), in italiano e in inglese:
- [Usare Spuntino](https://ivanerricis.github.io/spuntino/guide/first-access)
- [Amministrare](https://ivanerricis.github.io/spuntino/admin/)
- [Installare, aggiornare, cambiare dominio](https://ivanerricis.github.io/spuntino/install/)
- [Sicurezza: contromisure e limiti noti](https://ivanerricis.github.io/spuntino/security/)

Il sito è fatto con VitePress e sta in [`site/`](site): `pnpm docs:dev` lo apre in locale. Si pubblica a ogni release, oppure a mano con il workflow **Documentation**.

Solo nel repository:
- [Analisi e decisioni di progetto](docs/analisi.md)
- [Architettura](docs/architettura.md) · [API](docs/api.md) · [Schema del database](docs/schema-db.md)
- [Design system](docs/brand/design-system.md) · [Guida d'uso del logo](docs/brand/linee-guida-logo.md)

## Contribuire e sicurezza
Vedi [CONTRIBUTING.md](CONTRIBUTING.md) e [SECURITY.md](SECURITY.md).

## Dati di terzi
Mappe e ricerca usano dati di OpenStreetMap (© OpenStreetMap contributors, ODbL). I locali in più, se l'amministratore li abilita, vengono dal dataset dei luoghi di Overture Maps Foundation (CDLA-Permissive-2.0, con parti Apache-2.0 e CC0). Attribuzione: "© OpenStreetMap contributors, Overture Maps Foundation".

## Licenza
[GNU Affero General Public License v3.0](LICENSE). Chi offre Spuntino come servizio in rete deve rendere disponibile il codice sorgente, comprese le modifiche.
