import { useTranslation } from 'react-i18next';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useCategoryTree } from '@/lib/categories';
import { useCities } from '@/lib/places';
import { cn } from '@/lib/utils';
import { CategoryIcon } from './category-icon';

/** A Select cannot hold an empty value. */
const ANY = 'any';

interface FilterSelectProps {
  id?: string;
  'aria-label'?: string;
  className?: string;
  value: string | undefined;
  onChange: (value: string | undefined) => void;
}

/** Any category, a whole macro-category or one subcategory. */
export function CategoryFilterSelect({ value, onChange, className, ...props }: FilterSelectProps) {
  const { t } = useTranslation();
  const { tree, nameOf } = useCategoryTree();
  return (
    <Select value={value ?? ANY} onValueChange={(v) => onChange(v === ANY ? undefined : v)}>
      <SelectTrigger className={cn('h-11 w-full text-base', className)} {...props}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ANY}>{t('places.filters.anyCategory')}</SelectItem>
        {tree.macros.map((macro) => (
          <SelectGroup key={macro.id}>
            <SelectLabel>{nameOf(macro)}</SelectLabel>
            <SelectItem value={macro.id}>
              <CategoryIcon name={macro.icon} className="size-4" />
              {t('places.filters.allOf', { name: nameOf(macro) })}
            </SelectItem>
            {tree.childrenOf(macro.id).map((sub) => (
              <SelectItem key={sub.id} value={sub.id}>
                <CategoryIcon name={sub.icon} className="size-4" />
                {nameOf(sub)}
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Any city, or one of the cities of the user's places. */
export function CityFilterSelect({ value, onChange, className, ...props }: FilterSelectProps) {
  const { t } = useTranslation();
  const cities = useCities();
  return (
    <Select value={value ?? ANY} onValueChange={(v) => onChange(v === ANY ? undefined : v)}>
      <SelectTrigger className={cn('h-11 w-full text-base', className)} {...props}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ANY}>{t('places.filters.anyCity')}</SelectItem>
        {cities.map((c) => (
          <SelectItem key={c} value={c}>
            {c}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
