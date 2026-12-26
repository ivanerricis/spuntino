import { Bookmarks, GearSix, MapPin, Plus, Trash, Trophy, UserCircle, type Icon } from '@phosphor-icons/react';
import { useTranslation } from 'react-i18next';
import { NavLink, useLocation, useMatch } from 'react-router';
import { Avatar } from '@/components/avatar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useMe } from '@/lib/auth';
import { usePreferences } from '@/lib/preferences';
import { cn } from '@/lib/utils';

interface NavItem {
  to: string;
  labelKey: string;
  icon: Icon;
  /** The central "add" action, emphasised in the bottom bar. */
  primary?: boolean;
  /** In the bottom bar the user's own picture takes the place of the icon. */
  avatar?: boolean;
  end?: boolean;
  /** Shown only in the sidebar: the bottom bar keeps at most 5 items. */
  sideOnly?: boolean;
  /** In the sidebar, pinned to the bottom (account area) instead of the main list. */
  sideBottom?: boolean;
  /** In the sidebar, an icon-only button (name from aria-label + tooltip). */
  iconOnly?: boolean;
  /** Other paths that belong to this section (place detail, trash…): the item stays highlighted there. */
  alsoActive?: string[];
  /** The same, only in the bottom bar: in the sidebar that page has an item of its own. */
  bottomAlsoActive?: string[];
}

const NAV_ITEMS: NavItem[] = [
  {
    to: '/',
    labelKey: 'nav.places',
    icon: MapPin,
    end: true,
    alsoActive: ['/luoghi/'],
    bottomAlsoActive: ['/cestino'],
  },
  { to: '/da-visitare', labelKey: 'nav.toVisit', icon: Bookmarks },
  { to: '/aggiungi', labelKey: 'nav.add', icon: Plus, primary: true },
  { to: '/traguardi', labelKey: 'nav.achievements', icon: Trophy },
  { to: '/profilo', labelKey: 'nav.profile', icon: UserCircle, sideBottom: true, avatar: true },
  { to: '/impostazioni', labelKey: 'nav.settings', icon: GearSix, sideOnly: true, sideBottom: true, iconOnly: true },
];

/** Only in the sidebar, just above the account row; on phones the trash is next to the title of the lists. */
const TRASH_ITEM: NavItem = { to: '/cestino', labelKey: 'trash.title', icon: Trash };

function IconItem({ item }: { item: NavItem }) {
  const { t } = useTranslation();
  const { to, labelKey, icon: IconCmp } = item;
  const label = t(labelKey);
  // The tooltip trigger merges classes as strings, so NavLink's function form would be lost: compute it here.
  const isActive = useMatch({ path: to, end: false }) !== null;
  return (
    <li>
      <Tooltip>
        <TooltipTrigger asChild>
          <NavLink
            to={to}
            aria-label={label}
            className={cn(
              'grid size-11 place-items-center rounded-xl transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/60',
              isActive ? 'bg-accent text-primary' : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
            )}
          >
            <IconCmp aria-hidden weight={isActive ? 'fill' : 'regular'} className="size-6" />
          </NavLink>
        </TooltipTrigger>
        <TooltipContent side="top">{label}</TooltipContent>
      </Tooltip>
    </li>
  );
}

/**
 * One navigation list, two presentations: a floating bottom bar below 1024px, a sidebar from 1024px.
 * NavLink sets aria-current="page"; the active item also changes icon weight and gets a pill, not colour alone.
 */
function Item({ item, variant }: { item: NavItem; variant: 'bottom' | 'side' }) {
  const { t } = useTranslation();
  const { to, labelKey, icon: IconCmp, primary, end } = item;
  const { pathname } = useLocation();
  const me = useMe().data;
  const iconsOnly = usePreferences().navWords === 'hide' && variant === 'bottom';
  const section = [...(item.alsoActive ?? []), ...(variant === 'bottom' ? (item.bottomAlsoActive ?? []) : [])];
  const inSection = section.some((p) => pathname.startsWith(p));
  return (
    <li>
      <NavLink
        to={to}
        end={end ?? false}
        className={({ isActive: exact }) => {
          const isActive = exact || inSection;
          return cn(
            'group flex font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/60',
            variant === 'bottom'
              ? cn(
                  'flex-col items-center justify-center rounded-full px-1 text-[0.6875rem] leading-tight',
                  iconsOnly ? 'min-h-12' : 'min-h-14',
                  isActive && !primary && 'bg-accent text-primary',
                )
              : 'min-h-11 items-center gap-3 rounded-xl px-3 text-base',
            isActive ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
            variant === 'side' && isActive && 'bg-accent',
            variant === 'side' && !isActive && 'hover:bg-accent/60',
          );
        }}
      >
        {({ isActive: exact }) => {
          const isActive = exact || inSection;
          return (
            <>
              <span
                className={cn(
                  'grid place-items-center rounded-full transition-colors',
                  variant === 'bottom' ? (primary ? (iconsOnly ? 'size-11' : 'h-7 w-11') : 'size-7') : 'size-8',
                  primary ? 'bg-primary-fill text-primary-foreground shadow-sm' : '',
                  variant === 'side' && isActive && !primary && 'text-primary',
                )}
              >
                {item.avatar && variant === 'bottom' && me ? (
                  <Avatar
                    avatar={me.avatar}
                    name={me.displayName ?? me.username}
                    className={cn('size-7', isActive && 'ring-2 ring-primary')}
                  />
                ) : (
                  // A filled plus would be a white square around it.
                  <IconCmp aria-hidden weight={primary ? 'bold' : isActive ? 'fill' : 'regular'} className="size-6" />
                )}
              </span>
              <span className={iconsOnly ? 'sr-only' : 'truncate'}>{t(labelKey)}</span>
            </>
          );
        }}
      </NavLink>
    </li>
  );
}

/**
 * One navigation, two presentations: a floating bottom bar below 1024px (5 items), a sidebar from 1024px
 * with the account area (Settings, Profile) pinned to the bottom. NavLink sets aria-current="page";
 * the active item also changes icon weight and gets a pill, so colour is never the only signal.
 */
export function MainNav({ variant }: { variant: 'bottom' | 'side' }) {
  const { t } = useTranslation();
  if (variant === 'bottom') {
    return (
      <nav aria-label={t('nav.label')}>
        <ul className="grid grid-cols-5">
          {NAV_ITEMS.filter((i) => !i.sideOnly).map((item) => (
            <Item key={item.to} item={item} variant="bottom" />
          ))}
        </ul>
      </nav>
    );
  }
  return (
    <nav aria-label={t('nav.label')} className="flex flex-1 flex-col">
      <ul className="flex flex-col gap-1">
        {NAV_ITEMS.filter((i) => !i.sideBottom).map((item) => (
          <Item key={item.to} item={item} variant="side" />
        ))}
      </ul>
      <ul className="mt-auto pt-3 pb-3">
        <Item item={TRASH_ITEM} variant="side" />
      </ul>
      {/* Account row: Profile, and next to it the Settings gear. */}
      <ul className="flex items-center gap-1 border-t pt-3 [&>li:first-child]:flex-1">
        {NAV_ITEMS.filter((i) => i.sideBottom).map((item) =>
          item.iconOnly ? <IconItem key={item.to} item={item} /> : <Item key={item.to} item={item} variant="side" />,
        )}
      </ul>
    </nav>
  );
}
