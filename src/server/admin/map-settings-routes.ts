import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { mapSettingsRequest, type MapSettingsDto } from '@shared/admin';
import type { AuthDeps } from '../auth/context';
import { appSettings } from '../db/schema';
import type { AppEnv } from '../http/env';
import { ApiException } from '../http/errors';
import { parseBody } from '../http/validate';
import { tileOrigin } from '../maps/csp';
import { adminContext } from './context';

/** Map tiles, geocoder and suggestions. */
export function createMapSettingsRoutes(deps: AuthDeps) {
  const { allow, log } = adminContext(deps);
  const { db } = deps;
  const r = new Hono<AppEnv>();

  const readMaps = async (): Promise<MapSettingsDto> => {
    const [s] = await db.select().from(appSettings).where(eq(appSettings.id, 1));
    if (!s) throw new ApiException(500, 'internal_error');
    return {
      tileUrl: s.mapTileUrl,
      attribution: s.mapAttribution,
      geocoderUrl: s.geocoderUrl,
      suggestUrl: s.suggestUrl,
      geocodingEnabled: s.geocodingEnabled,
    };
  };
  r.get('/settings/maps', async (c) => {
    allow(c, 'audit.read');
    return c.json(await readMaps());
  });
  r.put('/settings/maps', async (c) => {
    allow(c, 'maps.configure');
    const body = await parseBody(c, mapSettingsRequest);
    // The tile origin goes into the CSP img-src: anything the CSP builder refuses is refused here too.
    if (!tileOrigin(body.tileUrl)) {
      throw new ApiException(400, 'validation', { fields: { tileUrl: 'admin.errors.https_required' } });
    }
    const before = await readMaps();
    await db
      .update(appSettings)
      .set({
        mapTileUrl: body.tileUrl,
        mapAttribution: body.attribution,
        geocoderUrl: body.geocoderUrl.replace(/\/+$/, ''),
        suggestUrl: body.suggestUrl.replace(/\/+$/, ''),
        geocodingEnabled: body.geocodingEnabled,
      })
      .where(eq(appSettings.id, 1));
    const after = await readMaps();
    const changed = (Object.keys(after) as (keyof MapSettingsDto)[]).filter((k) => after[k] !== before[k]);
    if (changed.length) await log(c, 'maps.configured', null, { changed });
    return c.json(after);
  });

  return r;
}
