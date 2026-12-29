# Schema del database

**Stato:** approvato il 14/12/2026, Fase 2. Codice in `src/server/db/schema.ts`: i due file vanno tenuti allineati.

PostgreSQL 17 con Drizzle ORM. Migrazioni in `drizzle/`: `0000` estensione `pg_trgm`, `0001` tabelle, `0002` dati iniziali (categoria "Cibo" con 15 sottocategorie, righe delle impostazioni), `0003_profile` profilo, `0004_rating_image` immagine dei voti, `0005_backup_copies` copie dei backup, `0006_suggest_url` suggerimenti degli indirizzi, `0007_update_settings` aggiornamenti dal pannello, `0008_overture` locali Overture, `0009_visits` visite multiple, `0010_email` email e reset della password, `0011_cloud_backup` copie sul cloud, `0012_keep_7` ultimi 7 backup, `0013_status_before_deletion` stato prima della cancellazione, `0014_drop_unused_columns` toglie quattro colonne mai usate, `0015_user_limits` scadenza della password temporanea e spazio massimo per utente, `0016_user_preferences_app` preferenze dell'app sull'account, `0017_place_tags` etichette dei luoghi (`places.tags`, al massimo 10; quelle di un utente sono quelle sui suoi luoghi, non c'è una tabella a parte), `0018_place_contacts` telefono e sito dei luoghi e dei locali di Overture, `0019_shared_lists` liste condivise (solo tabelle nuove). Si applicano solo in avanti, all'avvio dell'app o con `spuntino db migrate`.

## Convenzioni
- **ID:** UUIDv7, generati dall'app. Sono ordinati nel tempo, quindi gli inserimenti restano veloci, e non rivelano quanti record esistono.
- **Date e ore:** `timestamptz`. La data della visita è una `date` senza ora.
- **Chiavi esterne:** ognuna dichiara cosa succede alla cancellazione del record collegato.
- **Segreti, mai in chiaro:**
  - password → hash Argon2id;
  - sessione → SHA-256 del token;
  - link mandati per email → solo l'hash del token;
  - segreto TOTP, password SMB, password SMTP e configurazione di rclone → cifrati AES-256-GCM con la chiave in env (`APP_SECRET_KEY`).
- **Regole nel database:** le regole importanti sono anche vincoli `CHECK`, così valgono qualunque cosa faccia il codice.

## Tabelle

### Account e accesso
| Tabella | Contenuto | Note |
|---|---|---|
| `users` | Nome utente, hash della password, ruolo (`user`/`admin`), stato (`active`/`disabled`/`pending_deletion`), cambio password obbligatorio, configurazione 2FA obbligatoria, ultimo promemoria 2FA, richiesta di cancellazione, data di cancellazione definitiva e stato a cui tornare se viene annullata (dalla migrazione `0013`) | Nome utente minuscolo, 3-32 caratteri `a-z 0-9 . _ -`. Dalla migrazione `0010`: `email` (unica, in minuscolo), `email_verified_at` (data di conferma) e `pending_email` (nuovo indirizzo in attesa di conferma). Dalla migrazione `0003`: nome visualizzato, nome, cognome, città di casa (tutti facoltativi) e avatar (`avatar_kind` iniziali, illustrazione o foto, con `avatar_key` presente solo se non sono le iniziali, garantito da un `CHECK`). Dalla migrazione `0004`: `rating_image_key`, l'immagine scelta per disegnare i voti. Dalla migrazione `0015`: `temporary_password_expires_at` (fine validità della password temporanea; vuota = nessuna scadenza) e `storage_limit_mb` (spazio massimo per foto e scontrini in MB; vuoto = nessun limite) |
| `sessions` | Hash del token, scadenze per inattività e assoluta, 2FA completata, riautenticazione valida fino a, user agent abbreviato, IP troncato | Cancellare un utente cancella le sue sessioni |
| `totp_credentials` | Segreto TOTP cifrato, data di conferma, ultimo passo usato | L'ultimo passo usato impedisce di riusare lo stesso codice |
| `recovery_codes` | 10 codici salvati come hash, data d'uso | |
| `auth_throttle` | Contatori dei tentativi falliti (5 in 10 minuti → 429) | Nel DB, così sopravvivono a un riavvio |
| `email_tokens` | Utente (`user_id`), tipo (`kind`: `verify_email` o `reset_password`), hash del token (`token_hash`), indirizzo (`email`), scadenza (`expires_at`), uso (`used_at`), creazione (`created_at`) | Dalla migrazione `0010`. Cancellare l'utente cancella i suoi token. Il token in chiaro non si salva |

### Categorie e luoghi
| Tabella | Contenuto | Note |
|---|---|---|
| `categories` | Macro-categorie e sottocategorie, su 2 livelli | Senza proprietario = comune, gestita dall'admin, con nome tradotto in it/en (le categorie iniziali tramite chiave i18n, quelle create dall'admin con `name_en`, dalla migrazione `0003`). Con proprietario = sottocategoria personale. Non si cancella se è usata da un luogo: si archivia |
| `places` | Utente, sottocategoria, nome, stato, voto medio, numero di visite, data dell'ultima visita, note (massimo 5.000 caratteri), indirizzo, città, link mappa, telefono e sito (solo http e https), coordinate, etichette (`tags`, al massimo 10), testo di ricerca, data di spostamento nel cestino | Dalla migrazione `0009`: `review` è diventata `notes` (valgono per ogni stato); `rating` è la **media dei voti delle visite**, in mezze stelle (1-10), tenuta dall'app; `visited_on` è il giorno dell'ultima visita; `visit_count` è nuovo. **Vincoli:** voto e numero di visite coerenti con lo stato (nessuna visita se "da visitare", almeno una se "visitato"); coordinate valide e sempre in coppia |
| `place_visits` | Visite di un luogo: luogo, giorno (facoltativo), voto, recensione, importo speso e valuta, scontrino (chiave del file, larghezza, altezza, dimensione), date di creazione e modifica | Dalla migrazione `0009`. Cancellare il luogo cancella le visite (`CASCADE`). **Vincoli:** voto in mezze stelle da 1 a 10 (0,5-5 stelle); recensione al massimo 5.000 caratteri; importo (`spent_cents`) e valuta (`currency`) insieme o nessuno dei due; valuta ISO 4217, 3 lettere maiuscole; i quattro campi dello scontrino (`receipt_key`, `receipt_width`, `receipt_height`, `receipt_size`) tutti presenti o tutti assenti |
| `place_photos` | Foto WebP: nome del file, dimensioni, ordine, visita (`visit_id`) | Massimo 10 per luogo (foto del luogo, `visit_id` nullo) e 10 per visita. Dalla migrazione `0009`: `visit_id` è una chiave esterna facoltativa su `place_visits`. Cancellare il luogo o la visita cancella le foto |

### Liste condivise
Dalla migrazione `0019_shared_lists`. Le date non hanno un valore predefinito nel database: le scrive sempre l'app.

| Tabella | Contenuto | Note |
|---|---|---|
| `lists` | Nome (1-60), proprietario (`owner_id`), link di invito (`invite_hash`, `invite_box`, `invite_expires_at`) | Il proprietario non si può cancellare finché la lista è sua (`RESTRICT`): prima passa a un'altra persona. Del link si tengono l'hash SHA-256 e una copia cifrata (AES-256-GCM) per poterlo mostrare di nuovo nei 7 giorni di validità. I tre campi ci sono tutti o nessuno |
| `list_members` | Lista, utente, `share_opinions` (falso di base), `last_seen_at`, `joined_at` | Chiave (lista, utente). `share_opinions` dice se gli altri vedono voto, recensioni e foto delle visite di quella persona |
| `list_invites` | Lista, nome utente scritto, utente (`user_id`, vuoto se il nome non esiste), `refused_at`, scadenza a 30 giorni | Un solo invito per lista e nome. Chi ha invitato vede solo nome e scadenza: un nome inesistente e un rifiuto sono uguali a un invito in attesa |
| `list_places` | Lista, categoria **comune** (macro o sottocategoria), nome, nome normalizzato, indirizzo, città, link mappa, telefono, sito, coordinate, chi l'ha aggiunto (`added_by`), `removed_at`, date | È una copia dei dati comuni: niente voto, note, etichette, foto o spese. Un luogo tolto resta un giorno (`removed_at`) per poterlo rimettere con i collegamenti di tutti |
| `list_place_links` | Riga della lista, lista, utente, luogo personale (`place_id`) | Chiave (riga, utente) e un luogo personale al massimo su una riga per lista. Si cancella con il luogo personale e quando la persona esce dalla lista (chiave esterna su `list_members`) |

### Preferenze e gioco
| Tabella | Contenuto |
|---|---|
| `user_preferences` | Lingua e, dalla migrazione `0016`, `app`: le scelte di Aspetto come le manda l'app (JSON piccolo e piatto). Le colonne di tema, colore, testo, densità, animazioni, contrasto e font vengono dalla prima versione e non sono mai state usate |
| `user_achievements` | Badge sbloccati e data. Codici in `src/shared/achievements.ts`, calcolati da luoghi e visite: la riga nasce quando un badge è raggiunto e resta anche se poi i luoghi vengono eliminati |

### Audit, backup e impostazioni
| Tabella | Contenuto | Note |
|---|---|---|
| `audit_log` | Data, autore, azione, oggetto, IP troncato, esito, metadati senza segreti | **Senza chiavi esterne**, di proposito: le voci restano anche dopo la cancellazione dell'utente. Conservate 90 giorni |
| `backup_destinations` | Tipo (`kind`: `local`, `smb` o `cloud`). Cartella locale, share SMB (host, share, percorso, dominio, utente, password cifrata) o cloud (`cloud_config_enc`: sezione rclone cifrata; `cloud_backend`: `drive`, `onedrive`, `dropbox` o `s3`; `cloud_provider`: provider S3, facoltativo; `cloud_path`: cartella, per S3 bucket e cartella), esito dell'ultimo test | Dalla migrazione `0011`: tipo `cloud` e colonne `cloud_*`. Il `CHECK` richiede per il cloud configurazione, tipo di servizio e cartella. Password e configurazione non tornano mai al browser |
| `backup_settings` | Riga unica: attivo, giornaliero o settimanale, orario, giorno, ultimi N da tenere (7; 14 fino alla 1.2) | Letta dal server, che controlla da solo se un backup è dovuto |
| `backup_runs` | Cronologia: tipo (manuale, pianificato, prima del ripristino, prima dell'aggiornamento), esito, file, dimensione, SHA-256, versioni, errore classificato | |
| `backup_copies` | Copia di un backup su un NAS o un cloud: backup (`run_id`), destinazione (`destination_id`), esito, inizio, data della verifica (`verified_at`), tentativi, errore classificato | Dalla migrazione `0005`. Una sola per backup e destinazione. Cancellare il backup o la destinazione cancella le sue copie |
| `update_settings` | Riga unica: aggiornamento programmato attivo, frequenza, orario, giorno, ultima esecuzione prevista, ultima richiesta e chi l'ha fatta, ultimo esito già nel registro | Dalla migrazione `0007`. L'aggiornamento lo fa root tramite systemd: qui c'è solo quando chiederlo |
| `email_settings` | Riga unica: attivo (`enabled`), server, porta, sicurezza, utente, password cifrata (`password_enc`), indirizzo e nome del mittente (`from_address`, `from_name`), `updated_at` | Dalla migrazione `0010`. La password non torna mai al browser |
| `app_settings` | Riga unica: server delle tile e del geocoding, ultima release dei dati Overture, modalità manutenzione | Il **dominio non sta qui**: solo in env |

### Locali in più (Overture)
Dalla migrazione `0008_overture`.

| Tabella | Contenuto | Note |
|---|---|---|
| `overture_places` | ID GERS di Overture, regione, nome, tipo, cucina, coordinate, indirizzo, città, CAP, telefono, sito, testo di ricerca | Dati comuni a tutti, senza proprietario. Indice GIN trigram su `search_text` e indice su `region`. **I dati non entrano nei backup**: si riscaricano. Una regione come la Campania pesa pochi MB |
| `overture_regions` | Regione, release Overture, numero di locali, data dell'importazione, stato (`pending`/`importing`/`ok`/`failed`), codice dell'errore, `contacts_checked` (telefoni e siti già cercati nella release: se è falso la regione si riscarica) | Le regioni scelte dall'admin. Questa tabella entra nel backup: dopo un ripristino il server riscarica da sola le regioni scelte |

## Cancellazioni
- **Luogo:** finisce nel **cestino** (`deleted_at`) e si può recuperare per 30 giorni. Poi la manutenzione (ogni 6 ore) lo cancella definitivamente, insieme alle sue visite, foto e scontrini.
- **Visita:** si cancella subito, con le sue foto e il suo scontrino. Se era l'ultima, il luogo torna "Da visitare" (senza voto, giorno e visite). "Non ci sono ancora stato" cancella tutte le visite del luogo.
- **Account:** cancellato definitivamente 30 giorni dopo la richiesta. Si cancellano a cascata sessioni, token email, 2FA, preferenze, badge, luoghi, visite, foto, scontrini e sottocategorie personali. L'audit log resta, con l'ID pseudonimo, fino alla scadenza dei 90 giorni.
- **Categoria in uso:** la cancellazione è bloccata dal database (`RESTRICT`), anche quando la usa solo un luogo di una lista condivisa.
- **Liste condivise:** quando chi ha creato una lista esce, chiede di cancellare l'account o viene cancellato, la lista passa alla persona attiva che c'è da più tempo (se nessuna è attiva, a quella che c'è da più tempo). Se era sola, la lista si elimina all'uscita o insieme all'account. I luoghi aggiunti da chi se ne va restano; i suoi collegamenti spariscono. La manutenzione elimina inviti e link scaduti e i luoghi tolti da più di un giorno.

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
| `place_visits (place_id, visited_on desc)` | Le visite di un luogo, dalla più recente |
| `recovery_codes (user_id)` | Il login con un codice di recupero |
| `list_members (user_id)` | "Le mie liste" |
| `list_places (list_id, name_normalized)` | I luoghi di una lista e il confronto per nome |
| `list_place_links (list_id, user_id)` e `(place_id)` | Le opinioni di una lista e la cancellazione di un luogo |
| `list_invites (user_id)` e `(expires_at)` | Gli inviti ricevuti e la pulizia degli scaduti |

`name_normalized` contiene il nome in minuscolo e senza accenti, così "Caffè" e "caffe" coincidono.

**Ricerca "contiene":** l'indice trigram `places_search_trgm_idx` (GIN, estensione `pg_trgm`) copre `search_text`, cioè nome, città, note e recensione di ogni visita in minuscolo e senza accenti. "stacch" trova "Pistacchio strepitoso" e "gia" trova "Gelateria Già". L'app aggiorna `search_text` a ogni modifica del luogo e a ogni aggiunta, modifica o cancellazione di una visita. `pg_trgm` è un'estensione "trusted": la crea il proprietario del database, senza superuser.

| Indice | Velocizza |
|---|---|
| `places_search_trgm_idx` | La ricerca "contiene" su nome, città, note e recensioni delle visite |
| `places (user_id, deleted_at)`, solo sulle righe nel cestino | La pagina del cestino e la cancellazione dopo 30 giorni |

## Visite multiple (migrazione `0009_visits`)
- **Voti:** nel database sono mezze stelle da 1 a 10; l'API e l'interfaccia usano da 0,5 a 5 stelle.
- **Media del luogo:** `places.rating` è la media dei voti delle visite, arrotondata alla mezza stella (7,5 mezze stelle sale a 8). L'app la ricalcola a ogni aggiunta, modifica o cancellazione di una visita, insieme a `visit_count` e a `visited_on` (il giorno dell'ultima visita).
- **Spese:** importo in centesimi e valuta per ogni visita. La media si fa per valuta, mai tra valute diverse.
- **Foto:** `place_photos.visit_id` nullo = foto del luogo (per esempio aggiunte quando era ancora da visitare); altrimenti la foto è della visita.
- **Conversione dei dati esistenti:** la migrazione fa tutto da sola. Ogni luogo visitato diventa un luogo con **una visita**: voto per 2, recensione, giorno e tutte le sue foto passano alla visita. I luoghi ancora da visitare tengono la vecchia recensione come note.
