import { useTranslation } from 'react-i18next';
import type { ListMember } from '@shared/lists';
import { useMe } from '@/lib/auth';

/** "Tu e Marta", "Tu e altre 4 persone", "Solo tu". */
export function useWho() {
  const { t, i18n } = useTranslation();
  const me = useMe().data?.id;
  return (members: ListMember[]) => {
    const others = members.filter((m) => m.userId !== me).map((m) => m.name);
    if (others.length === 0) return t('lists.onlyYou');
    if (others.length > 2) return t('lists.youAndMore', { count: others.length });
    return others.length === 1
      ? t('lists.youAnd', { names: others[0] })
      : new Intl.ListFormat(i18n.language).format([t('lists.you'), ...others]);
  };
}
