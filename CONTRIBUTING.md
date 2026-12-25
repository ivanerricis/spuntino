# Contribuire a Spuntino

Grazie per l'interesse! Per orientarti nel codice leggi [Architettura](docs/architettura.md) e [API](docs/api.md). Prima di aprire una pull request:

1. Apri una issue per discutere modifiche non banali.
2. Crea un branch dal `main` e mantieni le modifiche piccole e mirate.
3. Prima di proporre la PR, verifica che passino tutti i controlli:
   `pnpm lint && pnpm typecheck && pnpm check:domain && pnpm check:unused && pnpm test && pnpm build && pnpm test:e2e`
4. Se cambia qualcosa per chi usa, amministra o installa Spuntino, aggiorna le pagine in `site/`, in italiano **e** in inglese (`pnpm docs:build` controlla i link).
5. Aggiorna `CHANGELOG.md` nella sezione **Non rilasciato**.

## Regole del progetto
- **TypeScript rigoroso**, input validati con Zod lato server.
- **UI:**
  - componenti shadcn/ui quando possibile;
  - esiti delle operazioni con i toast Sonner;
  - icone solo **Phosphor**: Lucide è vietato e bloccato dal lint;
  - lo spazio per i messaggi d'errore è riservato: quelli corti non spostano il layout, quelli lunghi vanno a capo;
  - ogni testo va in italiano **e** in inglese, nei file di `src/client/i18n/locales/`: `it.json`/`en.json` (testi comuni), `shell.*.json` (navigazione, pagine, aspetto), `places.*.json` (luoghi, categorie, foto, mappa, cestino, profilo) e `admin.*.json` (amministrazione, esportazione ed eliminazione dell'account); i testi delle email stanno in `src/server/email/templates.ts`.
- **Nessun dominio scritto a mano:** solo percorsi relativi lato client e `APP_BASE_URL` lato server.
- **Nessun segreto** nel codice, nei test o nei log.
- **Dipendenze nuove:** vanno discusse prima nella issue.
- **Migrazioni del database:** solo in avanti. Le note di migrazione vanno nel CHANGELOG.

## Commit e versioni
Versionamento semantico (`MAJOR.MINOR.PATCH`). Ogni release ha un tag `vX.Y.Z` e il workflow di release genera artefatto e note dal CHANGELOG.
