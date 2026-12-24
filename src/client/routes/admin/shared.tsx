import { ArrowLeft, Copy } from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from 'sonner';
import type { AdminUserDto } from '@shared/admin';
import { TEMPORARY_PASSWORD_DAYS } from '@shared/auth';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useMe } from '@/lib/auth';

export const ADMIN_PATH = '/impostazioni/amministrazione';

export function BackLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Button asChild variant="ghost" className="mb-2 -ml-3 h-11 text-muted-foreground hover:text-foreground">
      <Link to={to}>
        <ArrowLeft aria-hidden className="size-5" />
        {children}
      </Link>
    </Button>
  );
}

/** Admin pages render their content only for admins; the API refuses everyone else anyway. */
export function AdminOnly({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const me = useMe();
  if (me.data?.role !== 'admin') return <p>{t('admin.adminOnly')}</p>;
  return <>{children}</>;
}

export function UserBadges({ user }: { user: AdminUserDto }) {
  const { t } = useTranslation();
  return (
    <span className="flex flex-wrap gap-1.5">
      {user.role === 'admin' ? <Badge>{t('admin.users.role.admin')}</Badge> : null}
      {user.status !== 'active' ? (
        <Badge variant={user.status === 'pending_deletion' ? 'destructive' : 'secondary'}>
          {t(`admin.users.status.${user.status}`)}
        </Badge>
      ) : null}
      {!user.has2fa ? <Badge variant="outline">{t('admin.users.noTwoFactor')}</Badge> : null}
      {user.temporaryPasswordExpired ? (
        <Badge variant="destructive">{t('admin.users.tempPasswordExpired')}</Badge>
      ) : user.mustChangePassword ? (
        <Badge variant="outline">{t('admin.users.tempPassword')}</Badge>
      ) : null}
    </span>
  );
}

/**
 * Shows a temporary password once, with a Copy button. It is never stored on this device:
 * closing the dialog drops it from memory.
 */
export function TemporaryPasswordDialog({
  value,
  onClose,
}: {
  value: { username: string; password: string } | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const copy = async () => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value.password);
      toast.success(t('admin.users.copied'));
    } catch {
      toast.error(t('admin.users.copyFailed'));
    }
  };
  return (
    <Dialog open={value !== null} onOpenChange={(open) => !open && onClose()}>
      {/* Only the explicit button closes it: a stray tap outside must not lose the password. */}
      <DialogContent onInteractOutside={(e) => e.preventDefault()} onEscapeKeyDown={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{t('admin.users.passwordTitle', { username: value?.username ?? '' })}</DialogTitle>
          <DialogDescription>{t('admin.users.passwordText', { days: TEMPORARY_PASSWORD_DAYS })}</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2 rounded-xl border bg-muted px-4 py-3">
          <code data-testid="temporary-password" className="min-w-0 flex-1 font-mono text-lg break-all select-all">
            {value?.password}
          </code>
          <Button type="button" variant="outline" className="h-11 shrink-0" onClick={() => void copy()}>
            <Copy aria-hidden className="size-5" />
            {t('admin.users.copy')}
          </Button>
        </div>
        <DialogFooter>
          <Button type="button" className="h-11" onClick={onClose}>
            {t('admin.users.passwordDone')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
