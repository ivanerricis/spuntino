import { useTranslation } from 'react-i18next';
import type {
  AdminSummary,
  AdminUserDto,
  AdminUserList,
  AdminUserListQuery,
  AdminUserPlaces,
  AuditPage,
  AuditQuery,
  CreateUserRequest,
  MapSettingsDto,
  MapSettingsRequest,
  TemporaryPasswordResponse,
  UpdateUserRequest,
} from '@shared/admin';
import { apiFetch, apiSend, errorFrom } from './api';

export const ADMIN_KEY = ['admin'] as const;
export const adminKeys = {
  summary: [...ADMIN_KEY, 'summary'] as const,
  users: (q: AdminUserListQuery = {}) => [...ADMIN_KEY, 'users', q] as const,
  user: (id: string) => [...ADMIN_KEY, 'user', id] as const,
  places: (id: string) => [...ADMIN_KEY, 'user', id, 'places'] as const,
  audit: (q: Omit<AuditQuery, 'before'>) => [...ADMIN_KEY, 'audit', q] as const,
  maps: [...ADMIN_KEY, 'maps'] as const,
};

/** Query string from defined, non-empty values only. */
function qs(params: Record<string, string | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
}

const user = (id: string) => `/api/admin/users/${encodeURIComponent(id)}` as const;

export const adminApi = {
  summary: () => apiFetch<AdminSummary>('/api/admin/summary'),
  users: (q: AdminUserListQuery = {}) => apiFetch<AdminUserList>(`/api/admin/users${qs({ ...q })}`),
  user: (id: string) => apiFetch<AdminUserDto>(user(id)),
  create: (body: CreateUserRequest) => apiSend<TemporaryPasswordResponse>('POST', '/api/admin/users', body),
  update: (id: string, body: UpdateUserRequest) => apiSend<AdminUserDto>('PATCH', user(id), body),
  resetPassword: (id: string) => apiSend<TemporaryPasswordResponse>('POST', `${user(id)}/reset-password`),
  reset2fa: (id: string, reason: string) => apiSend<AdminUserDto>('POST', `${user(id)}/reset-2fa`, { reason }),
  remove: (id: string) => apiSend<AdminUserDto>('POST', `${user(id)}/delete`),
  cancelDeletion: (id: string) => apiSend<AdminUserDto>('POST', `${user(id)}/cancel-deletion`),
  places: (id: string) => apiFetch<AdminUserPlaces>(`${user(id)}/places`),
  audit: (q: AuditQuery) => apiFetch<AuditPage>(`/api/admin/audit${qs({ ...q })}`),
  maps: () => apiFetch<MapSettingsDto>('/api/admin/settings/maps'),
  saveMaps: (body: MapSettingsRequest) => apiSend<MapSettingsDto>('PUT', '/api/admin/settings/maps', body),
};

/** The user's own account. */
export const accountApi = {
  /** Downloads the JSON export through a temporary link (same origin, the session cookie goes along). */
  async exportData(): Promise<void> {
    const res = await fetch('/api/profile/export', { credentials: 'same-origin' });
    if (!res.ok) throw await errorFrom(res);
    const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'spuntino.json';
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
  remove: (username: string) => apiSend<{ purgeAfter: string }>('POST', '/api/profile/delete-account', { username }),
};

/** "1.2 MB" in the interface language. */
export function formatBytes(bytes: number, locale: string): string {
  const units = ['byte', 'kilobyte', 'megabyte', 'gigabyte'] as const;
  let v = bytes;
  let i = 0;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000;
    i++;
  }
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: units[i],
    unitDisplay: 'short',
    maximumFractionDigits: i === 0 ? 0 : 1,
  }).format(v);
}

/** Formats ISO dates in the interface language. */
export function useDateFormat(options: Intl.DateTimeFormatOptions = { dateStyle: 'medium' }) {
  const { i18n } = useTranslation();
  const fmt = new Intl.DateTimeFormat(i18n.resolvedLanguage ?? i18n.language, options);
  return (iso: string) => fmt.format(new Date(iso));
}
