# Changelog

Formato: [Keep a Changelog](https://keepachangelog.com/it/1.1.0/). Versionamento: [SemVer](https://semver.org/lang/it/).

## [Non rilasciato]

## [1.13.1] - 2026-12-31
Le copie dei backup su Cloudflare R2 funzionano, e gli errori dicono cosa è successo.

### Note di migrazione
- Nessuna migrazione del database e nessuna variabile nuova.
- Con Cloudflare R2, la riga `no_head = true` aggiunta a mano nella configurazione non serve più. Può anche restare.

### Modificato
- **Messaggi di errore più precisi:** le copie dei backup, i dati di Overture e i problemi del server dicono la causa o dove trovarla, al posto di "errore sconosciuto" e "qualcosa è andato storto".

### Corretto
- **Copie su Cloudflare R2:** non falliscono più con "errore sconosciuto".
- **Riquadri su computer:** i campi affiancati sono allineati, e la barra di scorrimento, ora con i colori del tema, non copre più gli angoli.

## [1.13.0] - 2026-12-30
Nelle liste condivise arrivano il dado e la mappa, e si leggono anche senza rete.

### Note di migrazione
- Nessuna migrazione del database e nessuna variabile nuova.

### Aggiunto
- **Dado e mappa nelle liste condivise:** nella riga del nome, "Dove mangio stasera?" pesca un luogo della lista tra quelli da provare o provati, anche per categoria e città, e Mappa li mostra tutti, con i segnaposto pieni per quelli provati.
- **Liste condivise senza rete:** con "Leggi senza rete" acceso si leggono anche le liste, con i luoghi, le persone e solo le tue opinioni; il dado sceglie tra tutti i luoghi. Dopo l'aggiornamento compaiono senza rete solo dopo aver aperto l'app una volta con la connessione.

### Corretto
- **Mappa dalla tastiera:** Invio e Spazio aprono il luogo del segnaposto scelto, anche in "I tuoi luoghi".
- **"Dove mangio stasera?" con il testo grande:** sui telefoni stretti la scelta della città non esce più dallo schermo.

## [1.12.0] - 2026-12-30
Liste di luoghi da tenere insieme ad altre persone.

### Note di migrazione
- La migrazione `0019` aggiunge solo le tabelle delle liste condivise. Si applica da sola con l'aggiornamento e non tocca i dati. Nessuna variabile nuova.

### Aggiunto
- **Liste condivise:** crei una lista, inviti con il nome utente o con un link e aggiungi i tuoi luoghi, anche tutti insieme, o nuovi. Chi partecipa deve avere un account sul tuo server. Il voto, le recensioni e le foto delle visite si vedono solo se li accendi, lista per lista; scontrini, spese, note ed etichette restano sempre tuoi. Serve la connessione.
- **Barra in basso:** da Aspetto puoi metterci anche le liste.

### Modificato
- **Cestino sul telefono:** in Luoghi il pulsante è passato in alto, come in Da visitare. Al suo posto, accanto agli stati, ci sono le liste condivise.

## [1.11.0] - 2026-12-28
I tuoi luoghi si leggono anche senza rete.

### Note di migrazione
- Nessuna migrazione del database e nessuna variabile nuova.

### Aggiunto
- **Leggi senza rete:** da accendere in Impostazioni, sul dispositivo che vuoi. Elenco, ricerca e schede dei tuoi luoghi si aprono anche senza connessione, con le foto in formato piccolo. Si può solo leggere. I dati si cancellano dal dispositivo quando esci, quando spegni l'opzione e dopo 30 giorni senza collegarti al server.
- **Avviso quando la connessione cade e quando torna,** per tutti. La riga "Sei offline" in alto ora è più evidente.

### Corretto
- **Ricerca:** toccando un risultato subito dopo aver scritto, la scheda resta aperta. Prima si tornava all'elenco.

## [1.10.0] - 2026-12-27
Telefono, sito e orari a portata di tocco, e aggiornamenti che finiscono da soli.

### Note di migrazione
- La migrazione `0018` aggiunge telefono e sito ai luoghi. Si applica da sola con l'aggiornamento e non tocca i dati.
- Con i locali di Overture attivi, il server riscarica una volta le regioni scelte, ora con telefoni e siti.

### Aggiunto
- **Telefono, sito e orari:** nella scheda del luogo tocchi per chiamare o aprire il sito. Gli orari si vedono su Google Maps. Scegliendo un locale dalla ricerca, telefono e sito si compilano da soli quando li conosciamo; per i luoghi già salvati c'è "Cerca telefono e sito" in Modifica.

### Modificato
- **Durante l'aggiornamento:** nessuno può fare modifiche finché non finisce, e quello che stavi scrivendo resta lì. Poi l'app si ricarica da sola con la versione nuova. Vale dagli aggiornamenti successivi a questo.
- **Esci** è in fondo al Profilo, non più nelle Impostazioni.
- **Scheda del luogo:** meno spazio vuoto sotto "Torna ai luoghi".

## [1.9.0] - 2026-12-27
I luoghi salvati su Google Maps in pochi tocchi, etichette tue e un'app che diventa come la vuoi, uguale su ogni dispositivo.

### Note di migrazione
- Le migrazioni `0016` e `0017` aggiungono una colonna alle preferenze degli utenti e una ai luoghi. Si applicano da sole con l'aggiornamento e non toccano i dati.
- Le scelte di Aspetto ora seguono l'account: vale quello che c'è sul primo dispositivo che apri dopo l'aggiornamento, se lo avevi personalizzato. Per tenere un dispositivo diverso, spegni "Uguale su tutti i dispositivi" lì, in Aspetto.

### Aggiunto
- **Etichette tue:** parole scelte da te ("Con amici", "All'aperto") da mettere sui luoghi. Si aggiungono dal modulo del luogo, si trovano con la ricerca e nei Filtri, anche più di una insieme. Nelle schede dell'elenco compaiono solo se le accendi in Aspetto.
- **Importa da Google Maps:** dal Profilo carichi il file di Google Takeout e scegli quali luoghi salvati portare in Da visitare, con la categoria. Quelli che hai già sono segnalati. Il file si legge sul dispositivo.
- **Preferenze sull'account:** tema, colori, testo, elenco e barra sono gli stessi su tutti i tuoi dispositivi. L'app di mappe resta di ognuno.
- **Schede dell'elenco a scelta:** in Aspetto decidi cosa mostrare di ogni luogo tra foto, categoria, città, voto e visite.
- **Barra in basso a scelta:** al secondo e al quarto posto puoi mettere Da visitare, Mappa, Traguardi o Cestino.

### Corretto
- **Esporta i tuoi dati:** le preferenze nel file sono quelle scelte davvero; prima erano sempre quelle predefinite.

## [1.8.0] - 2026-12-26
I tuoi luoghi sulla mappa, un dado per decidere dove mangiare, una grafica più leggera sul telefono e 16 traguardi nuovi.

### Note di migrazione
- Nessuna migrazione del database e nessuna variabile nuova.

### Aggiunto
- **Mappa dei tuoi luoghi:** in Luoghi e Da visitare, il pulsante "Mappa" mostra tutti i luoghi insieme, con la stessa ricerca e gli stessi filtri dell'elenco. I segnaposti pieni sono i visitati, quelli vuoti i da visitare; toccandone uno compare la scheda del luogo.
- **Vicino a me:** sulla mappa ti porta dove sei; nell'elenco c'è l'ordine "Più vicini a me". La posizione non viene salvata.
- **Dove mangio stasera?** In Luoghi e Da visitare, il dado accanto al titolo pesca un luogo a caso tra quelli da provare o tra i tuoi preferiti (almeno 4 stelle), anche per categoria e città.
- **16 traguardi nuovi:** per golosi (gelaterie, pasticcerie, street food, cucina etnica), per curiosi, per chi esce con costanza e per chi ha già preso quelli di prima. Tra quelli da raggiungere, in cima i più vicini.

### Modificato
- **I tuoi luoghi, più leggera:** i filtri sono dentro la ricerca, insieme alla scelta della vista; stati e cestino stanno su una riga di pulsantini e i top 3 sono più piccoli. L'elenco comincia molto più in alto.
- **Senza la riga del logo sul telefono:** le impostazioni sono accanto al titolo di ogni pagina.
- **Barra in basso (telefono e tablet):** è una pillola staccata dai bordi e un po' trasparente, con le sole icone e il tuo avatar al posto dell'omino. Chi vuole le scritte sotto le icone le attiva in Aspetto, anche se prima le aveva.
- **Cestino su computer:** è nella barra laterale, sopra il profilo, invece che accanto al titolo.

### Corretto
- **Ritorno all'elenco giusto:** il cestino e la scheda di un luogo, aperti da Da visitare, tornano lì e non a I tuoi luoghi.
- **Data della visita su telefono:** quando è vuota ora mostra un calendario e "Scegli una data", invece di un riquadro con la sola freccia.
- **Nuovo luogo:** tolta la scritta superflua sotto le foto della prima visita.

## [1.7.0] - 2026-12-25
Puoi mandare un locale a Spuntino da un'altra app, i backup avvisano quando qualcosa non va e arrivano tre temi nuovi.

### Note di migrazione
- La migrazione `0015` aggiunge due colonne agli utenti. Si applica da sola con l'aggiornamento e non tocca i dati.
- Per tornare alla 1.6.0 usa `rollback.sh`: rimette anche il database com'era prima dell'aggiornamento, quindi si perde ciò che è stato salvato dopo.
- Nessuna variabile nuova.

### Aggiunto
- **Condividi verso Spuntino (Android):** da Google Maps e altre app, "Condividi" apre il modulo di un nuovo luogo con nome, indirizzo e link già scritti. Serve l'app installata; su iPhone non è possibile.
- **Scorciatoie dell'icona:** tenendo premuta l'icona trovi "Aggiungi un luogo" e "Da visitare". Se Spuntino è già installato, Android può metterci qualche giorno a mostrare le scorciatoie e la condivisione; per averle subito, disinstalla l'app e installala di nuovo: i tuoi dati restano sul server.
- **Tre temi nuovi:** Menta e Lavanda, chiari, e Blu notte, scuro. Sono in Aspetto, accanto agli altri.
- **Barra in basso:** in Aspetto puoi togliere le scritte sotto le icone, su telefono e tablet.
- **Esportazione con foto e scontrini:** nel Profilo, un archivio ZIP con i dati e le immagini, in una cartella per ogni luogo.
- **Spazio per foto e scontrini:** il Profilo mostra quanto ne usi; un amministratore può mettere un limite a ogni utente. All'inizio non c'è nessun limite.
- **Avvisi di sicurezza per email:** quando cambiano la password, l'email o la verifica in due passaggi di un account, il proprietario riceve un messaggio nella sua lingua (con le email attive, solo a indirizzi confermati).
- **Codici di recupero:** la pagina Sicurezza dice quanti ne restano e avvisa quando sono 3 o meno.
- **Backup, avvisi per email:** se il backup automatico non riesce nemmeno al terzo tentativo, o se fallisce una copia sul NAS o sul cloud, gli amministratori ricevono un messaggio.
- **Backup, "Prova":** apre un backup come farebbe un ripristino e controlla che sia completo, senza cambiare nulla.
- **Backup, "Riprova copia":** rifà una copia non riuscita senza creare un altro backup.

### Modificato
- **"Aggiungi":** il pulsante della barra mostra solo il +, senza il quadrato bianco.
- **Avvisi:** su telefono e tablet non hanno più la X; si chiudono scorrendoli o da soli.
- **Backup automatici:** quando uno non riesce, il server riprova dopo 15 minuti e poi dopo un'ora. Se lo spazio sul disco non basta, si ferma subito invece di riempirlo.
- **Aggiornamenti più brevi:** le copie del backup sul NAS e sul cloud partono dopo il riavvio, con l'app già attiva. Vale dal prossimo aggiornamento, perché questo backup lo fa ancora la versione installata.
- **Esportazione in JSON:** ogni luogo ha anche il nome della categoria leggibile (`categoryName`).
- **Password temporanee:** durano 7 giorni. L'elenco utenti segnala quelle scadute.

### Corretto
- **Conferma prima delle azioni importanti:** ora la chiedono anche cambio di ruolo, disattivazione, riattivazione e annullamento della cancellazione di un utente, l'eliminazione di una foto già salvata e la rimozione dell'immagine del voto.
- **Fine del ripristino:** la pagina lo dà per concluso solo quando l'app risponde di nuovo, non un attimo prima.
- **Foto non caricate:** se lo spazio è finito, ora il messaggio lo dice.
- **Pulsanti tagliati:** nella scheda di un utente, su computer, le scritte lunghe ora si leggono per intero.
- **Icona installata:** ha due morsi, come il simbolo dentro l'app. Su Android può volerci qualche giorno; su iPhone va tolta e aggiunta di nuovo alla schermata Home.

### Sicurezza
- **Password temporanea scaduta:** non permette più di accedere; serve una nuova dall'amministratore. Quelle create prima di questa versione non scadono.

## [1.6.0] - 2026-12-24
Arrivano i Traguardi, la scheda del luogo è più ordinata sul telefono e il server regge meglio gli imprevisti.

### Note di migrazione
- Una migrazione del database (`0014`), applicata da sola con l'aggiornamento: toglie quattro colonne mai usate. I backup delle versioni precedenti si ripristinano come prima.
- Per tornare alla 1.5.x usa `rollback.sh`: rimette anche il database com'era prima dell'aggiornamento, quindi si perde ciò che è stato salvato dopo.
- Nessuna variabile nuova.

### Aggiunto
- **Traguardi:** la pagina ora ha 12 badge da raggiungere, con i progressi e la data, e i tuoi numeri: luoghi visitati, visite, voto medio e categoria preferita. Quando ne raggiungi uno compare un piccolo avviso; quelli già meritati li trovi subito, con la data in cui li hai raggiunti.

### Modificato
- **Scheda del luogo:** sul telefono i pulsanti stanno in ordine su una riga, con l'icona per condividere; "Rimetti tra i da visitare" è in fondo alla pagina, vicino al cestino.
- **Server più resistente:** una richiesta al database che dura più di 30 secondi viene fermata e l'app chiede di riprovare, così una sola ricerca lenta non blocca tutti gli altri. Importazioni, backup e ripristini non hanno limite.
- **Errori imprevisti:** se il server si ferma per un errore, il motivo finisce sempre nei log.
- **`spuntino doctor`** avvisa se l'app è pubblicata in https ma non sa di avere un proxy davanti: in quel caso tutti i visitatori sembrerebbero arrivare dallo stesso indirizzo.
- **Release:** ogni versione ha anche l'elenco dei componenti che contiene (SBOM), con la sua attestazione.

### Corretto
- **Scelta del punto sulla mappa:** spostando di nuovo il segnaposto mentre si cerca l'indirizzo, non arriva più l'indirizzo del punto precedente.
- **Avvisi:** i pulsanti ("Annulla", "Attiva", "Vedi") e il testo usano il colore e il carattere dell'app.
- **Caricamento:** il segnaposto che rimbalza ha la forma e l'arancione del simbolo dell'app: due morsi e non uno solo.

## [1.5.3] - 2026-12-24
Correzioni su accesso, categorie e ricerca degli indirizzi, e ogni release viene provata anche su Debian 13.

### Note di migrazione
- Nessuna migrazione del database e nessuna variabile nuova.

### Modificato
- **Primo caricamento un po' più leggero:** le pagine di amministrazione si scaricano solo quando le apri, e a schermo intero le foto si caricano man mano che ti avvicini.
- **Ricerca indirizzi:** se più persone cercano nello stesso momento, si aspetta il proprio turno per un paio di secondi invece di ricevere subito un errore.
- **Attribuzione della mappa:** sono ammessi solo testo e link https; il resto dell'HTML viene tolto.
- **Release:** ogni versione passa da tutti i controlli prima della pubblicazione, e l'archivio pubblicato è proprio quello installato e provato, anche su Debian 13.
- **Guida:** `spuntino sessions purge` spiega che elimina anche il cestino e gli account scaduti; la versione di PostgreSQL dipende dal sistema (17 su Debian 13, 16 su Ubuntu 24.04).

### Corretto
- **Accesso:** una password reimpostata proprio durante un accesso non viene più sostituita da quella vecchia.
- **Categorie:** un admin non può più spostare i luoghi sotto una categoria principale archiviata.
- **Ripristino:** il nome della cartella delle foto scritto nel backup viene sempre controllato.
- **Foto in coda:** aggiungendone o togliendone una, le anteprime delle altre restano valide.
- **Importo speso:** in inglese si modifica con il punto e non con la virgola.
- **File mancanti:** un file dell'app che non esiste più risponde con un errore 404 invece che con una pagina.

## [1.5.2] - 2026-12-24
Copie su NAS e cloud più pulite, installazione che riprende se interrotta e un'interfaccia più accessibile.

### Note di migrazione
- Nessuna migrazione del database e nessuna variabile nuova.
- La manutenzione sposta le foto che il database non conosce più in `uploads-orphans`, accanto alla cartella delle foto, e le cancella dopo 7 giorni.

### Aggiunto
- **Foto non più collegate:** quelle rimaste sul disco senza un luogo o un utente vengono spostate in `uploads-orphans` e cancellate dopo 7 giorni. Le cancellazioni di file non riuscite finiscono nei log.

### Corretto
- **Ricerca indirizzo:** un suggerimento in ritardo non sostituisce più i risultati cercati col pulsante; Esc chiude prima i risultati e poi la finestra della mappa; scegliendo un suggerimento l'attesa dei dettagli resta breve anche quando il servizio è occupato.
- **Foto:** il messaggio conta solo le foto caricate davvero. La finestra del voto, aperta da un elenco, resta aperta finché foto e scontrino sono caricati.
- **Immagine del voto:** se la cambi o la togli su un altro dispositivo si aggiorna in tutta l'app, non solo in Aspetto. Uscendo, chi accede dopo non la eredita.
- **Tastiera e lettori di schermo:** nelle scelte di Aspetto ci si muove con le frecce; il pulsante per chiudere le finestre è più grande e tradotto, come lo zoom della mappa.
- **Riduci movimento:** l'impostazione del sistema vale come quella scelta nell'app.
- **Barra del browser:** prende il colore del tema scelto nell'app.
- **Messaggi di errore:** quelli lunghi vanno a capo invece di essere tagliati.
- **Registro attività:** modificando un utente non si registra più una nuova consultazione dei suoi luoghi.
- **Copie su NAS e cloud:** dopo un caricamento non riuscito i file a metà o non verificati vengono rimossi, se la destinazione risponde, e il nuovo tentativo sul NAS non fallisce perché il file esiste già. Un file con lo stesso nome che non è di quella copia (per esempio di un altro server) non viene sostituito né cancellato.
- **Destinazione chiamata "Locale":** un NAS o un cloud con questo nome non viene più scambiato per la cartella del server. Il nome non si può più dare a una nuova destinazione.
- **Cambio dell'ora:** il giorno del passaggio all'ora legale non parte più un backup in più.
- **Backup:** un errore all'inizio non lascia più il backup "in corso"; quando il NAS non risponde il motivo indicato è quello giusto.
- **Installazione interrotta:** rilanciando `install.sh`, una release copiata a metà viene rifatta e un Cloudflare Tunnel configurato a metà riprende.

## [1.5.1] - 2026-12-23
Backup e ripristino più affidabili, soprattutto quando si passa a un server nuovo, e correzioni di sicurezza su uscita dall'account, cloud e Cloudflare.

### Note di migrazione
- Nessuna migrazione del database e nessuna variabile nuova.
- `install.sh` non accetta più Cloudflare insieme a Caddy. Se hai un server installato così, `sudo spuntino doctor` lo segnala: la guida (Come si raggiunge, Cloudflare Tunnel) dice come sistemarlo.
- Le copie sul cloud la cui configurazione di rclone contiene `auth_url`, `token_url` o altre righe che cambiano l'indirizzo delle chiavi ora falliscono: incolla di nuovo il blocco senza quelle righe.
- Eventuali variabili `PG*` o `RCLONE_*` aggiunte a mano in `app.env` non arrivano più ai programmi dei backup.

### Corretto
- **Ripristino:** la manutenzione inizia prima del backup di sicurezza. Prima, quello che veniva scritto durante quel backup andava perso.
- **Backup mentre si caricano foto:** se una foto viene aggiunta o tolta mentre si crea l'archivio, Spuntino riprova una volta invece di segnare il backup come non riuscito.
- **Ripristino su un server nuovo:** NAS, cloud e pianificazione vengono recuperati dal backup, ma spenti. Riaccendili quando il vecchio server è fermo, altrimenti i due possono sovrascriversi o cancellarsi i backup a vicenda. Un server che ha già le sue destinazioni le tiene com'erano.
- **Backup di un'altra chiave:** aprendo un backup creato con una `APP_SECRET_KEY` diversa, il motivo indicato è sempre quello giusto. A volte compariva "archivio non valido".
- **Guida, chiave dei backup:** il comando per salvare la chiave e aprire un backup a mano non lascia più file leggibili dagli altri utenti del computer.
- **Guida, conferma degli amministratori:** le modifiche alle categorie comuni non chiedono di nuovo password e codice, e ora la guida lo dice.

### Sicurezza
- I programmi usati per backup e ripristino (e da `spuntino doctor`) non ricevono più tutte le variabili di `app.env`, tra cui `APP_SECRET_KEY` e `DATABASE_URL`: solo quelle che servono.
- **Foto dopo l'uscita:** uscendo, eliminando l'account o quando il server rifiuta una sessione chiusa o scaduta, il browser viene invitato a svuotare la cache, dove restavano foto e avatar (su HTTPS, nei browser che lo supportano). Le preferenze non si perdono.
- **Sessione scaduta da sola:** tornando alla schermata di accesso vengono cancellati anche i dati dell'utente di prima tenuti in memoria dall'app.
- **Configurazione del cloud:** rifiutate le righe che mandano token e richieste a indirizzi scelti da chi ha scritto la configurazione. L'`endpoint` di S3 resta ammesso.
- **Cloudflare e Caddy:** l'installazione rifiuta la combinazione, che permetteva di falsificare l'indirizzo IP e aggirare i limiti di tentativi.

## [1.5.0] - 2026-12-23
Ricerca con i locali in Italia e più vicini per primi, cambio del telefono per la 2FA, avviso prima di uscire senza salvare, e molte correzioni a sicurezza, backup, aggiornamenti e interfaccia.

### Note di migrazione
- Migrazione `0013_status_before_deletion`: ricorda com'era un account prima della richiesta di eliminazione. Si applica da sola all'avvio. Nessuna variabile nuova.
- Chi non ha ancora confermato l'email vede un avviso: senza conferma non riceve il link per reimpostare la password.
- Con `app.env` non valido il servizio ora si ferma invece di riprovare. Se dopo l'aggiornamento non parte, il motivo è in `sudo journalctl -u spuntino -n 40`.
- Più di 5 accessi giusti nello stesso momento dallo stesso indirizzo possono ricevere "troppi tentativi": basta riprovare poco dopo.

### Aggiunto
- **Ricerca più vicina a te:** cercando un locale, i risultati in Italia vengono prima di quelli all'estero. Con "Mostra prima i più vicini a me" l'ordine tiene conto anche della tua posizione, approssimata e mai salvata.
- **Cambia telefono:** in Impostazioni → Sicurezza → 2FA, anche per gli amministratori. L'app e i codici di recupero di prima smettono di funzionare, gli altri dispositivi vengono scollegati e si configura subito il nuovo telefono.
- **Email non confermata:** se il tuo indirizzo non è ancora confermato, un avviso in alto lo ricorda e porta al profilo. Senza conferma, il link per reimpostare la password non viene mandato.
- **Disegni nelle schermate di accesso:** password dimenticata, nuova password, aggiungi e conferma email.
- **Uscire senza salvare:** se lasci il modulo di un luogo con modifiche non salvate (un link, il tasto Indietro, la chiusura della scheda), Spuntino chiede conferma.
- **Conferme nella sicurezza:** scollegare i dispositivi, creare nuovi codici di recupero e disattivare la 2FA chiedono conferma.
- **Schermata di errore:** se una pagina non si riesce a mostrare, invece del bianco compaiono un messaggio, "Ricarica" e il link alla pagina iniziale.

### Corretto
- **Telefono perso:** la conferma per le operazioni delicate accetta anche un codice di recupero, quindi senza telefono non si resta più bloccati.
- **Finestra di conferma:** chiudendola, password e codice vengono cancellati.
- **Annulla cancellazione:** un account che era disattivato prima della richiesta di eliminazione torna disattivato, invece di tornare attivo. Migrazione del database `0013`, applicata da sola con l'aggiornamento.
- **Eliminazione annullata all'ultimo momento:** se l'annullamento arriva mentre parte la pulizia, l'account e i suoi luoghi restano.
- **Niente più testo perso se la connessione va e viene:** se l'aggiornamento dei dati in sottofondo non riesce (per esempio tornando sull'app dopo un po'), la pagina e il modulo che stai compilando restano aperti. L'errore a tutto schermo compare solo quando non c'è ancora niente da mostrare. Se intanto un luogo è stato eliminato altrove, la sua pagina lo dice.
- **Elenco e registro attività:** se il caricamento delle righe successive non riesce, quelle già caricate restano e compare il motivo.
- **Aggiungi un luogo:** se le impostazioni della mappa non si caricano, il modulo non torna più di continuo alla schermata di caricamento.
- **Categorie comuni:** cambiando solo l'icona di una categoria predefinita il nome resta tradotto. Nella finestra di modifica, il campo italiano e quello inglese mostrano ciascuno la propria lingua.
- **Ricerca nell'elenco:** toccando "Luoghi" o il logo dopo una ricerca, il campo si svuota e torna l'elenco completo; il tasto Indietro riporta la ricerca di prima.
- **Cestino e categorie:** se il caricamento non riesce compare l'errore con il pulsante "Riprova", invece di un elenco che sembra vuoto.
- **Pulsanti rossi:** le conferme di eliminazione e lo scorrimento rosso hanno la scritta bianca leggibile anche nel tema scuro.
- **Mappa nell'app installata:** dopo che l'amministratore cambia il server delle mappe, riaprendo l'app la mappa si vede. Prima restava vuota fino a un aggiornamento di Spuntino.
- **Configurazione sbagliata:** se `app.env` non è valido (anche un `DATABASE_URL` scritto male), il servizio si ferma con un errore e resta fermo, invece di riavviarsi all'infinito. Un database solo non ancora raggiungibile continua a far riprovare. Dopo aver corretto `app.env` serve `sudo systemctl restart spuntino`.
- **Un aggiornamento alla volta:** aggiornamento dal pannello, `update.sh` e `rollback.sh` non possono più sovrapporsi. Il secondo si ferma subito con un messaggio.
- **Rollback ripetuto:** un secondo `rollback.sh` non torna più alla versione appena lasciata.
- **Versioni più vecchie:** `update.sh` rifiuta una versione precedente a quella installata, a meno di usare `--allow-downgrade`. Come le due correzioni qui sopra, vale dall'aggiornamento successivo a quello che la installa, perché lavorano sempre gli script della versione attiva: dopo un rollback a una versione più vecchia queste protezioni non ci sono.
- **Guide nei messaggi:** l'installazione, il tunnel Cloudflare e le unità di systemd rimandano alla documentazione online, non a un file che sul server non c'è.
- **Errori di backup e ripristino da riga di comando:** `spuntino backup` scrive il motivo in italiano ed esce con un errore, anche per un backup pianificato non riuscito. Non vengono mai stampati query, dati o password.
- **Verifica in due passaggi:** attivazione, disattivazione e nuovi codici di recupero avvengono per intero o per niente, senza stati a metà se qualcosa si interrompe.
- **Menu a tendina:** si aprono sotto il campo invece di coprirlo, con voci più grandi e facili da toccare.
- **Pagina ferma:** sul computer, cambiando un filtro o aprendo una finestra la pagina non si sposta più di lato quando la barra di scorrimento compare o sparisce.
- **Copia locale danneggiata:** se il file di un backup è danneggiato, ripristino e download usano la copia sul NAS o sul cloud. L'errore compare solo se nessuna copia è integra; il file danneggiato non viene toccato.
- **Aggiornamento mai partito:** se il server non prende in carico la richiesta entro 5 minuti, la pagina Aggiornamenti lo dice e permette di riprovare, invece di restare in attesa per sempre.
- **Errori del server con dati insoliti:** identificativi o date non validi, caratteri non ammessi e nomi molto lunghi non finiscono più in un errore interno.
- **Esci:** se il server non chiude la sessione, resti collegato e compare l'errore, invece di sembrare uscito.
- **Densità compatta:** ora riduce davvero gli spazi. Pulsanti e campi restano grandi uguale.
- **Filtro del voto:** in "Da visitare" non compare più un filtro che non ha effetto.
- **Filtri dell'elenco:** cambiando filtro l'elenco resta al suo posto finché arriva quello nuovo.
- **Categorie comuni:** spostati i luoghi, gli elenchi si aggiornano; tocchi veloci sulle frecce non perdono più passaggi.
- **Annulla eliminazione:** se il ripristino non riesce compare l'errore, con "Riprova".
- **Ultimo passo del primo accesso:** "Salta" funziona sempre, anche se il profilo non si carica. I campi partono dai valori già presenti e non li cancellano.

### Sicurezza
- **Troppi tentativi:** il limite di 5 tentativi ora vale anche per le richieste inviate tutte insieme, su accesso, codice 2FA, riconferma, cambio password, password dimenticata e invio delle email di conferma.
- **Sessioni:** una sessione già chiusa o già usata non può più essere rinnovata da una richiesta arrivata nello stesso momento.
- **Link di conferma dell'email:** cambiando o reimpostando la password (dal profilo, via email, dall'amministrazione o da riga di comando) l'indirizzo in attesa di conferma viene scartato e il suo link non vale più.
- **Log del server:** gli errori del database non riportano più la richiesta né i dati che conteneva.
- **Ultimo amministratore:** due richieste inviate nello stesso momento non possono più lasciare il server senza amministratori.
- **Azioni sul proprio account:** il blocco delle azioni di amministrazione su se stessi vale comunque venga scritto l'identificativo dell'account.
- **Password SMTP:** cambiando il server di posta va scritta di nuovo, così quella salvata non viene mai mandata a un altro server.
- **Email non ancora confermata:** dopo il primo accesso, aggiungere o correggere l'indirizzo chiede di nuovo la password (e il codice, se hai la 2FA). Vale anche per correggerlo dalla schermata di benvenuto.
- **Attivazione della 2FA:** fuori dal passaggio obbligatorio chiede di nuovo la password, e alla conferma gli altri dispositivi vengono scollegati.
- **Caricamenti senza accesso:** foto e scontrini vengono rifiutati prima di leggere il file, se la sessione non è valida o l'accesso non è completo.
- **Registro attività:** un blocco per troppi tentativi compare una volta sola, quando scatta, e non a ogni richiesta rifiutata. Gli accessi falliti con nomi che non esistono hanno un limite comune di 50 ogni 10 minuti.
- **Ripristino e registro attività:** le voci scritte dopo il backup ripristinato restano nel registro, invece di sparire.
- **Ripristino e link via email:** dopo un ripristino i link per reimpostare la password o confermare l'indirizzo non valgono più, anche se al momento del backup erano ancora validi.

## [1.4.1] - 2026-12-23
Correzioni a backup, ripristino, aggiornamenti e installazione, e il motivo vero quando l'email di prova non parte. Nessuna migrazione del database e nessuna modifica alla configurazione.

### Corretto
- **Firewall e SSH:** se durante l'installazione attivi il firewall, viene aperta la porta su cui SSH è davvero in ascolto, anche se non è la 22. Prima, con una porta diversa, si rischiava di restare chiusi fuori dal server.
- **Aggiornamento interrotto:** se qualcosa va storto dopo l'arresto del servizio (disco pieno, connessione SSH caduta, Ctrl+C, nuova versione che non si avvia), `update.sh` e `rollback.sh` rimettono in servizio la versione di prima invece di lasciare Spuntino spento. Resta fermo, con un messaggio, solo se il database non si può ripristinare in sicurezza. Durante un aggiornamento lavorano gli script della versione già presente: per `update.sh` e per le cartelle del servizio queste correzioni valgono dall'aggiornamento successivo a quello che le installa.
- **Backup riusciti sempre conservati:** se dopo la creazione non riesce la copia su un NAS o sul cloud, la pulizia dei backup vecchi o la scrittura nel registro, il backup appena fatto resta al suo posto. Prima veniva cancellato e segnato come non riuscito.
- **Ripristini e backup da tenere:** i backup di sicurezza creati prima di un ripristino non contano più nel numero di **Backup da tenere**, quindi qualche ripristino non riuscito non elimina i backup veri. Restano gli ultimi 3, in più rispetto al limite.
- **Ripristino interrotto o riuscito solo in parte:** se dopo il ripristino del database non riesce un passaggio, foto, cronologia dei backup e locali Overture vengono comunque allineati ai dati ripristinati. Se il server si spegne mentre cambia la cartella delle foto, al riavvio il cambio viene completato.
- **Ripristino da riga di comando:** i locali di Overture vengono importati di nuovo, invece di restare vuoti fino ai dati del mese dopo.
- **Email di prova:** se l'invio non riesce, con Cloudflare davanti ora si legge il motivo dato dal server di posta. Prima compariva un messaggio generico di Cloudflare.

### Sicurezza
- **Pubblicazione delle release:** la compilazione e la pubblicazione su GitHub sono separate, e solo la seconda ha il permesso di pubblicare. I componenti usati sono fissati a una versione precisa.
- **Cartelle del servizio:** durante installazione e aggiornamento le cartelle delle richieste di aggiornamento e delle foto sono create dall'utente `spuntino` e non più da root: un'app compromessa non può più farsi consegnare un'altra cartella del server mettendo un collegamento al loro posto.
- **File temporanei dei backup:** quelli lasciati da un backup o un ripristino interrotto, che possono contenere il database non cifrato, vengono eliminati al riavvio.

## [1.4.0] - 2026-12-23
Documentazione online, due temi nuovi e il controllo immediato degli aggiornamenti. Nessuna migrazione del database e nessuna modifica alla configurazione.

### Aggiunto
- **Documentazione online:** le guide sono su https://ivanerricis.github.io/spuntino/, in italiano e in inglese, con pagine brevi, ricerca, screenshot e tema chiaro o scuro. I file `docs/utente.md`, `docs/admin.md`, `docs/installazione.md` e `docs/sicurezza.md` ora rimandano lì.
- **Guida dall'app:** il link in Impostazioni → Informazioni, e quello per le copie sul cloud, aprono il sito nella lingua dell'app.
- **Temi Fragola e Zucchero filato:** due nuovi temi pronti in Impostazioni → Aspetto, con il voto a cuori. Aggiungono il fondo Rosa e i colori principali Fragola e Confetto, da usare anche da soli.
- **Controlla ora:** in Amministrazione → Aggiornamenti un pulsante cerca subito una versione nuova, senza aspettare il controllo automatico, che avviene una volta al giorno. Se GitHub non risponde, lo dice.

### Corretto
- **Pulsanti nel tema scuro:** le scritte sono bianche su un colore più scuro, invece che marroni su un colore acceso, e si leggono meglio. Vale per tutti i colori principali.
- **Pulsanti della visita:** tornando dalla scelta dello scontrino o di una foto, sotto i pulsanti in basso non resta più uno spazio vuoto.
- **Riepilogo dell'amministrazione:** i link negli avvisi di backup non riuscito e di versione nuova ora hanno abbastanza contrasto in tutti i temi.

## [1.3.0] - 2026-12-22
Visite multiple, email e recupero della password, locali in più da Overture e copie dei backup sul cloud.

### Aggiunto
- **Email per ogni utente:** chi non ce l'ha la aggiunge al prossimo accesso. Con l'SMTP configurato si conferma con un link valido 24 ore. L'admin può scriverla quando crea un utente; l'esportazione dei dati la include.
- **Accesso con email:** oltre al nome utente.
- **Password dimenticata via email:** con l'SMTP configurato, un link valido 30 minuti e monouso. La risposta non rivela se l'account esiste, tutte le sessioni vengono chiuse e la 2FA resta.
- **Pannello Email:** in Impostazioni → Amministrazione → Email l'admin configura un qualunque servizio SMTP (password salvata cifrata) e manda un'email di prova. Gli eventi finiscono nel registro attività.
- **Visite multiple:** un luogo si può visitare più volte. Ogni visita ha un voto da 0,5 a 5 stelle (obbligatorio), il giorno (facoltativo), la recensione e fino a 10 foto. Dal luogo: **Aggiungi visita**, modifica ed elimina. "Com'è andata?" chiede voto e giorno quando spunti un luogo dall'elenco; **Aggiungi dettagli** apre recensione, foto, spesa e scontrino. Il luogo mostra la media dei voti arrotondata alla mezza stella, "N visite", il giorno dell'ultima visita e la spesa media per valuta. Eliminando l'ultima visita il luogo torna "Da visitare"; "Non ci sono ancora stato" elimina tutte le visite, dopo una conferma che dice quante sono.
- **Mezze stelle:** i voti vanno da 0,5 a 5 e il filtro del voto minimo accetta le mezze stelle.
- **I tuoi top 3:** in cima a "I tuoi luoghi", senza filtri attivi, i 3 luoghi più visitati (almeno 2 visite), poi per media dei voti e ultima visita. Nuovo ordinamento "Più visitati".
- **Spesa e scontrino:** per ogni visita si può registrare l'importo speso, in euro di partenza o in qualsiasi valuta ISO 4217 per i viaggi, e una foto dello scontrino. Lo scontrino è privato come le foto: WebP, senza posizione né dati della fotocamera.
- **Esportazione dei dati:** "I tuoi dati" include le visite.
- **Locali in più (Overture):** Admin → Mappe → "Locali in più". Aggiunge ai risultati di "Cerca il locale" i locali del dataset di Overture Maps Foundation che OpenStreetMap non ha: solo quelli con fonte Meta e confidenza di almeno 0,7 (in Campania circa 15.700, contro i 9.854 di OpenStreetMap). Un'azione GitHub mensile (`.github/workflows/overture-data.yml`, `pnpm overture:extract`) pubblica una release `overture-<versione>` con un file per regione italiana, `SHA256SUMS`, `manifest.json` e attestazioni di build; non è mai "l'ultima", quindi aggiornamenti e `get.sh` la ignorano. L'admin sceglie le regioni (con riautenticazione), vede stato, numero di locali, data e motivo di un errore, e può usare "Aggiorna ora". Il server controlla una volta al giorno (la prima circa 2 minuti dopo l'avvio) e riscarica da solo le regioni scelte quando c'è una release nuova, verificando lo SHA-256. Se lo scarico fallisce restano i dati di prima.
- **Ricerca unita:** i risultati di OpenStreetMap vengono prima, poi quelli di Overture che non sono doppioni (nome uguale o simile entro 150 m), al massimo 8. Se Photon o Nominatim non rispondono, quelli di Overture compaiono lo stesso. Sotto l'elenco il credito cita Overture Maps Foundation.
- **Dati di terzi:** i luoghi di Overture sono con licenza CDLA-Permissive-2.0, con parti Apache-2.0 e CC0. Attribuzione: "© OpenStreetMap contributors, Overture Maps Foundation".
- **Copie dei backup sul cloud:** Google Drive, OneDrive, Dropbox, Cloudflare R2 e altri servizi S3, con rclone. La configurazione di `rclone config` si incolla nel pannello e resta salvata cifrata. Guida passo passo in `docs/admin.md`.

### Note di migrazione
- Migrazione `0011_cloud_backup`: aggiunge le destinazioni cloud. Si applica da sola all'avvio.
- L'aggiornamento installa il pacchetto `rclone`; se non ci riesce, sul server: `sudo apt install rclone`.
- Migrazione `0012_keep_7`: i backup conservati diventano 7. Anche chi aveva il vecchio valore predefinito (14) passa a 7: al primo backup dopo l'aggiornamento i backup oltre il settimo vengono cancellati, anche sui NAS e sul cloud. Per tenerne di più, prima o subito dopo l'aggiornamento: Amministrazione → Backup → "Backup da tenere". Un valore diverso da 14 non cambia.
- Migrazione `0010_email`: aggiunge l'email agli utenti e le tabelle `email_tokens` ed `email_settings`. Si applica da sola all'avvio.
- Al prossimo accesso ogni utente deve inserire la sua email.
- Per le conferme e il reset via email l'admin configura l'SMTP in Amministrazione → Email.
- **API:** `POST /api/auth/login` ora vuole `identifier` (nome utente o email) invece di `username`.
- Migrazione `0009_visits`: crea la tabella `place_visits`, rinomina `places.review` in `notes` e aggiunge `places.visit_count` e `place_photos.visit_id`. Converte da sola i dati esistenti: ogni luogo visitato diventa un luogo con una visita (voto per 2, recensione, giorno e tutte le foto); i luoghi da visitare tengono la recensione come note. Si applica da sola all'avvio. Per l'admin non c'è niente da fare.
- **API:** chi usa le API direttamente deve aggiornarsi. `PATCH /api/places/:id/status` non esiste più: si usano le rotte delle visite (`POST /api/places/:id/visits`, `PUT` e `DELETE /api/visits/:id`, `DELETE /api/places/:id/visits`). Il campo `review` del luogo è `notes` e i voti sono da 0,5 a 5.
- Migrazione `0008_overture`: aggiunge le tabelle `overture_places` e `overture_regions`. Si applica da sola all'avvio.
- Non c'è niente da fare finché un admin non sceglie una regione.
- Il server deve poter uscire in HTTPS verso github.com e i server da cui GitHub distribuisce i file, come per il controllo delle nuove versioni. Con `UPDATE_CHECK_REPO=off` non parte nessuno scarico.
- I locali di Overture non entrano nei backup: dopo un ripristino il server riscarica da solo le regioni scelte.

### Modificato
- **Backup conservati:** 7 di default invece di 14, per occupare meno spazio sul server e sul cloud.
- **Accesso:** il campo accetta nome utente o email.
- **Recensione del luogo → Note:** quella che era la recensione del luogo ora è "Note" (cosa provare, chi te l'ha consigliato) e vale per ogni stato. La recensione è delle singole visite.
- **Voto del luogo:** è la media dei voti delle visite, arrotondata alla mezza stella.
- **Foto:** fino a 10 per luogo, prima erano 5.
- **Attese a tutta pagina:** all'avvio dell'app e durante un aggiornamento c'è il segnaposto di Spuntino che rimbalza,
  al posto della rotellina generica. Compare solo se l'attesa supera 300 ms; con "Riduci animazioni" resta fermo.

### Corretto
- **Filtri dei luoghi:** il pannello si apre in modo più fluido sui telefoni. Aprirlo non ridisegna più tutta la lista; l'elenco delle città arriva con la pagina e non durante l'apertura; l'animazione è più breve e muove solo il pannello. Con "Riduci animazioni" il pannello appare senza scorrere.

## [1.2.0] - 2026-12-17
Aggiornamento di Spuntino dal pannello di amministrazione, subito o programmato.

### Aggiunto
- **Aggiornamento dal pannello:** in Impostazioni → Amministrazione → Aggiornamenti un admin vede la versione installata, quella nuova e com'è andato l'ultimo aggiornamento. **Aggiorna ora** installa l'ultima versione pubblicata, dopo una conferma e la riautenticazione. L'app non diventa mai root: crea solo una richiesta vuota, e un servizio di systemd separato (`spuntino-update.path` e `spuntino-update.service`) lancia `update.sh`, con checksum, backup `pre_update` e rollback automatico come dal terminale. La pagina segue l'aggiornamento anche mentre il server si riavvia e propone di ricaricare l'app.
- **Aggiornamento programmato:** ogni giorno o una volta a settimana, all'orario scelto, Spuntino controlla se c'è una versione nuova e la installa. Aspetta se è in corso un backup o un ripristino. Spento di default.
- **Schermata "Aggiornamento in corso" per tutti:** quando un aggiornamento sta per partire, chi usa l'app vede l'avviso "Spuntino si sta aggiornando" (salva quello che stai scrivendo). Mentre il server è fermo, al posto di "server non raggiungibile" compare "Aggiornamento in corso", che riprova da sola e riporta all'app quando il server torna.
- Nel registro attività, il nuovo gruppo "Aggiornamenti": richiesta (manuale o programmata), esito e modifiche della programmazione.

### Cambiato
- L'avviso "Aggiornamento disponibile" nel Riepilogo porta alla pagina Aggiornamenti invece di mostrare il comando.

### Note di migrazione
- Migrazione `0007_update_settings`: aggiunge la tabella della programmazione degli aggiornamenti. Si applica da sola all'avvio.
- **Da 1.1.x o precedenti:** il vecchio `update.sh` installa la 1.2 ma non il servizio dell'aggiornamento dal pannello. Dopo l'aggiornamento lancia una seconda volta `sudo /opt/spuntino/current/deploy/update.sh`: trova la versione già installata e aggiunge il servizio. Finché non lo fai, la pagina Aggiornamenti mostra il comando da terminale.
- Per non avere l'aggiornamento dal pannello: `sudo touch /etc/spuntino/no-panel-update` prima di lanciare `update.sh`.

## [1.1.0] - 2026-12-17
Ricerca dei locali mentre scrivi, pulsanti più leggibili e ritocchi su telefono.

### Note di migrazione
- Migrazione `0006_suggest_url`: aggiunge l'impostazione del servizio di suggerimenti (predefinito: Photon pubblico). Si applica da sola all'avvio, nessuna variabile nuova.
- I suggerimenti inviano a Photon (komoot) il testo che scrivi in "Cerca il locale", dal server e senza dati dell'utente. Se preferisci non usarlo, svuota "Servizio di suggerimenti" in Admin → Mappe dopo l'aggiornamento.

### Aggiunto

- **"Cerca il locale" dà risultati mentre scrivi:** dopo una breve pausa compaiono i suggerimenti di [Photon](https://photon.komoot.io), fatto apposta per la ricerca mentre si digita (Nominatim la vieta). Il tasto Cerca e l'Invio fanno ancora la ricerca completa su Nominatim. Le richieste passano dal server, con cache e limiti propri. Quando scegli un suggerimento, Spuntino chiede a Nominatim i dettagli dello stesso locale (una sola richiesta) per riconoscerne la cucina e proporre la categoria giusta, per esempio Pizzeria invece di Ristorante.
- Admin → Mappe: **"Servizio di suggerimenti"**, compatibile Photon; vuoto spegne i suggerimenti.

### Modificato

- **Aggiungi:** il cursore parte da "Cerca il locale".
- **Pulsanti più leggibili:** i colori principali hanno contrasto almeno 5,5:1 con il testo (prima 4,6:1, il minimo) e il testo dei pulsanti pieni è semigrassetto. Vale anche per il colore libero.
- **Aspetto:** ordine, vista dell'elenco e app di mappe si scelgono da un menu a tendina invece che da pulsanti affiancati.
- **Su telefono:** nel Profilo "I tuoi dati" viene prima di "Il tuo account"; i filtri di stato in "I tuoi luoghi" occupano tutta la larghezza.
- Il menu della vista non ripete più la nota sulle colonne, che resta in Aspetto.

## [1.0.1] - 2026-12-16
Installazione più semplice, soprattutto con Cloudflare: un comando, e tunnel e record DNS li crea lo script.

### Note di migrazione
- Nessuna: niente migrazioni del database e niente variabili nuove rispetto alla 1.0.0.

### Aggiunto

- **Installazione con Cloudflare Tunnel in un passo:** `install.sh` chiede come si raggiunge l'app e, scegliendo Cloudflare (o con `--cloudflare-tunnel`), installa `cloudflared`, fa autorizzare il dominio nel browser, crea il tunnel, il **record DNS** e il servizio. Nessun token da copiare e nessuna porta da aprire; l'autorizzazione dell'account non resta sul server.
- **Installazione con un comando:** `get.sh`, allegato a ogni release, scarica l'ultima versione, ne verifica il checksum e avvia `install.sh`: `wget https://github.com/ivanerricis/spuntino/releases/latest/download/get.sh` e poi `sudo bash get.sh`.
- `spuntino doctor` controlla anche il tunnel Cloudflare: servizio `cloudflared` attivo e tunnel che punta al dominio di `APP_BASE_URL` e alla porta dell'app.

### Modificato

- Con `--cloudflare` lo script non installa più Caddy, che dietro il tunnel non serve (prima bisognava aggiungere `--proxy none`).

## [1.0.0] - 2026-12-16
Prima versione stabile: contiene tutto quello delle due versioni candidate (rc.1 e rc.2), più le correzioni qui sotto. Si installa con `install.sh` e si aggiorna con `update.sh`, senza indicare la versione.

### Note di migrazione
- Da 1.0.0-rc.2: nessuna, niente migrazioni del database e niente variabili nuove.
- Da una versione precedente: valgono le note di migrazione della rc.1 e della rc.2 qui sotto. `update.sh` crea un backup prima di aggiornare e applica le migrazioni all'avvio.

### Modificato

- Le foto di un luogo sono un carosello: una foto alla volta, con pallini e frecce al posto della barra di scorrimento.

### Corretto

- Il visualizzatore a schermo intero si apre sulla foto toccata (prima mostrava la prima foto col contatore della seconda).
- Chiudendo il visualizzatore, lo stato attivo torna sulla foto invece di perdersi.
- Sul telefono le notifiche compaiono sopra la barra di navigazione in basso invece di coprirla.
- La finestra "Conferma che sei tu" non ha più uno spazio vuoto tra il codice e i pulsanti.
- Nella scheda "Backup automatici" non resta una riga vuota sopra "Salva" quando i backup automatici sono spenti.

## [1.0.0-rc.2] - 2026-12-16
Seconda versione candidata alla 1.0, con le personalizzazioni per dispositivo e le scorciatoie per il telefono. È una pre-release: si installa con `install.sh --release v1.0.0-rc.2` oppure si aggiorna con `update.sh v1.0.0-rc.2`.

### Note di migrazione
- Nessuna: niente migrazioni del database e niente variabili nuove rispetto alla rc.1.

### Aggiunto
- **Temi pronti:** sei combinazioni a tema cibo (Classico, Trattoria, Gelateria, Orto, Enoteca, Notte) che cambiano insieme fondo, colore principale e forma del voto. Due fondi nuovi: **Crema**, chiaro e più caldo, e **Nero**, scuro a nero pieno per gli schermi OLED. Contrasti verificati con axe su tutti i colori.
- **Luoghi e mappe in Aspetto:** pagina iniziale (Luoghi o Da visitare), ordine predefinito dell'elenco e app con cui aprire i luoghi (Google Maps, Apple Mappe, OpenStreetMap, Waze). Restano sul dispositivo, come le altre scelte di aspetto.
- **Vista dell'elenco:** righe oppure griglia da 2, 3 o 4 colonne con le foto in evidenza, in Luoghi e Da visitare; sul telefono al massimo 2 colonne, sul tablet 3.
- **Scorciatoie con lo swipe sul telefono:** nell'elenco, verso destra si spunta un luogo e verso sinistra va nel cestino (con Annulla); nel cestino, verso destra si ripristina. Ogni azione resta anche come pulsante, e l'eliminazione definitiva non è mai un gesto.
- **Foto a schermo intero:** nella scheda del luogo una foto si apre a tutto schermo e si scorre alle altre con il dito, le frecce o la tastiera.

### Corretto
- L'icona delle impostazioni nella barra laterale era evidenziata anche quando la pagina non era aperta.
- La scheda **Backup automatici** ripeteva il titolo e aveva i campi disallineati: ora titolo e interruttore stanno su una riga e i campi sono in fila, con le spiegazioni sotto.
## [1.0.0-rc.1] - 2026-12-16
Prima versione candidata alla 1.0: tutte le funzioni previste, da provare su un server di test prima della 1.0.0. È una pre-release: si installa solo chiedendola per nome, con `install.sh --release v1.0.0-rc.1` oppure `update.sh v1.0.0-rc.1`.

### Aggiunto
- **Accesso:** login con nome utente e password (Argon2id), sessioni con cookie `HttpOnly`/`SameSite=Lax` (`__Host-` su https), scadenza di 14 giorni di inattività e 30 al massimo, uguale per utenti e admin, protezione CSRF sull'origine.
- **Verifica in due passaggi (TOTP):** obbligatoria per gli admin, facoltativa per gli utenti con un promemoria ogni 7 giorni. QR, chiave da copiare, link diretto all'app sul telefono, 10 codici di recupero mostrati una sola volta. Il codice si invia da solo appena completo. Nell'app authenticator compare il nome "Spuntino" e, su https e nelle app che lo supportano, il logo.
- **Primo accesso guidato:** lingua (salvata sull'account), sostituzione della password temporanea, verifica in due passaggi.
- **Regole della password:** almeno 12 caratteri, niente nome utente, diversa dalla precedente, non facile da indovinare (zxcvbn) e non trapelata (Have I Been Pwned, k-anonymity, disattivabile con `HIBP_ENABLED=false`). I requisiti si spuntano mentre si scrive.
- **Blocco dei tentativi:** dopo 5 errori in 10 minuti (per utente e per rete) l'accesso si blocca per 10 minuti con risposta 429.
- **Sicurezza nelle Impostazioni:** cambio password, attivazione e disattivazione della verifica in due passaggi, nuovi codici di recupero, elenco dei dispositivi collegati con chiusura delle sessioni. Le operazioni delicate chiedono di nuovo password e codice (valido 10 minuti).
- **Ruoli e registro:** permessi per ruolo (utente, admin) e audit log degli eventi di accesso, conservato 90 giorni.
- **Manutenzione automatica:** il server rimuove ogni 6 ore sessioni scadute, blocchi vecchi e audit oltre 90 giorni. A mano: `spuntino sessions purge`.
- **CLI:** `spuntino admin create <utente>` e `spuntino admin reset-password <utente>` generano una password temporanea mostrata una sola volta.
- **Guscio dell'app:** barra in basso sul telefono, barra laterale da 1024px con Profilo e Impostazioni in fondo, pagine Luoghi, Da visitare, Aggiungi, Traguardi, Profilo e Impostazioni.
- **Aspetto:** tema (sistema, chiaro, scuro), 10 colori principali più uno personalizzato corretto automaticamente per restare leggibile, dimensione del testo, densità, alto contrasto, riduzione delle animazioni, font ad alta leggibilità. Tutto si applica prima del primo render, senza spostamenti della pagina.
- **Schema del database** PostgreSQL con Drizzle: 15 tabelle, vincoli `CHECK` sulle regole dei luoghi, indici per utente, ricerca trigram (`pg_trgm`) e cestino dei luoghi di 30 giorni. Dettagli in `docs/schema-db.md`.
- **Migrazioni:** si applicano in avanti all'avvio dell'app o con `spuntino db migrate`. Un lock impedisce due migrazioni in parallelo.
- **Dati iniziali:** categoria "Cibo" con 15 sottocategorie.
- **Avvio e controlli:** `/readyz` controlla il database. In produzione `DATABASE_URL` è obbligatoria.
- **Luoghi:** aggiunta, modifica, dettaglio ed elenco con ricerca, filtri (stato, categoria, voto, città) e ordinamenti. Stato "da visitare" / "visitato" con la spunta rapida dall'elenco (il voto 1-5 è obbligatorio per spuntare), recensione o note, data della visita, avviso dei luoghi con nome simile.
- **Foto:** fino a 5 per luogo, ridimensionate in WebP con i dati EXIF e GPS rimossi (`sharp`), riordinabili. Cartella configurabile con `UPLOADS_DIR`.
- **Cestino:** i luoghi eliminati restano 30 giorni, con annulla subito dopo l'eliminazione, ripristino ed eliminazione definitiva.
- **Categorie:** "Cibo" e sottocategorie comuni gestite dall'admin (nome in italiano e in inglese, icona, ordine, archiviazione, spostamento dei luoghi), più sottocategorie personali di ogni utente.
- **Mappa:** mappa con Leaflet e OpenStreetMap, posizione attuale, ricerca degli indirizzi tramite il server (Nominatim, con limiti e cache). "Cerca il locale" e "Scegli sulla mappa" compilano nome, indirizzo, città, posizione e categoria. Link "Apri in Google Maps" senza chiavi.
- **Condividi:** testo con nome, categoria, voto, indirizzo e link alla mappa, tramite la condivisione del telefono o copiandolo. Il luogo resta privato.
- **Profilo:** avatar (12 illustrazioni a tema cibo, foto o iniziali), nome visualizzato, nome, cognome, città di casa e numeri dei propri luoghi. Passo facoltativo di benvenuto al primo accesso, con "Salta per ora".
- **Forma del voto:** in Aspetto si sceglie come disegnare il voto (stelle, cuori, pizze, forchette, fiammelle) oppure si carica un'immagine propria, ridotta a 128 px in WebP con la trasparenza conservata.
- **Impostazioni:** ingranaggio nell'intestazione sul telefono; Sicurezza con menu 2FA, Password e Dispositivi.
- **Moduli:** asterisco solo sui campi obbligatori; gli errori non spostano mai il layout. Controlli alti 44 px, cursore a mano su tutti gli elementi cliccabili, skeleton durante i caricamenti, toast chiudibili anche con uno swipe.
- **Amministrazione:** in Impostazioni, solo per gli admin. Riepilogo con i numeri principali; gestione degli utenti (creazione con password temporanea mostrata una volta, ruolo, disattivazione, reimpostazione di password e 2FA con motivo, cancellazione dopo 30 giorni annullabile); luoghi di un utente in sola lettura e registrati; registro attività di 90 giorni con filtri; configurazione delle mappe. Ogni modifica chiede di riconfermare l'identità e finisce nel registro.
- **Il tuo account:** nel Profilo, esportazione dei propri dati in JSON ed eliminazione del proprio account (disattivato subito, cancellato dopo 30 giorni).
- **Manutenzione:** cancella definitivamente gli account scaduti con i loro dati e file.
- **Backup:** in Amministrazione → Backup. Copia del database (`pg_dump`) e delle foto in un archivio cifrato con age, con una chiave ricavata da `APP_SECRET_KEY`. Backup subito o automatici (ogni giorno o una volta alla settimana, a un orario del server), ultimi 14 conservati, cronologia con gli errori spiegati, download e avviso nel Riepilogo se l'ultimo backup non è riuscito. Il server controlla ogni minuto se un backup è dovuto e recupera quello saltato mentre era spento.
- **Ripristino:** dall'interfaccia scrivendo `RIPRISTINA` e riconfermando l'identità, oppure con `spuntino backup restore <file>`. Prima viene creato un backup di sicurezza; poi il database viene sostituito in un'unica transazione (se qualcosa va storto non cambia nulla), le foto tornano com'erano e tutti devono accedere di nuovo. Durante il ripristino l'API risponde 503. Un backup di una versione più recente viene rifiutato; uno più vecchio viene aggiornato con le migrazioni.
- **Copie sul NAS:** in Amministrazione → Backup si aggiungono una o più cartelle condivise SMB (server, cartella, percorso, utente, password). Ogni backup viene copiato su ogni NAS attivo e riletto per controllarne l'impronta SHA-256; fino a 3 tentativi se il NAS non risponde. "Prova la connessione" verifica accesso, scrittura, lettura e cancellazione in 10 secondi. La password è cifrata nel database, non torna mai al browser e va riscritta se cambiano server, cartella o utente. Gli ultimi N backup si tengono anche su ogni NAS; se il file locale non c'è più, download e ripristino usano la copia sul NAS. Una copia non riuscita è segnalata nella cronologia e nel Riepilogo. Il backup di sicurezza prima di un ripristino resta solo locale.
- **App installabile (PWA):** si installa sul telefono e sul computer (in Impostazioni c'è "Installa l'app", su iPhone i passi da seguire), si apre anche senza rete mostrando "Sei offline" e avvisa quando c'è una nuova versione con il pulsante "Aggiorna". I dati non vengono mai salvati nella cache del browser.
- **Accessibilità:** link "Vai al contenuto", contrasti corretti anche in alto contrasto scuro, nessuno scorrimento laterale a 320 px con il testo più grande; audit WCAG 2.2 automatico su tutte le schermate, temi e colori.
- **Sessioni:** la sessione dell'admin dura quanto quella degli utenti (14 giorni di inattività, 30 al massimo); le azioni delicate chiedono comunque di nuovo password e codice.
- **CLI dei backup:** `spuntino backup run`, `tick`, `list`, `restore <file>` e `identity` (stampa la chiave per decifrare a mano un backup scaricato con `age -d`).
- **Installazione su un server:** ogni release è un archivio `linux-x64` con Node.js incluso (verificato con le firme di nodejs.org), le dipendenze già compilate, `SHA256SUMS` e un'attestazione di provenienza di GitHub Actions. `deploy/install.sh` prepara Debian 13: PostgreSQL sul socket locale senza password, utente di sistema, servizio systemd con sandbox, Caddy con HTTPS, firewall, orologio sincronizzato, aggiornamenti di sicurezza e primo amministratore. Esempi per Nginx, Cloudflare Tunnel e uso solo in LAN. Guida: `docs/installazione.md`.
- **Aggiornamenti e rollback:** `deploy/update.sh` scarica e verifica la release, fa un backup `pre_update` con la versione installata, passa alla nuova e, se questa non risponde su `/readyz`, torna da solo alla precedente ripristinando il database se era cambiato. `deploy/rollback.sh` torna a una release ancora installata, con lo stesso ripristino quando serve.
- **Avviso di nuova versione:** il server controlla una volta al giorno le release su GitHub (`UPDATE_CHECK_REPO`, `off` per disattivarlo) senza inviare nulla sull'installazione; gli admin vedono "È disponibile la versione X.Y.Z" nel Riepilogo. In Impostazioni → Informazioni c'è il link alle novità della versione installata.
- **`spuntino doctor`:** controlla configurazione, database e migrazioni, strumenti dei backup (con la versione di `pg_dump`), cartelle e sincronizzazione dell'orologio. `spuntino backup run --pre-update` crea il backup usato dagli aggiornamenti.
- **Illustrazioni:** piccole scene disegnate su misura nelle schermate vuote (luoghi, da visitare, cestino, ricerca senza risultati, traguardi, categorie personali), nell'accesso e nel benvenuto, nella pagina non trovata e nelle schermate offline e server non raggiungibile. Prendono i colori del tema e il colore principale scelto.
- **Documentazione:** guide per chi usa l'app (`docs/utente.md`), per gli amministratori, con le procedure di emergenza (`docs/admin.md`), e sulla sicurezza, con i limiti noti (`docs/sicurezza.md`).
- **Sviluppo e test:** PostgreSQL di sviluppo in Docker (`pnpm db:up`) e test di integrazione su un PostgreSQL reale, sia in locale sia in CI. Gli e2e usano un database proprio e un utente creato a ogni esecuzione. `pnpm stress` misura velocità e memoria del server su un database di prova con migliaia di luoghi (`pnpm build` prima).

### Note di migrazione
- Serve PostgreSQL 13 o successivo (consigliato 17). La migrazione `0000` crea l'estensione `pg_trgm`, inclusa nei pacchetti PostgreSQL di Debian.
- Nuova variabile obbligatoria con un database: `APP_SECRET_KEY` (32 byte casuali in base64, per esempio `openssl rand -base64 32`). Non va mai cambiata senza riconfigurare la verifica in due passaggi: cifra i segreti TOTP salvati.
- Nessuna credenziale predefinita: il primo admin si crea con `spuntino admin create <utente>`.
- Per i backup servono sul server `postgresql-client` della stessa versione del database (17), `age` e `tar` (pacchetti Debian). Nuova variabile facoltativa `BACKUP_DIR` (predefinita `/var/backups/spuntino`). La migrazione `0005` aggiunge la tabella delle copie sul NAS. Per le copie sul NAS serve il pacchetto Debian `smbclient` (niente mount, niente root).
- `APP_SECRET_KEY` ora apre anche i backup: conservala fuori dal server, senza non si possono ripristinare.
- La migrazione `0003` aggiunge le colonne del profilo e il nome inglese delle categorie create dall'admin; la `0004` la colonna dell'immagine del voto.
- Le foto si salvano in `UPLOADS_DIR` (predefinita `/var/lib/spuntino/uploads` in produzione): la cartella va inclusa nei backup.
- Nuove dipendenze: `leaflet` (mappa) e `sharp` (elaborazione delle foto).
- In produzione Node.js arriva con la release (non serve installarlo) e i percorsi sono quelli di `install.sh`: `/opt/spuntino`, `/etc/spuntino/app.env`, `/var/lib/spuntino/uploads`, `/var/backups/spuntino`. Nuova variabile facoltativa `UPDATE_CHECK_REPO`.

## [0.1.0] - Fase 1
### Aggiunto
- **Struttura del progetto:** client React + Vite, server Hono, codice condiviso, CLI.
- **Configurazione:** validata con Zod (`APP_BASE_URL`, `HOST`, `PORT`, `TRUST_PROXY`, `LOG_LEVEL`). L'app rifiuta di partire con una configurazione non valida o con http in produzione.
- **Endpoint di base:** `/healthz`, `/readyz` (con controlli registrabili), `/api/version` con header `X-App-Version`, request id su ogni risposta, 404 JSON per le API sconosciute.
- **Header di sicurezza:** CSP con `script-src 'self'`, HSTS solo in produzione, `frame-ancestors 'none'`.
- **Log:** JSON con pino, con redazione di password, codici 2FA, token, cookie e credenziali SMB.
- **Design system:** token OKLCH chiaro/scuro, 10 colori principali, font Fredoka, Nunito e Atkinson Hyperlegible Next ospitati in locale, preferenze applicate prima del primo render.
- **Interfaccia:** componenti shadcn/ui, Sonner con icone Phosphor, italiano e inglese, logo e icone PWA.
- **Strumenti:** ESLint (Lucide bloccato), Prettier, Vitest (unit, DOM, integrazione), Playwright con controlli axe e layout shift, controllo dei domini hardcodati.
- **Repository:** CI GitHub Actions, workflow di release con checksum e attestazione, Dependabot, template per issue e PR, licenza AGPL-3.0.

### Note di migrazione
- Nessuna: prima versione.
