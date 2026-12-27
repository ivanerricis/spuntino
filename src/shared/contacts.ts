/** Phone and website of a place: what the user writes, and what the venue sources (OpenStreetMap, Overture) say. */
import { z } from 'zod';

export const PHONE_MAX = 40;
export const WEBSITE_MAX = 2048;

const PHONE = /^\+?[\d\s().\-/]+$/;
const cleanPhone = (v: string) => v.normalize('NFC').replace(/\s+/g, ' ').trim();
const isPhone = (v: string) => v.length <= PHONE_MAX && PHONE.test(v) && v.replace(/\D/g, '').length >= 3;

/** An address without https is completed; an address that names another scheme (mailto:, javascript:) stays as it is. */
function withScheme(v: string): string {
  return v === '' || /^[a-z][a-z\d+.-]*:(?!\d)/i.test(v) ? v : `https://${v}`;
}

/** Only http(s) links to a host with a name. */
function isWebsite(v: string): boolean {
  if (v.length > WEBSITE_MAX) return false;
  try {
    const url = new URL(v);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname.includes('.') && !url.username;
  } catch {
    return false;
  }
}

const emptyToNull = (v: string) => (v === '' ? null : v);

/** Left out, both keep what the place has: an app still open from before these fields must not delete them. */
export const phoneSchema = z
  .string()
  .transform(cleanPhone)
  .refine((v) => v === '' || isPhone(v), 'places.errors.phone_invalid')
  .transform(emptyToNull)
  .nullable()
  .optional();
export const websiteSchema = z
  .string()
  .transform((v) => withScheme(v.trim()))
  .refine((v) => v === '' || isWebsite(v), 'places.errors.website_invalid')
  .transform(emptyToNull)
  .nullable()
  .optional();

/** The first usable phone of a source ("+390811234567; 081…"), null without one. */
export function readPhone(raw: unknown): string | null {
  for (const v of Array.isArray(raw) ? raw : [raw]) {
    if (typeof v !== 'string') continue;
    const phone = cleanPhone(v.split(';')[0]!).replace(/^\+39(?=\d)/, '+39 ');
    if (isPhone(phone)) return phone;
  }
  return null;
}

const SOCIAL = /(^|\.)(facebook|instagram|fb|tiktok|twitter|x)\.(com|me)$/;

/** The first website of a source that is the venue's own, not a page on a social network. */
export function readWebsite(raw: unknown): string | null {
  for (const v of Array.isArray(raw) ? raw : [raw]) {
    if (typeof v !== 'string') continue;
    const site = withScheme(v.split(';')[0]!.trim());
    if (isWebsite(site) && !SOCIAL.test(new URL(site).hostname)) return site;
  }
  return null;
}

/** What a tel: link needs: digits, and the plus of the country code. */
export const phoneHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`;
/** The address as people write it: no https, no www. */
export const websiteLabel = (url: string) => url.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');
