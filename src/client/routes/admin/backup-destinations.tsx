import { CheckCircle, Cloud, HardDrives, PencilSimple, Plus, Trash, WarningCircle } from '@phosphor-icons/react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { BackupDestinationDto, BackupOverview } from '@shared/backup';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useDateFormat } from '@/lib/admin';
import { DeleteDestinationDialog } from './delete-destination-dialog';
import { DestinationDialog } from './destination-dialog';
import { reasonKey, uncPath, useServiceName } from './destination-model';

/**
 * Copies on SMB/NAS shares and on cloud services (docs/analisi.md §10.3): every backup is also copied, verified, to each active
 * destination. Passwords and rclone configurations never come back from the server; leaving the field empty keeps them.
 */
export function DestinationsCard({ data }: { data: BackupOverview }) {
  const { t } = useTranslation();
  const when = useDateFormat({ dateStyle: 'medium', timeStyle: 'short' });
  const serviceName = useServiceName();
  const [editing, setEditing] = useState<BackupDestinationDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<BackupDestinationDto | null>(null);
  return (
    <Card className="gap-0 px-0 py-0">
      <div className="space-y-1 px-5 pt-5 pb-3">
        <h2 className="text-lg font-semibold">{t('admin.backup.nas.title')}</h2>
        <p className="text-sm text-pretty text-muted-foreground">{t('admin.backup.nas.intro')}</p>
      </div>
      {data.destinations.length === 0 ? (
        <p className="border-t px-5 py-4 text-sm text-muted-foreground">{t('admin.backup.nas.empty')}</p>
      ) : (
        <ul className="divide-y border-t" aria-label={t('admin.backup.nas.listLabel')}>
          {data.destinations.map((d) => (
            <li key={d.id} className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-start gap-3">
                {d.kind === 'cloud' ? (
                  <Cloud aria-hidden weight="duotone" className="mt-0.5 size-6 shrink-0 text-primary" />
                ) : (
                  <HardDrives aria-hidden weight="duotone" className="mt-0.5 size-6 shrink-0 text-primary" />
                )}
                <div className="min-w-0 space-y-1">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {d.name}
                    {d.enabled ? null : <Badge variant="secondary">{t('admin.backup.nas.disabled')}</Badge>}
                  </p>
                  {d.kind === 'cloud' ? (
                    <p className="text-sm break-all text-muted-foreground">
                      {serviceName(d.backend, d.provider)} · <span className="font-mono">{d.path}</span>
                    </p>
                  ) : (
                    <p className="font-mono text-sm break-all text-muted-foreground">{uncPath(d)}</p>
                  )}
                  {d.lastTestAt ? (
                    <p
                      className={`flex items-start gap-1.5 text-sm ${d.lastTestOk ? 'text-muted-foreground' : 'text-destructive'}`}
                    >
                      {d.lastTestOk ? (
                        <CheckCircle aria-hidden weight="fill" className="mt-0.5 size-4 shrink-0 text-success" />
                      ) : (
                        <WarningCircle aria-hidden weight="fill" className="mt-0.5 size-4 shrink-0" />
                      )}
                      <span>
                        {d.lastTestOk
                          ? t('admin.backup.nas.lastTestOk', { date: when(d.lastTestAt) })
                          : t('admin.backup.nas.lastTestFailed', {
                              date: when(d.lastTestAt),
                              reason: t(reasonKey(d.lastTestError)),
                            })}
                      </span>
                    </p>
                  ) : null}
                </div>
              </div>
              <div className="flex shrink-0 gap-2">
                <Button
                  variant="outline"
                  className="h-11 flex-1 sm:flex-none"
                  aria-label={t('admin.backup.nas.editLabel', { name: d.name })}
                  onClick={() => setEditing(d)}
                >
                  <PencilSimple aria-hidden className="size-5" />
                  {t('admin.backup.nas.edit')}
                </Button>
                <Button
                  variant="outline"
                  className="h-11 flex-1 sm:flex-none"
                  aria-label={t('admin.backup.nas.deleteLabel', { name: d.name })}
                  onClick={() => setDeleting(d)}
                >
                  <Trash aria-hidden className="size-5" />
                  {t('admin.backup.nas.delete')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="border-t px-5 py-4">
        <Button
          variant="outline"
          className="h-auto min-h-11 w-full whitespace-normal sm:w-auto"
          onClick={() => setEditing('new')}
        >
          <Plus aria-hidden className="size-5" />
          {t('admin.backup.nas.add')}
        </Button>
      </div>
      {editing !== null ? (
        <DestinationDialog
          key={editing === 'new' ? 'new' : editing.id}
          destination={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
      <DeleteDestinationDialog destination={deleting} onClose={() => setDeleting(null)} />
    </Card>
  );
}
