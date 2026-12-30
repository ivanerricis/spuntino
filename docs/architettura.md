# Architettura

Una pagina per orientarsi nel codice prima di cambiarlo. Le decisioni e i loro motivi stanno nell'[analisi](analisi.md) (§ 22), le tabelle nello [schema del database](schema-db.md), le regole delle rotte nella [pagina sull'API](api.md).

## Un solo processo

Spuntino è un server Node.js (Hono) che risponde all'API sotto `/api` e serve il client React già compilato. Accanto ha PostgreSQL e una cartella per foto, scontrini e backup. Davanti c'è un proxy o Cloudflare Tunnel, che gestisce HTTPS: l'indirizzo pubblico arriva all'app solo da `APP_BASE_URL`.

I lavori periodici girano nello stesso processo, avviati da `src/server/main.ts`: pulizia dei dati scaduti, backup programmati, aggiornamenti, dati di Overture. La riga di comando (`src/cli/`) usa gli stessi servizi.

## Dove sta cosa

| Cartella | Contenuto |
|---|---|
| `src/shared/` | Schemi Zod, tipi delle risposte e limiti, usati da client e server |
| `src/server/<area>/` | Rotte e logica di un'area: `places`, `lists`, `categories`, `profile`, `maps`, `media`, `backup`, `email`, `admin`… |
| `src/server/auth/` e `authz/` | Chi sei (sessioni, 2FA, password) e cosa puoi fare (`can.ts`) |
| `src/server/http/` | Errori, controllo dell'origine, validazione |
| `src/server/db/` | Schema Drizzle e migrazioni all'avvio; i file SQL sono in `drizzle/` |
| `src/client/routes/` | Una pagina per file |
| `src/client/components/` | Componenti; in `ui/` quelli di shadcn |
| `src/client/lib/` | Chiamate all'API, cache (TanStack Query), preferenze, funzioni senza interfaccia |
| `src/client/i18n/locales/` | Testi in italiano e in inglese |
| `deploy/` | Installazione, aggiornamento e ritorno alla versione precedente (bash, systemd) |
| `site/` | Documentazione pubblica, in italiano e in inglese |

## Il viaggio di una richiesta

L'ordine è in `src/server/app.ts` e conta:

1. identificativo della richiesta, header di sicurezza, registro degli accessi (senza query né contenuto);
2. blocco durante la manutenzione: un ripristino risponde 503 a tutti;
3. controllo dell'origine (CSRF), poi tipo e dimensione del contenuto;
4. sessione dal cookie, poi eventuali passaggi obbligatori ancora da completare (password, email, 2FA);
5. la rotta: permesso con `can()`, validazione con lo schema Zod, query;
6. gli errori lanciati come `ApiException` diventano la risposta JSON in un punto solo.

## Regole che attraversano il codice

- **I dati sono di chi li ha scritti:** ogni query sui luoghi filtra per utente. Un luogo altrui risponde 404, non 403: non si deve sapere che esiste.
- **Liste condivise** (`src/server/lists/`): l'unica eccezione alla regola qui sopra. Ogni rotta passa da `membership()` in `access.ts` (chi non è nella lista riceve 404, anche per liste che non esistono) e solo `opinions.ts` decide di chi si vedono voto, recensioni e foto: le proprie sempre, quelle degli altri se sono ancora nella lista, hanno acceso l'interruttore, hanno l'account attivo e il luogo non è nel cestino. Conteggi, filtri e foto usano la stessa regola, così nulla rivela dove è stato chi tiene le opinioni spente. Le foto degli altri passano da rotte sotto `/api/lists`, senza cache.
- **Le regole importanti stanno anche nel database,** come vincoli: valgono pure se il codice sbaglia.
- **File e database:** il file si scrive prima della riga che lo cita, e si cancella dopo. Quelli rimasti senza riga li mette da parte la pulizia periodica.
- **Backup e ripristino** condividono un blocco nel database, valido anche per la riga di comando: ne gira uno solo alla volta.
- **Senza rete** il client apre lo stesso, ma non mostra i luoghi: il service worker conserva i file dell'app, mai le risposte dell'API. Fa eccezione chi accende "Leggi senza rete" (`src/client/lib/offline.ts`): la pagina tiene in una sola cache del browser una copia dei luoghi e delle miniature, in sola lettura. Quando il server non risponde, `withCopy` risponde con quella, con gli stessi filtri e ordini del server (`src/shared/local-places.ts`, confrontati in `tests/integration/offline.test.ts`). La copia sparisce con la sessione, spegnendo l'opzione e dopo 30 giorni.
- **Liste senza rete:** la stessa copia tiene le liste di cui si fa parte. `GET /api/lists/offline` dà per ogni lista un'impronta del contenuto, `GET /api/lists/offline/details?ids=` (al massimo 20) nome, persone senza foto profilo e dati comuni dei luoghi con il proprio `myPlaceId` (`lists/copy-routes.ts`). Le opinioni degli altri non escono dal server, nemmeno un «provato» o un conteggio, e l'impronta non cambia quando qualcuno visita, vota o accende l'interruttore. Voto e visite proprie vengono dai propri luoghi già in copia (`src/shared/local-lists.ts`, confrontato con il server in `tests/integration/list-copy.test.ts`). Se la parte delle liste fallisce, i luoghi si salvano lo stesso; le liste hanno una data propria, per non superare i 30 giorni. Senza rete le pagine tolgono subito le opinioni altrui anche dai dati già in memoria (`routes/lists/own-only.tsx`), finché il server non risponde di nuovo.

## Le prove

| Comando | Cosa prova |
|---|---|
| `pnpm test:unit` | Funzioni, senza database |
| `pnpm test --project dom` | Componenti e pagine in jsdom, con l'API finta di `src/client/test/harness.tsx` |
| `pnpm test:integration` | API e servizi su PostgreSQL vero (`pnpm db:up`); quelle su NAS e cloud usano `pnpm nas:up` e `pnpm cloud:up` |
| `pnpm test:e2e` | L'app compilata in Chromium (computer e telefono) e WebKit, il motore di iPhone e iPad |

La CI le esegue tutte, su due indirizzi diversi per le prove nel browser, poi installa, aggiorna e riporta indietro un pacchetto vero. Il codice nuovo va coperto almeno al 90%.
