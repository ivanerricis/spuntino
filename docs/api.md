# API

L'API sotto `/api` serve al client di Spuntino. Non è pubblica né stabile: può cambiare a ogni versione insieme al client. Questa pagina spiega le regole comuni; l'elenco esatto delle rotte è nei file `routes.ts` di ogni area, i dati che accettano e restituiscono in `src/shared/`.

## Regole comuni

- **Accesso:** un cookie di sessione `HttpOnly`. Non ci sono token né chiavi API.
- **Origine:** POST, PUT, PATCH e DELETE devono arrivare dall'indirizzo di `APP_BASE_URL`, altrimenti 403 `csrf`.
- **Contenuto:** solo JSON, fino a 64 KB. Fanno eccezione le immagini, in `multipart/form-data` con il campo `file`.
- **Elenchi lunghi:** `limit` e `offset` nell'indirizzo; la risposta ha `items` e `total`.
- **Risposte:** `Cache-Control: no-store`, tranne le immagini. La versione del server è in un header, così il client sa quando ricaricarsi.
- **Lavori lunghi** (backup, ripristino, aggiornamento): rispondono subito 202 e si seguono rileggendo la panoramica della loro pagina.

## Errori

Hanno sempre questa forma:

```json
{
  "error": {
    "code": "validation",
    "message": "Dati non validi.",
    "requestId": "…",
    "fields": { "name": "places.errors.name_required" }
  }
}
```

`code` è per il programma, `message` è un testo di riserva in italiano. `fields` associa ogni campo sbagliato a una chiave dei testi tradotti. `requestId` si ritrova nei log del server. I codici sono in `src/server/http/errors.ts`; quelli nuovi vogliono anche il testo in italiano e in inglese.

| Stato | Quando |
|---|---|
| 400 | Dati non validi |
| 401 | Serve l'accesso |
| 403 | Permesso mancante, passaggio di accesso da completare (`auth.step_required`) o identità da confermare (`auth.reauth_required`) |
| 404 | Non esiste, oppure è di un altro utente |
| 409 | Contrasta con lo stato attuale (categoria in uso, limite raggiunto, backup già in corso) |
| 413, 415 | Contenuto troppo grande o di un tipo non accettato |
| 429 | Troppi tentativi: `Retry-After` dice quanti secondi aspettare |
| 503 | Manutenzione, database troppo occupato o servizio esterno che non risponde (ricerca degli indirizzi) |

## Permessi

Ogni azione ha un nome (`place.update`, `backup.restore`…) in `src/server/authz/can.ts`, che dice chi può farla e se è delicata. Quelle delicate chiedono di confermare l'identità, e la conferma vale 10 minuti. Un amministratore può leggere i luoghi degli altri, mai modificarli, e la consultazione finisce nel registro attività.

## Le aree

| Percorso | Cosa contiene | Codice |
|---|---|---|
| `/api/auth` | Accesso, 2FA, sessioni, password, email | `auth/` |
| `/api/lists` | Liste condivise: persone, inviti, luoghi in comune e opinioni | `lists/` |
| `/api/places`, `/api/visits`, `/api/photos` | Luoghi, cestino, visite, foto e scontrini | `places/`, `media/` |
| `/api/categories` | Categorie comuni e personali | `categories/` |
| `/api/profile` | Profilo, immagini, esportazione, eliminazione dell'account | `profile/` |
| `/api/achievements` | Traguardi | `achievements/` |
| `/api/map`, `/api/geocode` | Configurazione della mappa e ricerca degli indirizzi | `maps/` |
| `/api/admin/…` | Utenti, registro, impostazioni, backup, aggiornamenti, Overture | `admin/`, `backup/` |
| `/api/maintenance`, `/api/version` | Stato di un ripristino, versione: senza accesso | `backup/`, `app.ts` |

Per "Leggi senza rete" il client usa due rotte delle liste, con sessione e senza cache:

- `GET /api/lists/offline` → `{ userId, items: [{ id, version }] }`: solo le liste di cui si fa parte. `version` è un'impronta di ciò che i dettagli restituiscono (e della versione dell'app).
- `GET /api/lists/offline/details?ids=a,b` (al massimo 20) → `{ items: [{ version, list }] }`, con nome, `isOwner`, il proprio `shareOpinions`, le persone senza foto e, per ogni luogo, i dati comuni, chi l'ha aggiunto, le date e il proprio `myPlaceId`. Mai voti, recensioni, foto o conteggi degli altri. Gli id di liste non proprie si saltano, come quelli che non esistono.

Fuori da `/api`: `/healthz` dice che il processo è vivo, `/readyz` che risponde anche il database.

## Aggiungere una rotta

1. Schema e tipi in `src/shared/`, usati da entrambe le parti.
2. La rotta nell'area giusta, con `authorize` o `requireCan` e `parseBody` o `parseQuery`. Ogni query filtra per utente.
3. Se è di amministrazione, aggiungila all'elenco di `tests/integration/admin-access.test.ts`: senza, la prova fallisce.
4. Le azioni che contano finiscono nel registro attività (`audit/audit.ts`), senza dati personali superflui.
5. Una prova di integrazione che copra anche chi non ha il permesso e i dati di un altro utente.
