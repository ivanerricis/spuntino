import sharp, { type Sharp } from 'sharp';
import { ApiException } from '../http/errors';

// Small LXC: one libvips thread, no operation cache.
sharp.concurrency(1);
sharp.cache(false);

export const FULL_MAX_PX = 1600;
export const THUMB_MAX_PX = 480;
/** Receipts keep more pixels than photos: small print has to stay readable. */
export const RECEIPT_MAX_PX = 2400;
export const AVATAR_PX = 512;
/** Rating image: drawn at most ~48 px, 128 covers 2x screens. */
export const RATING_IMAGE_PX = 128;
const INPUT_PIXEL_LIMIT = 40_000_000;

export type SniffedType = 'jpeg' | 'png' | 'webp';

/** Image type from the magic bytes only: the Content-Type and the file name are never trusted. */
export function sniffImage(buf: Uint8Array): SniffedType | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => buf[i] === b)) {
    return 'png';
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString() === 'RIFF' &&
    Buffer.from(buf.subarray(8, 12)).toString('latin1') === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

export interface ProcessedPhoto {
  full: Buffer;
  thumb: Buffer;
  width: number;
  height: number;
}

function open(input: Buffer): Sharp {
  // rotate() first: the EXIF orientation is applied before the metadata is dropped.
  // Sharp never keeps metadata unless asked (no withMetadata / keepMetadata anywhere).
  return sharp(input, { limitInputPixels: INPUT_PIXEL_LIMIT, failOn: 'error' }).rotate();
}

function rejectBadImage(err: unknown): never {
  const message = err instanceof Error ? err.message : '';
  if (/pixel limit/i.test(message)) throw new ApiException(413, 'payload_too_large');
  throw new ApiException(415, 'unsupported_media_type');
}

function assertImage(input: Buffer): void {
  if (sniffImage(input) === null) throw new ApiException(415, 'unsupported_media_type');
}

/** Place photo: full (max 1600 px) and thumbnail (max 480 px), both WebP without metadata. */
export async function processPhoto(input: Buffer): Promise<ProcessedPhoto> {
  assertImage(input);
  try {
    const { data: full, info } = await open(input)
      .resize({ width: FULL_MAX_PX, height: FULL_MAX_PX, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer({ resolveWithObject: true });
    const thumb = await sharp(full)
      .resize({ width: THUMB_MAX_PX, height: THUMB_MAX_PX, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 75 })
      .toBuffer();
    return { full, thumb, width: info.width, height: info.height };
  } catch (err) {
    return rejectBadImage(err);
  }
}

/** Receipt photo: full (max 2400 px) and thumbnail (max 480 px), WebP without metadata. */
export async function processReceipt(input: Buffer): Promise<ProcessedPhoto> {
  assertImage(input);
  try {
    const { data: full, info } = await open(input)
      .resize({ width: RECEIPT_MAX_PX, height: RECEIPT_MAX_PX, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer({ resolveWithObject: true });
    const thumb = await sharp(full)
      .resize({ width: THUMB_MAX_PX, height: THUMB_MAX_PX, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 75 })
      .toBuffer();
    return { full, thumb, width: info.width, height: info.height };
  } catch (err) {
    return rejectBadImage(err);
  }
}

/** Avatar: square centre crop, 512x512 WebP. */
export async function processAvatar(input: Buffer): Promise<Buffer> {
  assertImage(input);
  try {
    return await open(input)
      .resize({ width: AVATAR_PX, height: AVATAR_PX, fit: 'cover', position: 'centre' })
      .webp({ quality: 80 })
      .toBuffer();
  } catch (err) {
    return rejectBadImage(err);
  }
}

/**
 * Rating image: fitted whole into a transparent 128x128 square (alpha kept, so a cut-out shape stays
 * a shape), WebP. Metadata (EXIF, GPS) is dropped as for every upload.
 */
export async function processRatingImage(input: Buffer): Promise<Buffer> {
  assertImage(input);
  try {
    return await open(input)
      .resize({
        width: RATING_IMAGE_PX,
        height: RATING_IMAGE_PX,
        fit: 'contain',
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .webp({ quality: 85, alphaQuality: 90 })
      .toBuffer();
  } catch (err) {
    return rejectBadImage(err);
  }
}
