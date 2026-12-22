import { CheckCircle, Clock, PaperPlaneTilt, PencilSimple, WarningCircle } from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import type { AddEmailResponse, Me } from '@shared/auth';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ReauthDialog } from '@/components/auth/reauth-dialog';
import { EmailForm } from '@/components/email-form';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ME_KEY, authApi, errorText, handleAuthError, useMe } from '@/lib/auth';
import { RESEND_COOLDOWN_SECONDS, useCooldown } from '@/lib/use-cooldown';
import { ReauthCancelled, useReauth } from '@/lib/use-reauth';

/** Profile → "Email": the address, its state, change it, send the link again. */
export function EmailSection() {
  const me = useMe().data;
  return me ? <Section me={me} /> : null;
}

function Address({ email, state }: { email: string; state: 'pending' | 'confirmed' | 'unconfirmed' }) {
  const { t } = useTranslation();
  const Icon = state === 'pending' ? Clock : state === 'confirmed' ? CheckCircle : WarningCircle;
  return (
    <p className="flex flex-wrap items-center gap-2">
      <span className="min-w-0 font-medium break-all">{email}</span>
      <Badge variant={state === 'confirmed' ? 'default' : 'outline'}>
        <Icon aria-hidden />
        {t(`auth.email.state.${state}`)}
      </Badge>
    </p>
  );
}

function Section({ me }: { me: Me }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { run, dialogProps } = useReauth();
  const cooldown = useCooldown(RESEND_COOLDOWN_SECONDS);
  const [editing, setEditing] = useState(false);
  // The server also sends a link for a saved address never confirmed (e.g. set before email was on).
  const canResend = Boolean(me.pendingEmail || (me.email && !me.emailVerified && me.emailEnabled));

  const done = (res: AddEmailResponse, email: string) => {
    qc.setQueryData(ME_KEY, res.me);
    setEditing(false);
    toast.success(res.outcome === 'sent' ? t('auth.email.sentTo', { email }) : t('auth.email.saved'));
  };
  const resend = async () => {
    try {
      const res = await run(authApi.resendEmail);
      qc.setQueryData(ME_KEY, res.me);
      cooldown.start();
      toast.success(t('auth.email.resent'));
    } catch (err) {
      if (err instanceof ReauthCancelled || handleAuthError(qc, err)) return;
      toast.error(errorText(t, err));
    }
  };

  return (
    <Card className="gap-3 px-5 py-5">
      <h2 className="text-lg font-semibold">{t('auth.email.section')}</h2>
      {me.email && me.email !== me.pendingEmail ? (
        <Address email={me.email} state={me.emailVerified ? 'confirmed' : 'unconfirmed'} />
      ) : null}
      {me.pendingEmail ? <Address email={me.pendingEmail} state="pending" /> : null}
      {!me.email && !me.pendingEmail ? <p className="text-muted-foreground">{t('auth.email.none')}</p> : null}
      <div className="flex flex-col gap-2 sm:flex-row lg:flex-col">
        <Button variant="outline" className="h-11 justify-start" onClick={() => setEditing(true)}>
          <PencilSimple aria-hidden className="size-5" />
          {me.email || me.pendingEmail ? t('auth.email.change') : t('auth.email.submit')}
        </Button>
        {canResend ? (
          <Button
            variant="outline"
            className="h-11 justify-start"
            disabled={cooldown.left > 0}
            onClick={() => void resend()}
          >
            <PaperPlaneTilt aria-hidden className="size-5" />
            {cooldown.left > 0 ? t('auth.email.resendIn', { count: cooldown.left }) : t('auth.email.resend')}
          </Button>
        ) : null}
      </div>
      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{me.email || me.pendingEmail ? t('auth.email.change') : t('auth.email.submit')}</DialogTitle>
            <DialogDescription>{t('auth.email.addIntro')}</DialogDescription>
          </DialogHeader>
          <EmailForm
            run={run}
            onDone={done}
            actions={(busy) => (
              <DialogFooter>
                <Button type="button" variant="outline" className="h-11" onClick={() => setEditing(false)}>
                  {t('auth.ui.cancel')}
                </Button>
                <Button type="submit" className="h-11" disabled={busy}>
                  {t('common.save')}
                </Button>
              </DialogFooter>
            )}
          />
        </DialogContent>
      </Dialog>
      <ReauthDialog {...dialogProps} />
    </Card>
  );
}
