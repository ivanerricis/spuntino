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
11. [Copie sul cloud](#copie-sul-cloud)
12. [Ripristino](#12-ripristino)
13. [Aggiornamenti](#13-aggiornamenti)
14. [Dal server: i comandi `spuntino`](#14-dal-server-i-comandi-spuntino)
15. [Situazioni di emergenza](#15-situazioni-di-emergenza)
16. [Controlli periodici consigliati](#16-controlli-periodici-consigliati)

## 1. Cosa può fare un amministratore
- Creare account, cambiare ruoli, disattivare, reimpostare password e 2FA, eliminare account.
- Gestire le categorie comuni.
- Consultare in sola lettura i luoghi di un utente (ogni consultazione resta nel registro).
- Leggere il registro attività, configurare mappe, email e backup, ripristinare un backup.
- Aggiornare Spuntino all'ultima versione pubblicata, subito o a un orario programmato.

Cosa **non** può fare:
- leggere le password degli utenti: sono salvate solo come hash Argon2id;
- leggere le password dei NAS e del server SMTP e le configurazioni del cloud dopo averle salvate: sono cifrate e non tornano mai al browser;
- entrare nell'account di un altro utente: non esiste l'impersonazione;
- modificare i luoghi degli altri.

**Regole per gli amministratori:**
- la **verifica in due passaggi è obbligatoria** e non si può disattivare;
- le azioni delicate (ruoli, reset, eliminazioni, backup, ripristino, NAS e cloud, email, aggiornamento) chiedono di confermare di nuovo password e codice; la conferma vale 10 minuti;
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
- **l'ultimo backup non è riuscito**, oppure non è stato copiato sul NAS o sul cloud: apri **Backup** e leggi il motivo;
- **aggiornamento disponibile**: c'è una nuova versione su GitHub. Il link **Novità** apre le note di rilascio, **Apri gli aggiornamenti** porta alla pagina per installarla ([§ 13](#13-aggiornamenti)).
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
- Il registro non contiene mai password, codici 2FA, token, password dei NAS o del server SMTP, configurazioni del cloud.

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

> **Conserva `APP_SECRET_KEY` fuori dal server**, per esempio nel password manager. Senza quella chiave i backup non si possono aprire, e 2FA, password dei NAS e del server SMTP e configurazioni del cloud diventano illeggibili.

**Backup adesso:** crea subito un backup. Uno solo per volta: se ne sta già girando uno, o un ripristino, Spuntino te lo dice.

**Backup automatici:**
- frequenza ogni giorno o ogni settimana (con il giorno), all'orario indicato nell'ora del server;
- **Backup da tenere:** quanti backup riusciti conservare, sul server e su ogni destinazione (NAS e cloud); i più vecchi vengono eliminati da soli. Di default sono 7;
- il server li fa anche quando nessuno usa l'app.

**Cronologia:** ogni backup con data, tipo (manuale, automatico, prima di un ripristino, prima di un aggiornamento), esito, dimensione e copie sul NAS e sul cloud.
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

**Aggiungere un NAS** (**Aggiungi una destinazione**, poi **NAS**):
- **Server:** nome o IP del NAS, per esempio `nas.local` o `192.168.1.20`;
- **Cartella condivisa:** il nome della condivisione, senza barre;
- **Percorso nella cartella:** facoltativo, per esempio `backup/spuntino`; le cartelle mancanti vengono create;
- **Dominio o gruppo di lavoro:** di solito vuoto;
- **Utente** e **Password:** usa un utente del NAS dedicato a Spuntino, con permessi solo su quella cartella.

La password viene salvata cifrata (AES-256-GCM) e non viene mai mostrata. Se cambi server, cartella o utente, va riscritta.

**Prova la connessione** scrive, rilegge e cancella un file di prova. Se non riesce, il messaggio dice il motivo: NAS spento o non raggiungibile, utente o password rifiutati, cartella o percorso inesistenti.

**Quanti ne restano:** il numero di **Backup da tenere** vale anche per ogni NAS attivo: i più vecchi vengono cancellati sia dal server sia dal NAS. Se il NAS non è raggiungibile, le sue copie vecchie restano fino alla volta successiva.

**Se il file sul server non c'è più**, nella cronologia il backup compare come **Solo nelle copie** e si può ripristinare comunque: Spuntino lo riprende dal NAS.

Eliminare un NAS ferma le copie future; i file già sul NAS restano dove sono.

<a id="copie-sul-cloud"></a>

## 11. Copie sul cloud
Ogni backup può essere copiato anche su **Google Drive**, **OneDrive**, **Dropbox** o **Cloudflare R2** (e altri servizi compatibili con S3). Così resta una copia fuori casa. Si può usare insieme al NAS.

### Come funziona
- Dopo ogni backup Spuntino copia l'archivio sul cloud con [rclone](https://rclone.org), poi controlla la copia (dimensione e, se il servizio la fornisce, impronta).
- L'archivio è **già cifrato** con age prima di lasciare il server: il fornitore vede solo dati illeggibili.
- Il numero di **Backup da tenere** vale anche per il cloud: i più vecchi vengono cancellati.
- Se il file sul server non c'è più, download e ripristino usano la copia sul cloud (nella cronologia: **Solo nelle copie**).
- Una copia non riuscita **non fa fallire il backup**: l'errore compare nella cronologia e nel Riepilogo.

In breve: sul tuo PC colleghi l'account con `rclone config`, copi il blocco di testo che ne esce e lo incolli nel pannello.

### Installare rclone sul tuo PC
`rclone config` si lancia su un qualsiasi computer con un browser, **non sul server** (sul server rclone c'è già: lo installa Spuntino).

| Sistema | Come |
|---|---|
| Windows | `winget install Rclone.Rclone`, poi chiudi e riapri PowerShell |
| macOS | `brew install rclone` |
| Linux | il pacchetto della tua distribuzione, per esempio `sudo apt install rclone`, oppure [rclone.org](https://rclone.org/install/) |

Quando **Prova la connessione** nel pannello riesce, togli il collegamento dal PC con `rclone config delete <nome>` (per esempio `drive`): il file di configurazione di rclone contiene le stesse chiavi e la disinstallazione di solito non lo cancella. Poi puoi disinstallare rclone.

Nelle domande qui sotto scrivi il **valore** indicato (per esempio `drive`), non il numero del menu: i numeri cambiano da una versione all'altra. Le domande possono variare un poco: se ne compare una non elencata, premi Invio per il valore predefinito.

Per Cloudflare R2 rclone sul PC non serve: il blocco si scrive a mano.

### Google Drive
**Prima: crea il tuo client ID.** Il client ID condiviso di rclone viene ritirato e smette di funzionare nel corso del 2026, quindi ne serve uno tuo. È gratuito. I nomi dei menu di Google cambiano: in caso di dubbio vedi la [guida di rclone](https://rclone.org/drive/#making-your-own-client-id).

1. Apri [console.cloud.google.com](https://console.cloud.google.com) con il tuo account Google e crea un progetto (per esempio `spuntino`).
2. In **API e servizi → Libreria** cerca **Google Drive API** e premi **Abilita**.
3. Configura la schermata di consenso (**Google Auth Platform**): nome dell'app, la tua email, pubblico **Esterno**.
4. In **Accesso ai dati** aggiungi l'ambito `https://www.googleapis.com/auth/drive.file`.
5. In **Client** crea un client di tipo **App desktop**. Segna **ID client** e **client secret**.
6. In **Pubblico** premi **Pubblica app**. Se l'app resta in **Test**, l'accesso scade dopo 7 giorni. Google può chiedere prima un indirizzo per la home page e uno per l'informativa sulla privacy.

**Poi: collega l'account.**
1. Lancia `rclone config`.
2. `n` (nuovo collegamento).
3. **name:** `drive`.
4. **Storage:** `drive`.
5. **client_id** e **client_secret:** quelli appena creati.
6. **scope:** `drive.file`. Così rclone vede **solo i file creati da lui**, non il resto del tuo Drive.
7. **service_account_file:** vuoto (e, se lo chiede, anche **root_folder_id**).
8. **Edit advanced config?** `n`.
9. **Use web browser to automatically authenticate?** `y`. Si apre il browser: accedi e consenti. Se Google avvisa che l'app non è verificata, è la tua: apri le impostazioni avanzate e continua.
10. **Configure this as a Shared Drive?** `n`.
11. Conferma con `y`, poi `q` per uscire.
12. Lancia `rclone config show drive` e copia tutto il blocco, a partire da `[drive]`.

Con `drive.file` non creare la cartella a mano: Spuntino non la vedrebbe. Lasciala creare a lui. Per lo stesso motivo, se cambi client ID, le copie fatte con quello vecchio non sono più visibili a Spuntino.

### OneDrive
1. Lancia `rclone config`.
2. `n`, **name:** `onedrive`, **Storage:** `onedrive`.
3. **client_id** e **client_secret:** vuoti.
4. **region** (se la chiede): `global`. **tenant** (se lo chiede): vuoto.
5. **Edit advanced config?** `n`.
6. **Use web browser to automatically authenticate?** `y`, poi accedi e consenti.
7. Scegli **OneDrive Personal or Business**, poi il disco da usare e conferma con `y`.
8. Conferma il collegamento con `y`, poi `q`.
9. Lancia `rclone config show onedrive` e copia tutto il blocco, a partire da `[onedrive]`.

### Dropbox
1. Lancia `rclone config`.
2. `n`, **name:** `dropbox`, **Storage:** `dropbox`.
3. **client_id** e **client_secret** (o **app_key** e **app_secret**): vuoti.
4. **Edit advanced config?** (se lo chiede): `n`.
5. **Use web browser to automatically authenticate?** `y`, poi accedi e consenti.
6. Conferma con `y`, poi `q`.
7. Lancia `rclone config show dropbox` e copia tutto il blocco, a partire da `[dropbox]`.

### Cloudflare R2
R2 chiede di attivarlo con un metodo di pagamento, **anche per usare solo la fascia gratuita**. La fascia gratuita è di circa 10 GB al mese, senza costi per il traffico in uscita. Limiti e prezzi cambiano: controllali nella [pagina dei prezzi di Cloudflare](https://developers.cloudflare.com/r2/pricing/).

1. Nel pannello di Cloudflare apri **R2** e attivalo.
2. Crea un bucket, per esempio `spuntino-backup`.
3. Nella pagina di R2, accanto a **API Tokens**, premi **Manage** (nelle versioni precedenti **Manage R2 API Tokens**) e crea un token:
   - permesso **Object Read & Write**;
   - limitato **solo a quel bucket**.
4. Segna **Access Key ID**, **Secret Access Key** (si vedono una volta sola) e l'endpoint S3 `https://<id-account>.r2.cloudflarestorage.com`.
5. Scrivi il blocco a mano, con i tuoi valori:

```
[r2]
type = s3
provider = Cloudflare
access_key_id = <access key id>
secret_access_key = <secret access key>
region = auto
endpoint = https://<id-account>.r2.cloudflarestorage.com
acl = private
no_check_bucket = true
```

Se il bucket è nella giurisdizione europea, usa l'endpoint che ti mostra Cloudflare (contiene `.eu.`). Il bucket deve esistere già: Spuntino non lo crea.

### Nel pannello
1. Apri **Impostazioni → Amministrazione → Backup** e premi **Aggiungi una destinazione**.
2. Scegli **Cloud**.
3. **Nome:** per esempio `Drive di casa`.
4. **Configurazione di rclone:** incolla il blocco. Sotto compare il servizio riconosciuto.
5. **Cartella:**

   | Servizio | Cosa scrivere | Esempio |
   |---|---|---|
   | Google Drive, OneDrive, Dropbox | Il nome di una cartella; se manca viene creata | `spuntino-backup` |
   | Cloudflare R2 e altri S3 | Prima il bucket, poi l'eventuale cartella | `spuntino-backup` o `spuntino-backup/casa` |

   Sono ammesse lettere senza accenti, numeri, spazi, punto, trattino e trattino basso, con `/` tra le cartelle. Ogni nome inizia con una lettera o un numero.
6. **Prova la connessione:** scrive e cancella un file di prova.
7. **Salva.** Può chiedere di confermare di nuovo password e codice.

Regole per la configurazione:
- **una sola sezione**, compresa la riga con il nome tra parentesi quadre;
- solo i tipi `drive`, `onedrive`, `dropbox` e `s3`;
- viene salvata **cifrata** e non viene più mostrata. Lascia il campo vuoto per tenerla; per cambiarla incollane una nuova.

Il blocco contiene le chiavi del tuo account: trattalo come una password. Non mandarlo per messaggio e, dopo averlo incollato, non lasciarlo in file sul PC.

Eliminare la destinazione ferma le copie future; i file già sul cloud restano dove sono.

### Se qualcosa non va
| Messaggio | Causa e rimedio |
|---|---|
| Il servizio ha rifiutato l'accesso (`cloud_auth`) | Token scaduto o revocato, oppure chiavi sbagliate. Rifai `rclone config` (per R2 crea un token nuovo) e incolla di nuovo il blocco |
| Bucket o cartella inesistente, o permesso mancante (`cloud_path`) | Controlla il nome del bucket e che il token R2 valga per quel bucket, con scrittura |
| Spazio sul cloud finito (`cloud_quota`) | Libera spazio o abbassa **Backup da tenere** |
| Configurazione non accettata (`cloud_config`) | Incolla di nuovo il blocco intero, con una sola sezione |
| La destinazione non risponde, o ci mette troppo | Controlla che il server esca su Internet, poi riprova |
| Programma mancante sul server | `sudo apt install rclone`, poi `sudo spuntino doctor` |

### Scadenza degli accessi
- **OneDrive e Dropbox** rinnovano il proprio token: Spuntino salva da solo quello rinnovato. OneDrive lo lascia scadere dopo 90 giorni senza utilizzo, per esempio se le copie restano spente a lungo.
- **Google Drive:** il token resta valido finché non lo revochi. Con un'app lasciata in **Test** scade dopo 7 giorni.
- **Cloudflare R2:** le chiavi valgono finché non elimini il token, o fino alla scadenza se ne hai impostata una.

**Spazio:** ti serve circa la dimensione di un backup moltiplicata per **Backup da tenere**. La dimensione la vedi nella cronologia.

## 12. Ripristino
**Ripristina** riporta database e foto **com'erano al momento del backup**.

Prima di confermare, sappi che:
- tutto quello che è stato aggiunto o cambiato dopo **va perso**;
- prima del ripristino Spuntino crea da solo un **backup di sicurezza** dello stato attuale;
- account, password e 2FA tornano come erano: chi è stato creato dopo non può più entrare;
- durante il ripristino l'app mostra **Manutenzione in corso** a tutti;
- alla fine **tutti**, tu compreso, devono accedere di nuovo.

Per confermare scrivi **RIPRISTINA**. Se il ripristino non riesce, il database non viene modificato. Un backup fatto con una versione più recente di Spuntino viene rifiutato: aggiorna prima l'app.

**Ripristinare da un file** (per esempio su un server nuovo, o da una copia del NAS o del cloud):
1. sul server nuovo installa Spuntino e metti in `/etc/spuntino/app.env` la **stessa `APP_SECRET_KEY`** del vecchio server, poi `sudo systemctl restart spuntino`;
2. copia il file in `/var/backups/spuntino/` e rendilo leggibile dal servizio:
   ```bash
   sudo chown spuntino:spuntino /var/backups/spuntino/FILE.tar.age
   sudo spuntino backup restore /var/backups/spuntino/FILE.tar.age
   ```

**Prova di ripristino:** ogni tanto, per esempio due volte l'anno, ripristina un backup recente su una macchina di prova. È l'unico modo per essere sicuri che i backup servano davvero.

## 13. Aggiornamenti
La pagina mostra la versione installata, l'eventuale versione nuova con le sue note e com'è andato l'ultimo aggiornamento, con i dettagli dello script.

**Controlla ora** cerca subito una versione nuova su GitHub. Senza premerlo, Spuntino controlla da solo un minuto dopo l'avvio e poi ogni 24 ore: per questo una versione appena uscita può non comparire subito. Se GitHub non risponde, la pagina lo dice.

**Aggiorna ora** installa l'ultima versione pubblicata su GitHub. Chiede una conferma, poi password e codice. Il pulsante non installa codice suo: scrive soltanto una richiesta vuota, e sul server un servizio di sistema separato lancia lo stesso `update.sh` che useresti dal terminale. Quindi:
1. scarica l'archivio e verifica il checksum `SHA256SUMS`;
2. fa un backup `pre_update` con la versione ancora installata;
3. passa alla nuova versione e controlla che risponda;
4. se non parte, torna da solo alla precedente.

Per qualche minuto l'app non risponde, per tutti. Chi la sta usando vede prima l'avviso "Spuntino si sta aggiornando", poi la schermata "Aggiornamento in corso", che torna all'app da sola. Chi la apre proprio in quei minuti vede "server non raggiungibile" e può riprovare. La pagina resta aperta e aspetta: quando il server torna, mostra l'esito e, se la versione è cambiata, il pulsante **Ricarica l'app**.

**Aggiornamento programmato**: scegli se ogni giorno o una volta a settimana, e l'orario (del server). A quell'ora Spuntino controlla se c'è una versione nuova e, se c'è, si aggiorna come col pulsante. Serve il controllo delle nuove versioni: con `UPDATE_CHECK_REPO=off` la programmazione non parte. Se in quel momento è in corso un backup o un ripristino, aspetta che finisca. Scegli un orario in cui nessuno lo usa e lontano da quello dei backup automatici.

Nel registro attività finiscono la richiesta (con chi l'ha fatta, o "programmato"), l'esito e ogni modifica della programmazione.

Se la pagina dice **Aggiornamento dal terminale**, sul server manca il servizio che esegue le richieste: succede dopo un aggiornamento dalla 1.1 o da prima. Lancia una volta il comando che vedi nella pagina ([installazione.md](installazione.md#5-aggiornare)): anche se Spuntino è già all'ultima versione, installa il servizio.

## 14. Dal server: i comandi `spuntino`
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

## 15. Situazioni di emergenza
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
3. Se ha toccato i backup o le destinazioni, cambia la password dell'utente del NAS dal NAS stesso e aggiornala in Spuntino. Per il cloud revoca l'accesso di rclone (o elimina il token R2) e incolla una configurazione nuova.
4. Se temi che sia stato letto anche il server (non solo l'app), considera compromessa `APP_SECRET_KEY`: chiedi aiuto aprendo una segnalazione privata (vedi [SECURITY.md](../SECURITY.md)).

**L'app non risponde.**
Sul server: `sudo spuntino doctor`, `systemctl status spuntino`, `journalctl -u spuntino -n 100`. Altri casi in [installazione.md](installazione.md#9-problemi-comuni).

## 16. Controlli periodici consigliati
- **Ogni settimana:** il Riepilogo non mostra avvisi sui backup; gli utenti senza 2FA sono quelli che ti aspetti.
- **Ogni mese:** dai un'occhiata al Registro attività; scarica un backup e conservalo fuori casa; installa gli aggiornamenti di Spuntino.
- **Due volte l'anno:** prova di ripristino su una macchina di prova; controlla che `APP_SECRET_KEY` salvata nel password manager sia ancora quella giusta (confrontala con `/etc/spuntino/app.env`).
