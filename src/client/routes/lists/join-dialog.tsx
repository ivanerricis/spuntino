import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { OpinionsChoice } from './sharing';
import { useReturnFocus } from './use-return-focus';

/** Accepting an invite: the choice about my opinions, off unless I turn it on. */
export function JoinDialog({
  listName,
  pending,
  onJoin,
  onClose,
}: {
  listName: string;
  pending: boolean;
  onJoin: (shareOpinions: boolean) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const returnFocus = useReturnFocus();
  const [share, setShare] = useState(false);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md" onCloseAutoFocus={returnFocus}>
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">{t('lists.invites.joinTitle', { list: listName })}</DialogTitle>
          <DialogDescription>{t('lists.invites.joinText')}</DialogDescription>
        </DialogHeader>
        <OpinionsChoice listName={listName} checked={share} onChange={setShare} />
        <DialogFooter className="gap-2">
          <Button type="button" variant="ghost" className="h-11" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="button" className="h-11" disabled={pending} onClick={() => onJoin(share)}>
            {t('lists.invites.join')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
