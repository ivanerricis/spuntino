---
title: Verifica in due passaggi
description: Come proteggere il tuo account con un codice dal telefono e conservare i codici di recupero.
---

# Verifica in due passaggi

Con la verifica in due passaggi (2FA), per entrare servono la password **e** un codice a 6 cifre dal telefono, che cambia ogni 30 secondi. Chi scopre la tua password non può entrare comunque. Qui trovi cosa serve e come si attiva.

<Shot name="two-factor" alt="Schermata per attivare la verifica in due passaggi" />

## Cosa serve

Un'app di autenticazione, per esempio Aegis (Android), 2FAS, Google Authenticator, Microsoft Authenticator, oppure il tuo gestore di password se genera codici.

## Come si attiva

Al primo accesso, oppure da **Impostazioni → Sicurezza → 2FA → Attiva** (qui ti chiediamo di nuovo la password):

1. Nell'app di autenticazione aggiungi un account inquadrando il codice QR.
   - Sul telefono puoi toccare **Apri nell'app di autenticazione**.
   - Se non riesci a inquadrarlo, tocca **Non riesci a inquadrarlo?** e copia la chiave nell'app.
2. Scrivi il codice a 6 cifre che l'app ti mostra.
3. Salva i **10 codici di recupero**: copiali o scaricali come file, e mettili in un posto sicuro (il gestore di password va benissimo). Ogni codice vale **una volta sola**, e non te li mostreremo più.

Dopo la conferma del codice gli altri dispositivi collegati vengono scollegati.

## Cambiare telefono

Da **Impostazioni → Sicurezza → 2FA → Cambia telefono**, anche se sei amministratore. Ti chiediamo password e codice (o un codice di recupero, se il vecchio telefono non ce l'hai più). L'app e i codici di recupero di prima smettono di funzionare, gli altri dispositivi vengono scollegati e configuri subito il nuovo telefono: finché non lo fai non puoi usare il resto dell'app.

## Nuovi codici di recupero

La pagina **Impostazioni → Sicurezza → 2FA** dice quanti codici ti restano e ti avvisa quando sono 3 o meno. Se finisci i codici, o pensi che qualcuno li abbia visti, creane di nuovi da **Impostazioni → Sicurezza → 2FA → Nuovi codici di recupero**: quelli vecchi smettono di funzionare.
