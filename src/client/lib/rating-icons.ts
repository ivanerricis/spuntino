import { Fire, ForkKnife, Heart, Pizza, Star, type Icon } from '@phosphor-icons/react';
import type { RATING_SHAPES } from './preferences';

/** The icon drawn for each built-in rating shape. */
export const SHAPE_ICONS: Record<(typeof RATING_SHAPES)[number], Icon> = {
  star: Star,
  heart: Heart,
  pizza: Pizza,
  fork: ForkKnife,
  fire: Fire,
};
