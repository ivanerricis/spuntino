import {
  Bookmarks,
  GearSix,
  MapPin,
  MapTrifold,
  Plus,
  Trash,
  Trophy,
  UserCircle,
  UsersThree,
  type Icon,
} from '@phosphor-icons/react';
import { useTranslation } from 'react-i18next';
import { NavLink, useLocation, useMatch } from 'react-router';
import { Avatar } from '@/components/avatar';
import { NeedsServer } from '@/components/offline';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useMe } from '@/lib/auth';
import { useListNews } from '@/lib/lists';
import { useReadOnly } from '@/lib/offline';
import { usePreferences, type NavChoice } from '@/lib/preferences';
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
  /** The map is a view of "Luoghi", chosen in the address: the two are never highlighted together. */
  map?: boolean;
  /** In the sidebar, pinned to the bottom (account area) instead of the main list. */
  sideBottom?: boolean;
  /** In the sidebar, an icon-only button (name from aria-label + tooltip). */
  iconOnly?: boolean;
  /** A dot for invites and new places of the shared lists. */
  lists?: boolean;
  /** Of no use without the server: dimmed while the app shows the copy on the device. */
  server?: boolean;
  /** Other paths that belong to this section (place detail, trash…): the item stays highlighted there. */
  alsoActive?: string[];
}

const NAV_ITEMS: NavItem[] = [
  {
    to: '/',
    labelKey: 'nav.places',
    icon: MapPin,
    end: true,
    alsoActive: ['/luoghi/'],
  },
  { to: '/da-visitare', labelKey: 'nav.toVisit', icon: Bookmarks },
  { to: '/aggiungi', labelKey: 'nav.add', icon: Plus, primary: true, server: true },
  { to: '/liste', labelKey: 'lists.title', icon: UsersThree, server: true, lists: true },
  { to: '/traguardi', labelKey: 'nav.achievements', icon: Trophy },
  { to: '/profilo', labelKey: 'nav.profile', icon: UserCircle, sideBottom: true, avatar: true },
  { to: '/impostazioni', labelKey: 'nav.settings', icon: GearSix, sideBottom: true, iconOnly: true },
];

/** Only in the sidebar, just above the account row; on phones the trash is next to the title of the lists. */
const TRASH_ITEM: NavItem = { to: '/cestino', labelKey: 'trash.title', icon: Trash, server: true };

const MAP_ITEM: NavItem = {
  to: '/?vista=mappa',
  labelKey: 'places.mapView.open',
  icon: MapTrifold,
  map: true,
  server: true,
};
/** Shorter in the bottom bar, where the words have little room. */
const LISTS_ITEM: NavItem = { to: '/liste', labelKey: 'nav.lists', icon: UsersThree, server: true, lists: true };
const itemAt = (to: string) => NAV_ITEMS.find((i) => i.to === to)!;
const CHOICES: Record<NavChoice, NavItem> = {
  to_visit: itemAt('/da-visitare'),
  map: MAP_ITEM,
  achievements: itemAt('/traguardi'),
  trash: TRASH_ITEM,
  lists: LISTS_ITEM,
};

/** The bar as the user wants it. The lists left out are reached from "Luoghi", which stays highlighted there. */
function useBottomItems(): NavItem[] {
  const { navSecond, navFourth } = usePreferences();
  const chosen = [CHOICES[navSecond], CHOICES[navFourth]];
  const left = [CHOICES.to_visit, CHOICES.trash, CHOICES.lists].filter((i) => !chosen.includes(i)).map((i) => i.to);
  const places = itemAt('/');
  return [
    { ...places, alsoActive: [...(places.alsoActive ?? []), ...left] },
    chosen[0]!,
    itemAt('/aggiungi'),
    chosen[1]!,
    itemAt('/profilo'),
  ];
}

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
  const { pathname, search } = useLocation();
  const me = useMe().data;
  const readOnly = useReadOnly();
  const news = useListNews();
  const iconsOnly = usePreferences().navWords === 'hide' && variant === 'bottom';
  const inSection = (item.alsoActive ?? []).some((p) => pathname.startsWith(p));
  const { navSecond, navFourth } = usePreferences();
  const onMap =
    variant === 'bottom' &&
    (navSecond === 'map' || navFourth === 'map') &&
    pathname === '/' &&
    new URLSearchParams(search).get('vista') === 'mappa';
  const activeWhen = (exact: boolean) => (item.map ? onMap : inSection || (exact && !(onMap && to === '/')));
  const entry = (
    <li>
      <NavLink
        to={to}
        end={end ?? false}
        {...(item.server && readOnly ? { 'aria-disabled': true } : {})}
        // The router only compares the path: with the map in the bar, its item and "Luoghi" have the same one.
        {...(pathname === '/' && !activeWhen(true) ? { 'aria-current': 'false' as const } : {})}
        className={({ isActive: exact }) => {
          const isActive = activeWhen(exact);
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
          const isActive = activeWhen(exact);
          return (
            <>
              <span
                className={cn(
                  'relative grid place-items-center rounded-full transition-colors',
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
                {item.lists && news ? (
                  <span
                    aria-hidden
                    className="absolute top-0 right-0 size-2.5 rounded-full bg-primary-fill ring-2 ring-background"
                  />
                ) : null}
              </span>
              <span className={iconsOnly ? 'sr-only' : 'truncate'}>{t(labelKey)}</span>
              {item.lists && news ? <span className="sr-only">, {t('lists.news')}</span> : null}
            </>
          );
        }}
      </NavLink>
    </li>
  );
  return item.server ? <NeedsServer>{entry}</NeedsServer> : entry;
}

/**
 * One navigation, two presentations: a floating bottom bar below 1024px (5 items, two of them chosen by the user), a sidebar from 1024px
 * with the account area (Settings, Profile) pinned to the bottom. NavLink sets aria-current="page";
 * the active item also changes icon weight and gets a pill, so colour is never the only signal.
 */
export function MainNav({ variant }: { variant: 'bottom' | 'side' }) {
  const { t } = useTranslation();
  const bottom = useBottomItems();
  if (variant === 'bottom') {
    return (
      <nav aria-label={t('nav.label')}>
        <ul className="grid grid-cols-5">
          {bottom.map((item) => (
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
