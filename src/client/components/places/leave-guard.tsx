import { useEffect, useRef, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { useBlocker } from 'react-router';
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

/**
 * Asks before unsaved changes are lost: in-app links and the back button through the router, closing or
 * reloading the tab through the browser's own prompt. Nothing is stored, so nothing outlives the account.
 * `saved` is a ref: the form navigates right after saving, before it renders again.
 */
export function LeaveGuard({ dirty, saved }: { dirty: boolean; saved: RefObject<boolean> }) {
  const { t } = useTranslation();
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && !saved.current && currentLocation.pathname !== nextLocation.pathname,
  );
  const previousFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (!saved.current) event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, saved]);

  const stay = () => blocker.reset?.();
  return (
    <AlertDialog open={blocker.state === 'blocked'}>
      <AlertDialogContent
        onEscapeKeyDown={stay}
        onOpenAutoFocus={() => {
          previousFocus.current = document.activeElement as HTMLElement | null;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          previousFocus.current?.focus();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{t('places.form.leaveTitle')}</AlertDialogTitle>
          <AlertDialogDescription>{t('places.form.leaveText')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="h-11" onClick={stay}>
            {t('places.form.leaveStay')}
          </AlertDialogCancel>
          <AlertDialogAction variant="destructive" className="h-11" onClick={() => blocker.proceed?.()}>
            {t('places.form.leaveConfirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
