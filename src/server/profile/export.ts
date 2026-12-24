import path from 'node:path';
import { desc, eq, inArray } from 'drizzle-orm';
import { BUILTIN_CATEGORY_NAMES } from '@shared/categories';
import { fromCents, fromHalves } from '@shared/visits';
import type { Database } from '../db/client';
import {
  categories,
  placePhotos,
  placeVisits,
  places,
  userAchievements,
  userPreferences,
  type users,
} from '../db/schema';
import { placePhotoFiles, readImage, receiptFiles, type WarnLogger } from '../media/storage';
import { APP_VERSION } from '../version';
import { folderName, uniqueNames, type ZipEntry } from './zip';

interface ExportImage {
  width: number;
  height: number;
  bytes: number;
  /** Path inside the archive; null when the server no longer has the file. Absent in the JSON alone. */
  file?: string | null;
}

interface ExportFile {
  entry: ExportImage;
  /** Where the image is on the server's disk. */
  source: string;
}

type Category = typeof categories.$inferSelect;

/** The name a person reads: the one written by the user or an admin, or the translation of a built-in one. */
function categoryLabel(c: Category | undefined, locale: 'it' | 'en'): string | null {
  if (!c) return null;
  if (locale === 'en' && c.nameEn) return c.nameEn;
  return c.name ?? BUILTIN_CATEGORY_NAMES[c.nameKey ?? '']?.[locale] ?? c.nameKey;
}

/** Everything a user has, as plain data. With the uploads folder, every image also says its path in the archive. */
export async function collectExport(db: Database, u: typeof users.$inferSelect, now: Date, uploadsDir: string | null) {
  const [prefs] = await db.select().from(userPreferences).where(eq(userPreferences.userId, u.id));
  const own = await db.select().from(categories).where(eq(categories.ownerId, u.id));
  const all = await db.select().from(places).where(eq(places.userId, u.id)).orderBy(places.createdAt, places.id);
  const photos = all.length
    ? await db
        .select()
        .from(placePhotos)
        .where(
          inArray(
            placePhotos.placeId,
            all.map((p) => p.id),
          ),
        )
        .orderBy(placePhotos.sortOrder)
    : [];
  const visits = all.length
    ? await db
        .select()
        .from(placeVisits)
        .where(
          inArray(
            placeVisits.placeId,
            all.map((p) => p.id),
          ),
        )
        .orderBy(desc(placeVisits.visitedOn), desc(placeVisits.createdAt))
    : [];
  const used = [...new Set(all.map((p) => p.categoryId))];
  const cats = used.length ? await db.select().from(categories).where(inArray(categories.id, used)) : [];
  const catOf = new Map(cats.map((k) => [k.id, k]));
  const locale = prefs?.locale === 'en' ? 'en' : 'it';
  const files: ExportFile[] = [];
  const folder = uniqueNames();
  const achievements = await db.select().from(userAchievements).where(eq(userAchievements.userId, u.id));
  const iso = (d: Date | null) => d?.toISOString() ?? null;
  const data = {
    format: 'spuntino-export',
    version: 1,
    exportedAt: now.toISOString(),
    app: { name: 'spuntino', version: APP_VERSION },
    account: {
      username: u.username,
      email: u.email,
      emailVerified: u.emailVerifiedAt !== null,
      role: u.role,
      createdAt: iso(u.createdAt),
      displayName: u.displayName,
      firstName: u.firstName,
      lastName: u.lastName,
      homeCity: u.homeCity,
      avatar: u.avatarKind,
    },
    preferences: prefs
      ? {
          theme: prefs.theme,
          accent: prefs.accent,
          accentCustom: prefs.accentCustom,
          textSize: prefs.textSize,
          density: prefs.density,
          reducedMotion: prefs.reducedMotion,
          highContrast: prefs.highContrast,
          font: prefs.font,
          locale: prefs.locale,
        }
      : null,
    personalCategories: own.map((k) => ({
      id: k.id,
      name: k.name,
      icon: k.icon,
      parentId: k.parentId,
      archived: k.archivedAt !== null,
    })),
    places: all.map((p) => {
      const root = `foto/${folder(folderName(p.name))}`;
      const visitFolder = uniqueNames();
      /** An image of the place, listed here and (in the archive) put in the folder of the place. */
      const image = (
        file: string,
        source: (uploads: string) => string,
        size: Omit<ExportImage, 'file'>,
      ): ExportImage => {
        if (uploadsDir === null) return size;
        const entry = { ...size, file };
        files.push({ entry, source: source(uploadsDir) });
        return entry;
      };
      const photo = (dir: string) => (ph: typeof placePhotos.$inferSelect, i: number) =>
        image(
          `${dir}/${String(i + 1).padStart(2, '0')}.webp`,
          (dirOf) => placePhotoFiles(dirOf, p.id, ph.fileKey).full,
          {
            width: ph.width,
            height: ph.height,
            bytes: ph.sizeBytes,
          },
        );
      return {
        id: p.id,
        name: p.name,
        category: catOf.get(p.categoryId)?.nameKey ?? catOf.get(p.categoryId)?.name ?? null,
        categoryName: categoryLabel(catOf.get(p.categoryId), locale),
        categoryId: p.categoryId,
        status: p.status,
        rating: p.rating === null ? null : fromHalves(p.rating),
        visitCount: p.visitCount,
        notes: p.notes,
        lastVisitedOn: p.visitedOn,
        visits: visits
          .filter((v) => v.placeId === p.id)
          .map((v) => {
            const dir = `${root}/${visitFolder(v.visitedOn ?? 'visita')}`;
            return {
              visitedOn: v.visitedOn,
              rating: fromHalves(v.rating),
              review: v.review,
              spent: v.spentCents === null ? null : fromCents(v.spentCents),
              currency: v.currency,
              photos: photos.filter((ph) => ph.visitId === v.id).map(photo(dir)),
              receipt: v.receiptKey
                ? image(`${dir}/scontrino.webp`, (dirOf) => receiptFiles(dirOf, p.id, v.receiptKey!).full, {
                    width: v.receiptWidth!,
                    height: v.receiptHeight!,
                    bytes: v.receiptSize!,
                  })
                : null,
            };
          }),
        address: p.address,
        city: p.city,
        mapUrl: p.mapUrl,
        coords: p.lat !== null && p.lng !== null ? { lat: p.lat, lng: p.lng } : null,
        inTrash: p.deletedAt !== null,
        createdAt: iso(p.createdAt),
        updatedAt: iso(p.updatedAt),
        photos: photos.filter((ph) => ph.placeId === p.id && ph.visitId === null).map(photo(root)),
      };
    }),
    achievements: achievements.map((a) => ({ code: a.code, unlockedAt: iso(a.unlockedAt) })),
  };
  return { data, files };
}

/** The archive: the images first, then the data, which by then knows which files could not be read. */
export async function* exportEntries(
  { data, files }: Awaited<ReturnType<typeof collectExport>>,
  logger: WarnLogger,
): AsyncGenerator<ZipEntry> {
  for (const { entry, source } of files) {
    const bytes = await readImage(source);
    if (bytes) yield { name: entry.file!, data: bytes };
    else {
      logger.warn({ file: path.basename(source) }, "file mancante: escluso dall'esportazione");
      entry.file = null;
    }
  }
  yield { name: 'dati.json', data: Buffer.from(JSON.stringify(data, null, 2)) };
}
