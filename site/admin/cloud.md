---
title: Copie sul cloud
description: Copiare i backup su Google Drive, OneDrive, Dropbox o Cloudflare R2 con rclone.
---

# Copie sul cloud

Questa pagina spiega agli amministratori come aggiungere una destinazione cloud per i [backup](/admin/backup). Ogni backup può essere copiato anche su **Google Drive**, **OneDrive**, **Dropbox** o **Cloudflare R2** (e altri servizi compatibili con S3): così resta una copia fuori casa. Si può usare insieme al [NAS](/admin/nas).

## In breve

Sul tuo PC colleghi l'account con `rclone config`, copi il blocco di testo che ne esce e lo incolli nel pannello.

1. [Installa rclone](#rclone) sul tuo PC.
2. Collega l'account e copia il blocco: [Google Drive](#google-drive), [OneDrive](#onedrive) o [Dropbox](#dropbox). Per [Cloudflare R2](#cloudflare-r2) rclone non serve: il blocco si scrive a mano.
3. [Incolla il blocco nel pannello](#panel), prova la connessione e salva.
4. Quando la prova riesce, [togli il collegamento dal PC](#rclone) con `rclone config delete <nome>` (per R2 non serve).

## Come funziona

- Dopo ogni backup Spuntino copia l'archivio sul cloud con [rclone](https://rclone.org), poi controlla la copia (dimensione e, se il servizio la fornisce, impronta).
- L'archivio è **già cifrato** con age prima di lasciare il server: il fornitore vede solo dati illeggibili.
- Il numero di **Backup da tenere** vale anche per il cloud: i più vecchi vengono cancellati.
- Se il file sul server non c'è più, download e ripristino usano la copia sul cloud (nella cronologia: **Solo nelle copie**).
- Una copia non riuscita **non fa fallire il backup**: l'errore compare nella cronologia e nel Riepilogo.

## Installare rclone sul tuo PC {#rclone}

`rclone config` si lancia su un qualsiasi computer con un browser, **non sul server** (sul server rclone c'è già: lo installa Spuntino).

| Sistema | Come |
|---|---|
| Windows | `winget install Rclone.Rclone`, poi chiudi e riapri PowerShell |
| macOS | `brew install rclone` |
| Linux | il pacchetto della tua distribuzione, per esempio `sudo apt install rclone`, oppure [rclone.org](https://rclone.org/install/) |

Quando **Prova la connessione** nel pannello riesce, togli il collegamento dal PC con `rclone config delete <nome>` (per esempio `drive`): il file di configurazione di rclone contiene le stesse chiavi e la disinstallazione di solito non lo cancella. Poi puoi disinstallare rclone.

Nelle domande qui sotto scrivi il **valore** indicato (per esempio `drive`), non il numero del menu: i numeri cambiano da una versione all'altra. Le domande possono variare un poco: se ne compare una non elencata, premi Invio per il valore predefinito.

Per Cloudflare R2 rclone sul PC non serve: il blocco si scrive a mano.

## Google Drive {#google-drive}

### Prima: crea il tuo client ID

Il client ID condiviso di rclone viene ritirato e smette di funzionare nel corso del 2026, quindi ne serve uno tuo. È gratuito. I nomi dei menu di Google cambiano: in caso di dubbio vedi la [guida di rclone](https://rclone.org/drive/#making-your-own-client-id).

1. Apri [console.cloud.google.com](https://console.cloud.google.com) con il tuo account Google e crea un progetto (per esempio `spuntino`).
2. In **API e servizi → Libreria** cerca **Google Drive API** e premi **Abilita**.
3. Configura la schermata di consenso (**Google Auth Platform**): nome dell'app, la tua email, pubblico **Esterno**.
4. In **Accesso ai dati** aggiungi l'ambito `https://www.googleapis.com/auth/drive.file`.
5. In **Client** crea un client di tipo **App desktop**. Segna **ID client** e **client secret**.
6. In **Pubblico** premi **Pubblica app**. Google può chiedere prima un indirizzo per la home page e uno per l'informativa sulla privacy.

::: warning
Se l'app resta in **Test**, l'accesso scade dopo 7 giorni.
:::

### Poi: collega l'account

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

::: warning
Con `drive.file` non creare la cartella a mano: Spuntino non la vedrebbe. Lasciala creare a lui. Per lo stesso motivo, se cambi client ID, le copie fatte con quello vecchio non sono più visibili a Spuntino.
:::

## OneDrive {#onedrive}

1. Lancia `rclone config`.
2. `n`, **name:** `onedrive`, **Storage:** `onedrive`.
3. **client_id** e **client_secret:** vuoti.
4. **region** (se la chiede): `global`. **tenant** (se lo chiede): vuoto.
5. **Edit advanced config?** `n`.
6. **Use web browser to automatically authenticate?** `y`, poi accedi e consenti.
7. Scegli **OneDrive Personal or Business**, poi il disco da usare e conferma con `y`.
8. Conferma il collegamento con `y`, poi `q`.
9. Lancia `rclone config show onedrive` e copia tutto il blocco, a partire da `[onedrive]`.

## Dropbox {#dropbox}

1. Lancia `rclone config`.
2. `n`, **name:** `dropbox`, **Storage:** `dropbox`.
3. **client_id** e **client_secret** (o **app_key** e **app_secret**): vuoti.
4. **Edit advanced config?** (se lo chiede): `n`.
5. **Use web browser to automatically authenticate?** `y`, poi accedi e consenti.
6. Conferma con `y`, poi `q`.
7. Lancia `rclone config show dropbox` e copia tutto il blocco, a partire da `[dropbox]`.

## Cloudflare R2 {#cloudflare-r2}

R2 chiede di attivarlo con un metodo di pagamento, **anche per usare solo la fascia gratuita**. La fascia gratuita è di circa 10 GB al mese, senza costi per il traffico in uscita. Limiti e prezzi cambiano: controllali nella [pagina dei prezzi di Cloudflare](https://developers.cloudflare.com/r2/pricing/).

1. Nel pannello di Cloudflare apri **R2** e attivalo.
2. Crea un bucket, per esempio `spuntino-backup`.
3. Nella pagina di R2, accanto a **API Tokens**, premi **Manage** (nelle versioni precedenti **Manage R2 API Tokens**) e crea un token:
   - permesso **Object Read & Write**;
   - limitato **solo a quel bucket**.
4. Segna **Access Key ID**, **Secret Access Key** (si vedono una volta sola) e l'endpoint S3 `https://<id-account>.r2.cloudflarestorage.com`.
5. Scrivi il blocco a mano, con i tuoi valori:

```ini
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

## Nel pannello {#panel}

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

### Regole per la configurazione

- **Una sola sezione**, compresa la riga con il nome tra parentesi quadre.
- Solo i tipi `drive`, `onedrive`, `dropbox` e `s3`.
- Non sono ammesse le righe che cambiano l'indirizzo a cui vanno le chiavi: `auth_url`, `token_url`, `tenant_url`, `download_url`, `sts_endpoint`, `ibm_iam_endpoint`, e credenziali di un account di servizio che puntano fuori da Google. Vuote non danno problemi. `endpoint` di S3 resta ammesso. Vale anche per le configurazioni già salvate: la copia fallisce con `cloud_config` finché non incolli un blocco senza quelle righe. Se le aveva aggiunte una configurazione OneDrive Business, non basta toglierle: rifai `rclone config` come descritto in [OneDrive](#onedrive).
- Viene salvata **cifrata** e non viene più mostrata. Lascia il campo vuoto per tenerla; per cambiarla incollane una nuova.

::: warning
Il blocco contiene le chiavi del tuo account: trattalo come una password. Non mandarlo per messaggio e, dopo averlo incollato, non lasciarlo in file sul PC.
:::

Eliminare la destinazione ferma le copie future; i file già sul cloud restano dove sono.

## Se qualcosa non va

| Messaggio | Causa e rimedio |
|---|---|
| Il servizio ha rifiutato l'accesso (`cloud_auth`) | Token scaduto o revocato, oppure chiavi sbagliate. Rifai `rclone config` (per R2 crea un token nuovo) e incolla di nuovo il blocco |
| Il bucket o la cartella non esiste, o manca il permesso (`cloud_path`) | Controlla il nome del bucket e che il token R2 valga per quel bucket, con scrittura |
| Lo spazio sul cloud è finito (`cloud_quota`) | Libera spazio o abbassa **Backup da tenere** |
| Il servizio non supporta l'operazione (`cloud_unsupported`) | Aggiorna Spuntino. Con la 1.13.0 e le precedenti, per R2 aggiungi `no_head = true` in fondo al blocco |
| Sul cloud c'è già un file con lo stesso nome (`cloud_exists`) | Due server usano la stessa cartella: danne una diversa a ognuno |
| Causa non riconosciuta | Il dettaglio è nel registro: `sudo journalctl -u spuntino --since today` |
| La configurazione di rclone non è accettata (`cloud_config`) | Incolla di nuovo il blocco intero, con una sola sezione |
| La destinazione non risponde, o tempo scaduto | Controlla che il server esca su Internet, poi riprova |
| Manca un programma sul server | `sudo apt install rclone`, poi `sudo spuntino doctor` |

## Scadenza degli accessi

- **OneDrive e Dropbox** rinnovano il proprio token: Spuntino salva da solo quello rinnovato. OneDrive lo lascia scadere dopo 90 giorni senza utilizzo, per esempio se le copie restano spente a lungo.
- **Google Drive:** il token resta valido finché non lo revochi. Con un'app lasciata in **Test** scade dopo 7 giorni.
- **Cloudflare R2:** le chiavi valgono finché non elimini il token, o fino alla scadenza se ne hai impostata una.

## Spazio necessario

Ti serve circa la dimensione di un backup moltiplicata per **Backup da tenere**. La dimensione la vedi nella cronologia.
