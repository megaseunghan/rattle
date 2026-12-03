/** S07 재고 화면: 품목 전체 + 분류별 마지막 확인 + 매장 분류 순서. */
import { useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { queryClient, queryKeys, useQueryScope } from '../query';
import { useAuth } from '../contexts/AuthContext';
import { useCategories } from './useCategories';
import { usePreviewWriteGuard } from './usePreviewWriteGuard';
import { confirmCategoryCheck, getAllIngredients, getCategoryChecks, type CategoryCheckInput } from '../services/stockChecks';
import { getErrorMessage } from '../utils/error';
import type { CategoryCheck } from '../utils/stockCheck';
import type { Ingredient } from '../../types';

const STALE_MS = 60_000;

export function useStockOverview(active = true) {
  const { store } = useAuth();
  const scope = useQueryScope();
  const storeId = store?.id ?? '';
  const { assertCanWrite } = usePreviewWriteGuard();
  const categories = useCategories();
  const itemsKey = queryKeys.store(scope, storeId, 'ingredients', 'all');
  const checksKey = queryKeys.store(scope, storeId, 'ingredient-checks');
  const itemsQuery = useQuery({
    queryKey: itemsKey, queryFn: () => getAllIngredients(storeId),
    enabled: !!storeId && active, staleTime: STALE_MS, gcTime: 15 * 60_000,
  }, queryClient);
  const checksQuery = useQuery({
    queryKey: checksKey, queryFn: () => getCategoryChecks(storeId),
    enabled: !!storeId && active, staleTime: STALE_MS, gcTime: 15 * 60_000,
  }, queryClient);
  const items: Ingredient[] = useMemo(() => (storeId ? itemsQuery.data ?? [] : []), [storeId, itemsQuery.data]);
  const checks = useMemo(() => new Map<string, CategoryCheck>((checksQuery.data ?? []).map(row => [row.category, row])), [checksQuery.data]);

  const refetch = useCallback(async () => {
    if (!storeId) return;
    await Promise.all([
      queryClient.refetchQueries({ queryKey: itemsKey, exact: true }),
      queryClient.refetchQueries({ queryKey: checksKey, exact: true }),
      categories.refetch(),
    ]);
  // 키 배열은 렌더마다 새로 만들어지므로 내용(scope·storeId)으로 고정한다.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, storeId, categories.refetch]);

  const confirm = useCallback(async (input: Omit<CategoryCheckInput, 'storeId'>) => {
    assertCanWrite();
    if (!storeId) throw new Error('STORE_REQUIRED');
    return confirmCategoryCheck({ ...input, storeId });
  }, [assertCanWrite, storeId]);

  return {
    items, checks, categoryOrder: categories.categories, categoryManager: categories,
    loading: !!storeId && itemsQuery.isPending,
    error: itemsQuery.error ? getErrorMessage(itemsQuery.error, '재고를 불러오지 못했어요.') : null,
    /** 확인 기록만 못 받으면 품목은 보이고 카드 머리에 실패를 알린다(0일·완료로 꾸미지 않음). */
    checksFailed: !!checksQuery.error,
    checksLoading: !!storeId && checksQuery.isPending,
    /** 마지막으로 자료를 받은 시각(화면 기준 시각을 다시 잡는 데 쓴다). */
    updatedAt: Math.max(itemsQuery.dataUpdatedAt, checksQuery.dataUpdatedAt),
    refetch, confirm,
  };
}
