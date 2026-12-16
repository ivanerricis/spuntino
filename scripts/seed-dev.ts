/**
 * Fake data for the development database: `pnpm dev:seed` (DATABASE_URL in the environment or in .env).
 *
 * - Some fake users (role "user", one disabled), each with a random password that is never printed or saved:
 *   to sign in as one, reset the password from Amministrazione → Utenti.
 * - Places for every active account with fewer than 10 (yours included): visited with rating, review and date,
 *   still to visit, a few in the trash; across six Italian cities, every common subcategory.
 * - A personal subcategory for each fake user.
 *
 * Only adds data, never deletes; running it again skips what is already there. Refuses production and any
 * database that is not on this machine. Names, addresses and reviews are invented.
 */
import { randomBytes, randomInt } from 'node:crypto';
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { hashPassword } from '../src/server/auth/password';
import { createDatabase } from '../src/server/db/client';
import { categories, places, users } from '../src/server/db/schema';
import { normalizeForSearch, placeSearchText } from '../src/server/text';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL mancante (per esempio quello di pnpm db:up).');
if (process.env.NODE_ENV === 'production') throw new Error('dev:seed è solo per lo sviluppo.');
const host = new URL(url).hostname;
if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) {
  throw new Error(`dev:seed scrive solo su un database locale, non su ${host}.`);
}

const CITIES = [
  {
    city: 'Milano',
    lat: 45.4642,
    lng: 9.19,
    streets: ['Via Paolo Sarpi', 'Corso Garibaldi', 'Via Tortona', 'Viale Monza'],
  },
  { city: 'Bologna', lat: 44.4949, lng: 11.3426, streets: ['Via del Pratello', 'Via Clavature', 'Strada Maggiore'] },
  { city: 'Roma', lat: 41.9028, lng: 12.4964, streets: ['Via del Pigneto', 'Via dei Volsci', 'Via della Lungaretta'] },
  { city: 'Napoli', lat: 40.8518, lng: 14.2681, streets: ['Via dei Tribunali', 'Via Toledo', 'Vico Satriano'] },
  { city: 'Torino', lat: 45.0703, lng: 7.6869, streets: ['Via Po', 'Via Sant’Agostino', 'Corso Vittorio'] },
  { city: 'Firenze', lat: 43.7696, lng: 11.2558, streets: ['Via de’ Neri', 'Borgo San Frediano', 'Via Palazzuolo'] },
];

/** Invented names per subcategory slug. */
const NAMES: Record<string, string[]> = {
  ristorante: ['Il Melograno', 'Ristorante Ponte Vecchio', 'La Tavola di Elsa', 'Sale e Pepe'],
  'trattoria-osteria': [
    'Trattoria da Nonna Pina',
    'Osteria del Gatto Nero',
    'Antica Osteria Bacco',
    'Trattoria Zio Gino',
  ],
  pizzeria: ['Pizzeria Vesuvio Blu', 'Forno a Legna da Ciro', 'Pizzeria Mezzaluna', 'La Margherita Felice'],
  pub: ['The Crooked Fox', 'Pub Il Barile', 'Dublin Corner', 'Il Luppolo Ribelle'],
  'bar-caffetteria': ['Caffè Aurora', 'Bar Centrale', 'Torrefazione Moka', 'Caffè degli Artisti'],
  'cocktail-bar': ['Negroni & Co.', 'Bar Nebbia', 'Il Bicchiere Storto', 'Velvet Lounge'],
  'enoteca-wine-bar': ['Enoteca Calice', 'Vineria del Borgo', 'Wine Bar Tannino'],
  'birreria-birrificio': ['Birrificio Lupo', 'Birreria della Torre', 'Mastro Malto'],
  pasticceria: ['Pasticceria Dolce Vita', 'Pasticceria Sfogliatella', 'Bignè & Co.'],
  gelateria: ['Gelateria Polo Nord', 'Gelato Matto', 'Cremeria Lucia', 'Gelateria del Corso'],
  'panificio-forno': ['Forno San Lorenzo', 'Panificio Spiga d’Oro', 'Il Fornaio di Quartiere'],
  'street-food': ['Arancina Express', 'Lampredotto da Beppe', 'Piadineria Romagnola', 'Fritto Misto Corner'],
  paninoteca: ['Panino Giusto Giusto', 'Paninoteca Bella Ciccia', 'Il Panino Volante'],
  'cucina-etnica': ['Sushi Kaze', 'Taqueria El Sol', 'Ramen Hikari', 'Trattoria Etiope Lalibela'],
  agriturismo: ['Agriturismo Le Querce', 'Cascina dei Fiori', 'Podere San Michele'],
};

const REVIEWS = [
  'Ottimo, ci tornerei domani. Servizio veloce e simpatico.',
  'Buono ma un po’ caro per quello che offre.',
  'Posto piccolo e rumoroso, però la qualità è altissima.',
  'Porzioni enormi: meglio dividere. Dolci fatti in casa.',
  'Niente di speciale, carino per una pausa veloce.',
  'Da prenotare con anticipo, soprattutto nel weekend.',
  'Personale gentilissimo, consigliano bene i vini.',
  null,
];

const FAKE_USERS = [
  { username: 'giulia.rossi', displayName: 'Giulia', homeCity: 'Bologna' },
  { username: 'marco.bianchi', displayName: 'Marco', homeCity: 'Milano' },
  { username: 'sara.conti', displayName: 'Sara', homeCity: 'Roma' },
  { username: 'luca.ferri', displayName: 'Luca', homeCity: 'Torino' },
  { username: 'elena.greco', displayName: 'Elena', homeCity: 'Napoli', disabled: true },
  { username: 'paolo.esposito', displayName: null, homeCity: 'Firenze' },
];

const pick = <T>(list: readonly T[]): T => list[randomInt(list.length)]!;
const jitter = () => (randomInt(2001) - 1000) / 50_000; // about ±2 km
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);

const database = createDatabase(url, { max: 2 });
const db = database.db;
try {
  const subcategories = await db
    .select({ id: categories.id, slug: categories.slug })
    .from(categories)
    .where(and(isNull(categories.ownerId), isNotNull(categories.parentId), isNull(categories.archivedAt)));
  if (subcategories.length === 0) throw new Error('Nessuna categoria comune: esegui prima le migrazioni.');

  let createdUsers = 0;
  for (const fake of FAKE_USERS) {
    const [exists] = await db.select({ id: users.id }).from(users).where(eq(users.username, fake.username));
    if (exists) continue;
    const [user] = await db
      .insert(users)
      .values({
        username: fake.username,
        // Random and thrown away: an admin resets it to sign in as this user.
        passwordHash: await hashPassword(randomBytes(24).toString('base64url')),
        role: 'user',
        status: fake.disabled ? 'disabled' : 'active',
        mustChangePassword: false,
        passwordChangedAt: daysAgo(40),
        lastLoginAt: fake.disabled ? daysAgo(90) : daysAgo(randomInt(1, 20)),
        displayName: fake.displayName,
        homeCity: fake.homeCity,
        createdAt: daysAgo(randomInt(60, 200)),
      })
      .returning({ id: users.id });
    const parent = await db
      .select({ id: categories.id })
      .from(categories)
      .where(and(isNull(categories.ownerId), isNull(categories.parentId), eq(categories.slug, 'cibo')));
    if (parent[0]) {
      await db
        .insert(categories)
        .values({ parentId: parent[0].id, ownerId: user!.id, name: 'Brunch', slug: 'brunch', icon: 'Coffee' })
        .onConflictDoNothing();
    }
    createdUsers++;
  }

  const accounts = await db
    .select({
      id: users.id,
      username: users.username,
      homeCity: users.homeCity,
      count: sql<number>`(select count(*)::int from ${places} where ${places.userId} = ${users.id})`,
    })
    .from(users)
    .where(eq(users.status, 'active'));

  let createdPlaces = 0;
  for (const account of accounts) {
    if (account.count >= 10) continue;
    const total = FAKE_USERS.some((f) => f.username === account.username) ? 14 : 36;
    const home = CITIES.find((c) => c.city === account.homeCity);
    const rows: (typeof places.$inferInsert)[] = [];
    for (let i = 0; i < total; i++) {
      const category = pick(subcategories);
      const name = pick(NAMES[category.slug] ?? ['Locale senza nome']);
      // Mostly the home city, when there is one.
      const where = home && randomInt(3) > 0 ? home : pick(CITIES);
      const visited = randomInt(10) < 6;
      const review = visited ? pick(REVIEWS) : null;
      const created = daysAgo(randomInt(1, 300));
      rows.push({
        userId: account.id,
        categoryId: category.id,
        name,
        nameNormalized: normalizeForSearch(name),
        status: visited ? 'visited' : 'to_visit',
        rating: visited ? pick([2, 3, 3, 4, 4, 4, 5, 5]) : null,
        review,
        visitedOn: visited ? daysAgo(randomInt(1, 250)).toISOString().slice(0, 10) : null,
        address: `${pick(where.streets)} ${randomInt(1, 120)}`,
        city: where.city,
        lat: randomInt(5) > 0 ? where.lat + jitter() : null,
        lng: null as number | null,
        searchText: placeSearchText({ name, city: where.city, review }),
        // A few in the trash, recently enough not to be purged yet.
        deletedAt: randomInt(14) === 0 ? daysAgo(randomInt(1, 20)) : null,
        createdAt: created,
        updatedAt: created,
      });
      const row = rows.at(-1)!;
      if (row.lat !== null) row.lng = where.lng + jitter();
    }
    await db.insert(places).values(rows);
    createdPlaces += rows.length;
    console.log(`${account.username}: ${rows.length} luoghi`);
  }
  console.log(`Fatto: ${createdUsers} utenti finti, ${createdPlaces} luoghi.`);
} finally {
  await database.close();
}
