/**
 * 사장·점장 화면 전용 재료 단가(서버가 정규직·파트타이머에게는 주지 않음, 20261202190000).
 * enabled가 false면 요청하지 않고 빈 목록을 돌려준다. 재료를 고치면 'ingredients' 무효화로 함께 새로 받는다.
 */
import { useQuery } from '@tanstack/react-query';
import { queryClient, queryKeys, useQueryScope } from '../query';
import { useAuth } from '../contexts/AuthContext';
import { getIngredientPrices } from '../services/ingredients';

const EMPTY: ReadonlyMap<string, number | null> = new Map();

/** ready: 단가를 받았음(받는 중·실패면 false — '단가 없음'으로 보이지 않게). */
export function useIngredientPrices(enabled: boolean): { prices: ReadonlyMap<string, number | null>; failed: boolean; ready: boolean } {
  const { store } = useAuth();
  const scope = useQueryScope();
  const storeId = store?.id ?? '';
  const query = useQuery({
    queryKey: queryKeys.store(scope, storeId, 'ingredients', 'prices'),
    queryFn: () => getIngredientPrices(storeId),
    enabled: !!storeId && enabled,
    staleTime: 60_000, gcTime: 15 * 60_000,
  }, queryClient);
  return { prices: enabled ? query.data ?? EMPTY : EMPTY, failed: enabled && !!query.error, ready: enabled && query.isSuccess };
}
