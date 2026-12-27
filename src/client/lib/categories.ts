import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  CategoriesResponse,
  CategoryDto,
  CreateCommonCategoryRequest,
  CreatePersonalCategoryRequest,
  UpdateCommonCategoryRequest,
  UpdatePersonalCategoryRequest,
} from '@shared/categories';
import { apiFetch, apiSend } from './api';
import { FROM_COPY, withCopy } from './offline';

export const CATEGORIES_KEY = ['categories'] as const;
export const ADMIN_CATEGORIES_KEY = ['categories', 'admin'] as const;

export const categoriesApi = {
  list: () =>
    withCopy(
      (init) => apiFetch<CategoriesResponse>('/api/categories', init),
      (copy) => copy.categories,
    ),
  createPersonal: (body: CreatePersonalCategoryRequest) =>
    apiSend<CategoryDto>('POST', '/api/categories/personal', body),
  updatePersonal: (id: string, body: UpdatePersonalCategoryRequest) =>
    apiSend<CategoryDto>('PATCH', `/api/categories/personal/${encodeURIComponent(id)}`, body),
  removePersonal: (id: string) => apiSend<void>('DELETE', `/api/categories/personal/${encodeURIComponent(id)}`),
  adminList: () => apiFetch<CategoriesResponse>('/api/admin/categories'),
  adminCreate: (body: CreateCommonCategoryRequest) => apiSend<CategoryDto>('POST', '/api/admin/categories', body),
  adminUpdate: (id: string, body: UpdateCommonCategoryRequest) =>
    apiSend<CategoryDto>('PATCH', `/api/admin/categories/${encodeURIComponent(id)}`, body),
  adminRemove: (id: string) => apiSend<void>('DELETE', `/api/admin/categories/${encodeURIComponent(id)}`),
  adminReorder: (parentId: string | null, ids: string[]) =>
    apiSend<void>('PUT', '/api/admin/categories/order', { parentId, ids }),
  adminMovePlaces: (id: string, targetId: string) =>
    apiSend<void>('POST', `/api/admin/categories/${encodeURIComponent(id)}/move-places`, { targetId }),
};

export function useCategories() {
  return useQuery({ queryKey: CATEGORIES_KEY, queryFn: categoriesApi.list, staleTime: 60_000, ...FROM_COPY });
}

/** Display name: translated key for built-ins, English name when present in English, else the given name. */
export function useCategoryName() {
  const { t, i18n } = useTranslation();
  const lang = i18n.resolvedLanguage ?? i18n.language;
  return useCallback(
    (c: Pick<CategoryDto, 'nameKey' | 'name' | 'nameEn'> | undefined): string => {
      if (!c) return '';
      if (c.nameKey) return t(c.nameKey);
      if (lang === 'en' && c.nameEn) return c.nameEn;
      return c.name ?? '';
    },
    [t, lang],
  );
}

export interface CategoryTree {
  byId: Map<string, CategoryDto>;
  macros: CategoryDto[];
  /** Children of a macro, sorted (common first by sortOrder, then personal by name). */
  childrenOf: (macroId: string) => CategoryDto[];
}

export function buildTree(list: CategoryDto[], nameOf: (c: CategoryDto) => string): CategoryTree {
  const byId = new Map(list.map((c) => [c.id, c]));
  const sort = (a: CategoryDto, b: CategoryDto) =>
    a.kind !== b.kind
      ? a.kind === 'common'
        ? -1
        : 1
      : a.sortOrder - b.sortOrder || nameOf(a).localeCompare(nameOf(b));
  const macros = list.filter((c) => c.parentId === null).sort(sort);
  const children = new Map<string, CategoryDto[]>();
  for (const c of list) {
    if (c.parentId === null) continue;
    const arr = children.get(c.parentId) ?? [];
    arr.push(c);
    children.set(c.parentId, arr);
  }
  for (const arr of children.values()) arr.sort(sort);
  return { byId, macros, childrenOf: (id) => children.get(id) ?? [] };
}

export function useCategoryTree() {
  const query = useCategories();
  const nameOf = useCategoryName();
  const tree = useMemo(() => buildTree(query.data?.categories ?? [], nameOf), [query.data, nameOf]);
  return { ...query, tree, nameOf };
}
