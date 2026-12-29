/**
 * Photos of the others, under the list so that the check runs at every view: unlike /api/photos these are never
 * cached, and go away with the switch.
 */
import { and, eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { AuthDeps } from '../auth/context';
import { listMembers, users } from '../db/schema';
import type { AppEnv } from '../http/env';
import { ApiException } from '../http/errors';
import { parseQuery } from '../http/validate';
import { IMAGE_HEADERS, avatarFile, placePhotoFiles, readImage } from '../media/storage';
import { idParam } from '../places/dto';
import { me, memberOf } from './context';
import { visiblePhoto } from './opinions';

const photoQuery = z.object({ size: z.enum(['thumb', 'full']).default('full') });

export function createListMediaRoutes({ db, config, logger }: AuthDeps) {
  const r = new Hono<AppEnv>();

  async function send(c: Context<AppEnv>, file: string) {
    const data = await readImage(file);
    if (!data) {
      logger.warn({ path: c.req.path }, 'file della foto mancante');
      throw new ApiException(404, 'not_found');
    }
    return c.body(new Uint8Array(data), 200, {
      ...IMAGE_HEADERS,
      'Cache-Control': 'private, no-store',
      'Content-Length': String(data.length),
    });
  }

  r.get('/:id/photos/:photoId', async (c) => {
    const { list } = await memberOf(db, c);
    const photoId = idParam(c.req.param('photoId'));
    const { size } = parseQuery(c, photoQuery);
    const photo = await visiblePhoto(db, me(c), list.id, photoId);
    if (!photo) throw new ApiException(404, 'not_found');
    const files = placePhotoFiles(config.uploadsDir, photo.placeId, photo.fileKey);
    return send(c, size === 'thumb' ? files.thumb : files.full);
  });

  r.get('/:id/members/:userId/avatar', async (c) => {
    const { list } = await memberOf(db, c);
    const userId = idParam(c.req.param('userId'));
    const [user] = await db
      .select({ id: users.id, kind: users.avatarKind, key: users.avatarKey })
      .from(listMembers)
      .innerJoin(users, eq(users.id, listMembers.userId))
      .where(and(eq(listMembers.listId, list.id), eq(listMembers.userId, userId)));
    if (user?.kind !== 'photo' || !user.key) throw new ApiException(404, 'not_found');
    return send(c, avatarFile(config.uploadsDir, user.id, user.key));
  });

  return r;
}
