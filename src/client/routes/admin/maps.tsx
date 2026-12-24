import { ArrowCounterClockwise } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { MAP_DEFAULTS, mapSettingsRequest, type MapSettingsDto } from '@shared/admin';
import { ReauthDialog } from '@/components/auth/reauth-dialog';
import { FormField } from '@/components/form-field';
import { issuesToFields } from '@/components/form-issues';
import { LoadingBlock } from '@/components/loading-skeletons';
import { OptionRow } from '@/components/option-row';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { adminApi, adminKeys } from '@/lib/admin';
import { ApiRequestError } from '@/lib/api';
import { errorText } from '@/lib/auth';
import { ReauthCancelled, useReauth } from '@/lib/use-reauth';
import { OvertureCard } from './overture-card';
import { AdminOnly, BackLink } from './shared';

export function AdminMapsPage() {
  const { t } = useTranslation();
  return (
    <>
      <BackLink to="/impostazioni">{t('admin.backSettings')}</BackLink>
      <PageHeader title={t('admin.maps.title')}>{t('admin.maps.intro')}</PageHeader>
      <AdminOnly>
        <MapsLoader />
        <OvertureCard />
      </AdminOnly>
    </>
  );
}

function MapsLoader() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: adminKeys.maps, queryFn: adminApi.maps });
  if (q.isPending) {
    return (
      <LoadingBlock>
        <Skeleton className="h-96 rounded-2xl" />
      </LoadingBlock>
    );
  }
  if (q.isLoadingError) return <p>{errorText(t, q.error)}</p>;
  return <MapsForm initial={q.data} />;
}

function MapsForm({ initial }: { initial: MapSettingsDto }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { run, dialogProps } = useReauth();
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = <K extends keyof MapSettingsDto>(k: K, v: MapSettingsDto[K]) => setForm((f) => ({ ...f, [k]: v }));
  const save = useMutation({
    mutationFn: (body: MapSettingsDto) => run(() => adminApi.saveMaps(body)),
    onSuccess: async (saved) => {
      qc.setQueryData(adminKeys.maps, saved);
      setForm(saved);
      // The map and the address search read the public config.
      await qc.invalidateQueries({ queryKey: ['map-config'] });
      toast.success(t('admin.maps.saved'));
    },
    onError: (err) => {
      if (err instanceof ReauthCancelled) return;
      if (err instanceof ApiRequestError && Object.keys(err.fields).length) setErrors(err.fields);
      else toast.error(errorText(t, err));
    },
  });
  const err = (k: keyof MapSettingsDto) => (errors[k] ? t(errors[k]) : null);
  const text = (k: 'tileUrl' | 'attribution' | 'geocoderUrl' | 'suggestUrl', hint: string) => (
    <FormField id={`maps-${k}`} label={t(`admin.maps.${k}`)} hint={hint} error={err(k)} required={k !== 'suggestUrl'}>
      {(ids) => (
        <Input
          id={ids.id}
          aria-describedby={ids.describedBy}
          aria-invalid={ids.invalid}
          aria-required={ids.required}
          value={form[k]}
          onChange={(e) => set(k, e.target.value)}
          className="h-11 font-mono text-sm"
          autoComplete="off"
          spellCheck={false}
          inputMode={k === 'attribution' ? 'text' : 'url'}
        />
      )}
    </FormField>
  );

  return (
    <Card className="px-5 py-5">
      <form
        noValidate
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          const parsed = mapSettingsRequest.safeParse(form);
          if (!parsed.success) {
            setErrors(issuesToFields(parsed.error.issues));
            return;
          }
          setErrors({});
          save.mutate(parsed.data);
        }}
      >
        {text('tileUrl', t('admin.maps.tileUrlHint'))}
        {text('attribution', t('admin.maps.attributionHint'))}
        {text('geocoderUrl', t('admin.maps.geocoderUrlHint'))}
        {text('suggestUrl', t('admin.maps.suggestUrlHint'))}
        <OptionRow
          label={t('admin.maps.geocoding')}
          hint={t('admin.maps.geocodingHint')}
          checked={form.geocodingEnabled}
          onChange={(v) => set('geocodingEnabled', v)}
          className="pb-4"
        />
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            className="h-11"
            onClick={() => {
              setForm((f) => ({ ...f, ...MAP_DEFAULTS }));
              setErrors({});
            }}
          >
            <ArrowCounterClockwise aria-hidden className="size-5" />
            {t('admin.maps.reset')}
          </Button>
          <Button type="submit" className="h-11" disabled={save.isPending}>
            {t('common.save')}
          </Button>
        </div>
      </form>
      <ReauthDialog {...dialogProps} />
    </Card>
  );
}
