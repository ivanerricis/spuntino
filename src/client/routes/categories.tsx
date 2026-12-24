import { Archive, PencilSimple, Plus, Trash, TrayArrowUp } from '@phosphor-icons/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { CategoryDto } from '@shared/categories';
import { TextBackLink } from '@/components/back-link';
import { LoadError } from '@/components/load-error';
import { EmptyState } from '@/components/empty-state';
import { CategoriesArt } from '@/components/illustrations';
import { PageHeader } from '@/components/page-header';
import { CategoryIcon } from '@/components/places/category-icon';
import { PersonalCategoryDialog } from '@/components/places/category-select';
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
import { RowsSkeleton } from '@/components/loading-skeletons';
import { errorText } from '@/lib/auth';
import { categoriesApi, useCategoryTree } from '@/lib/categories';
import { invalidatePlaces } from '@/lib/places';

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
      <TextBackLink to="/impostazioni" className="mb-2">
        {t('pages.settings.title')}
      </TextBackLink>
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
