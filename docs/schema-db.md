# Schema del database

**Stato:** approvato il 14/12/2026, Fase 2. Codice in `src/server/db/schema.ts`: i due file vanno tenuti allineati.

PostgreSQL 17 con Drizzle ORM. Migrazioni in `drizzle/`: `0000` estensione `pg_trgm`, `0001` tabelle, `0002` dati iniziali (categoria "Cibo" con 15 sottocategorie, righe delle impostazioni). Si applicano solo in avanti, all'avvio dell'app o con `spuntino db migrate`.

## Convenzioni
- **ID:** UUIDv7, generati dall'app. Sono ordinati nel tempo, quindi gli inserimenti restano veloci, e non rivelano quanti record esistono.
- **Date e ore:** `timestamptz`. La data della visita è una `date` senza ora.
- **Chiavi esterne:** ognuna dichiara cosa succede alla cancellazione del record collegato.
- **Segreti, mai in chiaro:**
  - password → hash Argon2id;
  - sessione → SHA-256 del token;
  - segreto TOTP e password SMB → cifrati AES-256-GCM con la chiave in env (`APP_SECRET_KEY`).
- **Regole nel database:** le regole importanti sono anche vincoli `CHECK`, così valgono qualunque cosa faccia il codice.

## Tabelle

### Account e accesso
| Tabella | Contenuto | Note |
|---|---|---|
| `users` | Nome utente, hash della password, ruolo (`user`/`admin`), stato (`active`/`disabled`/`pending_deletion`), cambio password obbligatorio, configurazione 2FA obbligatoria, ultimo promemoria 2FA, richiesta di cancellazione e data di cancellazione definitiva | Nome utente minuscolo, 3-32 caratteri `a-z 0-9 . _ -`. Nessuna email. Dalla migrazione `0003`: nome visualizzato, nome, cognome, città di casa (tutti facoltativi) e avatar (`avatar_kind` iniziali, illustrazione o foto, con `avatar_key` presente solo se non sono le iniziali, garantito da un `CHECK`). Dalla migrazione `0004`: `rating_image_key`, l'immagine scelta per disegnare i voti |
| `sessions` | Hash del token, scadenze per inattività e assoluta, 2FA completata, riautenticazione valida fino a, user agent abbreviato, IP troncato | Cancellare un utente cancella le sue sessioni |
| `totp_credentials` | Segreto TOTP cifrato, data di conferma, ultimo passo usato | L'ultimo passo usato impedisce di riusare lo stesso codice |
| `recovery_codes` | 10 codici salvati come hash, data d'uso | |
| `auth_throttle` | Contatori dei tentativi falliti (5 in 10 minuti → 429) | Nel DB, così sopravvivono a un riavvio |

### Categorie e luoghi
| Tabella | Contenuto | Note |
|---|---|---|
| `categories` | Macro-categorie e sottocategorie, su 2 livelli | Senza proprietario = comune, gestita dall'admin, con nome tradotto in it/en (le categorie iniziali tramite chiave i18n, quelle create dall'admin con `name_en`, dalla migrazione `0003`). Con proprietario = sottocategoria personale. Non si cancella se è usata da un luogo: si archivia |
| `places` | Utente, sottocategoria, nome, stato, voto, recensione (massimo 5.000 caratteri), data della visita, indirizzo, città, link mappa, coordinate, testo di ricerca, data di spostamento nel cestino | **Vincoli:** voto 1-5 obbligatorio se "visitato" e vietato se "da visitare"; data della visita solo se visitato; coordinate valide e sempre in coppia |
| `place_photos` | Foto WebP: nome del file, dimensioni, ordine | Massimo 10 per luogo. Cancellare il luogo cancella le foto |

### Preferenze e gioco
| Tabella | Contenuto |
|---|---|
| `user_preferences` | Tema, colore principale (tavolozza o esadecimale libero), dimensione del testo, densità, riduci animazioni, alto contrasto, font, lingua |
| `user_achievements` | Badge sbloccati e data. I badge sono definiti nel codice |

### Audit, backup e impostazioni
| Tabella | Contenuto | Note |
|---|---|---|
| `audit_log` | Data, autore, azione, oggetto, IP troncato, esito, metadati senza segreti | **Senza chiavi esterne**, di proposito: le voci restano anche dopo la cancellazione dell'utente. Conservate 90 giorni |
| `backup_destinations` | Cartella locale o share SMB (host, share, percorso, dominio, utente, password cifrata), esito dell'ultimo test | La password non torna mai al browser |
| `backup_settings` | Riga unica: attivo, giornaliero o settimanale, orario, giorno, ultimi N da tenere (14), destinazioni | Letta dal timer systemd |
| `backup_runs` | Cronologia: tipo (manuale, pianificato, prima del ripristino, prima dell'aggiornamento), esito, file, dimensione, SHA-256, versioni, errore classificato | |
| `app_settings` | Riga unica: server delle tile e del geocoding, controllo aggiornamenti, ultima release vista, modalità manutenzione | Il **dominio non sta qui**: solo in env |

### Locali in più (Overture)
Dalla migrazione `0008_overture`.

| Tabella | Contenuto | Note |
|---|---|---|
| `overture_places` | ID GERS di Overture, regione, nome, tipo, cucina, coordinate, indirizzo, città, CAP, testo di ricerca | Dati comuni a tutti, senza proprietario. Indice GIN trigram su `search_text` e indice su `region`. **I dati non entrano nei backup**: si riscaricano. Una regione come la Campania pesa pochi MB |
| `overture_regions` | Regione, release Overture, numero di locali, data dell'importazione, stato (`pending`/`importing`/`ok`/`failed`), codice dell'errore | Le regioni scelte dall'admin. Questa tabella entra nel backup: dopo un ripristino il server riscarica da sola le regioni scelte |

## Cancellazioni
- **Luogo:** finisce nel **cestino** (`deleted_at`) e si può recuperare per 30 giorni. Poi un job giornaliero lo cancella definitivamente, insieme alle sue foto.
- **Account:** cancellato definitivamente 30 giorni dopo la richiesta. Si cancellano a cascata sessioni, 2FA, preferenze, badge, luoghi, foto e sottocategorie personali. L'audit log resta, con l'ID pseudonimo, fino alla scadenza dei 90 giorni.
- **Categoria in uso:** la cancellazione è bloccata dal database (`RESTRICT`).

## Indici
Ogni ricerca dell'utente parte dai **suoi** luoghi, quindi gli indici cominciano tutti da `user_id`.

| Indice | Velocizza |
|---|---|
| `places (user_id, status)` | Le liste "da visitare" e "visitati", i contatori, "Dove andiamo?" |
| `places (user_id, category_id)` | I filtri per categoria e le statistiche |
| `places (user_id, name_normalized)` | La ricerca per nome che inizia con… e l'avviso dei duplicati |
| `categories (parent_id)` e slug unici | L'elenco delle sottocategorie |
| `sessions (user_id)`, `sessions (absolute_expires_at)` | "Le tue sessioni" e la pulizia delle scadute |
| `audit_log (at)`, `(actor_id, at)`, `(target_type, target_id)` | I filtri dell'audit e la retention |
| `backup_runs (started_at)`, `(destination_id)` | Cronologia e retention dei backup |
| `place_photos (place_id)` | Le foto di un luogo |
| `recovery_codes (user_id)` | Il login con un codice di recupero |

`name_normalized` contiene il nome in minuscolo e senza accenti, così "Caffè" e "caffe" coincidono.

**Ricerca "contiene":** l'indice trigram `places_search_trgm_idx` (GIN, estensione `pg_trgm`) copre `search_text`, cioè nome, città e recensione in minuscolo e senza accenti. "stacch" trova "Pistacchio strepitoso" e "gia" trova "Gelateria Già". L'app aggiorna `search_text` a ogni modifica del luogo. `pg_trgm` è un'estensione "trusted": la crea il proprietario del database, senza superuser.

| Indice | Velocizza |
|---|---|
| `places_search_trgm_idx` | La ricerca "contiene" su nome, città e recensione |
| `places (user_id, deleted_at)`, solo sulle righe nel cestino | La pagina del cestino e la cancellazione dopo 30 giorni |
