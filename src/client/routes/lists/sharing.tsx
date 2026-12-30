import { Eye } from '@phosphor-icons/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { ListDetail } from '@shared/lists';
import { NeedsServer } from '@/components/offline';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { errorText } from '@/lib/auth';
import { invalidateLists, listDetailKey, listsApi } from '@/lib/lists';

/** What the others may see of my visits, explained next to the switch. */
export function OpinionsChoice({
  listName,
  checked,
  onChange,
}: {
  listName: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const { t } = useTranslation();
  const uid = useId();
  return (
    <div className="rounded-2xl border bg-card p-4">
      <div className="flex items-center gap-3">
        <Eye aria-hidden weight="duotone" className="size-6 shrink-0 text-primary max-[379px]:hidden" />
        <Label htmlFor={uid} className="block min-w-0 flex-1 text-base leading-snug font-semibold wrap-anywhere">
          {t('lists.sharing.label', { list: listName })}
        </Label>
        <NeedsServer>
          <Switch
            id={uid}
            aria-describedby={`${uid}-hint`}
            checked={checked}
            onCheckedChange={onChange}
            className="relative after:absolute after:-inset-2"
          />
        </NeedsServer>
      </div>
      {/* Under both, so that large text keeps the whole width. */}
      <p id={`${uid}-hint`} className="mt-1 text-sm text-muted-foreground">
        {t('lists.sharing.hint')}
      </p>
    </div>
  );
}

/** The switch of a list I am in: saved at once. */
export function SharingSwitch({ list }: { list: ListDetail }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (share: boolean) => listsApi.sharing(list.id, share),
    onSuccess: async (_, share) => {
      qc.setQueryData<ListDetail>(listDetailKey(list.id), (d) => d && { ...d, shareOpinions: share });
      toast.success(t(share ? 'lists.sharing.on' : 'lists.sharing.off', { list: list.name }));
      await invalidateLists(qc);
    },
    onError: (err) => toast.error(errorText(t, err)),
  });
  return (
    <OpinionsChoice
      listName={list.name}
      // Moved at once, back where it was if the server says no.
      checked={save.isPending ? save.variables : list.shareOpinions}
      onChange={(share) => save.mutate(share)}
    />
  );
}
