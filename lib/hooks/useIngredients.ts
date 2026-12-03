import { usePreviewWriteGuard } from './usePreviewWriteGuard';
import { getErrorMessage } from '../utils/error';
import { useState, useCallback, useRef, useMemo } from 'react';
import { useInfiniteQuery, type InfiniteData } from '@tanstack/react-query';
import { queryClient, queryKeys, useQueryScope } from '../query';
import { useAuth } from '../contexts/AuthContext';
import {
  getIngredients,
  createIngredient,
  updateIngredient,
  deleteIngredient,
  bulkCreateIngredients,
  updateIngredientCategories,
  type IngredientUpdate,
  type StockIngredient,
} from '../services/ingredients';
import type { PackFields } from '../types/stockRecipe';
import { Ingredient } from '../../types';

const PAGE_SIZE = 20;
const CACHE_TTL = 60_000;

interface UseIngredientsResult {
  data: Ingredient[];
  loading: boolean;
  loadingMore: boolean;
  /** 첫 페이지·다음 페이지·뒤에서 새로 받기 중 무엇이든 받는 중. loadMore는 이때 아무 일도 하지 않는다. */
  fetching: boolean;
  hasMore: boolean;
  error: string | null;
  refetch: (force?: boolean) => Promise<void>;
  loadMore: () => Promise<void>;
  create: (data: Omit<Ingredient, 'id' | 'updated_at' | 'created_at'> & PackFields) => Promise<StockIngredient>;
  update: (id: string, data: IngredientUpdate) => Promise<StockIngredient & { cacheRefreshFailed?: boolean }>;
  remove: (id: string) => Promise<void>;
  bulkCreate: (items: Omit<Ingredient, 'id' | 'updated_at' | 'created_at'>[]) => Promise<number>;
  bulkUpdateCategory: (ids: string[], category: string) => Promise<void>;
}

export function useIngredients(): UseIngredientsResult {
  const { store } = useAuth();
  const { assertCanWrite } = usePreviewWriteGuard();
  const scope = useQueryScope();
  const storeId = store?.id;
  const identity = `${scope}:${storeId ?? ''}`;
  const active = useRef(identity);
  active.current = identity;
  const [mutationError, setMutationError] = useState<{ identity: string; message: string } | null>(null);
  const key = queryKeys.store(scope, storeId ?? '', 'ingredients', 'pages', PAGE_SIZE);
  const options = {
    queryKey: key,
    queryFn: ({ pageParam }: { pageParam: number }) => getIngredients(storeId!, pageParam, PAGE_SIZE),
    initialPageParam: 0,
    getNextPageParam: (last: Ingredient[], pages: Ingredient[][]) => last.length === PAGE_SIZE ? pages.length : undefined,
    staleTime: CACHE_TTL, gcTime: 15 * 60_000,
  };
  const query = useInfiniteQuery({ ...options, enabled: !!storeId });
  const data = useMemo(() => storeId ? query.data?.pages.flat() ?? [] : [], [storeId, query.data]);
  const loading = !!storeId && query.isPending;
  const loadingMore = query.isFetchingNextPage;
  const fetching = !!storeId && query.isFetching;
  const hasMore = !!storeId && !!query.hasNextPage;
  const error = mutationError?.identity === identity ? mutationError.message
    : query.error ? getErrorMessage(query.error) : null;
  const refetch = useCallback(async (force = true) => {
    if (!storeId) return;
    if (active.current === identity) setMutationError(null);
    if (force) {
      // Active observers refetch immediately and manual refresh bypasses staleTime.
      await queryClient.invalidateQueries({ queryKey: queryKeys.store(scope, storeId, 'ingredients'), refetchType: 'none' });
    }
    try { await queryClient.fetchInfiniteQuery({
      queryKey: queryKeys.store(scope, storeId, 'ingredients', 'pages', PAGE_SIZE),
      queryFn: ({ pageParam }) => getIngredients(storeId, pageParam, PAGE_SIZE),
      initialPageParam: 0,
      getNextPageParam: (last: Ingredient[], pages: Ingredient[][]) => last.length === PAGE_SIZE ? pages.length : undefined,
      staleTime: CACHE_TTL, gcTime: 15 * 60_000,
    }); } catch (e) {
      if (active.current === identity) setMutationError({ identity, message: getErrorMessage(e) });
    }
  }, [scope, storeId, identity]);
  const loadMore = async () => {
    if (storeId && query.hasNextPage && !query.isFetching) await query.fetchNextPage();
  };

  async function create(ingredientData: Omit<Ingredient, 'id' | 'updated_at' | 'created_at'> & PackFields): Promise<StockIngredient> {
    assertCanWrite();
    const result = await createIngredient(ingredientData);
    if (active.current === identity) setMutationError(null);
    return result;
  }

  async function update(id: string, ingredientData: IngredientUpdate) {
    assertCanWrite();
    const saved = await updateIngredient(id, ingredientData);
    if (active.current === identity) setMutationError(null);
    return saved;
  }

  async function remove(id: string) {
    assertCanWrite();
    const cancelling = queryClient.cancelQueries({ queryKey: key });
    const previous = queryClient.getQueryData<InfiniteData<Ingredient[], number>>(key);
    const optimistic = previous ? { ...previous, pages: previous.pages.map(page => page.filter(item => item.id !== id)) } : undefined;
    const optimisticVersion = queryClient.setQueryData(key, optimistic);
    try {
      await cancelling;
      assertCanWrite();
      await deleteIngredient(id);
      if (active.current === identity) setMutationError(null);
    } catch (e) {
      // Roll back only this optimistic version; never replace a newer result.
      if (queryClient.getQueryData(key) === optimisticVersion) queryClient.setQueryData(key, previous);
      if (active.current === identity) setMutationError({ identity, message: getErrorMessage(e) });
    }
  }

  async function bulkCreate(items: Omit<Ingredient, 'id' | 'updated_at' | 'created_at'>[]) {
    assertCanWrite();
    const count = await bulkCreateIngredients(items);
    if (active.current === identity) setMutationError(null);
    return count;
  }

  async function bulkUpdateCategory(ids: string[], category: string) {
    assertCanWrite();
    if (!storeId) return;
    await updateIngredientCategories(storeId, ids, category);
    if (active.current === identity) setMutationError(null);
  }

  return { data, loading, loadingMore, fetching, hasMore, error, refetch, loadMore, create, update, remove, bulkCreate, bulkUpdateCategory };
}
