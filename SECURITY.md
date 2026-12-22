# Sicurezza

## Versioni supportate
Riceve correzioni di sicurezza solo l'ultima release minore pubblicata.

## Segnalare una vulnerabilità
**Non aprire una issue pubblica.** Usa la segnalazione privata di GitHub: scheda *Security* del repository → *Report a vulnerability*.

Includi:
- versione;
- modalità di installazione;
- passi per riprodurre;
- impatto.

Non inserire dati personali reali.

Risposta indicativa entro 7 giorni. Concorderemo insieme i tempi di pubblicazione della correzione.

## Pratiche del progetto
- Contromisure e limiti noti sono descritti in [Sicurezza](https://ivanerricis.github.io/spuntino/security/); il modello delle minacce completo e la checklist OWASP ASVS sono in [docs/analisi.md](docs/analisi.md) (§ 8).
- La CI esegue `pnpm audit`; Dependabot tiene aggiornate le dipendenze.
- Le release sono pubblicate con checksum SHA-256 e attestazione di provenienza GitHub.
