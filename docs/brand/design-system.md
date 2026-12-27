# Spuntino — design system (v1, approvato il 14/12/2026: font A, Fredoka + Nunito)

Il design system parte dal logo (pin morsicato, Arancio `#E8571F`, Cioccolato `#2A1A14`, Crema `#FFF4EC`) e dai suggerimenti della skill `ui-ux-pro-max`, adattati a un'app d'uso quotidiano.

Della skill ho **escluso** due cose:
- lo schema "storytelling a scroll", pensato per le landing page;
- il "claymorphism" pieno.

Ho tenuto la sua anima giocosa: angoli molto arrotondati, ombre morbide e calde, piccoli rimbalzi. Il tutto resta sobrio, perché l'app gestisce anche 2FA, admin e backup.

I token sono in [`tokens.css`](tokens.css); l'anteprima della tavolozza è in [`tavolozza.png`](tavolozza.png).

## 1. Stile
- **Forme:** `--radius: 1rem` per card, dialog e campi; bottoni "a pillola" per le azioni principali. Riprende la scritta monolineare arrotondata del logo.
- **Superfici:** fondo crema molto chiaro in tema chiaro e cioccolato scuro in tema scuro. Niente grigi freddi: tutti i neutri hanno una punta di calore (tonalità OKLCH 45-60).
- **Icone:** Phosphor.
  - peso `regular` per la navigazione e le azioni;
  - `fill` per gli stati attivi (stella piena, voce di menu attiva, luogo "visitato");
  - `duotone` per gli stati vuoti, i badge e la sezione giocosa.

  Le icone decorative hanno `aria-hidden`; i bottoni con sola icona hanno un'etichetta testuale (`aria-label` più un tooltip).
- **Giocosità, dove ha senso:**
  - micro-animazione con rimbalzo quando si spunta "visitato";
  - stelle che si riempiono una dopo l'altra;
  - stati vuoti illustrati con il pin;
  - badge con piccoli coriandoli.

  Mai animazioni su liste, tabelle o form, e tutte disattivabili.

## 2. Colori
- **Arancio del brand** `#E8571F`: solo per logo e illustrazioni. Sul bianco ha contrasto **3,61:1**, insufficiente per il testo.
- **Colore principale dell'interfaccia** (`--primary`): in tema chiaro è un arancio più scuro, `#B14700` (5,57:1 con testo bianco). In tema scuro è `#E97236`, usato per icone, link e illustrazioni.
- **Fondo dei pulsanti pieni** (`--primary-fill`, classe `bg-primary-fill`): la tonalità del tema chiaro con testo bianco, **anche in tema scuro**. Il testo scuro sull'arancio luminoso rispettava il contrasto, ma si leggeva male. `bg-primary` resta per le superfici senza testo.
- **Tavolozza selezionabile, 12 colori a tema cibo:**

  | Colore | Chiaro, e fondo dei pulsanti (testo bianco) | Scuro (icone e link) |
  |---|---|---|
  | Arancio | `#B14700` | `#E97236` |
  | Pomodoro | `#CA2626` | `#FF5E54` |
  | Lampone | `#C2246F` | `#F85B9C` |
  | Melanzana | `#8C4BB7` | `#B978E8` |
  | Mirtillo | `#2B63D1` | `#5992FF` |
  | Menta | `#007667` | `#3DA493` |
  | Basilico | `#007936` | `#3AA85C` |
  | Pistacchio | `#4F7300` | `#77A134` |
  | Zafferano | `#8E5F00` | `#C08B37` |
  | Cacao | `#8B5E44` | `#BA8A6F` |
  | Fragola | `#D20036` | `#FF5C67` |
  | Confetto | `#C60191` | `#FB4FBF` |

  **Criterio usato per tutti** (calcolato, non stimato):
  - tema chiaro: contrasto ≥ 5,5:1 con testo bianco;
  - tema scuro: contrasto ≥ 5,5:1 con testo Cioccolato e ≥ 3:1 sul fondo scuro `#1C1410`.

  Non 4,5:1, il minimo AA: a quel valore il testo dei pulsanti pieni sembrava slavato, soprattutto sul telefono. Il testo dei pulsanti pieni è anche semigrassetto.
- **Colore libero:** l'utente sceglie la tinta e l'intensità. L'app ricalcola la luminosità con **lo stesso algoritmo** in OKLCH: la massima luminosità che rispetta 5,5:1 in chiaro, la minima che rispetta i vincoli in scuro. Così qualunque colore resta leggibile. L'algoritmo è una funzione TypeScript di circa 40 righe, senza dipendenze, coperta da test unitari. Il server accetta solo un esadecimale valido.
- **Colori di stato:** distruttivo (rosso), successo (verde) e avviso (ambra) sono **indipendenti** dal colore principale, così un errore non si confonde con l'accento scelto. Il colore non è mai l'unico segnale: c'è sempre anche un'icona o un testo.

## 3. Tipografia
| Ruolo | Font | Perché |
|---|---|---|
| Titoli | **Fredoka** (variabile) | Arrotondato, giocoso, coerente con la scritta del logo |
| Testo e UI | **Nunito** (variabile) | Terminali morbidi, molto leggibile, numeri chiari per voti e date |
| Alta leggibilità | **Atkinson Hyperlegible Next** | Disegnato per chi vede poco; sostituisce entrambi quando la preferenza è attiva |

- Tutti e tre i font sono sotto licenza **SIL OFL** e saranno **ospitati in locale** nell'app, senza Google Fonts: nessuna chiamata esterna e nessun tracciamento. La skill suggeriva l'import da Google: scartato per privacy.
- **Scala in rem:** `xs .75` · `sm .875` · `base 1` · `lg 1.125` · `xl 1.25` · `2xl 1.5` · `3xl 1.875`. Interlinea 1.5 per il testo, 1.2 per i titoli. Il testo del corpo non scende mai sotto `1rem` a dimensione "Normale".
- **Dimensione del testo scelta dall'utente:** cambia il `font-size` di `<html>` (87,5% · 100% · 112,5% · 125%). Spaziature, campi e card sono anch'essi in rem, quindi tutto scala in proporzione.

## 4. Spazi e densità
- Unità base: `0.25rem`. Gap standard `1rem`, padding delle card `1.25rem`.
- **Comoda** (predefinita): altezza dei controlli `2.75rem` (44 px, target touch minimo).
- **Compatta:** gap `0.625rem`, padding `0.875rem`, controlli `2.25rem` **solo con il mouse**. Sugli schermi touch i 44 px restano.
- **Breakpoint mobile-first:** 375 → 768 (tablet) → 1024 (desktop).
  - Mobile: barra di navigazione in basso, con al massimo 5 voci: Luoghi, Da visitare, + Aggiungi, Traguardi, Profilo.
  - Da 1024: barra laterale.

## 4b. Controlli
- **Opzioni sì/no:** sempre un **interruttore** (`Switch` di shadcn), mai una casella di spunta. L'etichetta è cliccabile e descrive lo stato acceso.
- **Scelte tra pochi valori** (tema, dimensione del testo, densità): gruppo di pulsanti a scelta singola (`ToggleGroup`), sempre con etichetta testuale. Tutte le opzioni hanno la stessa larghezza, quella della più lunga (colonne uguali della griglia, nel componente base).
- **Altezza:** pulsanti, campi, select e toggle sono alti 44 px (`h-11`) di default, così stanno allineati sulla stessa riga e rispettano l'area minima di tocco.
- **Campi obbligatori:** asterisco accanto all'etichetta (nascosto ai lettori di schermo, che ricevono `aria-required`) e la riga "I campi con * sono obbligatori." in cima al modulo. I campi facoltativi non hanno nessuna etichetta aggiuntiva.
- **Griglie:** sempre con una colonna di base che può restringersi (`grid-cols-1`, o `minmax(0,1fr)` nelle colonne personalizzate). Una colonna implicita si allarga quanto il testo più lungo e fa scorrere la pagina di lato, anche con `truncate`.

## 5. Preferenze, applicate come attributi su `<html>`
| Attributo | Valori |
|---|---|
| `class="dark"` | Tema scuro; "sistema" segue `prefers-color-scheme` |
| `data-accent` | Nome del colore della tavolozza, oppure `custom` con le variabili calcolate inline |
| `data-text` | `sm`, `md`, `lg`, `xl` |
| `data-density` | `comfortable`, `compact` |
| `data-contrast` | `high`: bordi e testi secondari più scuri, focus ring da 3 px |
| `data-motion` | `reduce`; in automatico segue anche `prefers-reduced-motion` |
| `data-font` | `hyperlegible` |
| `data-rating` | Forma del voto: `star`, `heart`, `pizza`, `fork`, `fire` (cambia la maschera SVG di `.rating`), oppure `custom` con l'immagine dell'utente in `--rating-image` (maschera e sfondo, la parte vuota sotto un velo grigio) |

Un piccolo script esterno, `public/prefs-boot.js`, caricato in modo sincrono nell'`<head>`, applica questi attributi **prima del primo render**, leggendoli da `localStorage`. Essendo un file esterno, la CSP resta `script-src 'self'` senza hash. Così non c'è il lampo del tema sbagliato all'avvio. La copia dell'account sta nel DB (`user_preferences.app`) e arriva con `GET /me`.

## 6. Feedback senza layout shift
| Caso | Soluzione |
|---|---|
| Errore di validazione | Sotto ogni campo c'è sempre una riga riservata di **altezza fissa** (`h-5`, testo troncato), con `aria-describedby` e `aria-invalid`: l'errore non sposta mai gli altri campi. I messaggi sono brevi per stare su una riga. Gli errori generali del modulo hanno due righe riservate (`h-10`, `line-clamp-2`). Avvisi non bloccanti, come "Hai già: …", usano la stessa riga quando non c'è errore. Dopo un submit fallito il focus va al primo errore |
| Esito di un'operazione | Sonner, in posizione `top-center` su mobile e `bottom-right` su desktop, in overlay `fixed`. Successo e info sono `role="status"`, gli errori `role="alert"`. L'errore resta finché non viene chiuso e mostra il request id |
| Errore persistente (offline, backup fallito, promemoria 2FA) | **Regione di stato** ad altezza fissa sotto l'header, sempre presente. Cambia solo il contenuto |
| Caricamento | `Skeleton` con le stesse misure del contenuto finale. Immagini con `aspect-ratio` fisso |
| Azioni in corso | Il bottone mantiene la larghezza: lo spinner sostituisce l'icona, non il testo |

## 7. Dipendenze da approvare
Per ospitare i font in locale servono tre pacchetti **non** compresi nel blocco già approvato. Contengono solo i file dei font, senza codice eseguibile:
- `@fontsource-variable/fredoka`
- `@fontsource-variable/nunito`
- il pacchetto Fontsource di Atkinson Hyperlegible Next

In alternativa si possono copiare a mano i `.woff2` nel repository, insieme alla licenza OFL.

## 8. Checklist prima di consegnare ogni schermata
Da `ui-ux-pro-max`, adattata:
- contrasto ≥ 4,5:1 (testo) e ≥ 3:1 (controlli e icone) in chiaro, in scuro e in alto contrasto, per tutti i 10 colori;
- focus visibile;
- tutto usabile da tastiera;
- target ≥ 44 px su touch;
- niente scroll orizzontale a 375 px, nemmeno con il testo "Molto grande";
- CLS = 0 durante errori e toast;
- `prefers-reduced-motion` e `data-motion` rispettati;
- nessuna emoji usata come icona: solo Phosphor;
- cursore a manina su ogni controllo cliccabile (regola globale in `src/client/styles/index.css`, non serve aggiungere `cursor-pointer` a mano) e stati hover, active e disabled coerenti;
- feedback di copia e download sul pulsante stesso (l'icona diventa una spunta per 2,5 s): niente testo visibile accanto, solo una regione `aria-live` per i lettori di schermo;
- verifica con le skill `accessibility` e `webapp-testing` a fine fase.
