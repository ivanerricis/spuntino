import type { QueryClient } from '@tanstack/react-query';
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
import type {
  BackupDestinationDto,
  BackupDestinationRequest,
  BackupDestinationTestRequest,
  BackupErrorCode,
  BackupOverview,
  BackupSettingsRequest,
  RestoreStatus,
} from '@shared/backup';
import type { EmailSettingsDto, EmailSettingsRequest, EmailTestRequest, EmailTestResponse } from '@shared/email';
import type { OvertureRegionsRequest, OvertureStatusDto } from '@shared/overture';
import type { UpdateOverview, UpdateSettingsRequest } from '@shared/updates';
import { apiFetch, apiSend, errorFrom } from './api';

export const ADMIN_KEY = ['admin'] as const;
export const adminKeys = {
  summary: [...ADMIN_KEY, 'summary'] as const,
  users: (q: AdminUserListQuery = {}) => [...ADMIN_KEY, 'users', q] as const,
  user: (id: string) => [...ADMIN_KEY, 'user', id] as const,
  places: (id: string) => [...ADMIN_KEY, 'user', id, 'places'] as const,
  audit: (q: Omit<AuditQuery, 'before'>) => [...ADMIN_KEY, 'audit', q] as const,
  maps: [...ADMIN_KEY, 'maps'] as const,
  email: [...ADMIN_KEY, 'email'] as const,
  overture: [...ADMIN_KEY, 'overture'] as const,
  backups: [...ADMIN_KEY, 'backups'] as const,
  updates: [...ADMIN_KEY, 'updates'] as const,
};

/**
 * After a change: everything in the admin area again, except a user's places. Loading those is written to the
 * activity log, so it happens only when an administrator asks to see them.
 */
export const invalidateAdmin = (qc: QueryClient) =>
  qc.invalidateQueries({ queryKey: ADMIN_KEY, predicate: (q) => q.queryKey[3] !== 'places' });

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
  setStorageLimit: (id: string, limitMb: number | null) =>
    apiSend<AdminUserDto>('PUT', `${user(id)}/storage-limit`, { limitMb }),
  remove: (id: string) => apiSend<AdminUserDto>('POST', `${user(id)}/delete`),
  cancelDeletion: (id: string) => apiSend<AdminUserDto>('POST', `${user(id)}/cancel-deletion`),
  places: (id: string) => apiFetch<AdminUserPlaces>(`${user(id)}/places`),
  audit: (q: AuditQuery) => apiFetch<AuditPage>(`/api/admin/audit${qs({ ...q })}`),
  maps: () => apiFetch<MapSettingsDto>('/api/admin/settings/maps'),
  saveMaps: (body: MapSettingsRequest) => apiSend<MapSettingsDto>('PUT', '/api/admin/settings/maps', body),
  email: () => apiFetch<EmailSettingsDto>('/api/admin/settings/email'),
  saveEmail: (body: EmailSettingsRequest) => apiSend<EmailSettingsDto>('PUT', '/api/admin/settings/email', body),
  testEmail: (body: EmailTestRequest) => apiSend<EmailTestResponse>('POST', '/api/admin/settings/email/test', body),
  overture: () => apiFetch<OvertureStatusDto>('/api/admin/overture'),
  saveOvertureRegions: (body: OvertureRegionsRequest) =>
    apiSend<OvertureStatusDto>('PUT', '/api/admin/overture/regions', body),
  refreshOverture: () => apiSend<OvertureStatusDto>('POST', '/api/admin/overture/refresh'),
  backups: () => apiFetch<BackupOverview>('/api/admin/backups'),
  saveBackupSettings: (body: BackupSettingsRequest) =>
    apiSend<BackupOverview>('PUT', '/api/admin/backups/settings', body),
  runBackup: () => apiSend<{ runId: string }>('POST', '/api/admin/backups/run'),
  updates: () => apiFetch<UpdateOverview>('/api/admin/updates'),
  checkUpdates: () => apiSend<UpdateOverview>('POST', '/api/admin/updates/check'),
  runUpdate: () => apiSend<UpdateOverview>('POST', '/api/admin/updates/run'),
  saveUpdateSettings: (body: UpdateSettingsRequest) =>
    apiSend<UpdateOverview>('PUT', '/api/admin/updates/settings', body),
  createDestination: (body: BackupDestinationRequest) =>
    apiSend<BackupDestinationDto>('POST', '/api/admin/backups/destinations', body),
  updateDestination: (id: string, body: BackupDestinationRequest) =>
    apiSend<BackupDestinationDto>('PUT', `/api/admin/backups/destinations/${encodeURIComponent(id)}`, body),
  deleteDestination: (id: string) =>
    apiSend<void>('DELETE', `/api/admin/backups/destinations/${encodeURIComponent(id)}`),
  testDestination: (body: BackupDestinationTestRequest) =>
    apiSend<{ ok: boolean; errorCode: BackupErrorCode | null }>('POST', '/api/admin/backups/destinations/test', body),
  /** Checks the re-authentication and returns the file URL; the browser then downloads it (streamed, not in memory). */
  prepareDownload: (id: string) =>
    apiSend<{ url: string }>('POST', `/api/admin/backups/${encodeURIComponent(id)}/download`),
  retryBackupCopies: (id: string) => apiSend<object>('POST', `/api/admin/backups/${encodeURIComponent(id)}/copies`),
  testRestore: (id: string) => apiSend<object>('POST', `/api/admin/backups/${encodeURIComponent(id)}/restore-test`),
  restore: (id: string, confirm: string) =>
    apiSend<{ restoreId: string }>('POST', `/api/admin/backups/${encodeURIComponent(id)}/restore`, { confirm }),
  /** Public route: the restore signs everybody out, so it is polled without a session. */
  async restoreStatus(id: string): Promise<RestoreStatus | null> {
    const res = await fetch(`/api/maintenance/restore/${encodeURIComponent(id)}`, { credentials: 'same-origin' });
    if (res.status === 404) return null;
    if (!res.ok) throw await errorFrom(res);
    return (await res.json()) as RestoreStatus;
  },
};

/** Starts a browser download of a same-origin URL without loading the file into memory. */
export function downloadUrl(url: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.download = '';
  document.body.append(a);
  a.click();
  a.remove();
}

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
  /** The browser downloads it as it arrives: with many photos it would not fit in memory. */
  exportArchive: () => downloadUrl('/api/profile/export?format=zip'),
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
