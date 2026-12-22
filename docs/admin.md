# Guida per gli amministratori

Questa guida spiega le schermate di **Impostazioni → Amministrazione** e cosa fare dal server quando l'app non basta. Per installare e aggiornare Spuntino vedi [installazione.md](installazione.md); per le funzioni di tutti i giorni vedi [utente.md](utente.md).

## Indice
1. [Cosa può fare un amministratore](#1-cosa-può-fare-un-amministratore)
2. [Riepilogo](#2-riepilogo)
3. [Utenti](#3-utenti)
4. [Categorie comuni](#4-categorie-comuni)
5. [Registro attività](#5-registro-attività)
6. [Mappe](#6-mappe)
7. [Locali in più (Overture)](#7-locali-in-più-overture)
8. [Email (SMTP)](#8-email-smtp)
9. [Backup](#9-backup)
10. [Copie sul NAS](#10-copie-sul-nas)
11. [Ripristino](#11-ripristino)
12. [Aggiornamenti](#12-aggiornamenti)
13. [Dal server: i comandi `spuntino`](#13-dal-server-i-comandi-spuntino)
14. [Situazioni di emergenza](#14-situazioni-di-emergenza)
15. [Controlli periodici consigliati](#15-controlli-periodici-consigliati)

## 1. Cosa può fare un amministratore
- Creare account, cambiare ruoli, disattivare, reimpostare password e 2FA, eliminare account.
- Gestire le categorie comuni.
- Consultare in sola lettura i luoghi di un utente (ogni consultazione resta nel registro).
- Leggere il registro attività, configurare mappe, email e backup, ripristinare un backup.
- Aggiornare Spuntino all'ultima versione pubblicata, subito o a un orario programmato.

Cosa **non** può fare:
- leggere le password degli utenti: sono salvate solo come hash Argon2id;
- leggere le password dei NAS e del server SMTP dopo averle salvate: sono cifrate e non tornano mai al browser;
- entrare nell'account di un altro utente: non esiste l'impersonazione;
- modificare i luoghi degli altri.

**Regole per gli amministratori:**
- la **verifica in due passaggi è obbligatoria** e non si può disattivare;
- le azioni delicate (ruoli, reset, eliminazioni, backup, ripristino, NAS, email, aggiornamento) chiedono di confermare di nuovo password e codice; la conferma vale 10 minuti;
- deve restare **almeno un amministratore attivo**: non si può togliere il ruolo, disattivare o eliminare l'ultimo;
- il tuo account lo gestisci da **Impostazioni → Sicurezza**, non dalla pagina Utenti.

La sessione dura come quella degli utenti: 14 giorni dall'ultimo uso, al massimo 30.

## 2. Riepilogo
Lo stato dell'istanza in breve:
- utenti attivi, amministratori, disattivati e in cancellazione;
- utenti **senza 2FA**;
- luoghi, foto e spazio occupato;
- accessi falliti nelle ultime 24 ore;
- voci nel registro attività.

Qui compaiono anche gli avvisi:
- **l'ultimo backup non è riuscito**, oppure non è stato copiato sul NAS: apri **Backup** e leggi il motivo;
- **aggiornamento disponibile**: c'è una nuova versione su GitHub. Il link **Novità** apre le note di rilascio, **Apri gli aggiornamenti** porta alla pagina per installarla ([§ 12](#12-aggiornamenti)).
  Il controllo legge solo l'ultima release pubblicata su GitHub, una volta al giorno, senza mandare dati dell'istanza. Si spegne con `UPDATE_CHECK_REPO=off` in `/etc/spuntino/app.env`.

## 3. Utenti
Non c'è registrazione pubblica: gli account si creano solo qui.

**Creare un utente** (**Nuovo utente**):
1. scegli il nome utente (3-32 caratteri: lettere minuscole, numeri, punto, trattino, trattino basso) e il ruolo. Puoi aggiungere anche la sua email (facoltativa): viene salvata senza conferma;
2. Spuntino mostra una **password temporanea una sola volta**: comunicala all'utente in modo sicuro (di persona, o con un messaggio che poi cancelli), mai insieme al nome utente nello stesso canale pubblico;
3. al primo accesso l'utente sceglie la sua password e, se non l'hai scritta tu, aggiunge la sua email; gli amministratori devono anche attivare la 2FA.

**Azioni su un account:**
| Azione | Cosa succede |
|---|---|
| **Rendi amministratore / Rendi utente** | Cambia il ruolo e scollega tutti i dispositivi dell'utente |
| **Disattiva / Riattiva** | L'utente non può più entrare; i suoi dati restano |
| **Reimposta password** | La password attuale smette di funzionare, l'utente riceve una nuova password temporanea, tutti i dispositivi vengono scollegati |
| **Reimposta 2FA** | Toglie app di autenticazione e codici di recupero, scollega tutti i dispositivi. Va indicato un **motivo** (es. "telefono perso"), che finisce nel registro. Al prossimo accesso l'utente configura di nuovo la 2FA (obbligatoria se è admin) |
| **Elimina account** | L'account viene disattivato subito e **cancellato con tutti i suoi dati dopo 30 giorni**. Fino ad allora c'è **Annulla cancellazione** |
| **Vedi i luoghi** | Sola lettura; ogni consultazione resta nel registro attività |

**Prima di reimpostare password o 2FA**, accertati che a chiederlo sia davvero l'utente: chi ruba un account di solito prova proprio da qui.

**Password dimenticata.** Con le email attive ([§ 8](#8-email-smtp)) l'utente può reimpostarla da solo. Tu puoi sempre farlo con **Reimposta password**.

## 4. Categorie comuni
In **Impostazioni → Categorie comuni** gestisci le categorie che vedono tutti:
- macro-categorie (per esempio Cibo) e categorie dentro di esse;
- nome in italiano e, se vuoi, in inglese (vuoto = si vede quello italiano);
- icona e ordine nei menu;
- **Archivia:** la categoria resta sui luoghi che ce l'hanno, ma non si sceglie più per quelli nuovi;
- **Sposta i luoghi:** porta tutti i luoghi, di tutti gli utenti, in un'altra categoria;
- **Elimina:** solo quando non contiene più luoghi, e sparisce per tutti. Non si può annullare.

Gli utenti possono creare categorie loro dentro quelle comuni: quelle le vedono solo loro.

## 5. Registro attività
Accessi e operazioni sensibili degli ultimi **90 giorni**: chi, cosa, su chi, quando, con quale esito e da quale rete.

- Puoi filtrare per utente, tipo (accessi e sicurezza, gestione utenti, categorie, mappe, consultazioni, backup) ed esito (riuscito, negato, errore).
- La **rete** è l'indirizzo IP accorciato (per esempio `203.0.113.0/24`): basta a riconoscere tentativi ripetuti senza conservare l'IP esatto.
- Le operazioni fatte dal server (comandi `spuntino`, backup automatici) compaiono come **Sistema**.
- Per le email il registro annota: email aggiunta, email confermata, richiesta di reset, password reimpostata via email, impostazioni email cambiate, email di prova.
- Il registro non contiene mai password, codici 2FA, token, password dei NAS o del server SMTP.

Cosa guardare: molti **Accesso bloccato** o **Codice 2FA errato** sullo stesso utente, **2FA reimpostata** o **Password reimpostata** che non ricordi di aver fatto, **Luoghi consultati da un admin** inattesi.

## 6. Mappe
Da dove arrivano le immagini della mappa e la ricerca degli indirizzi. Il valore predefinito è OpenStreetMap.

- **Indirizzo delle tessere:** un indirizzo https con `{z}`, `{x}` e `{y}` (e `{s}` per i sottodomini). Il browser degli utenti carica le tessere direttamente da lì.
- **Attribuzione:** il testo mostrato sulla mappa. Rispetta la licenza del fornitore che scegli.
- **Servizio di ricerca indirizzi:** compatibile con Nominatim. Le ricerche passano dal server di Spuntino, che ne manda al massimo una al secondo e ricorda i risultati per un giorno.
- **Servizio di suggerimenti:** compatibile con Photon, per i risultati che compaiono mentre si scrive in "Cerca il locale" (Nominatim non permette la ricerca mentre si digita). Passa anch'esso dal server, al massimo 4 richieste al secondo e 60 al minuto per utente, con la stessa cache. Lascialo vuoto per spegnere i suggerimenti: il tasto Cerca continua a funzionare. Il predefinito è il server pubblico `https://photon.komoot.io`.
- **Ricerca indirizzi attiva:** spenta, niente ricerca e niente compilazione automatica dal punto sulla mappa.

Le tessere e la ricerca pubbliche di OpenStreetMap hanno regole d'uso pensate per un traffico modesto: per un'istanza con molti utenti valuta un fornitore dedicato o un tuo server Nominatim e Photon. Non serve nessuna chiave di Google: "Apri in Google Maps" è un semplice link.

## 7. Locali in più (Overture)
OpenStreetMap non conosce tutti i locali. Da **Impostazioni → Amministrazione → Mappe**, nella scheda **Locali in più**, puoi aggiungere quelli del dataset dei luoghi di [Overture Maps Foundation](https://overturemaps.org). Spenta di default: finché non scegli una regione non cambia nulla.

**Quali locali.** Solo quelli con una fonte Meta e una confidenza di almeno 0,7. In Campania sono circa 15.700 locali che OpenStreetMap non ha, contro i 9.854 che ha.

**Come arrivano.** Un'azione GitHub del repository (`.github/workflows/overture-data.yml`, script `scripts/overture/extract.ts`, comando `pnpm overture:extract`) gira una volta al mese:
- legge l'ultima versione di Overture e tiene solo i locali per mangiare e bere: ristoranti di ogni tipo, pizzerie, bar, caffè, gelaterie, panifici, pasticcerie, pub, enoteche, birrerie e simili;
- li divide per le 20 regioni italiane;
- pubblica una release `overture-<versione Overture>` con un file `overture-IT-xx.ndjson.gz` per regione, `SHA256SUMS`, `manifest.json` e le attestazioni di build.

La release dei dati non è mai segnata come "ultima": gli aggiornamenti dell'app e `get.sh` la ignorano. Le ultime 2 restano, le altre si cancellano. L'azione si ferma se una regione è vuota o se il totale cala di oltre il 30%.

**Scegliere le regioni.** Nella scheda scegli le regioni (serve la riautenticazione con password e codice). Per ogni regione vedi lo stato, il numero di locali, la data dei dati e, se è fallita, il motivo. **Aggiorna ora** scarica subito i dati più recenti. Togliere una regione cancella i suoi locali.

**Aggiornamento automatico.** Il server controlla una volta al giorno (la prima volta circa 2 minuti dopo l'avvio) le release del repository, lo stesso del controllo delle nuove versioni e con la stessa impostazione `UPDATE_CHECK_REPO`. Se c'è una release di dati più recente, riscarica in background le regioni scelte.
- Il server controlla l'impronta SHA-256 di ogni file con `SHA256SUMS`. Non controlla le attestazioni: se vuoi farlo a mano, `gh attestation verify <file> --repo <proprietario>/<repository>`.
- Limiti: 30 MB per file e 300.000 locali.
- La richiesta non invia nulla dell'installazione.
- Se lo scarico fallisce restano i dati di prima, e la regione mostra il motivo.
- Con `UPDATE_CHECK_REPO=off` non parte nessun controllo né scarico.

**Dove compaiono.** Mentre si scrive in "Cerca il locale" e con il tasto Cerca, i risultati si uniscono: prima OpenStreetMap, poi i locali di Overture che non sono doppioni (nome uguale o simile entro 150 m), al massimo 8. Se Photon o Nominatim non rispondono, quelli di Overture compaiono lo stesso. Sotto l'elenco, quando c'è un locale di Overture, il credito cita Overture Maps Foundation. La categoria si propone dalla categoria di Overture, come per OpenStreetMap.

**Spazio e backup.** Nel file ogni locale pesa circa 90 byte; una regione come la Campania occupa pochi MB nel database. I locali di Overture **non entrano nei backup**: si possono riscaricare. Dopo un ripristino il server riscarica da solo le regioni scelte.

**Licenze.** I luoghi di Overture sono con licenza CDLA-Permissive-2.0, con parti sotto Apache-2.0 (Foursquare) e CC0. L'attribuzione è "© OpenStreetMap contributors, Overture Maps Foundation".

Serve l'accesso in uscita in HTTPS a github.com e ai server da cui GitHub distribuisce i file, come per il controllo delle nuove versioni.

## 8. Email (SMTP)
Spuntino usa le email per confermare gli indirizzi e per **Password dimenticata?**. Non ha un server di posta suo: si appoggia a un servizio SMTP che scegli tu. Va bene qualunque servizio SMTP.

**Senza SMTP** l'app funziona lo stesso: gli utenti salvano l'email senza conferma e, se dimenticano la password, chiedono all'amministratore.

**Configurare** (**Impostazioni → Amministrazione → Email**):
- **Attivo:** accende o spegne l'invio. Spento, i valori restano salvati;
- **Server:** il nome del server SMTP;
- **Sicurezza** e **Porta:** STARTTLS (587), TLS (465) oppure nessuna. Senza cifratura utente, password e link viaggiano in chiaro: usala solo su una rete locale fidata;
- **Utente** e **Password:** quelli del servizio SMTP. La password viene salvata cifrata (AES-256-GCM) e non viene mai mostrata. Lascia il campo vuoto per tenere quella salvata;
- **Mittente:** indirizzo e nome che vedono i destinatari.

Salvare e mandare l'email di prova chiedono di confermare di nuovo password e codice.

Gli indirizzi salvati prima di attivare l'SMTP, o scritti da te creando l'utente, restano non confermati: finché l'utente non li conferma, il reset via email per lui non funziona.

**Manda email di prova:** salva prima le impostazioni, poi scrivi un indirizzo e invia. La prova usa i valori salvati. Se non riesce, leggi il messaggio di errore. Se dice che è partita ma non la vedi, controlla lo spam.

I link nelle email usano l'indirizzo pubblico di Spuntino (`APP_BASE_URL`): controlla che sia quello giusto.

**Perché le email non finiscano nello spam:**
- usa un mittente su un tuo dominio, per esempio `noreply@<dominio>`;
- aggiungi nel DNS del dominio i record **SPF** e **DKIM** indicati dal servizio;
- non installare un server di posta tuo a casa: gli indirizzi IP residenziali finiscono quasi sempre nello spam.

**Esempi di servizi gratuiti** (limiti e condizioni cambiano: controllali sul sito del fornitore):
- **Brevo:**
  - server `smtp-relay.brevo.com`, porta 587, STARTTLS;
  - utente: il login SMTP mostrato da Brevo;
  - password: una chiave SMTP creata in **SMTP e API**;
  - verifica il tuo dominio con i record DNS che ti dà Brevo (per esempio su Cloudflare, con il proxy spento);
  - crea un mittente, per esempio `noreply@<dominio>`.
- **Gmail:**
  - server `smtp.gmail.com`, porta 587, STARTTLS;
  - utente: il tuo indirizzo Gmail;
  - password: una **password per le app** (serve la verifica in due passaggi sull'account Google), non quella dell'account.
- **La tua casella di posta:** usa i dati SMTP indicati dal tuo fornitore.

## 9. Backup
Un backup è un unico file cifrato (`.tar.age`) con il database e tutte le foto. È cifrato con una chiave ricavata da `APP_SECRET_KEY`.

> **Conserva `APP_SECRET_KEY` fuori dal server**, per esempio nel password manager. Senza quella chiave i backup non si possono aprire, e 2FA e password dei NAS e del server SMTP diventano illeggibili.

**Backup adesso:** crea subito un backup. Uno solo per volta: se ne sta già girando uno, o un ripristino, Spuntino te lo dice.

**Backup automatici:**
- frequenza ogni giorno o ogni settimana (con il giorno), all'orario indicato nell'ora del server;
- **Backup da tenere:** quanti backup riusciti conservare, sul server e su ogni NAS; i più vecchi vengono eliminati da soli;
- il server li fa anche quando nessuno usa l'app.

**Cronologia:** ogni backup con data, tipo (manuale, automatico, prima di un ripristino, prima di un aggiornamento), esito, dimensione e copie sul NAS.
- **Scarica** salva il file cifrato sul tuo computer: è una buona terza copia, fuori casa.
- Un backup non riuscito mostra il motivo, per esempio spazio su disco esaurito o un programma mancante sul server.

**Prima di ogni aggiornamento** lo script `update.sh` fa un backup da solo, con la versione ancora installata.

**Aprire a mano un backup scaricato** (solo se serve, per esempio per recuperare una foto):
```bash
sudo spuntino backup identity > chiave.txt   # la chiave segreta: trattala come APP_SECRET_KEY
age -d -i chiave.txt spuntino-AAAAMMGG-hhmmss-manual.tar.age | tar -x
shred -u chiave.txt
```
Dentro trovi `manifest.json`, `db.dump` (formato di `pg_dump`) e la cartella `uploads/`.

## 10. Copie sul NAS
Ogni backup può essere copiato, e riletto per controllo, su uno o più NAS con una cartella condivisa SMB (Synology, QNAP, TrueNAS, Windows…). Così resta una copia fuori dal server.

**Aggiungere un NAS** (**Aggiungi un NAS**):
- **Server:** nome o IP del NAS, per esempio `nas.local` o `192.168.1.20`;
- **Cartella condivisa:** il nome della condivisione, senza barre;
- **Percorso nella cartella:** facoltativo, per esempio `backup/spuntino`; le cartelle mancanti vengono create;
- **Dominio o gruppo di lavoro:** di solito vuoto;
- **Utente** e **Password:** usa un utente del NAS dedicato a Spuntino, con permessi solo su quella cartella.

La password viene salvata cifrata (AES-256-GCM) e non viene mai mostrata. Se cambi server, cartella o utente, va riscritta.

**Prova la connessione** scrive, rilegge e cancella un file di prova. Se non riesce, il messaggio dice il motivo: NAS spento o non raggiungibile, utente o password rifiutati, cartella o percorso inesistenti.

**Quanti ne restano:** il numero di **Backup da tenere** vale anche per ogni NAS attivo: i più vecchi vengono cancellati sia dal server sia dal NAS. Se il NAS non è raggiungibile, le sue copie vecchie restano fino alla volta successiva.

**Se il file sul server non c'è più**, nella cronologia il backup compare come **Solo sul NAS** e si può ripristinare comunque: Spuntino lo riprende dal NAS.

Eliminare un NAS ferma le copie future; i file già sul NAS restano dove sono.

## 11. Ripristino
**Ripristina** riporta database e foto **com'erano al momento del backup**.

Prima di confermare, sappi che:
- tutto quello che è stato aggiunto o cambiato dopo **va perso**;
- prima del ripristino Spuntino crea da solo un **backup di sicurezza** dello stato attuale;
- account, password e 2FA tornano come erano: chi è stato creato dopo non può più entrare;
- durante il ripristino l'app mostra **Manutenzione in corso** a tutti;
- alla fine **tutti**, tu compreso, devono accedere di nuovo.

Per confermare scrivi **RIPRISTINA**. Se il ripristino non riesce, il database non viene modificato. Un backup fatto con una versione più recente di Spuntino viene rifiutato: aggiorna prima l'app.

**Ripristinare da un file** (per esempio su un server nuovo, o da una copia del NAS):
1. sul server nuovo installa Spuntino e metti in `/etc/spuntino/app.env` la **stessa `APP_SECRET_KEY`** del vecchio server, poi `sudo systemctl restart spuntino`;
2. copia il file in `/var/backups/spuntino/` e rendilo leggibile dal servizio:
   ```bash
   sudo chown spuntino:spuntino /var/backups/spuntino/FILE.tar.age
   sudo spuntino backup restore /var/backups/spuntino/FILE.tar.age
   ```

**Prova di ripristino:** ogni tanto, per esempio due volte l'anno, ripristina un backup recente su una macchina di prova. È l'unico modo per essere sicuri che i backup servano davvero.

## 12. Aggiornamenti
La pagina mostra la versione installata, l'eventuale versione nuova con le sue note e com'è andato l'ultimo aggiornamento, con i dettagli dello script.

**Aggiorna ora** installa l'ultima versione pubblicata su GitHub. Chiede una conferma, poi password e codice. Il pulsante non installa codice suo: scrive soltanto una richiesta vuota, e sul server un servizio di sistema separato lancia lo stesso `update.sh` che useresti dal terminale. Quindi:
1. scarica l'archivio e verifica il checksum `SHA256SUMS`;
2. fa un backup `pre_update` con la versione ancora installata;
3. passa alla nuova versione e controlla che risponda;
4. se non parte, torna da solo alla precedente.

Per qualche minuto l'app non risponde, per tutti. Chi la sta usando vede prima l'avviso "Spuntino si sta aggiornando", poi la schermata "Aggiornamento in corso", che torna all'app da sola. Chi la apre proprio in quei minuti vede "server non raggiungibile" e può riprovare. La pagina resta aperta e aspetta: quando il server torna, mostra l'esito e, se la versione è cambiata, il pulsante **Ricarica l'app**.

**Aggiornamento programmato**: scegli se ogni giorno o una volta a settimana, e l'orario (del server). A quell'ora Spuntino controlla se c'è una versione nuova e, se c'è, si aggiorna come col pulsante. Serve il controllo delle nuove versioni: con `UPDATE_CHECK_REPO=off` la programmazione non parte. Se in quel momento è in corso un backup o un ripristino, aspetta che finisca. Scegli un orario in cui nessuno lo usa e lontano da quello dei backup automatici.

Nel registro attività finiscono la richiesta (con chi l'ha fatta, o "programmato"), l'esito e ogni modifica della programmazione.

Se la pagina dice **Aggiornamento dal terminale**, sul server manca il servizio che esegue le richieste: succede dopo un aggiornamento dalla 1.1 o da prima. Lancia una volta il comando che vedi nella pagina ([installazione.md](installazione.md#5-aggiornare)): anche se Spuntino è già all'ultima versione, installa il servizio.

## 13. Dal server: i comandi `spuntino`
Sul server, con `sudo`:

| Comando | A cosa serve |
|---|---|
| `spuntino version` | Versione installata |
| `spuntino doctor` | Controlla database, migrazioni, strumenti dei backup, cartelle e orologio |
| `spuntino admin create <utente>` | Crea un amministratore con password temporanea (mostrata una volta) |
| `spuntino admin reset-password <utente>` | Nuova password temporanea per qualunque utente, dispositivi scollegati |
| `spuntino backup run` | Backup immediato |
| `spuntino backup list` | Elenco dei backup |
| `spuntino backup restore <file>` | Ripristino da un file (prima fa un backup di sicurezza) |
| `spuntino backup identity` | Chiave per aprire a mano un backup scaricato |
| `spuntino sessions purge` | Pulizia di sessioni scadute e registro oltre 90 giorni (il server la fa da solo ogni 6 ore) |
| `spuntino db migrate` | Applica le migrazioni (lo fa già il servizio all'avvio) |

Le operazioni fatte da qui finiscono nel registro attività come **Sistema**.

## 14. Situazioni di emergenza
**Un utente ha perso il telefono e i codici di recupero.**
Verifica che sia davvero lui, poi **Utenti → l'utente → Reimposta 2FA**, con un motivo.

**Hai dimenticato la tua password.**
Con le email attive e un indirizzo confermato usa **Password dimenticata?**. Altrimenti, se c'è un altro amministratore, chiedigli di reimpostarla. Se sei solo, sul server:
```bash
sudo spuntino admin reset-password <il-tuo-utente>
```

**Sei l'unico amministratore e hai perso telefono e codici di recupero.**
Dal server crea un secondo amministratore, entra con quello e reimposta la 2FA del tuo account:
```bash
sudo spuntino admin create soccorso
```
Poi, se non ti serve più, elimina l'account `soccorso` o toglili il ruolo. Consiglio: tieni **due amministratori** fin dall'inizio, e i codici di recupero nel password manager.

**Pensi che un account admin sia stato compromesso.**
1. Da un altro admin: **Reimposta password** e **Reimposta 2FA** (scollegano tutti i dispositivi), oppure **Disattiva**.
2. Controlla il **Registro attività**: cosa ha fatto quell'account, e da quale rete.
3. Se ha toccato i backup o i NAS, cambia la password dell'utente del NAS dal NAS stesso e aggiornala in Spuntino.
4. Se temi che sia stato letto anche il server (non solo l'app), considera compromessa `APP_SECRET_KEY`: chiedi aiuto aprendo una segnalazione privata (vedi [SECURITY.md](../SECURITY.md)).

**L'app non risponde.**
Sul server: `sudo spuntino doctor`, `systemctl status spuntino`, `journalctl -u spuntino -n 100`. Altri casi in [installazione.md](installazione.md#9-problemi-comuni).

## 15. Controlli periodici consigliati
- **Ogni settimana:** il Riepilogo non mostra avvisi sui backup; gli utenti senza 2FA sono quelli che ti aspetti.
- **Ogni mese:** dai un'occhiata al Registro attività; scarica un backup e conservalo fuori casa; installa gli aggiornamenti di Spuntino.
- **Due volte l'anno:** prova di ripristino su una macchina di prova; controlla che `APP_SECRET_KEY` salvata nel password manager sia ancora quella giusta (confrontala con `/etc/spuntino/app.env`).
