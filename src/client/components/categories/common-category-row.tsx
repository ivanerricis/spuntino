import {
  Archive,
  ArrowDown,
  ArrowsLeftRight,
  ArrowUp,
  DotsThreeVertical,
  PencilSimple,
  Trash,
  TrayArrowUp,
} from '@phosphor-icons/react';
import { useTranslation } from 'react-i18next';
import type { CategoryDto } from '@shared/categories';
import { CategoryIcon } from '@/components/places/category-icon';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

/** One shared category in the admin list: name and count, the two reorder arrows and the menu of actions. */
export function CommonCategoryRow({
  category: c,
  nameOf,
  subCount,
  isFirst,
  isLast,
  busy,
  onMove,
  onEdit,
  onMovePlaces,
  onArchive,
  onDelete,
}: {
  category: CategoryDto;
  nameOf: (c: CategoryDto | undefined) => string;
  /** Subcategories, shown for a main category. */
  subCount: number;
  isFirst: boolean;
  isLast: boolean;
  /** A reorder is being saved: the arrows wait. */
  busy: boolean;
  onMove: (delta: -1 | 1, button: HTMLElement) => void;
  onEdit: () => void;
  onMovePlaces: () => void;
  onArchive: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  return (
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
            : t('categories.subCount', { count: subCount })}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        <IconBtn
          label={t('categories.moveUp', { name: nameOf(c) })}
          disabled={isFirst || busy}
          onClick={(button) => onMove(-1, button)}
        >
          <ArrowUp aria-hidden weight="bold" className="size-5" />
        </IconBtn>
        <IconBtn
          label={t('categories.moveDown', { name: nameOf(c) })}
          disabled={isLast || busy}
          onClick={(button) => onMove(1, button)}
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
            <DropdownMenuItem className="min-h-11" onSelect={() => onEdit()}>
              <PencilSimple aria-hidden weight="bold" className="size-5" />
              {t('categories.edit')}
            </DropdownMenuItem>
            {c.parentId && c.placeCount > 0 ? (
              <DropdownMenuItem className="min-h-11" onSelect={() => onMovePlaces()}>
                <ArrowsLeftRight aria-hidden weight="bold" className="size-5" />
                {t('categories.movePlaces')}
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem className="min-h-11" onSelect={() => onArchive()}>
              {c.archived ? (
                <TrayArrowUp aria-hidden weight="bold" className="size-5" />
              ) : (
                <Archive aria-hidden weight="bold" className="size-5" />
              )}
              {t(c.archived ? 'categories.unarchive' : 'categories.archive')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="min-h-11" variant="destructive" onSelect={() => onDelete()}>
              <Trash aria-hidden weight="bold" className="size-5" />
              {t('categories.delete')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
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
