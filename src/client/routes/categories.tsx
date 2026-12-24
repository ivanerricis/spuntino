import {
  Archive,
  ArrowDown,
  ArrowLeft,
  ArrowsLeftRight,
  ArrowUp,
  DotsThreeVertical,
  PencilSimple,
  Plus,
  Trash,
  TrayArrowUp,
} from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from 'sonner';
import {
  createCommonCategoryRequest,
  type CategoryDto,
  type CategoryIcon as CategoryIconName,
} from '@shared/categories';
import { FormField } from '@/components/form-field';
import { issuesToFields } from '@/components/form-issues';
import { LoadError } from '@/components/load-error';
import { EmptyState } from '@/components/empty-state';
import { CategoriesArt } from '@/components/illustrations';
import { PageHeader } from '@/components/page-header';
import { CategoryIcon } from '@/components/places/category-icon';
import { IconPicker, PersonalCategoryDialog } from '@/components/places/category-select';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { RowsSkeleton } from '@/components/loading-skeletons';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiRequestError } from '@/lib/api';
import { errorText, useMe } from '@/lib/auth';
import { ADMIN_CATEGORIES_KEY, buildTree, categoriesApi, useCategoryName, useCategoryTree } from '@/lib/categories';
import { invalidatePlaces } from '@/lib/places';

function BackToSettings() {
  const { t } = useTranslation();
  return (
    <Link
      to="/impostazioni"
      className="mb-2 inline-flex min-h-11 items-center gap-2 text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft aria-hidden weight="bold" className="size-5" />
      {t('pages.settings.title')}
    </Link>
  );
}

/** Personal subcategories: create, rename, change icon, archive, delete when unused. */
export function MyCategoriesPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { tree, nameOf, isPending, isLoadingError, error, refetch } = useCategoryTree();
  const [editing, setEditing] = useState<CategoryDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<CategoryDto | null>(null);

  const mutate = useMutation({
    mutationFn: (a: { kind: 'archive'; c: CategoryDto; archived: boolean } | { kind: 'delete'; c: CategoryDto }) =>
      a.kind === 'archive'
        ? categoriesApi.updatePersonal(a.c.id, { archived: a.archived }).then(() => undefined)
        : categoriesApi.removePersonal(a.c.id),
    onSuccess: async (_, a) => {
      await invalidatePlaces(qc);
      toast.success(
        a.kind === 'delete'
          ? t('categories.deleted')
          : a.archived
            ? t('categories.archivedToast')
            : t('categories.unarchivedToast'),
      );
    },
    onError: (err) => toast.error(errorText(t, err)),
  });

  const macros = tree.macros.filter((m) => m.kind === 'common');
  const personal = macros.flatMap((m) => tree.childrenOf(m.id).filter((c) => c.kind === 'personal'));

  return (
    <>
      <BackToSettings />
      <div className="flex items-start justify-between gap-3">
        <PageHeader title={t('categories.myTitle')}>{t('categories.myDescription')}</PageHeader>
        {personal.length > 0 ? (
          <Button className="shrink-0 max-sm:w-11 max-sm:px-0" onClick={() => setEditing('new')}>
            <Plus aria-hidden weight="bold" className="size-5" />
            <span className="max-sm:sr-only">{t('categories.newPersonal')}</span>
          </Button>
        ) : null}
      </div>

      {isPending ? (
        <RowsSkeleton rows={3} />
      ) : isLoadingError ? (
        <LoadError onRetry={() => void refetch()}>{errorText(t, error)}</LoadError>
      ) : personal.length === 0 ? (
        <EmptyState
          art={CategoriesArt}
          title={t('categories.noPersonalTitle')}
          action={
            <Button onClick={() => setEditing('new')}>
              <Plus aria-hidden weight="bold" className="size-5" />
              {t('categories.newPersonal')}
            </Button>
          }
        >
          {t('categories.noPersonal')}
        </EmptyState>
      ) : (
        <div className="space-y-4">
          {macros.map((macro) => {
            const mine = tree.childrenOf(macro.id).filter((c) => c.kind === 'personal');
            if (mine.length === 0) return null;
            return (
              <Card key={macro.id} className="gap-0 p-0">
                <h2 className="flex items-center gap-2 border-b px-5 py-3 font-semibold">
                  <CategoryIcon name={macro.icon} className="size-5 text-primary" />
                  {nameOf(macro)}
                </h2>
                <ul className="divide-y">
                  {mine.map((c) => (
                    <li key={c.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                      <CategoryIcon name={c.icon} className="size-6 text-primary" />
                      <div className="min-w-0 flex-1">
                        <p className="font-medium">
                          {nameOf(c)}
                          {c.archived ? (
                            <span className="ml-2 rounded-full bg-secondary px-2 text-xs">
                              {t('categories.archived')}
                            </span>
                          ) : null}
                        </p>
                        <p className="text-sm text-muted-foreground">
                          {t('categories.placeCount', { count: c.placeCount })}
                        </p>
                      </div>
                      <div className="flex gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-11"
                          aria-label={t('categories.editNamed', { name: nameOf(c) })}
                          onClick={() => setEditing(c)}
                        >
                          <PencilSimple aria-hidden weight="bold" className="size-5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-11"
                          aria-label={t(c.archived ? 'categories.unarchiveNamed' : 'categories.archiveNamed', {
                            name: nameOf(c),
                          })}
                          onClick={() => mutate.mutate({ kind: 'archive', c, archived: !c.archived })}
                        >
                          {c.archived ? (
                            <TrayArrowUp aria-hidden weight="bold" className="size-5" />
                          ) : (
                            <Archive aria-hidden weight="bold" className="size-5" />
                          )}
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-11 text-destructive hover:text-destructive"
                          aria-label={t('categories.deleteNamed', { name: nameOf(c) })}
                          onClick={() => setDeleting(c)}
                        >
                          <Trash aria-hidden weight="bold" className="size-5" />
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
            );
          })}
        </div>
      )}

      {editing ? (
        <PersonalCategoryDialog
          open
          onOpenChange={(open) => !open && setEditing(null)}
          category={editing === 'new' ? undefined : editing}
        />
      ) : null}
      <DeleteDialog
        category={deleting}
        name={nameOf(deleting ?? undefined)}
        onClose={() => setDeleting(null)}
        onConfirm={(c) => mutate.mutate({ kind: 'delete', c })}
      />
    </>
  );
}

function DeleteDialog({
  category,
  name,
  onClose,
  onConfirm,
}: {
  category: CategoryDto | null;
  name: string;
  onClose: () => void;
  onConfirm: (c: CategoryDto) => void;
}) {
  const { t } = useTranslation();
  const inUse = (category?.placeCount ?? 0) > 0;
  return (
    <AlertDialog open={category !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('categories.deleteTitle', { name })}</AlertDialogTitle>
          <AlertDialogDescription>
            {inUse ? t('categories.deleteInUse', { count: category?.placeCount ?? 0 }) : t('categories.deleteText')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="h-11">{inUse ? t('common.close') : t('common.cancel')}</AlertDialogCancel>
          {inUse ? null : (
            <AlertDialogAction variant="destructive" className="h-11" onClick={() => category && onConfirm(category)}>
              {t('categories.delete')}
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Admin: common macro-categories and subcategories (names in Italian and, optionally, English). */
export function CommonCategoriesPage() {
  const { t } = useTranslation();
  const me = useMe();
  const qc = useQueryClient();
  const nameOf = useCategoryName();
  const list = useQuery({
    queryKey: ADMIN_CATEGORIES_KEY,
    queryFn: categoriesApi.adminList,
    enabled: me.data?.role === 'admin',
  });
  const tree = buildTree(list.data?.categories ?? [], nameOf);
  const [editing, setEditing] = useState<{ category?: CategoryDto; parentId: string | null } | null>(null);
  const [deleting, setDeleting] = useState<CategoryDto | null>(null);
  const [moving, setMoving] = useState<CategoryDto | null>(null);

  // Moved places change category: the lists and details of places are stale too (this covers the categories).
  const refresh = () => invalidatePlaces(qc);
  const mutate = useMutation({
    mutationFn: async (
      a: { kind: 'archive'; c: CategoryDto; archived: boolean } | { kind: 'delete'; c: CategoryDto },
    ) => {
      if (a.kind === 'archive') return categoriesApi.adminUpdate(a.c.id, { archived: a.archived });
      return categoriesApi.adminRemove(a.c.id);
    },
    onSuccess: async (_, a) => {
      await refresh();
      if (a.kind === 'delete') toast.success(t('categories.deleted'));
      if (a.kind === 'archive')
        toast.success(a.archived ? t('categories.archivedToast') : t('categories.unarchivedToast'));
    },
    onError: (err) => toast.error(errorText(t, err)),
  });

  // One reorder at a time: each move is computed on the list on screen, so a second tap before the new order
  // arrives would undo the first. The ref closes the gap before the pending state is rendered.
  const reordering = useRef(false);
  const arrow = useRef<HTMLElement | null>(null);
  const reorder = useMutation({
    mutationFn: (a: { parentId: string | null; ids: string[] }) => categoriesApi.adminReorder(a.parentId, a.ids),
    onSuccess: refresh,
    onError: async (err) => {
      toast.error(errorText(t, err));
      await refresh();
    },
    onSettled: () => {
      reordering.current = false;
    },
  });
  // Moving a row in the DOM can drop the focus of the arrow inside it.
  useLayoutEffect(() => {
    if (document.activeElement === document.body) arrow.current?.focus();
    if (!reorder.isPending) arrow.current = null;
  }, [list.data, reorder.isPending]);

  if (me.data?.role !== 'admin') {
    return <p>{t('categories.adminOnly')}</p>;
  }

  const move = (siblings: CategoryDto[], index: number, delta: -1 | 1, button: HTMLElement) => {
    if (reordering.current) return;
    reordering.current = true;
    arrow.current = button;
    const ids = siblings.map((s) => s.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + delta, 0, moved!);
    reorder.mutate({ parentId: siblings[0]!.parentId, ids });
  };

  const row = (c: CategoryDto, siblings: CategoryDto[], index: number) => (
    <div className="flex items-center gap-3">
      <CategoryIcon name={c.icon} className="size-6 shrink-0 text-primary" />
      <div className="min-w-0 flex-1">
        <p className="font-medium">
          {nameOf(c)}
          {c.archived ? (
            <span className="ml-2 rounded-full bg-secondary px-2 text-xs">{t('categories.archived')}</span>
          ) : null}
        </p>
        <p className="text-sm text-muted-foreground">
          {c.parentId
            ? t('categories.placeCountAll', { count: c.placeCount })
            : t('categories.subCount', { count: tree.childrenOf(c.id).length })}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        <IconBtn
          label={t('categories.moveUp', { name: nameOf(c) })}
          disabled={index === 0 || reorder.isPending}
          onClick={(button) => move(siblings, index, -1, button)}
        >
          <ArrowUp aria-hidden weight="bold" className="size-5" />
        </IconBtn>
        <IconBtn
          label={t('categories.moveDown', { name: nameOf(c) })}
          disabled={index === siblings.length - 1 || reorder.isPending}
          onClick={(button) => move(siblings, index, 1, button)}
        >
          <ArrowDown aria-hidden weight="bold" className="size-5" />
        </IconBtn>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-11"
              aria-label={t('categories.actionsNamed', { name: nameOf(c) })}
            >
              <DotsThreeVertical aria-hidden weight="bold" className="size-5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem className="min-h-11" onSelect={() => setEditing({ category: c, parentId: c.parentId })}>
              <PencilSimple aria-hidden weight="bold" className="size-5" />
              {t('categories.edit')}
            </DropdownMenuItem>
            {c.parentId && c.placeCount > 0 ? (
              <DropdownMenuItem className="min-h-11" onSelect={() => setMoving(c)}>
                <ArrowsLeftRight aria-hidden weight="bold" className="size-5" />
                {t('categories.movePlaces')}
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem
              className="min-h-11"
              onSelect={() => mutate.mutate({ kind: 'archive', c, archived: !c.archived })}
            >
              {c.archived ? (
                <TrayArrowUp aria-hidden weight="bold" className="size-5" />
              ) : (
                <Archive aria-hidden weight="bold" className="size-5" />
              )}
              {t(c.archived ? 'categories.unarchive' : 'categories.archive')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="min-h-11" variant="destructive" onSelect={() => setDeleting(c)}>
              <Trash aria-hidden weight="bold" className="size-5" />
              {t('categories.delete')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );

  return (
    <>
      <BackToSettings />
      <div className="flex items-start justify-between gap-3">
        <PageHeader title={t('categories.commonTitle')}>{t('categories.commonDescription')}</PageHeader>
        <Button className="shrink-0 max-sm:w-11 max-sm:px-0" onClick={() => setEditing({ parentId: null })}>
          <Plus aria-hidden weight="bold" className="size-5" />
          <span className="max-sm:sr-only">{t('categories.newMacro')}</span>
        </Button>
      </div>
      {list.isPending ? (
        <div className="space-y-4">
          <Skeleton className="h-6 w-40" />
          <RowsSkeleton rows={4} />
        </div>
      ) : list.isLoadingError ? (
        <LoadError onRetry={() => void list.refetch()}>{errorText(t, list.error)}</LoadError>
      ) : (
        <div className="space-y-4">
          {tree.macros.map((macro, mi) => {
            const subs = tree.childrenOf(macro.id);
            return (
              <Card key={macro.id} className="gap-0 p-0">
                <div className="border-b bg-accent/40 py-3 pr-3 pl-5">{row(macro, tree.macros, mi)}</div>
                <ul className="divide-y">
                  {subs.map((sub, si) => (
                    <li key={sub.id} className="py-3 pr-3 pl-6 sm:pl-8">
                      {row(sub, subs, si)}
                    </li>
                  ))}
                </ul>
                <div className="px-5 py-3">
                  <Button variant="outline" className="h-11" onClick={() => setEditing({ parentId: macro.id })}>
                    <Plus aria-hidden weight="bold" className="size-5" />
                    {t('categories.newSub', { name: nameOf(macro) })}
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {editing ? (
        <CommonCategoryDialog
          category={editing.category}
          parentId={editing.parentId}
          parentName={editing.parentId ? nameOf(tree.byId.get(editing.parentId)) : null}
          onClose={() => setEditing(null)}
          onSaved={refresh}
        />
      ) : null}
      {moving ? (
        <MovePlacesDialog
          source={moving}
          targets={tree.macros.flatMap((m) => tree.childrenOf(m.id)).filter((c) => c.id !== moving.id && !c.archived)}
          nameOf={nameOf}
          onClose={() => setMoving(null)}
          onDone={refresh}
        />
      ) : null}
      <AlertDialog open={deleting !== null} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('categories.deleteTitle', { name: nameOf(deleting ?? undefined) })}</AlertDialogTitle>
            <AlertDialogDescription>{t('categories.deleteCommonText')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11">{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              className="h-11"
              onClick={() => deleting && mutate.mutate({ kind: 'delete', c: deleting })}
            >
              {t('categories.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function IconBtn({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: (button: HTMLButtonElement) => void;
  disabled: boolean;
  children: React.ReactNode;
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      // aria-disabled, not disabled: a disabled button would lose the keyboard focus.
      className="size-11 aria-disabled:cursor-default aria-disabled:opacity-50"
      aria-label={label}
      aria-disabled={disabled}
      onClick={(e) => {
        if (!disabled) onClick(e.currentTarget);
      }}
    >
      {children}
    </Button>
  );
}

function CommonCategoryDialog({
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

function MovePlacesDialog({
  source,
  targets,
  nameOf,
  onClose,
  onDone,
}: {
  source: CategoryDto;
  targets: CategoryDto[];
  nameOf: (c: CategoryDto | undefined) => string;
  onClose: () => void;
  onDone: () => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const [target, setTarget] = useState('');
  const mutation = useMutation({
    mutationFn: () => categoriesApi.adminMovePlaces(source.id, target),
    onSuccess: async () => {
      await onDone();
      toast.success(t('categories.placesMoved', { count: source.placeCount }));
      onClose();
    },
    onError: (err) => toast.error(errorText(t, err)),
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('categories.movePlacesNamed', { name: nameOf(source) })}</DialogTitle>
          <DialogDescription>{t('categories.movePlacesText', { count: source.placeCount })}</DialogDescription>
        </DialogHeader>
        <label htmlFor={`${uid}-t`} className="text-base font-medium">
          {t('categories.moveTarget')}
        </label>
        <Select value={target || undefined} onValueChange={setTarget}>
          <SelectTrigger id={`${uid}-t`} className="h-11 w-full text-base">
            <SelectValue placeholder={t('places.form.categoryPlaceholder')} />
          </SelectTrigger>
          <SelectContent>
            {targets.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                <CategoryIcon name={c.icon} className="size-4" />
                {nameOf(c)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <DialogFooter className="gap-2">
          <Button variant="ghost" className="h-11" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button className="h-11" disabled={!target || mutation.isPending} onClick={() => mutation.mutate()}>
            {t('categories.moveConfirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
