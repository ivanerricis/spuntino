import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { Avatar } from '@/components/avatar';
import { TextBackLink } from '@/components/back-link';
import { LoadError } from '@/components/load-error';
import { RowsSkeleton } from '@/components/loading-skeletons';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { ApiRequestError } from '@/lib/api';
import { errorText } from '@/lib/auth';
import { invalidateLists, listsApi } from '@/lib/lists';
import { OpinionsChoice } from './sharing';

/**
 * Where an invite link leads: /liste/invito#<token>. The token stays after the #, which is never sent to the server
 * as part of an address, and stays there while signing in: the sign-in screens keep the address as it is.
 */
export function InvitePage() {
  const token = useLocation().hash.slice(1);
  return <Invite key={token} token={token} />;
}

const badLink = (error: unknown) => error instanceof ApiRequestError && error.code === 'list_link_invalid';

function Invite({ token }: { token: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [share, setShare] = useState(false);
  // Asked once: the server limits how often a link may be tried.
  const preview = useQuery({
    queryKey: ['list-invite', token],
    queryFn: () => listsApi.preview(token),
    enabled: token.length > 0 && token.length <= 200,
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const join = useMutation({
    mutationFn: () => listsApi.join(token, share),
    onSuccess: async ({ listId }) => {
      await invalidateLists(qc);
      toast.success(t('lists.invites.joined', { list: preview.data?.name }));
      // Replaced: "back" does not return to the link, and the token leaves the history.
      void navigate(`/liste/${listId}`, { replace: true });
    },
    onError: (err) => toast.error(errorText(t, err)),
  });

  const invalid = preview.fetchStatus === 'idle' && !preview.data && (!preview.error || badLink(preview.error));
  const data = preview.data;

  return (
    <div className="max-w-md">
      <TextBackLink to="/liste" className="mb-1">
        {t('lists.title')}
      </TextBackLink>
      <PageHeader title={t(invalid ? 'lists.invitePage.invalidTitle' : 'lists.invitePage.title')} />
      {invalid || badLink(join.error) ? (
        <p role="alert">{t('lists.invitePage.invalidText')}</p>
      ) : preview.isPending ? (
        <RowsSkeleton rows={1} />
      ) : !data ? (
        <LoadError onRetry={() => void preview.refetch()}>
          {preview.error instanceof ApiRequestError && preview.error.status === 429
            ? errorText(t, preview.error)
            : t('lists.invitePage.error')}
        </LoadError>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center gap-3 rounded-2xl border border-primary/40 bg-accent p-4">
            <Avatar avatar={data.from.avatar} name={data.from.name} />
            <p className="min-w-0 flex-1 wrap-anywhere">
              {t('lists.invitePage.from', { name: data.from.name })} <b className="font-semibold">{data.name}</b>
              <span className="block text-sm text-muted-foreground">
                {t('lists.count', { count: data.placeCount })} · {t('lists.people', { count: data.memberCount })}
              </span>
            </p>
          </div>
          {data.listId ? (
            <>
              <p>{t('lists.invitePage.already', { list: data.name })}</p>
              <Button asChild className="h-11 w-full">
                <Link to={`/liste/${data.listId}`} replace>
                  {t('lists.invitePage.open')}
                </Link>
              </Button>
            </>
          ) : (
            <>
              <OpinionsChoice listName={data.name} checked={share} onChange={setShare} />
              <Button className="h-11 w-full" onClick={() => join.mutate()} disabled={join.isPending}>
                {t('lists.invites.join')}
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
