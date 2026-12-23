---
title: Segnalare una vulnerabilità
description: Come segnalare in privato una vulnerabilità di Spuntino e quali versioni ricevono correzioni.
---

# Segnalare una vulnerabilità

Quali versioni ricevono correzioni di sicurezza e come segnalare un problema: per chiunque ne trovi uno in Spuntino.

## Versioni supportate

Riceve correzioni di sicurezza solo l'ultima release minore pubblicata.

## Come segnalare

::: danger
**Non aprire una issue pubblica.**
:::

Usa la [segnalazione privata di GitHub](https://github.com/ivanerricis/spuntino/security/advisories/new): scheda *Security* del repository → *Report a vulnerability*.

Includi:

- versione;
- modalità di installazione;
- passi per riprodurre;
- impatto.

Non inserire dati personali reali.

Risposta indicativa entro 7 giorni. Concorderemo insieme i tempi di pubblicazione della correzione.

## Pratiche del progetto

- Contromisure e limiti noti sono descritti in [Contromisure](/security/) e [Limiti noti](/security/limits); il modello delle minacce completo e la checklist OWASP ASVS sono in [analisi.md](https://github.com/ivanerricis/spuntino/blob/main/docs/analisi.md), nella sezione "Sicurezza e threat model leggero".
- La CI esegue `pnpm audit`; Dependabot tiene aggiornate le dipendenze.
- Le release sono pubblicate con checksum SHA-256 e attestazione di provenienza GitHub.
