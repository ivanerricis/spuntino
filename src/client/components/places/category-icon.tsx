import { MapPin, type IconWeight } from '@phosphor-icons/react';
import type { CategoryIcon as CategoryIconName } from '@shared/categories';
import { CATEGORY_ICON_COMPONENTS } from './category-icons';

export function CategoryIcon({
  name,
  weight = 'duotone',
  className,
}: {
  name: string | undefined;
  weight?: IconWeight;
  className?: string;
}) {
  const Cmp = CATEGORY_ICON_COMPONENTS[name as CategoryIconName] ?? MapPin;
  return <Cmp aria-hidden weight={weight} className={className} />;
}
