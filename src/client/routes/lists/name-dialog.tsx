import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LIST_NAME_MAX, listRenameInput } from '@shared/lists';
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
import { useReturnFocus } from './use-return-focus';

/** The name of a list: to create one, or to rename it. Mounted only while open. */
export function NameDialog({
  title,
  text,
  action,
  initial = '',
  pending,
  extra,
  onSubmit,
  onClose,
  onCloseAutoFocus,
}: {
  title: string;
  text: string;
  action: string;
  initial?: string;
  pending: boolean;
  /** Under the field; gets the name as typed. */
  extra?: (name: string) => ReactNode;
  onSubmit: (name: string) => void;
  onClose: () => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const returnFocus = useReturnFocus();
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string>();

  const submit = (event: React.SubmitEvent) => {
    event.preventDefault();
    const parsed = listRenameInput.safeParse({ name });
    if (!parsed.success) {
      setError(issuesToFields(parsed.error.issues).name);
      document.getElementById(uid)?.focus();
      return;
    }
    onSubmit(parsed.data.name);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-md"
        onCloseAutoFocus={onCloseAutoFocus ?? returnFocus}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{text}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="space-y-2">
          <FormField id={uid} label={t('lists.name')} error={error ? t(error) : null} required>
            {({ id, describedBy, invalid, required }) => (
              <Input
                id={id}
                className="h-11 text-base"
                maxLength={LIST_NAME_MAX}
                autoComplete="off"
                placeholder={t('lists.namePlaceholder')}
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setError(undefined);
                }}
                aria-required={required}
                aria-invalid={invalid}
                aria-describedby={describedBy}
              />
            )}
          </FormField>
          {extra?.(name.trim())}
          <DialogFooter className="gap-2 pt-3">
            <Button type="button" variant="ghost" className="h-11" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" className="h-11" disabled={pending}>
              {action}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
