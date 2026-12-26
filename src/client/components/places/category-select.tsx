import { Plus } from '@phosphor-icons/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  CATEGORY_ICONS,
  createPersonalCategoryRequest,
  type CategoryDto,
  type CategoryIcon as CategoryIconName,
} from '@shared/categories';
import { FormField } from '@/components/form-field';
import { issuesToFields } from '@/components/form-issues';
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
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ApiRequestError } from '@/lib/api';
import { errorText } from '@/lib/auth';
import { categoriesApi, useCategoryTree } from '@/lib/categories';
import { invalidatePlaces } from '@/lib/places';
import { cn } from '@/lib/utils';
import { CategoryIcon } from './category-icon';

/**
 * Subcategory picker grouped by macro-category. Archived ones are hidden, except the current value
 * (an existing place may keep an archived category). "New category" creates a personal one inline.
 */
export function CategorySelect({
  id,
  value,
  onChange,
  invalid,
  describedBy,
  required,
}: {
  id: string;
  value: string;
  onChange: (id: string) => void;
  invalid?: true | undefined;
  describedBy?: string | undefined;
  required?: true | undefined;
}) {
  const { t } = useTranslation();
  const { isPending } = useCategoryTree();
  const [createOpen, setCreateOpen] = useState(false);

  return (
    <div className="flex gap-2">
      <Select value={value || undefined} onValueChange={onChange} disabled={isPending}>
        <SelectTrigger
          id={id}
          aria-required={required}
          className="h-11 w-full min-w-0 flex-1 text-base *:data-[slot=select-value]:truncate"
          aria-invalid={invalid}
          aria-describedby={describedBy}
        >
          <SelectValue placeholder={t('places.form.categoryPlaceholder')} />
        </SelectTrigger>
        <SelectContent>
          <CategoryOptions value={value} />
        </SelectContent>
      </Select>
      <Button
        type="button"
        variant="outline"
        size="icon"
        className="size-11 shrink-0"
        aria-label={t('categories.newPersonal')}
        onClick={() => setCreateOpen(true)}
      >
        <Plus aria-hidden weight="bold" className="size-5" />
      </Button>
      {createOpen ? (
        <PersonalCategoryDialog
          open={createOpen}
          onOpenChange={setCreateOpen}
          onCreated={(created) => onChange(created.id)}
        />
      ) : null}
    </div>
  );
}

/** The subcategories by macro-category, for a Select. Archived ones are hidden, except `value`. */
export function CategoryOptions({ value }: { value: string }) {
  const { t } = useTranslation();
  const { tree, nameOf } = useCategoryTree();
  return tree.macros
    .filter((m) => !m.archived)
    .map((macro) => {
      const subs = tree.childrenOf(macro.id).filter((c) => !c.archived || c.id === value);
      if (subs.length === 0) return null;
      return (
        <SelectGroup key={macro.id}>
          <SelectLabel>{nameOf(macro)}</SelectLabel>
          {subs.map((sub) => (
            <SelectItem key={sub.id} value={sub.id}>
              <CategoryIcon name={sub.icon} className="size-4" />
              {nameOf(sub)}
              {sub.kind === 'personal' ? (
                <span className="text-xs text-muted-foreground">· {t('categories.personalShort')}</span>
              ) : null}
            </SelectItem>
          ))}
        </SelectGroup>
      );
    });
}

/** Create (or edit, with `category`) a personal subcategory: macro, name, icon. */
export function PersonalCategoryDialog({
  open,
  onOpenChange,
  onCreated,
  category,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (category: CategoryDto) => void;
  category?: CategoryDto | undefined;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const qc = useQueryClient();
  const { tree, nameOf } = useCategoryTree();
  const macros = tree.macros.filter((m) => m.kind === 'common' && !m.archived);
  const [parentId, setParentId] = useState(category?.parentId ?? macros[0]?.id ?? '');
  const [name, setName] = useState(category?.name ?? '');
  const [icon, setIcon] = useState<CategoryIconName>((category?.icon as CategoryIconName) ?? 'ForkKnife');
  const [fields, setFields] = useState<Record<string, string>>({});

  const mutation = useMutation({
    mutationFn: () =>
      category
        ? categoriesApi.updatePersonal(category.id, { name, icon })
        : categoriesApi.createPersonal({ parentId, name, icon }),
    onSuccess: async (saved) => {
      await invalidatePlaces(qc);
      toast.success(t(category ? 'categories.saved' : 'categories.created', { name: saved.name }));
      onCreated?.(saved);
      onOpenChange(false);
    },
    onError: (err) => {
      if (err instanceof ApiRequestError && Object.keys(err.fields).length) setFields(err.fields);
      else toast.error(errorText(t, err));
    },
  });

  const submit = (event: React.SubmitEvent) => {
    event.preventDefault();
    event.stopPropagation(); // the dialog may sit inside the place form
    const parsed = createPersonalCategoryRequest.safeParse({ parentId, name, icon });
    if (!parsed.success) {
      const next = issuesToFields(parsed.error.issues);
      setFields(next);
      document.getElementById(next.name ? `${uid}-name` : `${uid}-parent`)?.focus();
      return;
    }
    setFields({});
    mutation.mutate();
  };

  const err = (key: string) => (fields[key] ? t(fields[key]) : null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t(category ? 'categories.editPersonal' : 'categories.newPersonal')}</DialogTitle>
          <DialogDescription>{t('categories.personalHint')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="space-y-1">
          {category ? null : (
            <FormField id={`${uid}-parent`} label={t('categories.parent')} error={err('parentId')} required>
              {({ id, describedBy, invalid, required }) => (
                <Select value={parentId} onValueChange={setParentId}>
                  <SelectTrigger
                    id={id}
                    className="h-11 w-full text-base"
                    aria-required={required}
                    aria-invalid={invalid}
                    aria-describedby={describedBy}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {macros.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        <CategoryIcon name={m.icon} className="size-4" />
                        {nameOf(m)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </FormField>
          )}
          <FormField id={`${uid}-name`} label={t('categories.name')} error={err('name')} required>
            {({ id, describedBy, invalid, required }) => (
              <Input
                id={id}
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
          <IconPicker value={icon} onChange={setIcon} />
          <DialogFooter className="gap-2 pt-3">
            <Button type="button" variant="ghost" className="h-11" onClick={() => onOpenChange(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" className="h-11" disabled={mutation.isPending}>
              {t(category ? 'common.save' : 'categories.create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Icon choice as a native radio group (arrow keys move between icons). */
export function IconPicker({ value, onChange }: { value: CategoryIconName; onChange: (v: CategoryIconName) => void }) {
  const { t } = useTranslation();
  const uid = useId();
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-base font-medium">{t('categories.icon')}</legend>
      <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-8">
        {CATEGORY_ICONS.map((name) => (
          <label
            key={name}
            className={cn(
              'grid aspect-square cursor-pointer place-items-center rounded-xl border-2 transition-colors has-focus-visible:ring-3 has-focus-visible:ring-ring/60',
              value === name ? 'border-primary bg-accent text-primary' : 'border-transparent hover:bg-accent/60',
            )}
          >
            <input
              type="radio"
              name={`${uid}-icon`}
              value={name}
              checked={value === name}
              onChange={() => onChange(name)}
              className="sr-only"
              aria-label={t(`categories.icons.${name}`, { defaultValue: name })}
            />
            <CategoryIcon name={name} weight={value === name ? 'fill' : 'duotone'} className="size-6" />
          </label>
        ))}
      </div>
    </fieldset>
  );
}
