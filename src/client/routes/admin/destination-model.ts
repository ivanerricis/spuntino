import { useTranslation } from 'react-i18next';
import type {
  BackupDestinationDto,
  BackupDestinationKind,
  BackupDestinationRequest,
  BackupDestinationTestRequest,
  BackupErrorCode,
  CloudBackend,
  SmbDestinationDto,
} from '@shared/backup';

export const reasonKey = (code: BackupErrorCode | null) => `admin.backup.errors.${code ?? 'unknown'}`;

/** \\nas\backup\spuntino, as Windows and most NAS show it. */
export function uncPath(d: Pick<SmbDestinationDto, 'host' | 'share' | 'path'>): string {
  return `\\\\${d.host}\\${d.share}${d.path ? `\\${d.path.replaceAll('/', '\\')}` : ''}`;
}

/** "Google Drive", "Cloudflare R2", "S3 · Minio"… */
export function useServiceName() {
  const { t } = useTranslation();
  return (backend: CloudBackend, provider: string | null) => {
    if (backend !== 's3') return t(`admin.backup.cloud.service.${backend}`);
    if (provider === 'Cloudflare') return t('admin.backup.cloud.service.r2');
    return provider ? `S3 · ${provider}` : 'S3';
  };
}

/** Both kinds in one state: switching NAS/Cloud while creating keeps what was typed in each. */
export interface Form {
  kind: BackupDestinationKind;
  name: string;
  enabled: boolean;
  host: string;
  share: string;
  path: string;
  domain: string;
  username: string;
  password: string;
  config: string;
  cloudPath: string;
}

export function initialForm(d: BackupDestinationDto | null): Form {
  const smb = d?.kind === 'smb' ? d : null;
  return {
    kind: d?.kind ?? 'smb',
    name: d?.name ?? '',
    enabled: d?.enabled ?? true,
    host: smb?.host ?? '',
    share: smb?.share ?? '',
    path: smb?.path ?? '',
    domain: smb?.domain ?? '',
    username: smb?.username ?? '',
    password: '',
    // The stored configuration never leaves the server.
    config: '',
    cloudPath: d?.kind === 'cloud' ? d.path : '',
  };
}

/** The request for the chosen kind. Empty password or configuration = keep the stored one. */
export function requestOf(f: Form): BackupDestinationRequest {
  const common = { name: f.name, enabled: f.enabled };
  if (f.kind === 'cloud') {
    return { kind: 'cloud', ...common, config: f.config.trim() === '' ? null : f.config, path: f.cloudPath };
  }
  const { host, share, path, domain, username } = f;
  return { kind: 'smb', ...common, host, share, path, domain, username, password: f.password || null };
}

export function testRequestOf(b: BackupDestinationRequest, destinationId: string | null): BackupDestinationTestRequest {
  if (b.kind === 'cloud') return { kind: 'cloud', destinationId, config: b.config ?? null, path: b.path };
  const { kind, host, share, path, domain, username } = b;
  return { kind, destinationId, host, share, path, domain, username, password: b.password ?? null };
}
