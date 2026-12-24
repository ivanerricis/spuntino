import { useMutation } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  createCommonCategoryRequest,
  type CategoryDto,
  type CategoryIcon as CategoryIconName,
} from '@shared/categories';
import { FormField } from '@/components/form-field';
import { issuesToFields } from '@/components/form-issues';
import { IconPicker } from '@/components/places/category-select';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { ApiRequestError } from '@/lib/api';
import { errorText } from '@/lib/auth';
import { categoriesApi, useCategoryName } from '@/lib/categories';

export function CommonCategoryDialog({
  category,
  parentId,
  parentName,
  onClose,
  onSaved,
}: {
  category?: CategoryDto | undefined;
  parentId: string | null;
  parentName: string | null;
  onClose: () => void;
  onSaved: () => Promise<unknown>;
}) {
  const { t, i18n } = useTranslation();
  const uid = useId();
  const nameOf = useCategoryName();
  // Built-in names come from the translations: each field takes its own language, whatever the UI one.
  const [initial] = useState(() => ({
    name: category?.nameKey ? i18n.getFixedT('it')(category.nameKey) : (category?.name ?? ''),
    nameEn: category?.nameKey ? i18n.getFixedT('en')(category.nameKey) : (category?.nameEn ?? ''),
  }));
  const [name, setName] = useState(initial.name);
  const [nameEn, setNameEn] = useState(initial.nameEn);
  const [icon, setIcon] = useState<CategoryIconName>((category?.icon as CategoryIconName) ?? 'ForkKnife');
  const [fields, setFields] = useState<Record<string, string>>({});
  // Sending a name drops a built-in translation, so names go only when changed, and then both
  // (the English one alone would stay hidden behind the translation).
  const renamed = name.trim() !== initial.name.trim() || nameEn.trim() !== initial.nameEn.trim();
  const mutation = useMutation({
    mutationFn: () =>
      category
        ? categoriesApi.adminUpdate(category.id, renamed ? { name, nameEn, icon } : { icon })
        : categoriesApi.adminCreate({ parentId, name, nameEn, icon }),
    onSuccess: async (saved) => {
      await onSaved();
      toast.success(t('categories.saved', { name: nameOf(saved) }));
      onClose();
    },
    onError: (err) => {
      if (err instanceof ApiRequestError && Object.keys(err.fields).length) setFields(err.fields);
      else toast.error(errorText(t, err));
    },
  });
  const submit = (event: React.SubmitEvent) => {
    event.preventDefault();
    const parsed = createCommonCategoryRequest.safeParse({ parentId, name, nameEn, icon });
    if (!parsed.success) {
      setFields(issuesToFields(parsed.error.issues));
      return;
    }
    setFields({});
    mutation.mutate();
  };
  const err = (k: string) => (fields[k] ? t(fields[k]) : null);
  const title = category
    ? t('categories.editNamed', { name: nameOf(category) })
    : parentId
      ? t('categories.newSub', { name: parentName ?? '' })
      : t('categories.newMacro');
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{t('categories.commonHint')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="space-y-1">
          <FormField id={`${uid}-name`} label={t('categories.nameIt')} error={err('name')} required>
            {({ id, describedBy, invalid, required }) => (
              <Input
                id={id}
                lang="it"
                className="h-11 text-base"
                maxLength={60}
                autoComplete="off"
                value={name}
                onChange={(e) => setName(e.target.value)}
                aria-required={required}
                aria-invalid={invalid}
                aria-describedby={describedBy}
              />
            )}
          </FormField>
          <FormField
            id={`${uid}-en`}
            label={t('categories.nameEn')}
            hint={t('categories.nameEnHint')}
            error={err('nameEn')}
          >
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                lang="en"
                className="h-11 text-base"
                maxLength={60}
                autoComplete="off"
                value={nameEn}
                onChange={(e) => setNameEn(e.target.value)}
                aria-invalid={invalid}
                aria-describedby={describedBy}
              />
            )}
          </FormField>
          <IconPicker value={icon} onChange={setIcon} />
          <DialogFooter className="gap-2 pt-3">
            <Button type="button" variant="ghost" className="h-11" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" className="h-11" disabled={mutation.isPending}>
              {t('common.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
