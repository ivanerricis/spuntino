import {
  AirplaneTilt,
  Armchair,
  BookOpenText,
  Buildings,
  Cake,
  CalendarCheck,
  Camera,
  CheckCircle,
  Compass,
  Confetti,
  CookingPot,
  Crown,
  ForkKnife,
  GlobeHemisphereWest,
  Hamburger,
  HourglassMedium,
  IceCream,
  Lightning,
  ListHeart,
  LockSimple,
  MapPinPlus,
  Medal,
  PencilLine,
  PiggyBank,
  Pizza,
  Receipt,
  Star,
  ThumbsDown,
  Trophy,
  type Icon,
} from '@phosphor-icons/react';
import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { AchievementCode, AchievementDto, AchievementStats } from '@shared/achievements';
import { EmptyState } from '@/components/empty-state';
import { AchievementsArt } from '@/components/illustrations';
import { LoadError } from '@/components/load-error';
import { PageHeader } from '@/components/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { useAchievements } from '@/lib/achievements';
import { errorText } from '@/lib/auth';
import { useCategoryTree } from '@/lib/categories';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';

const ICONS: Record<AchievementCode, Icon> = {
  first_place: MapPinPlus,
  first_visit: CheckCircle,
  visited_10: ForkKnife,
  visited_50: CookingPot,
  visited_100: Crown,
  categories_5: Compass,
  cities_5: Buildings,
  pizzerias_10: Pizza,
  regular_5: Armchair,
  top_rating: Star,
  reviews_10: PencilLine,
  photos_25: Camera,
  gelaterie_5: IceCream,
  pasticcerie_5: Cake,
  street_food_5: Hamburger,
  ethnic_5: GlobeHemisphereWest,
  harsh_rating: ThumbsDown,
  bargain: PiggyBank,
  patience_6_months: HourglassMedium,
  wishlist_20: ListHeart,
  months_3: CalendarCheck,
  months_12: Medal,
  new_places_month_5: Lightning,
  spent_10: Receipt,
  visited_250: Trophy,
  categories_10: Confetti,
  cities_15: AirplaneTilt,
  reviews_50: BookOpenText,
};

function Badge({ badge }: { badge: AchievementDto }) {
  const { t } = useTranslation();
  const { day } = useFormat();
  const BadgeIcon = ICONS[badge.code];
  const taken = badge.unlockedAt !== null;
  return (
    <li className={cn('flex items-center gap-3 rounded-2xl border p-3', taken ? 'bg-card shadow-xs' : 'border-dashed')}>
      <span
        className={cn(
          'relative grid size-14 shrink-0 place-items-center rounded-full',
          taken ? 'bg-accent text-primary' : 'bg-muted text-muted-foreground',
        )}
      >
        <BadgeIcon aria-hidden weight="duotone" className="size-8" />
        {!taken && (
          <span className="absolute -right-0.5 -bottom-0.5 grid size-5 place-items-center rounded-full border bg-background">
            <LockSimple aria-hidden weight="fill" className="size-3" />
          </span>
        )}
      </span>
      <div className="min-w-0 flex-1">
        <h3 className="text-base font-semibold">{t(`achievements.badges.${badge.code}.title`)}</h3>
        <p className="text-sm text-muted-foreground">{t(`achievements.badges.${badge.code}.how`)}</p>
        {badge.unlockedAt ? (
          <p className="mt-1 text-sm">{t('achievements.takenOn', { date: day(badge.unlockedAt) })}</p>
        ) : (
          <div className="mt-1.5 flex items-center gap-2">
            <span aria-hidden className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
              <span
                className="block h-full rounded-full bg-primary-fill"
                style={{ width: `${(badge.current / badge.target) * 100}%` }}
              />
            </span>
            <span className="shrink-0 text-sm tabular-nums">
              {t('achievements.progress', { current: badge.current, target: badge.target })}
            </span>
          </div>
        )}
      </div>
    </li>
  );
}

function BadgeList({ title, badges }: { title: string; badges: AchievementDto[] }) {
  const uid = useId();
  if (!badges.length) return null;
  return (
    <section aria-labelledby={uid} className="space-y-3">
      <h2 id={uid} className="font-heading text-lg font-semibold">
        {title}
      </h2>
      <ul className="grid gap-3 md:grid-cols-2">
        {badges.map((b) => (
          <Badge key={b.code} badge={b} />
        ))}
      </ul>
    </section>
  );
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col-reverse justify-end gap-0.5 rounded-2xl border bg-card p-3 shadow-xs">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="font-heading text-xl font-semibold text-balance">{children}</dd>
    </div>
  );
}

function Stats({ stats }: { stats: AchievementStats }) {
  const { t } = useTranslation();
  const format = useFormat();
  const { tree, nameOf } = useCategoryTree();
  const uid = useId();
  return (
    <section aria-labelledby={uid} className="space-y-3">
      <h2 id={uid} className="font-heading text-lg font-semibold">
        {t('achievements.stats.title')}
      </h2>
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label={t('achievements.stats.places')}>{stats.visitedPlaces}</Stat>
        <Stat label={t('achievements.stats.visits')}>{stats.visits}</Stat>
        <Stat label={t('achievements.stats.rating')}>
          {stats.averageRating === null
            ? '–'
            : t('achievements.stats.ratingOf5', { rating: format.rating(stats.averageRating) })}
        </Stat>
        <Stat label={t('achievements.stats.favourite')}>
          {nameOf(tree.byId.get(stats.favouriteCategoryId ?? '')) || '–'}
        </Stat>
      </dl>
    </section>
  );
}

/** Badges taken (latest first) and still to take (nearest first), with a few numbers about the user's own visits. */
export function AchievementsPage() {
  const { t } = useTranslation();
  const { data, isLoadingError, error, refetch } = useAchievements();
  const taken = (data?.badges ?? [])
    .filter((b) => b.unlockedAt !== null)
    .sort((a, b) => b.unlockedAt!.localeCompare(a.unlockedAt!));
  // The nearest to be taken first; the sort is stable, so the ones not started keep the order of the list.
  const toTake = (data?.badges ?? [])
    .filter((b) => b.unlockedAt === null)
    .sort((a, b) => b.current / b.target - a.current / a.target);
  return (
    <>
      <PageHeader title={t('pages.achievements.title')} />
      {isLoadingError ? (
        <LoadError onRetry={() => void refetch()}>{errorText(t, error)}</LoadError>
      ) : !data ? (
        <div className="space-y-3" role="status" aria-busy="true" aria-label={t('auth.ui.loading')}>
          <Skeleton className="h-24 rounded-2xl" />
          <Skeleton className="h-64 rounded-2xl" />
        </div>
      ) : (
        <div className="space-y-6">
          {data.stats.visits > 0 ? (
            <Stats stats={data.stats} />
          ) : (
            <EmptyState art={AchievementsArt} title={t('pages.achievements.emptyTitle')}>
              {t('pages.achievements.emptyText')}
            </EmptyState>
          )}
          <BadgeList title={t('achievements.taken', { count: taken.length })} badges={taken} />
          <BadgeList title={t('achievements.toTake')} badges={toTake} />
        </div>
      )}
    </>
  );
}
