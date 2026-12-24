import { Plus } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { CategoryDto } from '@shared/categories';
import { TextBackLink } from '@/components/back-link';
import { CommonCategoryDialog } from '@/components/categories/common-category-dialog';
import { CommonCategoryRow } from '@/components/categories/common-category-row';
import { MovePlacesDialog } from '@/components/categories/move-places-dialog';
import { LoadError } from '@/components/load-error';
import { RowsSkeleton } from '@/components/loading-skeletons';
import { PageHeader } from '@/components/page-header';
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
import { Skeleton } from '@/components/ui/skeleton';
import { errorText, useMe } from '@/lib/auth';
import { ADMIN_CATEGORIES_KEY, buildTree, categoriesApi, useCategoryName } from '@/lib/categories';
import { invalidatePlaces } from '@/lib/places';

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
    <CommonCategoryRow
      category={c}
      nameOf={nameOf}
      subCount={tree.childrenOf(c.id).length}
      isFirst={index === 0}
      isLast={index === siblings.length - 1}
      busy={reorder.isPending}
      onMove={(delta, button) => move(siblings, index, delta, button)}
      onEdit={() => setEditing({ category: c, parentId: c.parentId })}
      onMovePlaces={() => setMoving(c)}
      onArchive={() => mutate.mutate({ kind: 'archive', c, archived: !c.archived })}
      onDelete={() => setDeleting(c)}
    />
  );

  return (
    <>
      <TextBackLink to="/impostazioni" className="mb-2">
        {t('pages.settings.title')}
      </TextBackLink>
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
