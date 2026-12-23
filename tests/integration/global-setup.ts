/** Runs once before the integration project: without a database every suite is skipped, so say it out loud. */
export default function setup() {
  if (process.env.TEST_DATABASE_URL) return;
  console.warn(
    '\n⚠ TEST_DATABASE_URL manca: i test di integrazione vengono SALTATI.' +
      '\n  Avvia il database con "pnpm db:up" e togli il commento a TEST_DATABASE_URL in .env (vedi README).\n',
  );
}
