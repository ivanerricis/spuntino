import { useMutation } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { CategoryDto } from '@shared/categories';
import { CategoryIcon } from '@/components/places/category-icon';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { errorText } from '@/lib/auth';
import { categoriesApi } from '@/lib/categories';

export function MovePlacesDialog({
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
