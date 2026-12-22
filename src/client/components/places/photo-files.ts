import { UPLOAD_ACCEPT, UPLOAD_MAX_BYTES } from '@shared/places';

/** Client-side checks before uploading (the server checks again, on the real bytes). */
export function checkImageFile(file: File): 'unsupported_media_type' | 'payload_too_large' | null {
  if (!(UPLOAD_ACCEPT as readonly string[]).includes(file.type)) return 'unsupported_media_type';
  if (file.size > UPLOAD_MAX_BYTES) return 'payload_too_large';
  return null;
}
