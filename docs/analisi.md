# Analisi e progettazione — App "luoghi di interesse"

> Stato: **bozza da confermare**. Nessun codice scritto, nessuna dipendenza installata.
> Data: 14 dicembre 2026. Le decisioni prese con il questionario sono raccolte in fondo (§ 22).
> **Nome scelto: Spuntino.**
> ⚠️ I §§ 1-21 contengono le proposte iniziali (ad esempio SQLite e il catalogo condiviso). **Dove c'è conflitto vale il § 22**: PostgreSQL, liste private, Cloudflare Tunnel come modalità predefinita, e così via.

---

## 1. Riassunto della richiesta

Un'applicazione web self-hosted, mobile-first e installabile come PWA, per raccogliere luoghi di interesse (inizialmente cibo: ristoranti, pub, bar…), con valutazione da 1 a 5, recensione e stato "da visitare"/"visitato", ricerca, filtri e ordinamento.

- **Stack:** TypeScript, React, shadcn/ui, Drizzle ORM. Il database va scelto.
- **Sicurezza:** login con username e password (Argon2id), policy password, TOTP con codici di recupero, rate limiting e blocco temporaneo, sessioni sicure, CSRF, audit log, threat model e checklist OWASP ASVS.
- **Ruoli:** visitatore, utente, admin, più un eventuale moderatore. La matrice RBAC si costruisce **solo dopo** le tue risposte.
- **Backup:** schermata admin con backup manuale, destinazioni locale/SMB/NAS, test di connessione, pianificazione, retention, cronologia e ripristino. Backup automatici con systemd timer, lock, verifica d'integrità e regola 3-2-1.
- **Deploy:** VM Debian su Proxmox. Tre modalità: con Cloudflare Tunnel, senza Cloudflare (Caddy/Nginx + Let's Encrypt), solo rete locale. Il dominio è configurabile senza toccare il codice (`APP_BASE_URL`).
- **Rilasci:** release semver su GitHub con changelog, note di migrazione, artefatti, aggiornamento e rollback documentati. Il frontend mostra versione e avviso di aggiornamento ma non modifica la produzione.
- **UI:** componenti shadcn ovunque possibile, toast per gli esiti, **nessun layout shift** dagli errori (spazi riservati, aria-live), niente Lucide.
- **Altro:** Google Maps opzionale e solo dopo conferma. 8-10 nomi. Logo con le skill installate. Tre documenti (utente, installazione, admin). Osservabilità, test completi in CI, lavoro a fasi con agenti Sonnet coordinati.

## 2. Assunzioni (da smentire se sbagliate)

| # | Assunzione | Perché |
|---|---|---|
| A1 | Un'unica istanza dell'app, un solo processo Node, una sola VM | Uso personale o di un piccolo gruppo; semplifica rate limiting, lock e SQLite |
| A2 | Utenti attesi: decine, non migliaia | Dimensionamento, scelta del DB |
| A3 | Runtime **Node.js 24 LTS**, package manager **pnpm** | LTS attivo a dicembre 2026; pnpm è veloce e ha lockfile deterministico |
| A4 | Debian 13 "trixie" sulla VM, architettura x86_64 | Stabile corrente; i moduli nativi (es. `better-sqlite3`) vengono compilati per linux-x64 |
| A5 | Interfaccia **solo in italiano** nella v1, con i testi già raccolti in un file per una futura traduzione | Da confermare (D-X9) |
| A6 | **Nessun servizio email** nella v1: "recupero password" = reset fatto dall'admin con procedura tracciata | Nessun SMTP è stato indicato; da confermare (D-V3). Superata: vedi § 22.10c |
| A7 | Il primo admin si crea **da riga di comando sul server** (`app admin:create`), mai con credenziali predefinite | Elimina il rischio delle credenziali di default |
| A8 | Il repository GitHub sarà tuo; non creo repository né pubblico nulla senza conferma | Azione esterna |
| A9 | Agenti Sonnet disponibili: **sì**, lo strumento Agent di questo ambiente permette `model: "sonnet"` | Verificato sulle capacità dell'ambiente |
| A10 | Skill per il logo disponibili: **sì**, `logo-design` (più `ui-ux-pro-max` e `accessibility` per la UI) | Verificato nell'elenco delle skill |

## 3. Domande bloccanti

Le domande sono numerate per area. Te le pongo con il questionario, quattro alla volta, partendo da quelle che bloccano di più. Le risposte finiscono al § 22.

**Stack e infrastruttura**
- D-I1 Database: SQLite o PostgreSQL?
- D-I2 Architettura: SPA Vite + API Hono nello stesso processo, oppure framework full-stack (React Router v7 / Next.js)?
- D-I3 Modalità di esposizione predefinita: Caddy diretto, Cloudflare Tunnel o solo LAN?
- D-I4 Il database sta sulla stessa VM o su un server separato?
- D-I5 Ambienti: solo sviluppo + produzione, o anche staging?
- D-I6 App desktop nativa (Tauri/Electron) o solo PWA?

**Visibilità e registrazione**
- D-V1 Modello dei luoghi: catalogo condiviso con schede personali (A) o liste private per utente (B)? → vedi § 6
- D-V2 Registrazione: aperta, su invito dell'admin, o aperta con approvazione?
- D-V3 Recupero password: solo reset dall'admin, o via email (SMTP)? **Chiusa:** vedi § 22.10c
- D-V4 Il visitatore non autenticato vede qualcosa?

**Permessi** (le 16 domande obbligatorie) → § 4

**Regole del modello dati** → § 6, domande D-M1…D-M8

**Sicurezza e privacy**
- D-S1 2FA obbligatoria per tutti, solo per gli admin, o facoltativa per gli utenti?
- D-S2 Valori delle sessioni (§ 9)
- D-S3 GDPR completo o privacy by design di base?
- D-S4 Export dei dati personali per l'utente?
- D-S5 Controllo delle password compromesse: solo lista locale, o anche Have I Been Pwned (chiamata esterna)?

**Backup**
- D-B1 Backup cifrati?
- D-B2 Download dei backup dalla UI?
- D-B3 Dove tenere le credenziali SMB?
- D-B4 Come raggiungere lo share: `smbclient` senza root o mount di sistema?
- D-B5 Retention predefinita
- D-B6 Ripristino dalla UI o solo da CLI?

**Personalizzazione dell'interfaccia** → § 5.7
- D-U1 Colore principale: tavolozza predefinita o selettore libero?
- D-U2 Quali preferenze oltre a tema, colore e dimensione del testo (densità, riduci animazioni, alto contrasto)?
- D-U3 L'admin imposta i valori predefiniti dell'istanza?

**Varie**
- D-X1 Cambio dominio solo da configurazione o anche dalla schermata admin?
- D-X2 Mappe: quale livello di integrazione? → § 14
- D-X3 Licenza
- D-X4 Toast di shadcn (Base UI) o Sonner? Primitive Radix o Base UI?
- D-X5 Libreria di icone → § 5
- D-X6 Controllo automatico di nuove release su GitHub?
- D-X7 Aggiornamento della PWA: su conferma o automatico?
- D-X8 Nome → § 15
- D-X9 Lingua dell'interfaccia
- D-X10 Approvazione del blocco di dipendenze principali (§ 5)
- D-X11 Campi aggiuntivi del luogo
- D-X12 Sottocategorie iniziali di "Cibo"

## 4. Domande su admin e utente normale (obbligatorie, prima della RBAC)

| # | Domanda | Mia proposta (non applicata finché non confermi) |
|---|---|---|
| P1 | L'utente può creare luoghi? Solo propri o visibili a tutti? | Sì, visibili a tutti gli utenti autenticati (modello A) |
| P2 | Può modificare e cancellare solo i propri contenuti? | Solo i propri |
| P3 | Vede luoghi e recensioni degli altri? | Sì, se modello A |
| P4 | Può recensire un luogo creato da altri? | Sì, una scheda personale per luogo |
| P5 | Può segnalare un contenuto? | Sì, segnalazione semplice con motivo |
| P6 | Gestisce categorie e sottocategorie? | No, solo l'admin |
| P7 | L'admin gestisce utenti, ruoli, categorie, luoghi, recensioni e moderazione? | Sì |
| P8 | L'admin può cancellare un utente? Cosa succede ai suoi dati? | Sì. Le recensioni vengono anonimizzate ("utente eliminato") e i luoghi restano; in alternativa, cancellazione a cascata |
| P9 | L'admin può resettare la 2FA? Con quale procedura? | Sì: riautenticazione dell'admin (password + TOTP o codice di recupero), motivazione obbligatoria, revoca di tutte le sessioni dell'utente, nuova configurazione 2FA al login (obbligatoria solo per gli admin; gli utenti ricevono il promemoria), voce nell'audit log |
| P10 | L'admin vede l'audit log? Per quanto tempo? | Sì, conservazione 365 giorni, in sola lettura |
| P11 | L'admin fa backup manuali, configura gli automatici e ripristina? | Sì, ogni operazione richiede la riautenticazione |
| P12 | L'admin può esportare dati o backup? | Collegata a D-B2 |
| P13 | Ruoli intermedi (moderatore)? | No nella v1; lo schema lo permette in seguito |
| P14 | L'admin può modificare valutazione o recensione di un utente? | No. Può solo **nascondere** o cancellare, con motivazione e audit |
| P15 | L'admin può impersonare un utente? | No |
| P16 | Chi configura Google Maps e le chiavi? | Solo chi installa, tramite variabili d'ambiente. L'admin vede soltanto lo stato |

## 5. Architettura proposta

### 5.1 Repository: singolo, un solo package
Un solo `package.json`, con le cartelle `src/client`, `src/server`, `src/shared` e `src/cli`.

**Perché non un monorepo:** c'è un'unica app distribuita come un unico artefatto. Gli schemi Zod condivisi stanno in `src/shared` senza bisogno di workspace. Si passa a un monorepo solo se un giorno arrivano più app, ad esempio un client desktop.

```
/
├─ src/
│  ├─ client/        React + Vite (SPA), shadcn/ui, rotte, pagine, hook
│  ├─ server/        Hono: rotte API, servizi, auth, backup, osservabilità
│  │  ├─ db/         schema Drizzle, client, seed
│  │  ├─ auth/       password, totp, sessioni, rate limit
│  │  ├─ backup/     destinazioni (local, smb), runner, scheduler, restore
│  │  └─ ...
│  ├─ shared/        schemi Zod, tipi, costanti (ruoli, stati, limiti)
│  └─ cli/           migrate, admin:create, backup tick/run/restore, doctor
├─ drizzle/          migrazioni SQL versionate
├─ tests/            unit, integration, e2e (Playwright)
├─ deploy/           unit systemd, Caddyfile, nginx.conf, cloudflared, script di installazione
├─ docs/             utente.md, installazione.md, admin.md, sicurezza.md, cambio-dominio.md
└─ .github/          CI, release, template issue e PR, dependabot
```

### 5.2 Runtime (D-I2)
| Opzione | Pro | Contro |
|---|---|---|
| **A. SPA Vite + API Hono, stesso processo Node (consigliata)** | Una sola origine, quindi niente CORS e cookie `SameSite=Strict` semplici. Facile da servire dietro qualunque proxy. Hono è leggero, tipizzato e valida con Zod. La SPA si presta bene alla PWA | Nessun SSR, che però non serve: l'app richiede il login e non ha bisogno di SEO |
| B. React Router v7 framework mode | SSR, loader e action integrati | Più complessità, e una PWA con SSR è più delicata |
| C. Next.js | Ecosistema ampio | Pesante per il self-hosting, orientato a Vercel, middleware complesso |

Flusso: Caddy, Nginx o cloudflared → `127.0.0.1:PORT` (Node). Node serve `/api/*` e i file statici del client, con `index.html` come fallback.

### 5.3 Database (D-I1)
| | **SQLite, modalità WAL (consigliato)** | PostgreSQL |
|---|---|---|
| Manutenzione su Debian | Nessun servizio da gestire, un file | Un servizio, utenti, aggiornamenti di major, tuning |
| Backup | API di backup online o `VACUUM INTO`, file unico, ripristino banale | `pg_dump`/`pg_restore`, più parti in movimento |
| Prestazioni per questo carico | Più che sufficienti (decine di utenti, poche scritture) | Sovradimensionato |
| Concorrenza | Uno scrittore alla volta, ok con un solo processo | Ottima |
| Crescita futura | Migrabile a Postgres con Drizzle, cambiando dialetto e migrazioni | Già pronto |
| Ricerca testuale | FTS5 integrato | `tsvector` / `pg_trgm` |

Raccomando **SQLite** tramite `better-sqlite3` e Drizzle, in modalità WAL, con `foreign_keys=ON` e `busy_timeout`. Se in futuro serviranno più istanze o un DB separato, si passa a PostgreSQL.

### 5.4 Librerie candidate (da approvare in blocco, D-X10)
| Area | Libreria | Note |
|---|---|---|
| Server | `hono`, `@hono/node-server` | |
| DB | `drizzle-orm`, `drizzle-kit`, `better-sqlite3` | modulo nativo |
| Validazione | `zod` | schemi condivisi client/server |
| Password | `@node-rs/argon2` | Argon2id, binari precompilati |
| Robustezza password | `@zxcvbn-ts/core` + dizionari `@zxcvbn-ts/language-common` / `-it` | feedback lato client, controllo lato server |
| TOTP | `@oslojs/otp` (oppure `otplib`) | RFC 6238 |
| QR code | `qrcode` | generato lato server come SVG/data URL; il segreto non lascia il server se non nel QR stesso |
| Client | `react-router`, `@tanstack/react-query` | |
| UI | `tailwindcss` v4, shadcn/ui (CLI), `sonner` o il Toast di shadcn (D-X4) | |
| PWA | `vite-plugin-pwa` (Workbox) | |
| Log | `pino` | JSON su stdout, raccolto da journald |
| Test | `vitest`, `@testing-library/react`, `@playwright/test`, `@axe-core/playwright` | |
| Lint | `eslint` + `typescript-eslint`, `prettier` | |

Le dipendenze di sistema (pacchetti Debian `smbclient`, `age`, `caddy`, `cloudflared`) sono descritte nel § 10 e nel § 11.

### 5.5 Icone (Lucide esclusa, D-X5)
Ho verificato licenze e numero di icone sui repository a dicembre 2026. Non riporto pesi in KB che non ho misurato: tutte e cinque le librerie sono tree-shakeable, quindi nel bundle finiscono solo le icone importate.

| Libreria | Licenza | Stile | Numero | React | Accessibilità | Manutenzione | Personalizzazione |
|---|---|---|---|---|---|---|---|
| **Phosphor** (`@phosphor-icons/react`) | MIT | Geometrico e morbido, **6 pesi**: thin, light, regular, bold, fill, duotone | circa 1.500 icone × 6 pesi (oltre 9.000 moduli) | Componenti nativi, `IconContext` per i default | SVG con `aria-hidden` o etichetta tramite un nostro wrapper | Attiva | Peso, dimensione, colore (`currentColor`), mirroring |
| **Tabler** (`@tabler/icons-react`) | MIT | Outline 24px, tratto regolabile, più varianti filled | circa 6.950 (5.579 outline e 1.373 filled) | Sì | idem | Molto attiva | Spessore del tratto, colore, dimensione |
| **Iconoir** (`iconoir-react`) | MIT | Outline minimale e regolare | 1.383 (288 anche solid) | Sì | idem | Attiva | Tratto, colore, dimensione |
| **Heroicons** (`@heroicons/react`) | MIT | Outline/solid del team Tailwind | Set piccolo (poche centinaia) | Sì | idem | Attiva ma lenta | Limitata: 2 stili e dimensioni fisse |
| **Remix Icon** | **Licenza propria "Remix Icon License v1.0"**, aggiornata a gennaio 2026. Uso libero anche commerciale, ma non è una licenza OSI standard | Line/fill | Grande | Pacchetti React di terze parti | idem | Attiva | Line/fill |

**Raccomandazione: Phosphor.**
- Ha molte icone a tema cibo, utili per le sottocategorie: ForkKnife, Coffee, BeerStein, Wine, Pizza, Hamburger, IceCream, Cookie, BowlFood…
- I pesi `regular` e `fill` danno gratis gli stati della UI: la stella vuota o piena per la valutazione, la voce di navigazione attiva.
- È MIT, ha una sola dipendenza e uno stile coerente con lo stile neutro di shadcn.

**Seconda scelta: Tabler**, che ha più icone ma un solo stile outline. Userò un'unica libreria in tutta l'app, dietro un wrapper `<Icon>` che gestisce `aria-hidden` e le etichette.

### 5.6 Toast e messaggi (D-X4)
**Verifica sulla documentazione attuale di shadcn:** la pagina del componente **Toast** non lo segnala come deprecato. Oggi lo documenta nella variante Base UI (`toast.add(...)`), accanto a varianti Radix e React Aria. Sonner rimane disponibile come componente shadcn separato.

Propongo **Sonner** (componente shadcn `sonner`), con le primitive **Radix** per gli altri componenti:
- è il toast più diffuso negli esempi shadcn;
- gestisce già tipi (successo/errore/avviso/info), coda, `aria-live` e la pausa al passaggio del mouse;
- l'API `toast.success(...)` è semplice.

L'alternativa è il Toast di shadcn su Base UI. Decidi tu (D-X4).

Regole per evitare il layout shift, valide qualunque scelta:
- **Errori di validazione:** `<FormMessage>` dentro uno spazio a **altezza riservata** (`min-h` pari a una riga) sotto ogni campo. Il campo è collegato al messaggio con `aria-invalid` e `aria-describedby`. Dopo un submit fallito il focus va al primo campo in errore.
- **Errori transitori ed esiti delle operazioni:** toast in overlay (`position: fixed`), che non spostano il contenuto. Gli errori usano `aria-live="assertive"`, le informazioni `polite`.
- **Errori persistenti** (ad esempio "ultimo backup fallito" o "sei offline"): una **regione di stato riservata** nell'header della pagina, ad altezza fissa, che resta sempre presente e cambia solo contenuto.
- **Caricamento:** `Skeleton` con le stesse dimensioni del contenuto finale.
- **Verifica:** test Playwright con `PerformanceObserver('layout-shift')` che misura CLS = 0 durante gli errori, più un confronto delle bounding box (§ 18).

### 5.7 Personalizzazione dell'interfaccia da parte dell'utente (requisito aggiunto, Must)
Ogni utente può adattare l'interfaccia. La base tecnica è quella di shadcn/ui, dove tutti i colori sono **variabili CSS** (`--primary`, `--background`, `--radius`…) e quindi si possono cambiare in runtime senza ricompilare nulla.

| Preferenza | Proposta | Come funziona |
|---|---|---|
| **Tema** | Chiaro / Scuro / Come il sistema (predefinito) | Classe `.dark` su `<html>` e ascolto di `prefers-color-scheme` |
| **Colore principale** | Tavolozza di 8-10 colori predefiniti, già verificati per il contrasto in tema chiaro e scuro (D-U1) | Si sostituiscono `--primary`, `--primary-foreground` e `--ring` (colori in OKLCH) |
| **Dimensione del testo** | 4 livelli: Piccolo 87,5%, Normale 100%, Grande 112,5%, Molto grande 125% | Cambia il `font-size` di `<html>`. Tutta la UI è in `rem`, quindi scala in proporzione, layout compreso |
| **Densità** (proposta) | Comoda / Compatta | Variabile di spaziatura usata nei componenti |
| **Riduci animazioni** (proposta) | Come il sistema / Sempre ridotte | `prefers-reduced-motion`, più una classe per forzarlo |
| **Alto contrasto** (proposta) | Off / On | Set di variabili alternativo per bordi e testo secondario |

- **Dove si salva:**
  - nel DB, tabella `user_preferences`, così le scelte seguono l'utente su tutti i dispositivi;
  - una copia in `localStorage` evita il "flash" del tema sbagliato all'avvio. Un piccolo script esterno (`public/prefs-boot.js`), caricato in modo sincrono nell'`<head>`, applica tema, colore e dimensione **prima** del primo render: la CSP resta `script-src 'self'`, senza hash né `unsafe-inline`.
- **Schermata "Aspetto"** nel profilo:
  - controlli shadcn: `RadioGroup` per tema e dimensione, campioni di colore come `ToggleGroup`, `Switch`;
  - **anteprima immediata**, salvataggio con toast;
  - pulsante "Ripristina predefiniti".
- **Valori predefiniti dell'istanza:** l'admin può scegliere tema e colore di default per i nuovi utenti (D-U3).
- **Validazione:** il server accetta solo valori dell'elenco, tramite un enum Zod. Nessun CSS libero inviato dall'utente, che sarebbe un vettore di injection.
- **Test:**
  - unit sulla validazione delle preferenze;
  - E2E: cambia tema e dimensione → ricarica → preferenze conservate;
  - controllo axe del contrasto per **ogni** colore della tavolozza in entrambi i temi;
  - verifica di **nessun overflow** a "Molto grande" sui viewport mobili.

## 6. Modello dati iniziale (proposta, non definitiva)

### 6.1 Due modelli possibili per i luoghi (D-V1)
**A. Catalogo condiviso con schede personali (consigliato)**
- Un `place` esiste una sola volta: nome, sottocategoria, indirizzo, ecc.
- Ogni utente ha la **propria scheda** sul luogo (`place_entries`): stato, valutazione, recensione.
- Il luogo mostra la media delle valutazioni e le recensioni degli altri.

Pro: niente duplicati; la recensione di un luogo creato da altri e la moderazione hanno senso.
Contro: più complesso. Va deciso chi può modificare i dati anagrafici del luogo (proposta: il creatore e l'admin).

**B. Liste private per utente**
- Ogni luogo appartiene a un utente e porta direttamente valutazione, recensione e stato.

Pro: semplicissimo.
Contro: nessuna condivisione; recensioni, segnalazioni e moderazione diventano quasi inutili.

> Nota: lo stato "da visitare"/"visitato" è per natura **personale**. Nel modello A sta quindi nella scheda dell'utente, non nel luogo.

### 6.2 Entità (modello A, SQLite)
ID: UUIDv7 in formato testo. Date: interi Unix ms. Tutte le FK hanno `ON DELETE` esplicito.

- **users**: `id`, `username` (unico, normalizzato NFKC e minuscolo, 3-32 caratteri `[a-z0-9._-]`), `password_hash`, `role` (`user` | `admin` | in futuro `moderator`), `status` (`active` | `disabled` | `pending`), `must_setup_2fa`, `password_changed_at`, `last_login_at`, `created_at`, `updated_at`
- **sessions**: `id` = SHA-256 del token (il token in chiaro esiste solo nel cookie), `user_id`, `created_at`, `last_seen_at`, `idle_expires_at`, `absolute_expires_at`, `mfa_verified_at`, `elevated_until` (modalità "sudo" per le azioni sensibili), `user_agent` (troncato), `ip_prefix` (IP troncato, per mostrare "le tue sessioni")
- **totp_credentials**: `user_id` (PK), `secret_enc` (AES-256-GCM con chiave da env), `confirmed_at`, `last_used_step` (anti-replay)
- **recovery_codes**: `id`, `user_id`, `code_hash`, `used_at`. 10 codici da 10 caratteri in base32 senza ambiguità
- **auth_throttle**: `key` (es. `login:user:<id>`, `login:ip:<prefix>`, `2fa:<session>`), `count`, `window_start`, `locked_until`
- **categories**: `id`, `parent_id` (null per le macro-categorie, massimo 2 livelli), `name`, `slug`, `icon`, `sort_order`, `archived_at`
- **places**: `id`, `created_by` (FK users, `SET NULL`), `subcategory_id` (FK, `RESTRICT`), `name`, `name_normalized`, `description`, `created_at`, `updated_at`, `deleted_at`; più i campi aggiuntivi opzionali (D-X11): `address`, `city`, `map_url`, `lat`, `lng`
- **place_entries** (la scheda personale): `id`, `place_id`, `user_id`, `status` (`to_visit` | `visited`), `rating` (1-5, nullable, `CHECK`), `review` (max 5.000 caratteri), `visited_on`, `hidden_at`, `hidden_by`, `hidden_reason`, `created_at`, `updated_at`, `UNIQUE(place_id, user_id)`
- **reports** (se P5 = sì): `id`, `target_type` (`place` | `entry`), `target_id`, `reporter_id`, `reason`, `note`, `status` (`open` | `resolved` | `dismissed`), `resolved_by`, `resolved_at`
- **audit_log**: `id`, `at`, `actor_id`, `action` (es. `user.2fa_reset`), `target_type`, `target_id`, `ip_prefix`, `result`, `metadata` (JSON senza segreti). Il codice applicativo può solo aggiungere righe; le righe vecchie le cancella soltanto il job di retention
- **backup_destinations**: `id`, `kind` (`local` | `smb`), `name`, `local_path`, `smb_host`, `smb_share`, `smb_path`, `smb_domain`, `smb_username`, `secret_ref` o `smb_password_enc` (D-B3), `enabled`, `last_test_at`, `last_test_result`
- **backup_schedule** (riga singola): `enabled`, `frequency` (`daily` | `weekly`), `time_local`, `weekday`, `keep_daily`, `keep_weekly`, `keep_monthly`, `destination_ids`
- **backup_runs**: `id`, `trigger` (`manual` | `scheduled` | `pre_restore` | `pre_migration`), `status` (`running` | `success` | `failed`), `started_at`, `finished_at`, `size_bytes`, `sha256`, `file_name`, `destination_id`, `app_version`, `schema_version`, `error_code`, `error_message` (già ripulito da segreti)
- **user_preferences**: `user_id` (PK), `theme` (`system` | `light` | `dark`), `accent` (enum della tavolozza), `font_scale` (`sm` | `md` | `lg` | `xl`), `density`, `reduced_motion`, `high_contrast`, `updated_at`
- **app_meta**: `schema_version`, `installed_version`, `last_update_check`, `latest_release` (il dominio **non** sta qui: sta solo nella configurazione)

### 6.3 Domande sulle regole di business
| # | Domanda | Proposta |
|---|---|---|
| D-M1 | Quante recensioni per utente sullo stesso luogo? | **Una**, modificabile (vincolo `UNIQUE`) |
| D-M2 | La valutazione è unica per utente o una media? | Una per utente; il luogo mostra la **media** e il numero di valutazioni |
| D-M3 | Recensioni modificabili e/o cancellabili? | **Entrambe**, solo dall'autore; l'admin può nasconderle o cancellarle |
| D-M4 | Cosa succede se si cancella una categoria? | **Bloccata se in uso**: l'admin deve prima spostare i luoghi o **archiviarla**. Una categoria archiviata non è selezionabile per i nuovi luoghi |
| D-M5 | Chi gestisce le categorie? | Solo l'admin (P6) |
| D-M6 | Luoghi privati o pubblici? | Collegata a D-V1. Opzione: flag `visibility` (`shared` | `private`) per ogni luogo |
| D-M7 | Duplicati e nomi uguali? | **Avviso, non blocco**: alla creazione si mostrano i luoghi con nome simile (e stessa città, se il campo esiste). Due luoghi con lo stesso nome sono ammessi |
| D-M8 | Campi obbligatori? | Luogo: nome e sottocategoria. Scheda: stato. Valutazione **obbligatoria solo se "visitato"**, vietata se "da visitare"; recensione sempre facoltativa |

Sottocategorie iniziali proposte per "Cibo" (D-X12): Ristorante, Trattoria/Osteria, Pizzeria, Pub, Bar/Caffetteria, Cocktail bar, Enoteca/Wine bar, Birreria/Birrificio, Pasticceria, Gelateria, Panificio/Forno, Street food, Paninoteca, Sushi/Cucina etnica, Agriturismo. Ciascuna con un'icona Phosphor.

## 7. Matrice RBAC (costruita dalle tue risposte, da confermare)
Ruoli: **visitatore** (non autenticato), **utente**, **admin**. Il moderatore non c'è. L'admin è anche un utente, con le sue liste.

Legenda:
- ✅ consentito
- ❌ negato
- 🔐 serve la riautenticazione (password + TOTP o codice di recupero, valida 10 minuti)
- 📝 registrato nell'audit log

| Risorsa / azione | Visitatore | Utente | Admin |
|---|---|---|---|
| Login, cambio password al primo accesso | ✅ solo login | ✅ | ✅ |
| Registrarsi da solo | ❌ (gli account li crea l'admin) | — | — |
| **Luoghi propri:** creare, leggere, modificare, cancellare | ❌ | ✅ | ✅ |
| **Luoghi di altri utenti:** leggere | ❌ | ❌ | ✅ sola lettura 📝 |
| Luoghi di altri: modificare o cancellare | ❌ | ❌ | ❌ |
| Voto, recensione, stato, foto sui propri luoghi | ❌ | ✅ | ✅ |
| Segnalare contenuti | — | n/a: i contenuti condivisi li vedono solo le persone invitate nella stessa lista | n/a |
| Liste condivise: usare quelle in cui si è (chi le ha create le gestisce) | ❌ | ✅ | ✅ solo le proprie: nessun accesso alle liste altrui |
| Macro-categorie e sottocategorie **comuni**: leggere | ❌ | ✅ | ✅ |
| Categorie comuni: creare, modificare, archiviare, cancellare (se non usate) | ❌ | ❌ | ✅ 📝 |
| Sottocategorie **personali** (sotto una macro-categoria comune, visibili solo all'autore) | ❌ | ✅ proprie | ✅ proprie; quelle altrui in sola lettura |
| Profilo, preferenze di aspetto, lingua, sessioni proprie | ❌ | ✅ | ✅ |
| Attivare o disattivare la **propria** 2FA | ❌ | ✅ (facoltativa, con promemoria) | Attivare ✅, disattivare ❌ (obbligatoria) |
| Export JSON dei propri dati | ❌ | ✅ | ✅ |
| Sezione giocosa (traguardi, statistiche, "Dove andiamo?") sui propri dati | ❌ | ✅ | ✅ |
| Utenti: creare (con password temporanea), disattivare, cambiare ruolo | ❌ | ❌ | ✅ 🔐 📝 |
| Utenti: reset della password (temporanea, da cambiare al login) | ❌ | ❌ | ✅ 🔐 📝 |
| Utenti: cancellazione (disattivazione immediata, cancellazione definitiva dopo 30 giorni, annullabile) | ❌ | ❌ | ✅ 🔐 📝 |
| Leggere le password degli utenti | ❌ | ❌ | ❌ (impossibile: solo hash) |
| Reset della 2FA di un utente (motivazione obbligatoria, sessioni revocate) | ❌ | ❌ | ✅ 🔐 📝 |
| Impersonare un utente | ❌ | ❌ | ❌ |
| Audit log: consultare (90 giorni) | ❌ | ❌ | ✅ sola lettura |
| Configurare le mappe (tile, Nominatim, eventuale chiave Google cifrata) | ❌ | ❌ | ✅ 🔐 📝 |
| Backup: manuale, configurazione, destinazioni SMB, pianificazione, cronologia | ❌ | ❌ | ✅ 🔐 📝 |
| Backup: download | ❌ | ❌ | ✅ 🔐 📝 |
| Ripristino | ❌ | ❌ | ✅ 🔐 📝 (digitare RIPRISTINA) |
| Avviare l'aggiornamento a una release | ❌ | ❌ | ✅ 🔐 📝 |
| `/healthz`, `/readyz` | ✅ (nessun dato sensibile) | ✅ | ✅ |

**Da confermare insieme alla matrice:**
- **(R1)** L'utente può **cancellare da solo il proprio account**, con lo stesso ritardo di 30 giorni? Proposta: sì.
- **(R2)** L'admin vede le sottocategorie personali degli utenti in sola lettura? Proposta: sì, coerente con la sola lettura dei luoghi.

L'autorizzazione si applica **sul server**, in un unico modulo `can(user, action, resource)`. La matrice diventa test parametrici: ogni riga ❌ è un test che si aspetta 403 (oppure 404, per non rivelare che una risorsa esiste).

## 8. Sicurezza e threat model leggero

### 8.1 Asset e attori
- **Asset:** credenziali, segreti TOTP, codici di recupero, sessioni, contenuti degli utenti, backup (contengono tutto), credenziali SMB, chiave di cifratura dell'app, ruolo admin.
- **Attori:** bot su Internet (credential stuffing, scanner), utente autenticato malevolo (escalation, accesso ai dati altrui, XSS memorizzato), admin compromesso, accesso fisico o logico alla VM o al NAS.

### 8.2 Minacce principali (STRIDE ridotto) e contromisure
| Minaccia | Contromisura |
|---|---|
| Credential stuffing e brute force | Argon2id; rate limit per utente e per IP; blocco temporaneo con backoff; 2FA; messaggi d'errore generici ("credenziali non valide") e tempi di risposta uniformi anche se l'utente non esiste |
| Brute force sul TOTP | Massimo 5 tentativi per sfida di login, poi la sfida viene invalidata e si torna alla password; anti-replay sul time step |
| Furto di sessione | Cookie `__Host-` con `HttpOnly`, `Secure`, `SameSite`, `Path=/`; token da 256 bit, salvato hashato; rotazione al login e all'elevazione; CSP rigorosa contro l'XSS |
| CSRF | `SameSite=Strict` (Lax se serve per i link in ingresso); verifica di `Origin`/`Sec-Fetch-Site` rispetto ad `APP_BASE_URL` sulle richieste che modificano dati; API solo JSON |
| XSS (recensioni) | React fa l'escaping; niente `dangerouslySetInnerHTML`; recensioni in testo semplice (niente markdown nella v1); CSP `default-src 'self'` senza `unsafe-inline` per gli script |
| IDOR e escalation | Autorizzazione centralizzata lato server; query filtrate per proprietario; test d'accesso per ogni rotta |
| SQL injection | Solo query builder di Drizzle; `sql` grezzo vietato da una regola di lint, salvo eccezioni revisionate |
| IP falsificato dietro proxy (aggira il rate limit) | `TRUST_PROXY` esplicito: `none`, `loopback` (Caddy/Nginx locale) o `cloudflare` (usa `CF-Connecting-IP` solo se la connessione arriva da cloudflared su loopback) |
| Furto dei backup | Cifratura (D-B1); permessi 0600; credenziali SMB mai in chiaro |
| Fuga di segreti nei log | Redazione in pino (password, totp, cookie, authorization, smb*); test che verificano l'assenza di segreti nei log |
| Admin compromesso | 2FA obbligatoria per l'admin; riautenticazione per le azioni sensibili; audit log; niente impersonazione |
| Supply chain | Lockfile, `pnpm audit` in CI, Dependabot, poche dipendenze, artefatti di release con checksum SHA-256 |

### 8.3 Checklist ispirata a OWASP ASVS 5.0 (livello 1 più alcuni controlli di livello 2)
| Area | Controllo | MVP |
|---|---|---|
| Autenticazione | Password min 12 caratteri, max 128, **nessun troncamento**, spazi e Unicode ammessi (normalizzazione NFKC), nessuna regola di composizione, rifiuto delle password comuni o contenenti lo username, misuratore di robustezza | Must |
| Autenticazione | Argon2id (m = 64 MiB, t = 3, p = 1, da tarare sulla VM con un benchmark), rehash al login se i parametri cambiano | Must |
| Autenticazione | TOTP RFC 6238 (SHA-1, 6 cifre, 30 s, finestra ±1 step), anti-replay, 10 codici di recupero monouso hashati | Must |
| Autenticazione | Rate limit e blocco (criterio: **5 tentativi falliti in 10 minuti → HTTP 429** con `Retry-After`), anche su verifica 2FA, registrazione e reset | Must |
| Autenticazione | Cambio password che revoca le altre sessioni | Must |
| Autenticazione | Controllo password compromesse tramite HIBP con k-anonimato | Could (D-S5) |
| Sessioni | Cookie sicuri, scadenze, rotazione, logout lato server, elenco delle sessioni attive | Must |
| Controllo accessi | Deny by default, controllo lato server, test per ogni rotta | Must |
| Validazione | Zod su ogni input; limiti di lunghezza; rifiuto dei campi sconosciuti | Must |
| Frontend | CSP, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `frame-ancestors 'none'`, HSTS in produzione | Must |
| Crittografia | Segreti a riposo con AES-256-GCM e chiave da env; chiave ruotabile con procedura documentata | Must |
| Configurazione | Nessun segreto nel repository; `.env.example` senza valori; l'app rifiuta di partire se la configurazione è incompleta (validata con Zod) | Must |
| Log | Audit delle azioni sensibili; log senza segreti; retention | Must |
| Errori | Messaggi generici all'utente con un **request id** da citare; dettagli solo nei log | Must |
| API | Limite alla dimensione del body; timeout | Must |
| Protezione dati | Cancellazione dell'account; export | Should (D-S4) |
| Monitoraggio | Avviso sui picchi di login falliti | Should |
| Sicurezza | WebAuthn/passkey | Fuori scope v1 |

## 9. Gestione delle sessioni (valori da confermare, D-S2)
| Parametro | Utente | Admin |
|---|---|---|
| Timeout di inattività | 14 giorni (pensato per la PWA sul telefono) | 14 giorni (era 30 minuti; confermato per la v1.0) |
| Durata massima assoluta | 30 giorni | 30 giorni (era 12 ore; confermato per la v1.0) |
| Rinnovo | "Sliding": `idle_expires_at` si aggiorna al massimo una volta ogni 10 minuti | uguale |
| Elevazione per le azioni sensibili | 10 minuti dopo la riautenticazione (password + TOTP o codice di recupero) | uguale |

**Regole di comportamento:**
- **Login:** si crea sempre una **nuova** sessione (contro la session fixation). Una sessione con la sola password è "parziale": può solo completare la 2FA e scade in 5 minuti.
- **Rotazione del token:** dopo la 2FA, dopo l'elevazione e dopo il cambio password.
- **Logout:** cancella la riga sul server e svuota il cookie. È disponibile anche "esci da tutti i dispositivi".
- **Sessioni multiple:** ammesse. L'utente le vede (dispositivo e ultimo accesso) e può revocarle una per una.
- **Reset della 2FA da parte dell'admin:** revoca **tutte** le sessioni dell'utente; al login successivo la configurazione della 2FA è obbligatoria solo per gli admin; gli altri utenti ricevono il promemoria e possono rifarla quando vogliono.
- **Account disattivato o cambio di ruolo:** revoca tutte le sessioni.
- **Pulizia:** un job giornaliero cancella le sessioni scadute.

## 10. Backup, ripristino e SMB/NAS

### 10.1 Cosa si salva
- Uno snapshot coerente del DB SQLite, fatto con l'API di backup online di `better-sqlite3`, senza fermare l'app.
- Un `manifest.json` con versione dell'app, versione dello schema, data, SHA-256 e host.
- Eventuali file caricati, se un giorno arriveranno le foto.

Il tutto in un archivio `.tar.gz`, facoltativamente cifrato (D-B1). La proposta è usare **age**, pacchetto Debian `age`: il backup resta decifrabile anche senza l'app.

### 10.2 Esecuzione e pianificazione
**Conflitto da risolvere:** la pianificazione si imposta dalla UI, ma deve girare con un systemd timer e l'app non deve avere privilegi di root.

**Soluzione proposta:**
- Il timer `app-backup.timer` scatta ogni 15 minuti ed esegue `app backup tick` come utente di servizio.
- La CLI legge la pianificazione dal DB e decide se un backup è dovuto. Gli unit systemd non vanno mai riscritti dalla UI.
- Il backup manuale dalla UI usa lo **stesso runner**.
- **Lock doppio:** `flock` su un file in `/run/app/backup.lock`, più una riga `running` con lease nel DB. Due backup contemporanei sono impossibili.
- **Retry:** fino a 3 tentativi con backoff esponenziale, solo per errori di rete.
- **Errori classificati:** rete irraggiungibile, timeout, autenticazione, permessi, spazio esaurito, verifica fallita. Ognuno ha un codice e un messaggio chiaro per la UI.
- **Verifica dopo ogni backup:** `PRAGMA integrity_check` sulla copia, SHA-256 e rilettura dalla destinazione.
- **Retention GFS** (D-B5): ad esempio 7 giornalieri, 4 settimanali e 6 mensili, applicata per ogni destinazione.
- **Avvisi:**
  - stato "ultimo backup fallito" nella regione riservata della dashboard admin;
  - log in journald;
  - l'unit `OnFailure=` del timer registra l'evento;
  - Could: ping a un URL di monitoraggio configurabile (es. Healthchecks).

### 10.3 SMB/NAS
**Conflitto 1: dove tenere le credenziali (D-B3).** Le credenziali si inseriscono dall'interfaccia ma non devono stare in chiaro nel DB.
1. **(Consigliata)** Cifrate nel DB con AES-256-GCM e chiave `APP_SECRET_KEY` dall'ambiente (file `/etc/app/app.env`, 0640). Chi ruba il solo DB o un backup non può leggerle.
2. File di credenziali sul server (`/etc/app/smb-<nome>.cred`, 0600) creato da chi installa. La UI mostra solo "configurato / non configurato".
3. Share montato dal sistema (fstab con automount). L'app vede solo un percorso locale e non conosce le credenziali.

**Conflitto 2: come raggiungere lo share (D-B4).** `mount.cifs` richiede root.
1. **(Consigliata)** Il client `smbclient` (pacchetto Debian) gira come utente di servizio, senza root. Le credenziali passano in un file temporaneo 0600 in `PrivateTmp`, mai sulla riga di comando.
2. Mount di sistema: funziona anche con l'opzione 3 qui sopra.

**Interfaccia:**
- campi host, share, percorso, dominio/workgroup, utente, password;
- la password non viene mai restituita al client (`••••••`) e si può solo sostituire;
- "Testa connessione" con un timeout di 10 secondi: login, scrittura, lettura e cancellazione di un file di prova, esito in un toast.

**Test (§ 18):** un wrapper `SmbClient` con un'interfaccia mockabile, più un container Samba in CI per i test d'integrazione.

### 10.4 Ripristino (D-B6)
1. L'admin sceglie un backup e vede data, versione e dimensione. Si apre un dialog di conferma in cui deve digitare `RIPRISTINA`, seguito da riautenticazione.
2. Si crea automaticamente un backup `pre_restore`.
3. L'app entra in **modalità manutenzione** (le API rispondono 503 con messaggio) e verifica checksum, decifratura e `integrity_check`.
4. Si **rifiuta** un backup con schema più recente dell'app installata. Su uno schema più vecchio si applicano le migrazioni.
5. Il file del DB viene sostituito in modo atomico (`rename`) e il DB riaperto.
6. Si registra l'evento nell'audit log **dopo** il ripristino, altrimenti andrebbe perso, e anche nel journal.
7. Tutte le sessioni vengono revocate e l'admin deve rifare il login.

Il ripristino è disponibile anche da CLI (`app backup restore <file>`) per i casi in cui l'app non parte. La procedura sarà documentata e **testata**: un test automatico fa backup, modifica, ripristino e confronto.

### 10.5 Regola 3-2-1 adattata
| Copia | Dove |
|---|---|
| 1 | Il DB in produzione, sulla VM |
| 2 | Il backup in `/var/backups/app`, sulla VM (stesso supporto, ripristino rapido) |
| 3 | Il backup sul NAS via SMB (supporto diverso) |

Come quarto livello consiglio i backup della VM fatti da Proxmox (vzdump o Proxmox Backup Server). Per la copia **off-site** la documentazione propone due strade: replica del NAS su un servizio esterno, oppure un disco ruotato.

## 11. Deployment con e senza Cloudflare

### 11.1 Base comune (Debian su Proxmox)
- **VM:** Debian 13, 1-2 vCPU, 1-2 GB di RAM, 10-20 GB di disco. Consiglio una VM e non un container LXC, come hai indicato.
- **Utente di sistema:** `spuntino`, senza shell. PostgreSQL 17 sulla stessa VM, raggiunto dal socket Unix con autenticazione *peer*: nessuna password del database (aggiornato in §22.15).
- **Percorsi:**

  | Percorso | Contenuto |
  |---|---|
  | `/opt/spuntino/releases/vX.Y.Z` | Le release installate (di root, in sola lettura per il servizio) |
  | `/opt/spuntino/current` | Symlink alla release attiva |
  | `/etc/spuntino/app.env` | Configurazione (root:spuntino, 0640) |
  | `/var/lib/spuntino/uploads` | Foto |
  | `/var/backups/spuntino` | Backup locali |

- **Servizio `spuntino.service`:**
  - le migrazioni si applicano all'avvio dell'app; il backup che le precede lo fa `update.sh` con la release ancora installata (`pre_update`);
  - hardening: `NoNewPrivileges`, `ProtectSystem=strict`, `ProtectHome`, `PrivateTmp`, `PrivateDevices`, `ReadWritePaths=/var/lib/spuntino /var/backups/spuntino`, `CapabilityBoundingSet=`, `RestrictAddressFamilies`, `SystemCallFilter=@system-service ~@privileged` (niente `MemoryDenyWriteExecute`, che blocca il JIT di V8);
  - `Restart=on-failure`;
  - ascolta solo su `127.0.0.1`.
- **Health check:** `GET /healthz` (processo vivo) e `GET /readyz` (DB raggiungibile, migrazioni applicate). Nessun dato sensibile nelle risposte.
- **Configurazione (`app.env`):**

  | Variabile | Contenuto |
  |---|---|
  | `APP_BASE_URL` | URL pubblico, es. `https://luoghi.esempio.it` |
  | `HOST`, `PORT` | Indirizzo e porta di ascolto (solo `127.0.0.1`) |
  | `DATABASE_URL` | PostgreSQL, es. `postgres://spuntino@localhost/spuntino?host=/var/run/postgresql` |
  | `APP_SECRET_KEY` | 32 byte in base64: cifra TOTP, password SMB e (tramite la chiave age derivata) i backup |
  | `TRUST_PROXY` | `none`, `loopback` o `cloudflare` |
  | `LOG_LEVEL` | Livello dei log |
  | `UPLOADS_DIR`, `BACKUP_DIR` | Cartelle di foto e backup locali |
  | `UPDATE_CHECK_REPO` | Repository GitHub per l'avviso di aggiornamento (`off` per disattivarlo) |
  | `MAPS_*` | Solo se le mappe vengono approvate |

  `.env.example` documenta ogni variabile.
- **Hardening della VM:**
  - SSH solo con chiave e senza login di root;
  - `unattended-upgrades`;
  - firewall `nftables`/`ufw` con policy deny in ingresso;
  - SSH consentito solo dalla LAN;
  - `fail2ban` facoltativo sull'SSH;
  - orologio sincronizzato con `systemd-timesyncd` (**critico per il TOTP**).

### 11.2 Senza Cloudflare (Caddy consigliato, Nginx documentato)
1. **DNS:** record `A` (e `AAAA` se hai IPv6) del dominio verso l'IP pubblico. Port forwarding 80/443 sul router verso la VM. Con IP dinamico serve un DDNS.
2. **Caddy:** `luoghi.esempio.it { reverse_proxy 127.0.0.1:3000 }`. Ottiene e rinnova da solo i certificati Let's Encrypt e reindirizza da HTTP a HTTPS.
3. **Firewall:** aperte 80 (richiesta per la challenge HTTP-01 e per il redirect) e 443.
4. **Nginx in alternativa:** `certbot`, con un esempio di configurazione nel repository.
5. **`TRUST_PROXY=loopback`.**

> **Rischio:** se il provider usa CGNAT, le porte in ingresso non funzionano e serve il Tunnel o una VPN.

### 11.3 Con Cloudflare (opzionale)
1. Il dominio è gestito su Cloudflare.
2. Si installa `cloudflared` sulla VM e si crea un tunnel. L'ingress `luoghi.esempio.it → http://127.0.0.1:3000` genera da solo il record DNS (CNAME verso il tunnel).
3. **Nessuna porta in ingresso aperta.** Cloudflare gestisce TLS e certificati.
4. **`TRUST_PROXY=cloudflare`.**

Facoltativo: Cloudflare Access come livello in più. Nessuna riga di codice dipende da Cloudflare: cambia solo `TRUST_PROXY`.

### 11.4 Solo rete locale
La PWA e i cookie `Secure` richiedono HTTPS anche in LAN. Ci sono due opzioni:
- **(a) consigliata:** un dominio reale che punta all'IP privato, con certificato Let's Encrypt ottenuto via **challenge DNS-01** (plugin DNS di Caddy). È valido ovunque senza installare nulla sui dispositivi.
- **(b):** `tls internal` di Caddy, con la CA da installare su ogni dispositivo. Su iOS e Android è macchinoso.

**Limiti:** niente accesso da fuori senza una VPN (es. WireGuard o Tailscale).

### 11.5 Aggiornamento e rollback tramite release
- **Artefatto:** `spuntino-vX.Y.Z-linux-x64.tar.gz` con il client buildato, il server buildato, le migrazioni, `node_modules` di produzione compilati per linux-x64 e il binario ufficiale di Node.js. Accanto, il file `SHA256SUMS` (aggiornato in §22.15).
- **Aggiornamento:** `deploy/update.sh vX.Y.Z`:
  1. scarica l'artefatto da GitHub Releases;
  2. verifica il checksum;
  3. lo estrae in `releases/vX.Y.Z`;
  4. ferma il servizio ed esegue il backup `pre_update` con la release **ancora installata**;
  5. sposta il symlink `current`;
  6. avvia il servizio, che applica le migrazioni;
  7. controlla `/readyz`;
  8. se il controllo fallisce, fa il **rollback automatico** del symlink e, se la nuova release ha più migrazioni, ripristina il backup del punto 4.
- **Dal pannello (dalla 1.2):** la pagina Aggiornamenti dell'admin, o la sua programmazione, crea una richiesta che `spuntino-update.service` (root) esegue con `update.sh` senza argomenti; vedi § sicurezza, "Aggiornamento dalla UI". Durante l'aggiornamento le risposte API portano `X-App-Update: running`: i client che l'hanno visto mostrano "Aggiornamento in corso" sopra la pagina, che resta com'è, e il server rifiuta ogni modifica (503 `updating`). Alla fine il client si ricarica da solo, se non c'è nulla di non salvato.
- **Rollback manuale:** `deploy/rollback.sh [vX.Y.W]` sposta il symlink sulla release precedente. Se la release attuale ha più migrazioni, ripristina anche il backup `pre_update` fatto prima di arrivarci (lo storico è in `/opt/spuntino/update-history.tsv`). Le note di rilascio dicono sempre se una migrazione è reversibile.
- Le migrazioni vanno solo in avanti e quando possibile sono "expand/contract", cioè compatibili con la release precedente.

### 11.6 Cambio dominio (D-X1)
**Proposta:** il cambio avviene **solo da configurazione**. Una schermata admin che cambia il dominio rischia di chiudere fuori tutti gli utenti in caso di errore, e il dominio dipende comunque da DNS e proxy, che stanno fuori dall'app.

Checklist documentata, sia con Cloudflare sia senza:
1. Crea il record DNS del nuovo dominio: A/AAAA senza Cloudflare, oppure nuova hostname nell'ingress del tunnel.
2. Configura il proxy: nuovo blocco Caddy o `server_name` Nginx con il suo certificato. Con Cloudflare il certificato è automatico.
3. Aggiorna `APP_BASE_URL` e riavvia. Origini consentite, link assoluti e header derivano tutti da questa variabile.
4. Facoltativo: redirect 301 dal vecchio dominio al nuovo per un periodo di transizione.
5. **Effetti sugli utenti:**
   - i cookie sono legati all'host (prefisso `__Host-`, senza attributo Domain), quindi **tutti devono rifare il login**;
   - la **PWA installata è legata all'origine**, quindi va **reinstallata** dal nuovo dominio, e quella vecchia va rimossa;
   - il **TOTP continua a funzionare**: il segreto non dipende dal dominio, cambia solo l'etichetta "issuer" nell'app authenticator.
6. Verifica finale: login, 2FA, installazione della PWA, aggiornamento della PWA, link interni, `/readyz`, header di sicurezza e HSTS.

I test automatici relativi sono descritti al § 18.

## 12. PWA e aggiornamenti
- **Manifest:**
  - `id`, `start_url` e `scope` **relativi** (`/`), quindi indipendenti dal dominio;
  - `display: standalone`, `theme_color` e `background_color` per il tema chiaro e scuro;
  - icone 192, 512 e maskable 512 (con zona di sicurezza dell'80%), `apple-touch-icon` 180 e favicon SVG + ICO.
- **Service worker** (vite-plugin-pwa, `registerType: 'prompt'`):
  - **precache** dell'app shell, con asset dal nome hashato e revisione Workbox;
  - **API in network-only:** i dati autenticati non vengono messi in cache, per privacy e per non mostrare dati obsoleti;
  - pagina di fallback "Sei offline" senza dati;
  - `cleanupOutdatedCaches` per rimuovere le cache delle versioni precedenti.
- **Aggiornamento della PWA (D-X7):**
  - quando c'è un nuovo service worker in attesa, compare un toast persistente "Nuova versione disponibile, **Aggiorna**";
  - al clic: `skipWaiting` e ricarica della pagina;
  - se l'utente ignora il toast, l'aggiornamento si applica al prossimo avvio a freddo;
  - mai in automatico mentre l'utente sta compilando un form.
  - **Mismatch di versione:** ogni risposta API include l'header `X-App-Version`. Se il server è più nuovo del client, il client forza il controllo del service worker; se le API sono incompatibili, il client mostra il toast di aggiornamento come obbligatorio.
- **Due cose distinte** (da spiegare nella documentazione):
  1. l'**aggiornamento dell'applicazione** lo fa chi amministra il server, installando una release (§ 11.5);
  2. l'**aggiornamento della PWA** è il browser che scarica i nuovi file *dopo* quell'installazione.

  Dall'interfaccia non si aggiorna mai il server.
- **Avviso di nuova release (D-X6):** il server controlla una volta al giorno l'API GitHub Releases di `UPDATE_CHECK_REPO`. Il controllo si può disattivare e non trasmette dati. Solo l'admin vede "È disponibile la vX.Y.Z", con link al changelog. La pagina "Info" mostra a tutti la versione corrente e il changelog della release installata.

## 13. Privacy e ciclo di vita dei dati
- **Minimizzazione:**
  - non si raccolgono nome reale (se non facoltativo) o IP completi; l'email si raccoglie dalla 1.3 (D-V3, § 22.10c);
  - gli IP si salvano troncati: /24 per IPv4, /48 per IPv6;
  - lo user agent si salva abbreviato;
  - nessun cookie di tracciamento, nessuna analytics di terze parti.
- **Retention proposta:**

  | Dato | Conservazione |
  |---|---|
  | Sessioni scadute | Cancellate dopo 7 giorni |
  | Contatori del rate limit | 24 ore |
  | Audit log | 365 giorni |
  | Log applicativi in journald | 30 giorni |
  | Backup | Secondo la retention GFS (D-B5) |
  | Recensioni | Finché esiste l'account o finché l'autore non le cancella |

- **Cancellazione dell'account** (dall'utente o dall'admin):
  - si cancellano subito i dati personali: credenziali, 2FA, sessioni;
  - le schede e le recensioni seguono la scelta P8 (anonimizzazione o cancellazione);
  - **eccezioni:** le voci dell'audit log restano con l'id pseudonimo fino a scadenza, e i **backup** contengono i dati finché non escono dalla retention. La documentazione lo dichiara.
- **Export (D-S4):** JSON dei propri luoghi, schede e recensioni. Should.
- **Log:** mai password, codici 2FA, token, cookie o credenziali SMB. La redazione è automatica e verificata dai test.
- **GDPR (D-S3):** per un uso privato o tra amici basta la privacy by design descritta qui. Per un servizio aperto al pubblico servono informativa, base giuridica, registro dei trattamenti e procedura di data breach: da decidere.

## 14. Integrazione mappe / Google Maps (D-X2)
| Opzione | Costo e chiave | Privacy | Note |
|---|---|---|---|
| **1. Solo link "Apri in Google Maps" (consigliata per la v1)** | Nessuna chiave, nessun costo, nessun SDK | Nessuna chiamata finché l'utente non clicca | Usa gli URL pubblici di Maps con nome e indirizzo, oppure le coordinate. Sull'app mobile apre l'app Maps |
| 2. Mappa incorporata con Leaflet + OpenStreetMap | Gratis. Le tile OSM hanno una policy d'uso: per un piccolo traffico va bene, attribuzione obbligatoria | Il browser contatta i server delle tile | Richiede coordinate (D-X11); dipendenza `leaflet` |
| 3. Google Maps Embed / JavaScript API | Chiave e fatturazione Google Cloud, quote | Cookie e chiamate a Google: serve valutare il consenso | La chiave sta nel frontend per forza: va limitata per referrer HTTP e per API |
| 4. Places Autocomplete | Servizio a pagamento per sessione | Ogni ricerca dell'indirizzo va a Google | Comoda per inserire gli indirizzi |
| 5. Indicazioni stradali | Basta il link dell'opzione 1 | | La navigazione la fa l'app Maps |

Se Google viene approvato:
- la chiave sta solo in env (`MAPS_GOOGLE_BROWSER_KEY`, mai nel repository) e viene servita al client in runtime;
- restrizioni per referrer e per API;
- fallback automatico al link se la chiave manca o la quota è esaurita;
- documentazione di creazione, rotazione e revoca della chiave.

Aggiungerò SDK solo dopo la tua conferma.

## 15. Shortlist di nomi
> **Non ho verificato** la disponibilità dei domini né l'assenza di marchi registrati. Prima di scegliere servono una ricerca su EUIPO/UIBM e una verifica presso un registrar.

| # | Nome | Motivazione | Pro | Contro |
|---|---|---|---|---|
| 1 | **Posticino** | "Conosco un posticino…", la frase con cui si consiglia un locale | Caldo, italiano, memorabile | Diminutivo lungo (4 sillabe); poco internazionale |
| 2 | **Spunta** | Il gesto di segnare "visitato" | Breve, verbo d'azione | Generico, collisioni probabili |
| 3 | **Taccuino** | Il quaderno dei luoghi | Evoca una raccolta personale | Esistono app di note con nomi simili |
| 4 | **Bollino** | Il bollino sul luogo provato (e il bollino di qualità) | Simpatico, facile da disegnare come logo | Ricorda le guide gastronomiche e i loro marchi |
| 5 | **Pinoteca** | Pin + pinacoteca/enoteca | Originale, gioco di parole che si ricorda | Va spiegato; si legge male in inglese |
| 6 | **Tappa** | Ogni luogo è una tappa | Due sillabe, chiaro | Molto usato in ambito viaggi |
| 7 | **Gustario** | Gusto + diario/erbario | Specifico per il cibo | Se un giorno ci saranno musei o parchi, il nome resta legato al cibo |
| 8 | **Segnaposto** | Il pin sulla mappa e il cartellino a tavola | Doppio senso elegante | Lungo |
| 9 | **Assaggi** | Ciò che si vuole provare | Immediato | Solo cibo; probabilmente molto occupato |
| 10 | **Dovè** | Da "dov'è?" | Brevissimo | Apostrofo e accento problematici per dominio e ricerca |

Le mie preferite: **Posticino** e **Pinoteca** (più distintivi), poi **Bollino**.

## 16. Logo con le skill installate
Ho accesso alla skill **`logo-design`**, che copre brief, concept, SVG geometrici, test a 16 px, monocromo, versioni invertite ed export delle varianti. Si aggiungono `ui-ux-pro-max` per palette e tipografia coerenti con l'app.

Si parte **dopo** la scelta del nome:
1. brief: personalità, palette, tipo di marchio;
2. 3 concept;
3. scelta e rifinitura;
4. consegna nella cartella `public/brand/`:
   - `logo.svg`, `logo-dark.svg`, `logo-mono.svg`, `mark.svg`;
   - PNG a 1024, 512, 192 e 180 (`apple-touch`);
   - `favicon.svg` e `favicon.ico` (16/32/48);
   - `pwa-192.png`, `pwa-512.png`, `maskable-512.png` (soggetto nell'80% centrale);
   - un piccolo foglio di linee guida.

Verifica finale: icona leggibile a 16 px e su sfondo chiaro e scuro.

## 17. Documentazione
| Documento | Contenuti |
|---|---|
| `docs/utente.md` | Registrazione/invito, login, configurazione 2FA (con app consigliate: Aegis, 2FAS, Google Authenticator, password manager), codici di recupero, aggiungere e modificare luoghi, categorie, valutazioni, stati, ricerca e filtri, installare la PWA su Android, iOS e desktop, "Nuova versione disponibile", FAQ (codice 2FA rifiutato = orologio del telefono; account bloccato; offline) |
| `docs/installazione.md` | Requisiti; creazione della VM su Proxmox; Debian; Node; utente di servizio; `app.env` riga per riga; generazione di `APP_SECRET_KEY`; primo admin da CLI; systemd; le tre modalità di esposizione passo per passo (§ 11); firewall; backup automatici; aggiornamento e rollback; cambio dominio (Cloudflare e senza); troubleshooting (`journalctl`, `/readyz`, certificati, 429, orologio) |
| `docs/admin.md` | Utenti (invito, disattivazione, cancellazione, ruoli), categorie, moderazione e segnalazioni, reset 2FA (procedura e traccia), audit log, schermata backup, SMB/NAS, test di connessione, pianificazione e retention, ripristino e prova di ripristino periodica |
| `docs/sicurezza.md` + `SECURITY.md` | Threat model, checklist ASVS, segnalazione delle vulnerabilità |
| Repository | `README.md`, `LICENSE`, `CONTRIBUTING.md`, `CHANGELOG.md` (Keep a Changelog), `.github/ISSUE_TEMPLATE/*`, `PULL_REQUEST_TEMPLATE.md`, `CODE_OF_CONDUCT.md` (facoltativo) |

**Licenza (D-X3):**
- **MIT:** semplice e permissiva. Consigliata se non ti importa che altri ne facciano un servizio chiuso.
- **AGPL-3.0:** chi offre l'app come servizio deve pubblicare le modifiche.
- **Apache-2.0:** permissiva, con concessione esplicita dei brevetti.

## 18. Strategia di test
| Livello | Strumento | Cosa copre |
|---|---|---|
| Unit | Vitest | Policy password (lunghezza, comuni, nessun troncamento, Unicode); schemi Zod; TOTP (finestra ±1, replay, codice errato); codici di recupero monouso; regole di business (scheda unica, valutazione solo se "visitato", categoria in uso non cancellabile); `can()` RBAC; calcolo della retention GFS; validazione della configurazione backup; derivazione degli URL da `APP_BASE_URL`; redazione dei log |
| Integrazione | Vitest + `app.request()` di Hono + SQLite in memoria o file temporaneo | Registrazione, login, 2FA, sessioni (scadenze, rotazione, revoca); **5 login falliti in 10 minuti → 429**; CSRF/Origin; accesso negato per ogni rotta e ruolo (matrice RBAC trasformata in test parametrici); CRUD luoghi e schede; audit log sulle azioni admin; migrazioni da zero e da una versione all'altra |
| Backup | Vitest + mock di `SmbClient` + **container Samba** in CI | Connessione riuscita, credenziali errate, host irraggiungibile (timeout), permessi insufficienti, disco pieno (simulato); lock contro i backup sovrapposti; retry; retention; ciclo backup → modifica → ripristino → confronto; rifiuto di un backup con schema più recente o checksum errato |
| E2E | Playwright (Chromium + WebKit mobile) | Login + 2FA (codice generato nel test dal segreto di prova), codici di recupero, CRUD luoghi, filtri, dashboard admin, schermata backup (manuale, test SMB, pianificazione, cronologia, ripristino); accesso alla schermata backup negato all'utente |
| UI/a11y | Playwright + axe-core | **CLS = 0** durante gli errori dei form e i toast (`PerformanceObserver` + confronto delle bounding box); toast visibili e annunciati (`role="status"`/`alert`); navigazione da tastiera; nessuna violazione axe seria |
| Dominio | E2E eseguito due volte con `APP_BASE_URL` diversi; check in CI che vieta URL assoluti nel codice (regex su `src/`, con allowlist) | Login, 2FA, manifest PWA e link funzionano con qualunque dominio |
| Deploy | Checklist manuale + script `app doctor` | Installazione senza Cloudflare: Caddy, HTTPS, header, `/readyz`, firewall |

**Copertura minima:** 85% sui moduli `auth/`, `authz/` e `backup/`; 70% sul server in generale; nessuna soglia sui componenti UI, coperti dagli E2E.

**CI (GitHub Actions):**
1. `lint`
2. `typecheck`
3. `test:unit` + `test:integration` (con il servizio Samba)
4. `build`
5. `test:e2e`
6. `pnpm audit`

Un workflow di release sul tag `v*` costruisce l'artefatto, il file `SHA256SUMS` e la release con il changelog.

**Definition of Done, valida per ogni fase:**
- CI verde;
- test nuovi per il codice nuovo;
- nessun TODO di sicurezza aperto;
- documentazione della fase aggiornata;
- CHANGELOG aggiornato;
- revisione dell'integrazione da parte mia (Opus) prima di passare alla fase successiva.

I criteri specifici di ogni fase sono al § 19.

## 19. Suddivisione in task per agenti Sonnet
**Coordinamento:**
- Io (Opus) faccio **Fase 1** e **Fase 2** direttamente: scaffold, contratti condivisi, schema. Sono le fondamenta su cui gli altri task si appoggiano, e parallelizzarle crea conflitti.
- Dopo la Fase 2, i task paralleli lavorano su **cartelle disgiunte**.
- Ogni task si chiude con una mia verifica d'integrazione: rilettura del diff, CI completa ed E2E.

```
F1 Scaffold+CI ──► F2 Schema+migrazioni+contratti(src/shared)
                          │
     ┌────────────────────┼─────────────────────┬──────────────────┐
     ▼                    ▼                     ▼                  ▼
T3 Auth backend      T4b UI shell+design    T6 Backup modulo   T8 Deploy (deploy/,
(src/server/auth,    system (src/client/    (src/server/backup, docs/installazione)
 authz)              components, layout)    src/cli/backup)
     │                    │                     │
     ▼                    ▼                     │
T3c UI auth (login, 2FA, sessioni) ◄─────────────┤
     │                                          │
     ▼                                          ▼
T4 Luoghi/categorie API ──► T4c UI luoghi    T6c UI backup
     │
     ▼
T5 Admin + audit API ──► T5c UI admin
                    ▼
            T7 PWA + a11y + responsive
                    ▼
            T9 Docs utente/admin, release, test finali (Opus revisiona)
```

Modello di brief per ogni agente:

| Campo | Contenuto |
|---|---|
| **Obiettivo** | Una frase |
| **Aree** | Cartelle e file permessi |
| **Non toccare** | `src/shared/**` (i contratti li cambio solo io), schema DB e migrazioni, i file degli altri task, `package.json` (le dipendenze nuove si chiedono) |
| **Vincoli** | Regole UI (shadcn, toast, nessun layout shift, icone dalla libreria scelta), nessun dominio hardcodato, nessun segreto nei log |
| **Criteri di accettazione** | Elenco verificabile |
| **Test richiesti** | Elenco con i casi specifici |
| **Output** | Commit su un branch dedicato, con un riepilogo e i limiti noti |

Esempio, **T3 Auth backend**:
- **Obiettivo:** registrazione/invito, login, policy password, Argon2id, TOTP, codici di recupero, sessioni, rate limiting, CSRF.
- **Aree:** `src/server/auth/**`, `src/server/authz/**`, `tests/**/auth*`.
- **Accettazione:** i criteri di accettazione su login, 2FA e 429; i test d'integrazione del § 18 passano; copertura dell'85% sul modulo.

## 20. Rischi e punti da chiarire
1. **Perimetro molto ampio** per un'app personale. Rischio di non chiudere mai la v1: propongo un MVP stretto (§ 21) e il resto nelle release 1.x.
2. **Registrazione aperta su Internet** = spam e bot. Raccomando l'invito dell'admin (D-V2).
3. **Recupero password senza email:** se l'admin perde password **e** 2FA **e** codici di recupero, resta solo la CLI sul server (`app admin:reset`). Va documentato. Dalla 1.3 la password si può reimpostare via email (§ 22.10c).
4. **Orologio della VM** sbagliato = TOTP rifiutati. Servono timesyncd e un controllo in `app doctor`.
5. **CGNAT o IP dinamico** nella modalità senza Cloudflare.
6. **Ripristino** = ritorno a uno stato passato: le recensioni scritte dopo il backup si perdono. Lo dice il dialog di conferma.
7. **Perdita di `APP_SECRET_KEY`** = TOTP e credenziali SMB illeggibili. Va salvata fuori dalla VM (password manager), e la documentazione lo dice in grassetto.
8. **Moduli nativi** (`better-sqlite3`, `@node-rs/argon2`): l'artefatto è legato a linux-x64 e alla versione di Node. Lo controlla lo script di update.
9. **Tile OSM / Google:** policy d'uso e costi, se si va oltre il semplice link.
10. **shadcn in evoluzione** (Radix e Base UI): fisso la versione del registry e le scelte in `components.json`.

## 21. Prossimi passi consigliati
1. Rispondi al questionario (a gruppi di 4).
2. Io aggiorno questo documento, costruisco la **matrice RBAC** e congelo lo **schema**, che poi ti chiedo di confermare.
3. Scegli il nome, poi il logo con la skill `logo-design`.
4. **MVP v0.1:**
   - Fasi 1-5: auth completa con 2FA, luoghi, categorie, admin, audit;
   - backup locale manuale e automatico;
   - deploy con Caddy;
   - documentazione minima.
5. **v0.2:** backup SMB/NAS con UI completa e ripristino, PWA rifinita, Cloudflare Tunnel documentato, documentazione completa.
6. **v1.0:** release stabile su GitHub con procedura di update e rollback collaudata.

### Priorità (Must / Should / Could)
| Must (v1.0) | Should | Could | Fuori dalla prima release |
|---|---|---|---|
| Login, 2FA, password policy, rate limiting, sessioni | Segnalazioni e moderazione | Mappa incorporata (Leaflet/OSM) | App desktop nativa |
| CRUD luoghi, categorie, valutazioni 1-5, stati | Export dei dati utente (JSON) | Google Maps Embed / Places | Foto dei luoghi (solo se confermate) |
| Ricerca, filtri, ordinamento | Elenco e revoca delle sessioni | Controllo password HIBP | Notifiche push o email |
| Admin, audit log, reset 2FA | Avviso di nuova release | Ping di monitoraggio esterno | Moderazione automatica |
| Schermata backup, backup automatici, SMB/NAS, ripristino | Link "Apri in Google Maps" | Error tracking esterno (GlitchTip/Sentry via env) | Passkey/WebAuthn |
| Personalizzazione: tema, colore principale, dimensione del testo | Densità, riduci animazioni, alto contrasto | Colore libero con correzione del contrasto | |
| PWA, responsive, accessibilità | Metriche in dashboard admin | Endpoint `/metrics` Prometheus | Multilingua |
| Deploy Debian/Proxmox con e senza Cloudflare, dominio configurabile | | | Export avanzato (CSV/KML) |
| Test e CI, release, documentazione | | | |

---

## 22. Decisioni prese (14/12/2026) — prevalgono sulle proposte dei §§ 1-21

### 22.1 Risposte
| Tema | Decisione |
|---|---|
| Nome | **Spuntino** (lo snack + la "spunta" del luogo visitato). Ospitato su un **sottodominio** del tuo dominio, es. `spuntino.tuodominio.it` |
| Database | **PostgreSQL**, sulla **stessa VM** |
| Architettura | SPA Vite + API Hono, stesso processo, repository singolo |
| Esposizione predefinita | **Cloudflare Tunnel**. Caddy senza Cloudflare e solo-LAN restano documentati e supportati |
| Ambienti | Sviluppo + produzione |
| App desktop nativa | No, solo PWA |
| Modello dei luoghi | **Liste private per utente**: voto, recensione e stato stanno sul luogo stesso |
| Account | Creati **dall'admin** con password temporanea; **cambio password obbligatorio al primo login** |
| Password dimenticata | Reset dall'admin con nuova password temporanea. Dalla 1.3 anche via email, se l'SMTP è configurato (D-V3, § 22.10c) |
| 2FA | **Obbligatoria per gli admin**; facoltativa per gli utenti, con **promemoria** finché non la attivano |
| Sessioni | Utente: 14 giorni di inattività, massimo 30. Admin: uguale (era 30 minuti, massimo 12 ore; confermato per la v1.0). Riautenticazione valida 10 minuti |
| Admin e dati degli utenti | **Sola lettura** dei luoghi altrui, con audit di ogni accesso. Nessuna modifica, nessuna impersonazione |
| Cancellazione di un utente | Disattivazione immediata, cancellazione definitiva dopo 30 giorni, annullabile nel frattempo |
| Reset 2FA | Procedura tracciata: riautenticazione dell'admin, motivo, revoca delle sessioni, nuova configurazione |
| Audit log | Conservato **90 giorni** |
| Moderatore | No |
| Segnalazioni e moderazione | Non applicabili: nessun contenuto è visibile ad altri utenti. Restano fuori dalla v1 |
| Categorie | Macro-categorie e sottocategorie comuni gestite dall'admin, più **sottocategorie personali** per ogni utente |
| Categoria in uso | Non si cancella; si può archiviare o spostarne i luoghi |
| Campi obbligatori | Nome e sottocategoria. Voto obbligatorio solo se "visitato" (vietato se "da visitare"). Recensione facoltativa |
| Duplicati | Avviso, non blocco |
| Campi extra | Indirizzo e città, link alla mappa, data di visita, coordinate, **foto** |
| Mappe | **Link "Apri in Google Maps" + mappa Leaflet/OpenStreetMap**, indirizzo → coordinate via Nominatim. Nessuna chiave a pagamento. Configurazione dall'**interfaccia admin** |
| Backup | Cifrati con **age**; download dalla UI con riautenticazione; credenziali SMB **cifrate nel DB**; client **smbclient** senza root; retention **ultimi 7 backup** (14 fino alla 1.2); ripristino dalla UI con conferma forte |
| Privacy | Privacy by design di base; export JSON per l'utente; controllo password anche con **Have I Been Pwned** (k-anonimato) |
| Cambio dominio | Solo da configurazione |
| Licenza | **AGPL-3.0** |
| Toast e UI | **Sonner** + primitive **Radix** |
| Icone | **Phosphor** |
| Stile | **Giocoso e divertente** in tutta l'app, più una **sezione giocosa** con traguardi e badge, statistiche personali e "Dove andiamo?" (estrazione casuale di un luogo da visitare) |
| Personalizzazione | Tema, colore principale (**tavolozza + colore libero**), dimensione del testo, **densità, riduci animazioni, alto contrasto, font ad alta leggibilità** |
| Lingue | **Italiano e inglese** fin dalla v1 (i18next) |
| Avviso di release | Controllo giornaliero su GitHub, **con aggiornamento avviabile dalla UI** dall'admin |
| Aggiornamento della PWA | Su conferma dell'utente |
| Dipendenze | Blocco del § 5.4 approvato, con queste modifiche: driver PostgreSQL al posto di `better-sqlite3`, più `leaflet`, `i18next` e `react-i18next` |
| Sottocategorie iniziali | La lista del § 6.3 |

### 22.2 Cosa cambia nel progetto
- **PostgreSQL** (Debian 13 fornisce la 17):
  - connessione via **socket Unix** con autenticazione `peer`, senza password del DB e senza porta TCP esposta;
  - driver `postgres` (postgres.js) per Drizzle;
  - il lock dei backup usa `pg_advisory_lock`;
  - test d'integrazione su un **Postgres reale** (service container in CI, istanza locale in sviluppo).
- **Backup e ripristino:**
  - `pg_dump -Fc`, più la cartella delle foto, più il manifest, cifrati con age;
  - verifica: `pg_restore --list`, checksum e ripristino di prova in un DB temporaneo;
  - **ripristino:** si carica il dump in un DB nuovo `spuntino_restore`, lo si verifica, poi, in manutenzione, lo si scambia con un `ALTER DATABASE … RENAME`; il DB precedente resta fino alla conferma.
- **Liste private:**
  - `places` contiene direttamente `user_id`, `status`, `rating`, `review`, `visited_on`, `address`, `city`, `map_url`, `lat`, `lng`;
  - la tabella `place_entries` sparisce, insieme a `reports` (segnalazioni non applicabili);
  - si aggiunge la tabella `place_photos`;
  - `categories` riceve un `owner_id` (null per le categorie comuni, oppure l'utente per le sottocategorie personali).
- **Foto** (nota bloccante):
  - per ridimensionarle e **togliere i dati EXIF**, che contengono la posizione GPS di casa tua, serve `sharp`, una libreria **non** compresa nel blocco approvato: te la chiederò prima della fase dei luoghi;
  - limiti proposti: 5 foto per luogo, 10 MB per foto in ingresso;
  - salvataggio in WebP sotto `/var/lib/spuntino/uploads`, incluse nei backup.
- **Have I Been Pwned:**
  - chiamata a `api.pwnedpasswords.com` con i soli primi 5 caratteri dell'hash SHA-1;
  - timeout di 3 secondi;
  - se il servizio non risponde, resta il controllo sulla lista locale e un avviso nel log. Il controllo si può disattivare da env.
- **2FA con promemoria:**
  - card fissa nel profilo;
  - toast dopo il login, al massimo una volta ogni 7 giorni, finché l'utente non attiva la 2FA.
- **Aggiornamento dalla UI.** Hai scelto di poter avviare l'update dall'interfaccia. Per rispettare il vincolo "il frontend non modifica il codice in produzione", il processo web **non** tocca mai i file:
  1. l'admin preme "Aggiorna ora" e si riautentica, oppure arriva l'orario dell'aggiornamento programmato (impostazione nel database, controllata dall'app come i backup);
  2. l'app crea soltanto un file vuoto (`/var/lib/spuntino/update/request`) e lo annota nell'audit log;
  3. un'unità systemd `spuntino-update.path` rileva la richiesta e avvia `spuntino-update.service`, un servizio separato che gira come root;
  4. il servizio (`deploy/update-runner.sh`) cancella la richiesta **senza leggerla** e lancia `update.sh` senza argomenti: installa **solo** l'ultima release del repository configurato in `/etc/spuntino/app.env` (non modificabile dalla UI);
  5. `update.sh` verifica il checksum `SHA256SUMS` dell'artefatto (l'attestazione di GitHub non viene controllata dallo script), esegue il backup, applica l'aggiornamento, controlla `/readyz` e fa il **rollback automatico** se qualcosa fallisce;
  6. l'esito e le ultime righe dell'output finiscono in `/var/lib/spuntino-update/`, una cartella di root leggibile dal gruppo `spuntino`: la UI li legge da lì e registra l'esito nell'audit log.

  Un admin compromesso può al massimo far installare l'ultima release ufficiale, non codice arbitrario né una versione scelta da lui. La procedura da CLI (§ 11.5) resta disponibile.
- **Mappe:**
  - Leaflet con le tile OSM, attribuzione obbligatoria;
  - Nominatim, nel rispetto della sua policy d'uso (massimo 1 richiesta al secondo, User-Agent identificativo; nessun autocompletamento continuo, solo il pulsante "Trova coordinate" e il tasto Cerca);
  - Photon per i suggerimenti mentre si scrive in "Cerca il locale", perché è fatto per l'autocompletamento e Nominatim lo vieta;
  - **Locali in più da Overture (release 1.3):**
    - *Perché:* Photon e Nominatim (OpenStreetMap) non conoscono molti locali. Misura in Campania: circa 15.700 locali di Overture assenti da OSM, contro i 9.854 di OSM. Si usano solo quelli con fonte Meta e confidenza di almeno 0,7;
    - *Estratti già pronti, non DuckDB sul server:* leggere il dataset Overture costa circa 16 minuti per regione e una dipendenza nativa da circa 40 MB. Un'azione GitHub mensile (`scripts/overture/extract.ts`) prepara un file per regione in una release `overture-<versione>` e il server scarica solo quello, con SHA-256 e limiti (30 MB per file, 300.000 locali);
    - *Fonte:* estratti mensili dal repository, nessuna richiesta a servizi di terzi oltre a GitHub, e nulla dell'installazione nella richiesta. Si sceglie per regione italiana, aggiornamento mensile automatico;
    - *Nei suggerimenti:* uniti a quelli di OSM, prima OSM, poi Overture senza doppioni (150 m), al massimo 8;
    - *Telefoni e siti (dalla 1.10):* in un file a parte (`overture-contacts-IT-xx.ndjson.gz`), perché i server più vecchi rifiutano un file delle regioni con campi in più. Misura di dicembre 2026: telefono nel 92-95% dei locali, sito proprio nel 30-55%. Gli orari non si salvano: Overture non li ha e OpenStreetMap li ha per il 6-22%, quindi un link apre Google Maps;
    - *Google Places escluso:* scartato per i termini d'uso delle mappe di Google in UE;
    - *Licenza:* CDLA-Permissive-2.0, con parti Apache-2.0 e CC0; credito "© OpenStreetMap contributors, Overture Maps Foundation".
  - dall'admin si possono cambiare il server delle tile e di geocoding, ad esempio verso un servizio a pagamento in futuro;
  - un'eventuale chiave Google verrebbe salvata cifrata nel DB.
- **Personalizzazione** (§ 5.7):
  - colore libero tramite un selettore, con correzione automatica di luminosità e contrasto in OKLCH;
  - il server accetta solo un esadecimale valido;
  - `user_preferences` aggiunge `accent_custom`, `font_family` (`default` | `hyperlegible`) e `locale`;
  - font Atkinson Hyperlegible ospitato in locale, quindi niente Google Fonts.
- **Stile giocoso:**
  - icone Phosphor duotone e fill, stati vuoti illustrati, micro-animazioni (spente da "riduci animazioni");
  - una piccola animazione quando si "spunta" un luogo come visitato.
- **Gamification:**
  - badge definiti nel codice e calcolati dai dati, ad esempio "Prima spunta", "10 pizzerie", "Esploratore di 5 categorie";
  - tabella `user_achievements` (`user_id`, `code`, `unlocked_at`);
  - pagina statistiche: visitati vs da visitare, voto medio, categorie, mappa dei luoghi;
  - "Dove andiamo?" estrae un luogo a caso, con filtri.
  - Priorità: **Should**, nella release dopo l'MVP. Lo stile giocoso invece è Must.
- **Dominio:** sottodominio dedicato, quindi i cookie `__Host-` restano isolati dagli altri servizi dello stesso dominio, ed è un bene.

### 22.3 Conferme finali
- **Matrice RBAC (§ 7): confermata.** Comprende la sola lettura delle sottocategorie personali da parte dell'admin (R2).
- **R1:** l'utente può cancellare da solo il proprio account, con disattivazione subito e cancellazione definitiva dopo 30 giorni.
- **`sharp`:** approvata per le foto (WebP, EXIF e GPS rimossi, massimo 10 foto per luogo dalla 1.3).
- **D-U3:** l'aspetto iniziale è **fisso nell'app**: tema di sistema, colore standard, lingua del browser. La riga "aspetto predefinito dell'istanza" esce dalla matrice e la schermata admin relativa non si fa.
- **Skill di UI installate:** si usano tutte, ciascuna per lo scopo indicato al § 22.4.
- **Prossimo passo:** schema Drizzle definitivo, scritto all'inizio della Fase 2 e da confermare prima delle migrazioni.

### 22.4 Skill di UI e design installate: dove si usano
| Skill | Uso | Fase |
|---|---|---|
| `logo-design` | Brief, 3 concept, logo, favicon, icone PWA 192/512, maskable, varianti chiara/scura | Prima della Fase 1, perché i colori del brand guidano la tavolozza |
| `ui-ux-pro-max` | Design system: tavolozza (colori principali per la personalizzazione, verificati per il contrasto), tipografia, spaziature, densità, stile giocoso; linee guida UX per form, toast e stati vuoti | Fase 1 (token CSS), poi revisione delle schermate nelle Fasi 3-7 |
| `design-taste-frontend` | Direzione artistica anti-"generico" per le schermate dell'app (dashboard, liste, admin, impostazioni), con il suo ciclo "guarda e correggi" sugli screenshot | Fasi 4-7, su ogni schermata principale |
| `accessibility` | Audit WCAG 2.2: tastiera, focus, aria-live di toast ed errori, contrasti di tutti i temi e colori, dimensione del testo | Fase 7, più un controllo veloce a fine di ogni fase UI |
| `modern-web-guidance` | Pratiche aggiornate per HTML/CSS/JS lato client: dialog, form e validazione, autofill (login, TOTP con `autocomplete="one-time-code"`), dark mode, CLS, view transitions | Prima di scrivere ogni componente lato client |
| `webapp-testing` | Verifica nel browser con Playwright: screenshot, log della console, controllo del layout shift | Verifica d'integrazione dopo ogni task UI |

**Regole per i conflitti:** le scelte della skill non possono contraddire i vincoli già decisi. Restano fissi:
- shadcn/ui + Radix, Sonner, Phosphor, niente Lucide;
- nessun layout shift;
- le preferenze di personalizzazione.

Se una skill propone qualcosa fuori da questi vincoli (un'altra libreria UI o di icone, nuovi font esterni), te lo chiedo prima.

**Agenti Sonnet:** i brief dei task UI indicheranno quali skill usare, così le stesse regole valgono per tutti.

### 22.5 Brand e design system (14/12/2026)
- **Logo:** *pin morsicato* (classico, con foro). Kit completo in `brand/final/`. Guida d'uso in `brand/final/LINEE-GUIDA.md`.
- **Colori del brand:**
  - Arancio `#E8571F`, solo per il logo;
  - Cioccolato `#2A1A14`;
  - Crema `#FFF4EC`;
  - colore principale dell'interfaccia: arancio scuro `#C55104` in chiaro, `#E15E02` in scuro.
- **Tavolozza:** 10 colori principali a tema cibo, tutti verificati per il contrasto, più il colore libero corretto in automatico (`brand/design-system/`).
- **Font:** Fredoka (titoli) + Nunito (testo), più Atkinson Hyperlegible Next come preferenza di alta leggibilità. Ospitati in locale con **pacchetti Fontsource**, approvati.
- **Design system:** `brand/design-system/DESIGN-SYSTEM.md` e `tokens.css`, da usare nella Fase 1.

### 22.6 Hosting leggero (14/12/2026)
- **Ospite:** l'app gira in un **container LXC non privilegiato** su Proxmox, non in una VM, e il CT deve essere il più leggero possibile.
- **Database:** PostgreSQL resta, sullo stesso CT, configurato al minimo: `shared_buffers=64MB`, `max_connections=20`, `work_mem=4MB`, nessuna estensione superflua. RAM indicativa del CT: **512 MB** (Node circa 100 MB, PostgreSQL circa 100 MB, cloudflared circa 30 MB, più margine). Disco: 4-8 GB più i backup.
- **Pool di connessioni:** postgres.js con al massimo 5 connessioni.
- **Argon2id:** parametri tarati con un benchmark sul CT reale. Base: m = 19 MiB, t = 2, p = 1 (minimo OWASP). Un semaforo limita a 2 gli hash in parallelo, per evitare picchi di RAM.
- **Foto:** `sharp` elabora una foto alla volta, con un limite di memoria (`sharp.concurrency(1)`, cache disattivata).
- **Effetti dell'LXC non privilegiato:**
  - niente mount CIFS: il client `smbclient` già scelto funziona senza privilegi;
  - alcune direttive di hardening systemd (`ProtectKernel*`, `PrivateDevices`, `SystemCallFilter`) possono fallire dentro l'LXC: l'unit avrà una variante per LXC, documentata;
  - gli aggiornamenti dell'OS si fanno nel CT; i backup del CT con vzdump di Proxmox restano consigliati come livello in più.
- **Niente Docker in produzione:** Node e Postgres sono installati direttamente nel CT, per stare leggeri.

### 22.7 Schema del database (14/12/2026)
- **Schema approvato:** 15 tabelle, descritte in [schema-db.md](schema-db.md).
- **Ricerca "contiene":** indice trigram con `pg_trgm` su nome, città e recensione.
- **Cancellazione di un luogo:** **cestino per 30 giorni**, poi cancellazione definitiva con le foto.
- **Database di sviluppo:** PostgreSQL 17 in Docker (`compose.dev.yaml`, porta 5434), **solo in sviluppo**.


### 22.8 Autenticazione (14/12/2026)
- **Invio automatico del codice OTP:** appena le 6 cifre sono complete (digitate, incollate o compilate dal sistema con `autocomplete="one-time-code"`), il codice viene verificato **senza premere nulla**. Vale per il login, la conferma della 2FA e la riautenticazione. Se il codice è sbagliato, il campo si svuota e riprende il focus, con il messaggio d'errore nello spazio riservato. Il pulsante resta solo per i codici di recupero.
- **TOTP scritto nel progetto** (RFC 6238 con `node:crypto`): `@oslojs/otp` è deprecata e non viene usata.
- **Argon2id:** `@node-rs/argon2` con m = 19 MiB, t = 2, p = 1 (§ 22.6).
- **Primo admin:** lo crea lo **script di installazione** (Fase 8) con `spuntino admin create <utente>`. Il comando genera una **password temporanea casuale** e la mostra una sola volta; al primo login l'admin deve cambiarla e poi configurare la 2FA. Nessuna credenziale predefinita. `spuntino admin reset-password <utente>` funziona allo stesso modo, per quando l'unico admin resta bloccato fuori.

### 22.9 Profilo e impostazioni (15/12/2026)
- **Dati facoltativi del profilo:** nome visualizzato, nome, cognome, città di casa. Li vedono solo l'utente e gli admin. La città di casa precompila i nuovi luoghi e centra la mappa.
- **Avatar:** una serie di avatar **illustrati a tema cibo** nello stile del logo, oppure una **foto** facoltativa (ridimensionata in WebP, dati EXIF e GPS rimossi con `sharp`, come le foto dei luoghi). Senza scelta: le iniziali su fondo del colore principale.
- **Navigazione:** nella barra laterale (desktop) due voci distinte, **Profilo** e **Impostazioni**. Sul telefono la barra in basso resta di 5 voci; le Impostazioni si aprono dall'ingranaggio in alto a destra nell'intestazione (aggiornato in §22.10).
- **Impostazioni:** Aspetto, Lingua, Sicurezza (2FA, sessioni attive, cambio password), Informazioni (versione).
- **Schema:** servono nuove colonne (`display_name`, `first_name`, `last_name`, `home_city`, `avatar_kind`, `avatar_key`) in una nuova migrazione, da fare insieme all'API del profilo dopo il backend dell'autenticazione.
- **Lingua:** il selettore è nella **schermata di accesso** (sempre visibile, prima del login) e diventa il **primo passo del primo accesso** (lingua → cambio della password temporanea → configurazione della 2FA). La scelta si salva in `user_preferences.locale` e vale su tutti i dispositivi; poi si cambia da Impostazioni → Lingua. Nell'app il selettore non sta più nell'intestazione né nella barra laterale.
- **Barra laterale (desktop):** Profilo in fondo, con Impostazioni subito sopra, separati dalle voci principali.

### 22.10 Luoghi, mappa e profilo (15/12/2026)
- **Mappa:** Leaflet con le tile OpenStreetMap (URL e attribuzione in `app_settings`, configurabili dall'admin). Nessuna chiave Google: il link "Apri in Google Maps" resta un semplice URL pubblico.
- **Ricerca degli indirizzi:** Nominatim tramite un proxy del server, mai direttamente dal browser. Limiti: 1 richiesta al secondo verso Nominatim per tutta l'app, 20 al minuto per utente, attesa del proprio turno fino a 2 secondi (poi 429), cache di 24 ore, timeout di 5 secondi, User-Agent `Spuntino/<versione> (+origine)`. Disattivabile dall'admin.
- **Suggerimenti mentre si scrive:** Photon (`GET /api/geocode/suggest`), dallo stesso proxy, dopo 350 ms di pausa e da 3 caratteri. Limiti propri: una richiesta ogni 250 ms per tutta l'app (attesa fino a mezzo secondo), 60 al minuto per utente, stessa cache. Senza `lang` Photon dà i nomi locali (italiano in Italia); per l'inglese si chiede `lang=en`. L'admin può spegnerli lasciando vuoto il servizio. Il Photon pubblico non ha il tag `cuisine`: alla scelta di un suggerimento il client chiede `GET /api/geocode/details?osm=N123`, cioè Nominatim `/lookup` sullo stesso oggetto OSM (una richiesta, dentro il limite di 1 al secondo, con un secondo tentativo dopo un 429), e ne prende tipo e cucina per la categoria. Nome, posizione e indirizzo restano quelli di Photon. Se Nominatim non risponde entro 3 secondi si usano solo i dati di Photon.
- **Aggiungere un luogo dalla mappa:** due modi, entrambi facoltativi. "Cerca il locale" (nome e città) e "Scegli sulla mappa" (tocco sul punto, con ricerca inversa dell'indirizzo). Si compilano nome, indirizzo, città, posizione e categoria. Il nome solo se il punto è davvero un locale (classi OSM `amenity`, `shop`, `tourism`, `leisure`, `craft`, `historic`) e se l'utente non l'ha scritto a mano. La categoria si deduce dai tag OSM (tipo e cucina) solo se non è già scelta.
- **Primo accesso:** dopo password e 2FA un passo facoltativo, mostrato una volta, propone avatar, nome visualizzato e città di casa, con "Salta per ora" sempre visibile.
- **Condivisione:** il pulsante Condividi usa la Web Share API con nome, categoria, voto, indirizzo e link a Google Maps; senza Web Share copia il testo. Nessun link pubblico: il luogo resta privato.
- **Impostazioni sul telefono:** ingranaggio nell'intestazione in alto a destra; su desktop resta in fondo alla barra laterale.
- **Sicurezza:** menu laterale (sul telefono una riga di schede) con 2FA, Password e Dispositivi, ognuna con il proprio indirizzo (`/impostazioni/sicurezza/2fa`, `/password`, `/dispositivi`).
- **Moduli:** solo i campi obbligatori sono segnati, con un asterisco (`aria-required` sul controllo); i facoltativi non hanno etichette aggiuntive. Sotto ogni campo è riservata una riga per l'errore: i messaggi corti non spostano il resto, quelli lunghi vanno a capo per intero.
- **Forma del voto (aggiunta richiesta il 15/12/2026):** preferenza in Impostazioni → Aspetto: stelle, cuori, pizze, forchette, fiammelle (icone Phosphor) oppure un'immagine dell'utente. L'immagine sta sul server come l'avatar (128×128 WebP, trasparenza conservata, metadati rimossi) ed è visibile solo all'utente; la scelta della forma, come le altre preferenze di aspetto, vale per ora sul dispositivo.

### 22.10b Visite multiple (release 1.3)
- **Perché una tabella di visite:** un luogo si visita più volte, e ogni volta ha un voto, un giorno, una recensione e foto sue. Con un solo voto sul luogo si perdeva la storia. Nasce `place_visits` (schema-db.md); il luogo tiene la media, il numero di visite e il giorno dell'ultima, così lista, filtri e ordinamenti restano veloci senza calcolare ogni volta.
- **Media arrotondata alla mezza stella:** il luogo mostra la media dei voti delle visite, arrotondata alla mezza stella, perché è la precisione con cui si vota. L'arrotondamento sale (7,5 mezze stelle diventa 8). Il voto minimo dei filtri e l'ordinamento "voto più alto" usano questa media.
- **Voti a mezze stelle da 0,5 a 5:** salvati come interi da 1 a 10, così il database non ha numeri decimali da confrontare.
- **Foto alla visita:** ogni visita ha le sue foto (massimo 10) e uno scontrino facoltativo. Le foto aggiunte quando il luogo è ancora da visitare restano del luogo (`visit_id` nullo, massimo 10). La vecchia recensione del luogo diventa "Note", valida per ogni stato.
- **Valuta per visita:** la spesa si registra per visita, in euro di partenza e con qualsiasi valuta ISO 4217 per i viaggi. Non si convertono mai le valute: la media è per valuta.
- **Top 3 e "Più visitati":** i luoghi con più visite (almeno 2), poi la media dei voti, poi l'ultima visita.
- **Migrazione `0009_visits`:** ogni luogo visitato diventa un luogo con una visita (voto per 2, recensione, giorno e foto). Niente da fare per l'admin.

### 22.10c Email e reset della password (release 1.3, chiude D-V3)
- **Email per tutti:** ogni utente deve avere un indirizzo, unico. Chi non ce l'ha lo aggiunge al prossimo accesso, in una pagina che non si può saltare (dopo il cambio della password temporanea, prima della 2FA). L'admin può scriverlo quando crea l'utente (salvato senza conferma).
- **Accesso:** con nome utente o email.
- **SMTP generico:** lo configura l'admin in Amministrazione → Email, con email di prova. Nessun fornitore fisso e nessun server di posta incluso. La password è cifrata come quelle dei NAS.
- **Con l'SMTP:** un indirizzo nuovo si conferma con un link valido 24 ore; finché non è confermato non vale per accesso e reset, e l'indirizzo vecchio continua a funzionare.
- **Senza SMTP:** l'indirizzo si salva senza conferma e per la password si chiede all'amministratore.
- **Reset:** risposta sempre uguale (non rivela se l'account esiste), link di 30 minuti e monouso, una nuova richiesta annulla il precedente, limite di frequenza, tutte le sessioni chiuse. La **2FA resta**: l'email da sola non basta per gli account che la usano.
- **Token:** salvati solo come hash; nel link stanno nel frammento (`#token=…`), così non finiscono nei log.
- **Avvisi di sicurezza (#99):** dopo un cambio di password, email o 2FA il proprietario riceve un messaggio (solo con l'SMTP attivo e a indirizzi confermati; al cambio di email anche quello vecchio).
- **Password temporanee (#100):** valgono 7 giorni; scadute, l'accesso le rifiuta (`auth.temporary_password_expired`, nel registro come accesso negato).
- **Resto:** l'admin può sempre reimpostare le password; eventi nel registro attività; l'email è nell'esportazione dei dati. Migrazione `0010_email` (schema-db.md).

### 22.11 Amministrazione e account (15/12/2026)
- **Dove:** gruppo "Amministrazione" in Impostazioni, visibile solo agli admin, con Riepilogo, Utenti, Registro attività, Mappe e Categorie comuni (`/impostazioni/amministrazione/…`). Le API sono sotto `/api/admin/*`: leggere richiede il ruolo admin, ogni modifica anche una riautenticazione recente (password + codice, 10 minuti; non per le categorie comuni) e finisce nel registro.
- **Utenti:** gli account si creano solo qui (nessuna registrazione pubblica). La password temporanea si mostra una volta sola, con il pulsante Copia, e non si salva da nessuna parte in chiaro. Un nuovo admin deve attivare la 2FA al primo accesso. Azioni: cambio ruolo, disattiva/riattiva, reimposta password, reimposta 2FA con motivo obbligatorio, elimina. Tutte chiudono le sessioni dell'utente. Un admin non può farle su se stesso da qui, e l'ultimo admin attivo non si può togliere.
- **Cancellazione:** l'account viene disattivato subito e cancellato dopo 30 giorni dalla manutenzione automatica, con luoghi, foto, categorie personali, avatar e immagine del voto. Fino ad allora un admin può annullare.
- **Luoghi degli utenti:** l'admin li vede in sola lettura solo premendo "Vedi i luoghi"; ogni consultazione va nel registro (`places.admin_view`).
- **Registro attività:** ultimi 90 giorni, dal più recente, filtri per utente (autore o destinatario), tipo ed esito, 50 voci per pagina.
- **Mappe:** URL delle tessere (https con `{z}/{x}/{y}`), attribuzione, servizio Nominatim, servizio Photon dei suggerimenti (vuoto = spento) e interruttore della ricerca indirizzi. L'origine delle tessere entra nella CSP `img-src` entro un minuto.
- **Riepilogo:** utenti attivi (admin, disattivati, in cancellazione), utenti senza 2FA, luoghi, foto e spazio occupato, accessi falliti nelle ultime 24 ore, voci del registro. Niente grafici.
- **Il proprio account (Profilo → Il tuo account):** "Esporta i miei dati" scarica un file JSON (profilo, preferenze, luoghi con recensioni, categorie personali, traguardi; le foto sono elencate ma non incluse). "Esporta con foto e scontrini" scarica un archivio ZIP con lo stesso file e le immagini. Mostra anche lo spazio occupato da foto e scontrini e l'eventuale limite, che un admin imposta nella pagina dell'utente (all'inizio nessun limite). "Elimina il mio account" chiede di riscrivere il nome utente e di riconfermare l'identità; la cancellazione segue le stesse regole dei 30 giorni.

### 22.12 Backup e ripristino (15/12/2026)
- **Cifratura:** age, con una coppia di chiavi **ricavata da `APP_SECRET_KEY`** (HKDF-SHA256 → X25519). Una sola chiave da custodire: senza di essa un backup sarebbe comunque inutile, perché i segreti 2FA e le password SMB sono cifrati con la stessa chiave. `spuntino backup identity` stampa la chiave privata per decifrare a mano un file scaricato (`age -d -i chiave.txt backup.tar.age | tar -x`). La chiave passa ad age solo tramite un file temporaneo 0600, mai sulla riga di comando.
- **Contenuto dell'archivio** (`spuntino-AAAAMMGG-HHMMSS-<tipo>.tar.age`): `manifest.json` (versione dell'app e dello schema, SHA-256 del dump), `db.dump` (`pg_dump -Fc`, senza i dati di sessioni e blocchi di accesso) e la cartella delle foto. Dopo ogni backup il dump si legge con `pg_restore --list` e l'archivio si decifra e si elenca di nuovo.
- **Destinazione locale:** cartella `BACKUP_DIR` (predefinita `/var/backups/spuntino`), non modificabile dall'interfaccia. In più, le destinazioni SMB/NAS (§22.13).
- **Pianificazione:** dentro il server, controllata ogni minuto (giornaliera o settimanale, orario del server, ultimi 7 conservati, 14 fino alla 1.2). Uno slot saltato mentre il server era spento viene recuperato una volta; salvare le impostazioni non fa partire subito il backup di oggi. `spuntino backup tick` fa lo stesso controllo per chi preferisce un timer systemd.
- **Un solo backup o ripristino alla volta,** in tutti i processi (server e CLI): lock consultivo di PostgreSQL legato a una transazione, che si libera da solo se il processo muore. I backup rimasti "in corso" dopo un crash diventano "interrotto".
- **Ripristino (cambia il §10.4 e il §22.2):** nello **stesso database, in un'unica transazione** (`BEGIN` + pulizia delle tabelle dell'app + script di `pg_restore` + `COMMIT` tramite `psql`). Se qualcosa fallisce, o l'input si interrompe, PostgreSQL annulla tutto: non serve il permesso `CREATEDB` né lo scambio di database. Prima l'API passa in 503 e poi si crea il backup `pre_restore`, così non si perde nulla di scritto nel frattempo; un backup di una versione più recente viene rifiutato, uno più vecchio viene aggiornato con le migrazioni; la cronologia dei backup resta quella attuale; un server senza NAS né cloud propri li recupera dal backup, disattivati (e, se la pianificazione è ancora quella iniziale, anche quella, spenta); la cartella delle foto viene sostituita; tutte le sessioni vengono chiuse e l'evento va nel registro dopo il ripristino.
- **Dopo un crash:** all'avvio e a ogni controllo della pianificazione, se nessuno tiene il lock, i backup rimasti "in corso" diventano "interrotto" e la manutenzione rimasta attiva si spegne (altrimenti l'API resterebbe in 503). Il backup di sicurezza non applica la pulizia "ultimi N" (potrebbe cancellare l'archivio da ripristinare): la pulizia avviene alla fine del ripristino. Se un passaggio dopo il COMMIT non riesce, l'esito lo dice (il database è già quello del backup) e indica il backup di sicurezza.
- **File non più collegati (24/12/2026):** la manutenzione, sotto lo stesso lock dei backup, sposta in `uploads-orphans/AAAA-MM-GG/` le foto più vecchie di 24 ore che il database non conosce e le cancella dopo 7 giorni. Non sposta nulla se non ne riconosce nessuna, se gli sconosciuti sono più di 20 e più della metà, o se ci sono resti di un ripristino.
- **Interfaccia:** Amministrazione → Backup. Leggere richiede il ruolo admin; eseguire, pianificare, scaricare e ripristinare anche la riautenticazione. Il ripristino chiede di scrivere `RIPRISTINA`; l'attesa, montata alla radice dell'app (fuori dal controllo dell'accesso, così resiste ai 503 e alla chiusura della sessione), segue l'esito su una rotta pubblica (`/api/maintenance/restore/<id>`, id casuale) e poi riporta all'accesso. Il Riepilogo avvisa se l'ultimo backup non è riuscito.
- **Programmi sul server:** `postgresql-client` della stessa versione del database (17), `age`, `tar`. In sviluppo su Windows `PG_TOOLS_DOCKER=<container>` usa i programmi PostgreSQL del container di sviluppo (vietato in produzione); age si installa con winget.

### 22.13 Copie sui NAS (SMB) (15/12/2026)
- **Regola 3-2-1:** il backup resta nella cartella locale e viene **copiato su ogni NAS attivo** (più destinazioni possibili). La copia avviene dentro lo stesso lock, subito dopo il backup; una copia non riuscita non fa fallire il backup, ma è segnalata nella cronologia (per destinazione) e nel Riepilogo. Il backup di sicurezza prima di un ripristino resta solo locale, così un NAS spento non blocca un ripristino.
- **Client:** `smbclient` (pacchetto Debian) come utente di servizio, senza mount e senza root. **Un'operazione per chiamata** (mkdir, put, rename, get, del) con `-E`: l'esito si legge dai codici `NT_STATUS_…` su stderr, perché l'exit code non basta (un `mkdir` rifiutato esce con 0). Codici: `smb_auth`, `smb_share`, `smb_path`, `permission`, `disk_full`, `network`, `timeout`.
- **Sicurezza:** i valori del form passano per allowlist rigide (niente `;`, `!`, virgolette, a capo, `..`, niente valori che iniziano con `-`), perché finiscono negli argomenti e nella stringa di comandi di smbclient. La cartella si passa con `-D` (argv). La password è cifrata nel DB (AES-256-GCM, `APP_SECRET_KEY`), non torna mai al client e va a smbclient solo in un file di credenziali 0600 temporaneo; se cambiano server, cartella, utente o dominio va riscritta, così una sessione elevata non può mandare la password salvata a un altro server. Sul NAS l'app tocca solo i nomi che scrive lei.
- **Copia e verifica:** `put` da stdin come `<nome>.part`, `rename` al nome finale, poi rilettura con `get … -` e confronto dell'SHA-256 con quello del backup. Fino a **3 tentativi** (attese di 2 e 4 secondi) solo per errori di rete e timeout.
- **Retention:** gli ultimi N backup riusciti su ogni destinazione (lo stesso N della cartella locale). Un backup sparisce dalla cronologia quando non ne resta nessuna copia; un NAS irraggiungibile tiene le copie vecchie fino alla volta successiva.
- **Download e ripristino dal NAS:** se il file locale non c'è più, si usa una copia verificata su un NAS attivo, scaricata in una cartella temporanea e controllata con l'SHA-256 prima di tutto il resto.
- **Prova della connessione:** accesso, creazione delle cartelle mancanti, scrittura, rilettura e cancellazione di un file di prova entro 10 secondi; l'esito resta sulla destinazione e va nel registro (mai la password).
- **Sviluppo e test:** NAS di prova Samba in Docker (`pnpm nas:up`, profilo `nas`); su Windows smbclient gira dentro il container (`SMB_TOOLS_DOCKER`, vietato in produzione). In CI un container Samba e il pacchetto smbclient; la password di prova contiene spazi e simboli apposta.

### 22.13b Copie sul cloud (rclone) (release 1.3)
- **rclone:** un solo programma per Google Drive, OneDrive, Dropbox e S3 (Cloudflare R2). Si installa dal pacchetto Debian, con `install.sh` e con l'aggiornamento.
- **Configurazione incollata nel pannello:** l'admin la crea con `rclone config` sul suo PC. Niente terminale sul server e nessuna app OAuth nostra da registrare e mantenere. È salvata cifrata (AES-256-GCM) e non torna mai al client.
- **Tipi permessi:** solo `drive`, `onedrive`, `dropbox` e `s3`, una sola sezione, rinominata `[spuntino]`. Gli altri (`local`, `alias`, `sftp`, `union`, `crypt`…) potrebbero raggiungere il disco del server o altri host.
- **Token rinnovati:** se rclone rinnova il token (OneDrive, Dropbox), Spuntino lo salva di nuovo cifrato.
- **Niente `crypt` di rclone:** gli archivi sono già cifrati con age.
- **Stesse regole del NAS:** copia dopo il backup, verifica, ultimi N, download e ripristino dalla copia; un errore non fa fallire il backup.
- **Sviluppo e test:** un S3 finto (MinIO) al posto del servizio vero.

### 22.14 PWA, accessibilità e responsive (16/12/2026)
- **Service worker:** `vite-plugin-pwa` (Workbox, solo in build), `generateSW` con `registerType: 'prompt'`. Precache dell'app shell (JS, CSS, HTML, icone, font); `navigateFallback` su `index.html` tranne `/api`, `/healthz`, `/readyz`; nessuna cache a runtime, quindi le risposte delle API (dati privati) non vengono mai salvate. `cleanupOutdatedCaches`. Registrazione con `workbox-window` in `src/client/lib/pwa.ts`, solo nella build di produzione.
- **Manifest:** `id`, `start_url` e `scope` relativi (`/`), `display: standalone`, icone 192, 512 e maskable 512. Nessun dominio, controllato anche in e2e.
- **Cache HTTP:** `/assets/*` (nomi con hash) immutabili per un anno; tutti gli altri file statici (`sw.js`, manifest, icone, `index.html`) `no-cache`, così una release viene vista subito.
- **Aggiornamento:** toast persistente "Nuova versione disponibile → Aggiorna"; si applica solo al clic (mai mentre si scrive), altrimenti alla prossima apertura a freddo. Controllo ogni ora e quando l'header `X-App-Version` di una risposta API è diverso dalla versione del client (`__APP_VERSION__`).
- **Offline:** riga "Sei offline" nella regione di stato riservata; avvio senza rete: l'app shell si apre dalla cache e mostra "Sei offline", poi riprova da sola quando torna la connessione.
- **Installazione:** scheda "Installa l'app" in Impostazioni con il prompt del browser (Chromium); su iPhone e iPad i passi Condividi → Aggiungi alla schermata Home; nascosta se l'app è già installata o il browser non lo permette.
- **Accessibilità (WCAG 2.2 AA):** audit automatico in e2e (`tests/e2e/a11y.spec.ts`) con le regole axe A/AA di WCAG 2.0, 2.1 e 2.2 su tutte le schermate in tema chiaro, scuro e alto contrasto, e su tutti i 10 colori principali; riflusso a 320 px con il testo più grande; focus mai coperto dalla barra in basso; link "Vai al contenuto". I controlli automatici coprono solo una parte di WCAG: tastiera e lettore di schermo restano da provare a mano.
- **Sessione admin:** uguale a quella degli utenti (14 giorni di inattività, 30 al massimo), confermato per la v1.0 (§ 9).
- **Dati finti:** `pnpm dev:seed` riempie il database di sviluppo (solo locale) con utenti e luoghi inventati.

### 22.15 Deploy, aggiornamenti e avviso di nuova versione (16/12/2026)
- **Scelte:** PostgreSQL 17 sulla stessa VM; Node.js dentro la release (aggiornamento e rollback atomici, nessuna versione sbagliata sul server); `install.sh` configura anche Caddy, `ufw` e orologio/aggiornamenti automatici. L'hardening di SSH resta nella guida (`docs/installazione.md` § 8): un errore chiuderebbe fuori dal server.
- **Release:** `deploy/package-release.sh` (solo Linux x64, in CI) crea `spuntino-vX.Y.Z-linux-x64.tar.gz` con `node_modules` di produzione piatti (`node-linker=hoisted`, senza symlink) e il Node.js della stessa versione dei test, verificato con `SHASUMS256.txt` firmato (chiavi di `nodejs/release-keys`). Il workflow `release.yml` parte dal tag `vX.Y.Z`, aggiunge l'attestazione di provenienza e crea una release **in bozza**: si pubblica a mano.
- **Database senza password:** `DATABASE_URL=postgres://spuntino@localhost/spuntino?host=/var/run/postgresql`; postgres.js e `pg_dump`/`psql` usano lo stesso socket.
- **CLI:** `/usr/local/bin/spuntino` gira sempre come utente `spuntino` con `node --env-file=/etc/spuntino/app.env`, come il servizio (un solo parser della configurazione, file sempre dell'utente giusto). `spuntino doctor` controlla configurazione, database, migrazioni, strumenti dei backup, cartelle e orologio.
- **Aggiornamento:** ordine stop → backup `pre_update` con la release vecchia → symlink → start → `/readyz`; se non risponde, rollback automatico con ripristino del database quando il numero di migrazioni è cresciuto. Si tengono le ultime tre release.
- **Proxy:** Caddy inoltra `Host` e `Origin` invariati e imposta `X-Forwarded-For` (con `TRUST_PROXY=loopback` vale l'ultimo hop). Esempi per Nginx (sostituire, non accodare `X-Forwarded-For`), Cloudflare Tunnel e LAN (DNS-01 o `tls internal`).
- **Test del deploy in CI** (`tests/deploy/ci-deploy.sh`, job `deploy`): installazione vera su una macchina con systemd, login HTTPS tramite Caddy, rifiuto di un'`Origin` estranea, IP del client letto da `X-Forwarded-For`, backup e `smbclient` dentro la stessa sandbox del servizio, aggiornamento con una migrazione nuova, rollback con ripristino, rollback automatico di una release che non parte, checksum errato. `shellcheck` su tutti gli script.
- **Avviso di nuova versione:** `UpdateChecker` chiede una volta al giorno `api.github.com/repos/<UPDATE_CHECK_REPO>/releases/latest` (primo controllo un minuto dopo l'avvio) con un `User-Agent` generico: nessun dominio, versione o cookie. Attivo di default solo in produzione, `off` lo disattiva. Gli admin vedono "È disponibile la versione X.Y.Z" nel Riepilogo con il link alle note e quello alla pagina Aggiornamenti; in Impostazioni → Informazioni tutti hanno il link alle novità della versione installata.
