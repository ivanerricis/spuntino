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

/**
 * Any category, a whole macro-category or one subcategory. `only` narrows the choices to the categories in use
 * (those of a shared list): a macro stays as long as something under it is there.
 */
export function CategoryFilterSelect({
  value,
  onChange,
  className,
  only,
  ...props
}: FilterSelectProps & { only?: ReadonlySet<string> | undefined }) {
  const { t } = useTranslation();
  const { tree, nameOf } = useCategoryTree();
  const has = (id: string) => !only || only.has(id);
  const macros = tree.macros.filter((m) => has(m.id) || tree.childrenOf(m.id).some((c) => has(c.id)));
  return (
    <Select value={value ?? ANY} onValueChange={(v) => onChange(v === ANY ? undefined : v)}>
      <SelectTrigger className={cn('h-11 w-full text-base', className)} {...props}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ANY}>{t('places.filters.anyCategory')}</SelectItem>
        {macros.map((macro) => (
          <SelectGroup key={macro.id}>
            <SelectLabel>{nameOf(macro)}</SelectLabel>
            <SelectItem value={macro.id}>
              <CategoryIcon name={macro.icon} className="size-4" />
              {t('places.filters.allOf', { name: nameOf(macro) })}
            </SelectItem>
            {tree
              .childrenOf(macro.id)
              .filter((sub) => has(sub.id))
              .map((sub) => (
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
export function CityFilterSelect(props: FilterSelectProps) {
  const cities = useCities();
  return <CitySelect cities={cities} {...props} />;
}

/** The same choice among cities given from outside: nothing is asked to the server. */
export function CitySelect({ cities, value, onChange, className, ...props }: FilterSelectProps & { cities: string[] }) {
  const { t } = useTranslation();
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
