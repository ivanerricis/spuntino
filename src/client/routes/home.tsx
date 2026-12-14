import { Bell } from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { VersionInfo } from '@shared/api-types';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { apiFetch } from '@/lib/api';

export function HomePage() {
  const { t } = useTranslation();
  const version = useQuery({ queryKey: ['version'], queryFn: () => apiFetch<VersionInfo>('/api/version') });

  return (
    <div className="mx-auto max-w-xl">
      <Card>
        <CardHeader>
          <img src="/brand/spuntino-symbol.svg" alt="" width={64} height={64} className="mb-2 size-16" />
          <h1 data-slot="card-title" className="font-heading text-3xl leading-tight font-semibold">
            {t('home.title')}
          </h1>
          <CardDescription>{t('app.tagline')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p>{t('home.intro')}</p>
          {/* Fixed-height row: loading, success and error states all take the same space. */}
          <p className="flex h-6 items-center text-sm text-muted-foreground" data-testid="version">
            {version.isPending ? (
              <Skeleton className="h-4 w-28" />
            ) : version.isError ? (
              t('home.versionError')
            ) : (
              t('home.version', { version: version.data.version })
            )}
          </p>
          <Button onClick={() => toast.success(t('home.toastDemoMessage'))}>
            <Bell aria-hidden weight="duotone" className="size-5" />
            {t('home.toastDemo')}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
