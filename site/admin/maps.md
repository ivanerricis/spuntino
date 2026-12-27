---
title: Mappe e locali in più
description: Configurare tessere, ricerca indirizzi e suggerimenti, e aggiungere i locali di Overture Maps.
---

# Mappe e locali in più

Questa pagina spiega da dove arrivano le immagini della mappa e la ricerca degli indirizzi, e come aggiungere i locali che OpenStreetMap non conosce. È per gli amministratori.

## Mappe

Il valore predefinito è OpenStreetMap.

- **Indirizzo delle tessere:** un indirizzo https con `{z}`, `{x}` e `{y}` (e `{s}` per i sottodomini). Il browser degli utenti carica le tessere direttamente da lì.
- **Attribuzione:** il testo mostrato sulla mappa. Rispetta la licenza del fornitore che scegli.
- **Servizio di ricerca indirizzi:** compatibile con Nominatim. Le ricerche passano dal server di Spuntino, che ne manda al massimo una al secondo e ricorda i risultati per un giorno.
- **Servizio di suggerimenti:** compatibile con Photon, per i risultati che compaiono mentre si scrive in "Cerca il locale" (Nominatim non permette la ricerca mentre si digita). Passa anch'esso dal server, al massimo 4 richieste al secondo e 60 al minuto per utente, con la stessa cache. Lascialo vuoto per spegnere i suggerimenti: il tasto Cerca continua a funzionare. Il predefinito è il server pubblico `https://photon.komoot.io`.
- **Ricerca indirizzi attiva:** spenta, niente ricerca e niente compilazione automatica dal punto sulla mappa.

::: info
Le tessere e la ricerca pubbliche di OpenStreetMap hanno regole d'uso pensate per un traffico modesto: per un'istanza con molti utenti valuta un fornitore dedicato o un tuo server Nominatim e Photon. Non serve nessuna chiave di Google: "Apri in Google Maps" è un semplice link.
:::

## Locali in più (Overture) {#overture}

OpenStreetMap non conosce tutti i locali. Da **Impostazioni → Amministrazione → Mappe**, nella scheda **Locali in più**, puoi aggiungere quelli del dataset dei luoghi di [Overture Maps Foundation](https://overturemaps.org). Spenta di default: finché non scegli una regione non cambia nulla.

### Quali locali

Solo quelli con una fonte Meta e una confidenza di almeno 0,7. In Campania sono circa 15.700 locali che OpenStreetMap non ha, contro i 9.854 che ha.

### Come arrivano

Un'azione GitHub del repository ([`.github/workflows/overture-data.yml`](https://github.com/ivanerricis/spuntino/blob/main/.github/workflows/overture-data.yml), script [`scripts/overture/extract.ts`](https://github.com/ivanerricis/spuntino/blob/main/scripts/overture/extract.ts), comando `pnpm overture:extract`) gira una volta al mese:

- legge l'ultima versione di Overture e tiene solo i locali per mangiare e bere: ristoranti di ogni tipo, pizzerie, bar, caffè, gelaterie, panifici, pasticcerie, pub, enoteche, birrerie e simili;
- li divide per le 20 regioni italiane;
- pubblica una release `overture-<versione Overture>` con un file `overture-IT-xx.ndjson.gz` per regione, uno `overture-contacts-IT-xx.ndjson.gz` con telefoni e siti, `SHA256SUMS`, `manifest.json` e le attestazioni di build.

La release dei dati non è mai segnata come "ultima": gli aggiornamenti dell'app e `get.sh` la ignorano. Le ultime 2 restano, le altre si cancellano. L'azione si ferma se una regione è vuota o se il totale cala di oltre il 30%.

### Scegliere le regioni

Nella scheda scegli le regioni (serve la riautenticazione con password e codice). Per ogni regione vedi lo stato, il numero di locali, la data dei dati e, se è fallita, il motivo. **Aggiorna ora** scarica subito i dati più recenti. Togliere una regione cancella i suoi locali.

### Aggiornamento automatico

Il server controlla una volta al giorno (la prima volta circa 2 minuti dopo l'avvio) le release del repository, lo stesso del controllo delle nuove versioni e con la stessa impostazione `UPDATE_CHECK_REPO`. Se c'è una release di dati più recente, riscarica in background le regioni scelte.

- Il server controlla l'impronta SHA-256 di ogni file con `SHA256SUMS`. Non controlla le attestazioni: se vuoi farlo a mano, `gh attestation verify <file> --repo <proprietario>/<repository>`.
- Limiti: 30 MB per file e 300.000 locali.
- La richiesta non invia nulla dell'installazione.
- Telefoni e siti sono in un file a parte, nelle release di dati pubblicate da fine dicembre 2026. Se manca o non è valido, i locali si importano lo stesso, senza.
- Se lo scarico fallisce restano i dati di prima, e la regione mostra il motivo.
- Con `UPDATE_CHECK_REPO=off` non parte nessun controllo né scarico.

### Dove compaiono

Mentre si scrive in "Cerca il locale" e con il tasto Cerca, i risultati si uniscono: prima OpenStreetMap, poi i locali di Overture che non sono doppioni (nome uguale o simile entro 150 m), al massimo 8. I risultati in Italia vengono prima; se l'utente ha dato la posizione, tra quelli che contengono tutte le parole cercate contano i più vicini, da qualunque fonte arrivino. A Nominatim e Photon la posizione arriva dal server, arrotondata a circa 10 km e senza dati dell'utente. Se Photon o Nominatim non rispondono, quelli di Overture compaiono lo stesso. Sotto l'elenco, quando c'è un locale di Overture, il credito cita Overture Maps Foundation. La categoria si propone dalla categoria di Overture, come per OpenStreetMap.

### Spazio e backup

Nel file ogni locale pesa circa 90 byte; una regione come la Campania occupa pochi MB nel database. I locali di Overture **non entrano nei backup**: si possono riscaricare. Dopo un ripristino il server riscarica da solo le regioni scelte.

### Licenze e rete

I luoghi di Overture sono con licenza CDLA-Permissive-2.0, con parti sotto Apache-2.0 (Foursquare) e CC0. L'attribuzione è "© OpenStreetMap contributors, Overture Maps Foundation".

Serve l'accesso in uscita in HTTPS a github.com e ai server da cui GitHub distribuisce i file, come per il controllo delle nuove versioni.
