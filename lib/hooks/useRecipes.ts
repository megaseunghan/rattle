import { usePreviewWriteGuard } from './usePreviewWriteGuard';
import { getErrorMessage } from '../utils/error';
import { useState, useCallback, useRef, useMemo } from 'react';
import { useInfiniteQuery, type InfiniteData } from '@tanstack/react-query';
import { queryClient, queryKeys, useQueryScope } from '../query';
import { useAuth } from '../contexts/AuthContext';
import { useStorePermissions } from './useStorePermissions';
import {
  getRecipes,
  createRecipeWithIngredients,
  updateRecipeCategories,
  deleteRecipe,
  RecipeWithIngredients,
} from '../services/recipes';

const PAGE_SIZE = 20;
const CACHE_TTL = 60_000;

interface UseRecipesResult {
  data: RecipeWithIngredients[];
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  error: string | null;
  refetch: (force?: boolean) => Promise<void>;
  /** 다음 쪽 받기를 실제로 시작했으면 true(이미 받는 중이면 false). */
  loadMore: () => Promise<boolean>;
  /** 화면 다시 받기·다음 쪽 받기 중 */
  fetching: boolean;
  /** 다음 쪽 받기가 실패했는지 */
  loadMoreFailed: boolean;
  create: (
    name: string,
    category: string,
    sellingPrice: number,
    ingredients: { ingredient_id: string; quantity: number; unit: string }[]
  ) => Promise<string | undefined>;
  /** 실패하면 낙관적 삭제를 되돌리고 오류를 남긴 뒤 false. photoPath가 있으면 사진도 지운다. */
  remove: (id: string, photoPath?: string | null) => Promise<boolean>;
  bulkUpdateCategory: (ids: string[], category: string) => Promise<void>;
}

export function useRecipes(): UseRecipesResult {
  const { store } = useAuth();
  const { assertCanWrite } = usePreviewWriteGuard();
  const scope = useQueryScope();
  const storeId = store?.id;
  const identity = `${scope}:${storeId ?? ''}`;
  const active = useRef(identity);
  active.current = identity;
  const [mutationError, setMutationError] = useState<{ identity: string; message: string } | null>(null);
  // 원가는 파트타이머가 아닐 때만 받는다(서버도 막음). 권한이 늦게 확정돼도 다시 받도록 키에 넣는다.
  const includeCost = !!useStorePermissions().canSeeCost;
  const costKey = includeCost ? 'cost' : 'no-cost';
  const key = queryKeys.store(scope, storeId ?? '', 'recipes', 'pages', PAGE_SIZE, costKey);
  const options = {
    queryKey: key,
    queryFn: ({ pageParam }: { pageParam: number }) => getRecipes(storeId!, pageParam, PAGE_SIZE, includeCost),
    initialPageParam: 0,
    getNextPageParam: (last: RecipeWithIngredients[], pages: RecipeWithIngredients[][]) => last.length === PAGE_SIZE ? pages.length : undefined,
    staleTime: CACHE_TTL, gcTime: 15 * 60_000,
  };
  const query = useInfiniteQuery({ ...options, enabled: !!storeId });
  const data = useMemo(() => storeId ? query.data?.pages.flat() ?? [] : [], [storeId, query.data]);
  const loading = !!storeId && query.isPending;
  const loadingMore = query.isFetchingNextPage;
  const hasMore = !!storeId && !!query.hasNextPage;
  const error = mutationError?.identity === identity ? mutationError.message
    : query.error ? getErrorMessage(query.error) : null;
  const refetch = useCallback(async (force = true) => {
    if (!storeId) return;
    if (active.current === identity) setMutationError(null);
    if (force) {
      // Active observers refetch immediately and manual refresh bypasses staleTime.
      await queryClient.invalidateQueries({ queryKey: queryKeys.store(scope, storeId, 'recipes'), refetchType: 'none' });
    }
    try { await queryClient.fetchInfiniteQuery({
      queryKey: queryKeys.store(scope, storeId, 'recipes', 'pages', PAGE_SIZE, costKey),
      queryFn: ({ pageParam }) => getRecipes(storeId, pageParam, PAGE_SIZE, includeCost),
      initialPageParam: 0,
      getNextPageParam: (last: RecipeWithIngredients[], pages: RecipeWithIngredients[][]) => last.length === PAGE_SIZE ? pages.length : undefined,
      staleTime: CACHE_TTL, gcTime: 15 * 60_000,
    }); } catch (e) {
      if (active.current === identity) setMutationError({ identity, message: getErrorMessage(e) });
    }
  }, [scope, storeId, identity, costKey, includeCost]);
  const loadMore = async () => {
    if (!storeId || !query.hasNextPage || query.isFetching) return false;
    await query.fetchNextPage();
    return true;
  };

  async function create(
    name: string,
    category: string,
    sellingPrice: number,
    ingredients: { ingredient_id: string; quantity: number; unit: string }[]
  ) {
    assertCanWrite();
    if (!store) return undefined;
    const recipeId = await createRecipeWithIngredients(store.id, name, category, sellingPrice, ingredients);
    if (active.current === identity) setMutationError(null);
    return recipeId;
  }

  const remove = useCallback(async (id: string, photoPath?: string | null) => {
    assertCanWrite();
    const key = queryKeys.store(scope, storeId ?? '', 'recipes', 'pages', PAGE_SIZE, costKey);
    const cancelling = queryClient.cancelQueries({ queryKey: key });
    const previous = queryClient.getQueryData<InfiniteData<RecipeWithIngredients[], number>>(key);
    const optimistic = previous ? { ...previous, pages: previous.pages.map(page => page.filter(item => item.id !== id)) } : undefined;
    const optimisticVersion = queryClient.setQueryData(key, optimistic);
    try {
      await cancelling;
      assertCanWrite();
      await deleteRecipe(id, photoPath);
      if (active.current === identity) setMutationError(null);
      return true;
    } catch (e) {
      // Roll back only this optimistic version; never replace a newer result.
      if (queryClient.getQueryData(key) === optimisticVersion) queryClient.setQueryData(key, previous);
      if (active.current === identity) setMutationError({ identity, message: getErrorMessage(e) });
      return false;
    }
  }, [scope, storeId, identity, costKey]);

  async function bulkUpdateCategory(ids: string[], category: string) {
    assertCanWrite();
    if (!storeId) return;
    await updateRecipeCategories(storeId, ids, category);
    if (active.current === identity) setMutationError(null);
  }

  return { data, loading, loadingMore, hasMore, error, refetch, loadMore, create, remove, bulkUpdateCategory,
    fetching: query.isFetching, loadMoreFailed: query.isFetchNextPageError };
}
