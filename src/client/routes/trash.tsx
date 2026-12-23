import { ArrowCounterClockwise, ArrowLeft, Trash } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { TRASH_DAYS } from '@shared/places';
import { LoadError } from '@/components/load-error';
import { EmptyState } from '@/components/empty-state';
import { SwipeRow } from '@/components/swipe-row';
import { TrashArt } from '@/components/illustrations';
import { PageHeader } from '@/components/page-header';
import { CategoryIcon } from '@/components/places/category-icon';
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
import { RowsSkeleton } from '@/components/loading-skeletons';
import { errorText } from '@/lib/auth';
import { useCategoryTree } from '@/lib/categories';
import { invalidatePlaces, PLACES_KEY, placesApi } from '@/lib/places';

type Confirm = { kind: 'one'; id: string; name: string } | { kind: 'all' } | null;

/** Places deleted in the last 30 days: restore them, or delete them for good (photos included). */
export function TrashPage() {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const trash = useQuery({ queryKey: [...PLACES_KEY, 'trash'], queryFn: placesApi.trash });
  const { tree, nameOf } = useCategoryTree();
  const [confirm, setConfirm] = useState<Confirm>(null);
  const dateFmt = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' });

  const action = useMutation({
    mutationFn: async (a: { kind: 'restore' | 'forever'; id: string } | { kind: 'empty' }) => {
      if (a.kind === 'restore') return placesApi.restore(a.id);
      if (a.kind === 'forever') return placesApi.removeForever(a.id);
      return placesApi.emptyTrash();
    },
    onSuccess: async (_, a) => {
      await invalidatePlaces(qc);
      toast.success(
        a.kind === 'restore'
          ? t('trash.restoredShort')
          : a.kind === 'forever'
            ? t('trash.deleted')
            : t('trash.emptied'),
      );
    },
    onError: (err) => toast.error(errorText(t, err)),
  });

  const items = trash.data?.items ?? [];

  return (
    <>
      <Link to="/" className="mb-2 inline-flex min-h-11 items-center gap-2 text-muted-foreground hover:text-foreground">
        <ArrowLeft aria-hidden weight="bold" className="size-5" />
        {t('pages.places.title')}
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageHeader title={t('trash.title')}>{t('trash.description', { count: TRASH_DAYS })}</PageHeader>
        {items.length ? (
          <Button
            variant="outline"
            className="h-11 text-destructive hover:text-destructive"
            onClick={() => setConfirm({ kind: 'all' })}
          >
            <Trash aria-hidden weight="bold" className="size-5" />
            {t('trash.empty')}
          </Button>
        ) : null}
      </div>

      {trash.isPending ? (
        <RowsSkeleton rows={2} />
      ) : trash.isLoadingError ? (
        <LoadError onRetry={() => void trash.refetch()}>{errorText(t, trash.error)}</LoadError>
      ) : items.length === 0 ? (
        <EmptyState art={TrashArt} title={t('trash.emptyTitle')}>
          {t('trash.emptyText')}
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {items.map((p) => {
            const cat = tree.byId.get(p.categoryId);
            return (
              // On touch screens, swiping right restores (same as the button); deleting for good stays a button
              // with a confirmation, never a gesture.
              <SwipeRow
                key={p.id}
                className="flex flex-wrap items-center gap-3 rounded-2xl border bg-card p-3"
                right={{
                  label: t('trash.restore'),
                  icon: ArrowCounterClockwise,
                  tone: 'primary',
                  run: () => action.mutate({ kind: 'restore', id: p.id }),
                }}
              >
                <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-accent text-primary">
                  <CategoryIcon name={cat?.icon} className="size-6" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">
                    <Link to={`/luoghi/${p.id}`} className="hover:underline">
                      {p.name}
                    </Link>
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {[nameOf(cat), t('trash.purgeOn', { date: dateFmt.format(new Date(p.purgeAt)) })]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <Button
                    variant="outline"
                    className="h-11 max-sm:w-11 max-sm:px-0"
                    onClick={() => action.mutate({ kind: 'restore', id: p.id })}
                    disabled={action.isPending}
                  >
                    <ArrowCounterClockwise aria-hidden weight="bold" className="size-5" />
                    {/* On phones the button is icon-only so the name has room; the word stays for screen readers. */}
                    <span className="max-sm:sr-only">{t('trash.restore')}</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-11 text-destructive hover:text-destructive"
                    aria-label={t('trash.deleteForever', { name: p.name })}
                    onClick={() => setConfirm({ kind: 'one', id: p.id, name: p.name })}
                  >
                    <Trash aria-hidden weight="bold" className="size-5" />
                  </Button>
                </div>
              </SwipeRow>
            );
          })}
        </ul>
      )}

      <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm?.kind === 'all' ? t('trash.confirmEmptyTitle') : t('trash.confirmOneTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm?.kind === 'all'
                ? t('trash.confirmEmptyText', { count: items.length })
                : t('trash.confirmOneText', { name: confirm?.kind === 'one' ? confirm.name : '' })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11">{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              className="h-11"
              onClick={() => {
                if (confirm?.kind === 'one') action.mutate({ kind: 'forever', id: confirm.id });
                else if (confirm?.kind === 'all') action.mutate({ kind: 'empty' });
              }}
            >
              {t('trash.confirmDelete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
