# Guida per chi usa Spuntino

Spuntino è un'app per salvare i posti da provare e quelli già provati: ristoranti, pizzerie, pub, gelaterie e tutto quello che vuoi. Si usa dal browser, sul telefono o sul computer, e si può installare come un'app.

## Indice
1. [Il primo accesso](#1-il-primo-accesso)
2. [La verifica in due passaggi](#2-la-verifica-in-due-passaggi)
3. [Accedere di nuovo](#3-accedere-di-nuovo)
4. [I tuoi luoghi](#4-i-tuoi-luoghi)
5. [Cercare, filtrare, ordinare](#5-cercare-filtrare-ordinare)
6. [Categorie](#6-categorie)
7. [Cestino](#7-cestino)
8. [Profilo e aspetto](#8-profilo-e-aspetto)
9. [Sicurezza dell'account](#9-sicurezza-dellaccount)
10. [I tuoi dati](#10-i-tuoi-dati)
11. [Installare l'app](#11-installare-lapp)
12. [Domande frequenti](#12-domande-frequenti)

## 1. Il primo accesso
Non c'è una registrazione pubblica: l'account lo crea un amministratore, che ti dà il **nome utente** e una **password temporanea**.

1. Apri l'indirizzo di Spuntino che ti ha dato l'amministratore e accedi.
2. Scegli la lingua (italiano o inglese).
3. Sostituisci la password temporanea con una tua. La nuova password:
   - ha almeno 12 caratteri (al massimo 128);
   - non contiene il tuo nome utente;
   - non è facile da indovinare e non è già comparsa in una fuga di dati (lo controlliamo quando salvi).

   Consiglio: una frase di parole a caso è facile da ricordare e difficile da indovinare. Spazi, accenti ed emoji vanno bene. Un gestore di password è ancora meglio.
4. Attiva la verifica in due passaggi (vedi sotto). Per gli utenti normali è consigliata; per gli amministratori è obbligatoria.
5. Se vuoi, scegli un'immagine del profilo. Puoi saltare questo passo.

## 2. La verifica in due passaggi
Con la verifica in due passaggi (2FA), per entrare servono la password **e** un codice a 6 cifre dal telefono, che cambia ogni 30 secondi. Chi scopre la tua password non può entrare comunque.

**Cosa serve:** un'app di autenticazione, per esempio Aegis (Android), 2FAS, Google Authenticator, Microsoft Authenticator, oppure il tuo gestore di password se genera codici.

**Come si attiva** (al primo accesso, oppure da **Impostazioni → Sicurezza → 2FA → Attiva**):
1. Nell'app di autenticazione aggiungi un account inquadrando il codice QR.
   - Sul telefono puoi toccare **Apri nell'app di autenticazione**.
   - Se non riesci a inquadrarlo, tocca **Non riesci a inquadrarlo?** e copia la chiave nell'app.
2. Scrivi il codice a 6 cifre che l'app ti mostra.
3. Salva i **10 codici di recupero**: copiali o scaricali come file, e mettili in un posto sicuro (il gestore di password va benissimo). Ogni codice vale **una volta sola**, e non te li mostreremo più.

Se finisci i codici, o pensi che qualcuno li abbia visti, creane di nuovi da **Impostazioni → Sicurezza → 2FA → Nuovi codici di recupero**: quelli vecchi smettono di funzionare.

## 3. Accedere di nuovo
- Scrivi nome utente e password. Se hai la 2FA, scrivi il codice dell'app: si invia da solo appena è completo.
- **Non hai il telefono?** Tocca **Usa un codice di recupero** e scrivine uno dei tuoi.
- **Quanto resti dentro:** la sessione dura 14 giorni dall'ultimo uso, e al massimo 30 giorni. Poi ti chiediamo di accedere di nuovo.
- **Troppi tentativi:** dopo 5 tentativi sbagliati in 10 minuti l'accesso si blocca per qualche minuto. Il messaggio ti dice quanto aspettare.
- **Password dimenticata:** chiedi all'amministratore di reimpostarla. Riceverai una nuova password temporanea.

Alcune operazioni delicate (per esempio disattivare la 2FA o eliminare l'account) chiedono di confermare di nuovo password e codice. La conferma vale 10 minuti.

## 4. I tuoi luoghi
I tuoi luoghi li vedi solo tu. Gli amministratori possono consultarli in sola lettura, e ogni consultazione resta nel registro attività.

**Aggiungere un luogo** (pulsante **Aggiungi**):
- Bastano **nome** e **categoria**: il resto puoi aggiungerlo quando vuoi.
- **Cerca il locale:** scrivi nome e città, per esempio "Sorbillo Napoli", e scegli il risultato giusto: compiliamo noi nome, indirizzo e posizione. I suggerimenti compaiono mentre scrivi; se il locale non c'è, premi **Cerca** per la ricerca completa. I dati vengono da OpenStreetMap: un locale che nessuno ha ancora mappato lì non si trova, ma puoi sempre scriverlo a mano. Se l'amministratore l'ha attivato, tra i risultati ci sono anche locali del dataset di Overture Maps Foundation, dopo quelli di OpenStreetMap.
- **Dove si trova:** indirizzo, città, **Trova coordinate**, **Usa la mia posizione**, oppure **Scegli sulla mappa** e tocca il punto esatto.
- **Link alla mappa:** puoi incollare il link di Google Maps, Apple Mappe o del sito del locale.
- **Note:** chi te l'ha consigliato, cosa vuoi provare.
- **Foto:** fino a 10 per luogo (JPEG, PNG o WebP, al massimo 10 MB ciascuna). Togliamo posizione e dati della fotocamera prima di salvarle.

Se hai già un luogo con un nome simile, te lo segnaliamo, ma puoi salvarlo comunque.

**Stati e voti:**
- Un luogo nuovo è **Da visitare**: lo trovi anche nella scheda **Da visitare**.
- Quando ci sei stato, tocca **Segna come visitato**, dai un voto da 1 a 5 e conferma con **Spunta!**. Puoi aggiungere la data della visita e una recensione.
- Il voto si può cambiare quando vuoi. Con **Rimetti tra i da visitare** tornano indietro voto e data; la recensione resta come nota.

**Altre azioni nella scheda del luogo:** **Modifica**, **Condividi** (manda nome, categoria, voto, indirizzo e link a Google Maps con le app del telefono, oppure copia il testo; recensione e note restano private), **Apri in Google Maps** (o nell'app di mappe scelta in **Aspetto**), **Sposta nel cestino**. Le foto si sfogliano una alla volta: scorri col dito, usa le frecce o tocca i pallini sotto la foto. Tocca una foto per vederla a schermo intero.

**Scorciatoie sul telefono:** nell'elenco dei luoghi trascina una riga verso destra per spuntarla (si apre il voto), verso sinistra per spostarla nel cestino (con **Annulla**). Nel cestino, verso destra la ripristini. Sono solo scorciatoie: gli stessi comandi ci sono anche come pulsanti.

## 5. Cercare, filtrare, ordinare
Nella pagina **Luoghi**:
- **Cerca** per nome, città o testo della recensione;
- **Filtri:** stato, categoria, città, voto minimo;
- **Ordina per:** più recenti, nome, voto più alto, visita più recente;
- **Vista:** elenco o griglia da 2, 3 o 4 colonne (sul telefono al massimo 2, sul tablet 3).

I filtri attivi compaiono sopra l'elenco: toccane uno per toglierlo, oppure usa **Azzera i filtri**.

## 6. Categorie
- Le **categorie comuni** (Ristorante, Pizzeria, Pub…) sono uguali per tutti e le gestiscono gli amministratori.
- Puoi creare **categorie tue** dentro quelle comuni: le vedi solo tu. Le trovi in **Impostazioni → Le mie categorie**, con un nome e un'icona a scelta.
- Una categoria che contiene ancora dei luoghi non si può eliminare: prima sposta i luoghi con **Sposta i luoghi**, oppure **archiviala** (resta sui luoghi che ce l'hanno, ma non si sceglie più per quelli nuovi).

## 7. Cestino
Un luogo eliminato finisce nel **cestino** per **30 giorni**: da lì puoi ripristinarlo o eliminarlo per sempre. Dopo 30 giorni sparisce da solo, con le sue foto. Subito dopo l'eliminazione compare anche il pulsante **Annulla**.

Il cestino è in **Impostazioni → Cestino**.

## 8. Profilo e aspetto
**Profilo:** immagine (un'illustrazione, una tua foto ritagliata a quadrato, oppure le iniziali), nome da mostrare, nome e cognome, città di casa (la proponiamo quando aggiungi un luogo). È tutto facoltativo, e lo vedete solo tu e gli amministratori. Qui trovi anche qualche statistica sui tuoi luoghi.

**Impostazioni → Aspetto** (le scelte restano su questo dispositivo):
- **temi pronti** (Classico, Trattoria, Gelateria, Orto, Enoteca, Notte): un tocco cambia fondo, colore principale e forma del voto;
- tema chiaro, crema, scuro, nero (nero pieno, per gli schermi OLED) o come il sistema;
- colore principale, tra dieci colori o uno personalizzato (restano tutti leggibili);
- dimensione del testo, da Piccolo a Molto grande;
- densità comoda o compatta;
- alto contrasto, riduci animazioni, font ad alta leggibilità;
- forma del voto: stelle, cuori, pizze, forchette, fiammelle o un'immagine tua;
- **luoghi e mappe:** pagina iniziale (Luoghi o Da visitare), ordine e vista predefiniti dell'elenco, app di mappe (Google Maps, Apple Mappe, OpenStreetMap, Waze).

## 9. Sicurezza dell'account
In **Impostazioni → Sicurezza** trovi:
- **2FA:** attivarla, disattivarla (gli amministratori non possono) e creare nuovi codici di recupero;
- **Password:** cambiarla. Gli altri dispositivi vengono scollegati;
- **Dispositivi collegati:** dove sei entrato e quando hai usato Spuntino l'ultima volta. Puoi chiudere una sessione oppure **Esci da tutti gli altri dispositivi**.

Se vedi un dispositivo che non riconosci, chiudi la sessione e cambia subito la password.

## 10. I tuoi dati
In **Impostazioni → Il tuo account**:
- **Esporta i miei dati:** scarichi un file JSON con profilo, luoghi, recensioni e categorie.
- **Elimina il mio account:** esci subito da tutti i dispositivi. Dopo 30 giorni l'account viene cancellato con luoghi, foto e recensioni. Per annullare prima, chiedi a un amministratore.

Gli amministratori non possono leggere la tua password: è salvata solo in forma non reversibile.

## 11. Installare l'app
Spuntino è una PWA: si installa dal browser, senza store, e si apre a tutto schermo come un'app.

- **Android (Chrome, Edge, Samsung Internet):** tocca **Installa** quando Spuntino te lo propone, oppure dal menu del browser scegli **Installa app** o **Aggiungi a schermata Home**.
- **iPhone e iPad (Safari):** tocca **Condividi**, poi **Aggiungi alla schermata Home**.
- **Computer (Chrome, Edge):** clicca l'icona di installazione nella barra dell'indirizzo, oppure **Installa** dal menu.

**Aggiornamenti:** quando c'è una nuova versione compare **Nuova versione disponibile**. Tocca **Aggiorna** per usarla subito, altrimenti si applica alla prossima apertura. In **Impostazioni → Informazioni** vedi la versione installata e il link alle novità.

**Senza connessione:** Spuntino ha bisogno della rete per mostrare i tuoi luoghi. Se la connessione cade mentre lo usi, te lo segnaliamo.

## 12. Domande frequenti
**Il codice 2FA viene sempre rifiutato.**
Quasi sempre l'orologio del telefono è sbagliato di qualche minuto. Attiva data e ora automatiche nelle impostazioni del telefono. Se non basta, usa un codice di recupero e chiedi all'amministratore.

**Ho perso il telefono.**
Accedi con un codice di recupero, poi disattiva e riattiva la 2FA dal nuovo telefono. Se non hai più nemmeno i codici di recupero, chiedi all'amministratore di reimpostare la tua 2FA: al prossimo accesso la configurerai di nuovo.

**"Troppi tentativi. Riprova tra qualche minuto."**
Dopo 5 tentativi sbagliati l'accesso si blocca per circa 10 minuti. Aspetta e riprova con calma. Se non ricordi la password, chiedi all'amministratore.

**Il mio account è disattivato.**
Lo può riattivare solo un amministratore.

**Vedo "Manutenzione in corso".**
Un amministratore sta ripristinando un backup. Riprova tra qualche minuto; poi dovrai accedere di nuovo.

**Le foto perdono la posizione GPS?**
Sì, apposta: togliamo posizione e dati della fotocamera da ogni foto che carichi.
