# Spuntino — guida d'uso del logo

## Idea
Il **pin morsicato**: il segnaposto della mappa con un morso. Il pin indica un luogo, il morso indica il cibo, cioè un posto già assaggiato.

## Colori
| Nome | HEX | RGB | Uso |
|---|---|---|---|
| **Arancio Spuntino** | `#E8571F` | 232, 87, 31 | Simbolo, colore principale del brand, tile delle icone |
| **Cioccolato** | `#2A1A14` | 42, 26, 20 | Scritta su fondo chiaro, fondo scuro |
| **Crema** | `#FFF4EC` | 255, 244, 236 | Scritta su fondo scuro, simbolo sulla tile arancio |

**Contrasti misurati** (WCAG):

| Combinazione | Rapporto | Uso consentito |
|---|---|---|
| Arancio su bianco | 3,61:1 | Simbolo e testo grande. **Non** per testo normale: per i bottoni dell'app servirà un arancio più scuro, definito nel design system |
| Arancio su Cioccolato | 4,63:1 | Simbolo |
| Cioccolato su bianco | 16,7:1 | Qualunque testo |
| Crema su Cioccolato | 15,4:1 | Qualunque testo |
| Crema su Arancio | 3,34:1 | Solo il simbolo, non il testo |

CMYK e Pantone non sono definiti: l'uso è solo digitale. Se servirà la stampa, andranno ricavati con un campionario fisico.

## Versioni
| File | Uso |
|---|---|
| `spuntino-symbol.svg` | Simbolo a colori (master) |
| `spuntino-symbol-small.svg` | **Versione per piccole dimensioni** (morso unico, foro più grande) per 32 px e meno: favicon |
| `spuntino-symbol-master-black.svg`, `symbol/*-black`, `*-white`, `*-mono-e8571f` | Versioni in un solo colore |
| `spuntino-horizontal.svg` / `-dark.svg` / `-dark-bg.svg` | Logo orizzontale per fondo chiaro, per fondo scuro, e già con il fondo scuro |
| `spuntino-stacked.svg` / `-dark.svg` | Logo verticale |
| `spuntino-wordmark.svg` | Solo la scritta |
| `symbol/favicon.svg`, `favicon.ico`, `favicon-16/32/48.png` | Favicon |
| `symbol/apple-touch-icon.png` (180), `icon-192.png`, `icon-512.png`, `maskable-512.png` | Icone PWA, con il simbolo standard (due morsi). La maskable tiene il simbolo dentro la zona di sicurezza dell'80% |
| `symbol/site.webmanifest`, `head-snippet.html` | Esempi. Nell'app il manifest userà percorsi relativi e il nome dalla configurazione |

## Regole
- **Spazio libero:** attorno al logo lasciare almeno il diametro del foro del pin.
- **Dimensioni minime:**
  - simbolo standard: 32 px;
  - sotto i 32 px: `spuntino-symbol-small.svg`;
  - logo orizzontale: 120 px di larghezza.
- **Fondi consentiti:** bianco, Crema, Cioccolato. Sulla tile arancio il simbolo va in Crema.
- **Da non fare:**
  - ruotare, deformare o cambiare colore al simbolo;
  - aggiungere ombre o gradienti;
  - riempire il foro;
  - spostare il morso a sinistra;
  - comporre la scritta con un altro font;
  - mettere il simbolo arancio su fondi arancio o rossi.

## Note tecniche e cose aperte
- **Scritta:** "spuntino" è disegnata a mano come linea arrotondata a spessore costante, senza nessun font: non ci sono licenze di font da gestire.
- **Contorni da espandere:** la scritta usa ancora `stroke`. Prima della stampa o dell'uso in editor esterni i contorni vanno espansi (Inkscape: *Tracciato → Da contorno a tracciato*). Per web e app non serve.
- **Marchi:** non è stata fatta una ricerca su marchi registrati. I pin con morso sono un'idea semplice: prima di un uso pubblico ampio conviene una ricerca su EUIPO/UIBM e una ricerca inversa per immagini.
- **Verifiche fatte:**
  - rendering e controllo visivo a 16, 24, 32, 64 e 512 px;
  - audit SVG: 100/100 sul simbolo, 97/100 sul logo orizzontale (per via degli stroke);
  - icona maskable controllata.
