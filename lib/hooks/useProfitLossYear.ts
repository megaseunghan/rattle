/**
 * S27 상세 손익의 한 해 월별 손익(관리자 전용). 예전 손익계산서 화면과 같은 캐시 키·조회(getYearlyProfitLoss, #176 요청 수 줄인 판)를 쓴다.
 * 서버가 거절하면(권한이 바뀐 직후 등) 자료를 비우고 denied로 알린다.
 */
import { useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../contexts/AuthContext';
import { isAccessDenied, queryClient, queryKeys, useQueryScope } from '../query';
import { getYearlyProfitLoss } from '../services/profitLoss';
import type { PlMonthRow } from '../components/profitLoss/plModel';

const CURRENT_YEAR_STALE = 30_000;
const PAST_YEAR_STALE = 300_000;

export function useProfitLossYear(year: number, enabled: boolean, currentYear: number) {
  const { store, canManageStore } = useAuth();
  const scope = useQueryScope();
  const closingTime = store?.closing_time?.slice(0, 5) ?? '23:00';
  const storeId = store?.id ?? '';
  const key = useMemo(() => queryKeys.store(scope, storeId, 'detailed-financial', closingTime, year), [scope, storeId, closingTime, year]);
  const on = enabled && !!store && canManageStore;
  const query = useQuery({
    queryKey: key, enabled: on,
    queryFn: () => getYearlyProfitLoss(storeId, year, closingTime),
    staleTime: year === currentYear ? CURRENT_YEAR_STALE : PAST_YEAR_STALE,
  }, queryClient);
  const denied = isAccessDenied(query.error);
  const refetch = useCallback(async () => {
    if (!on) return;
    await queryClient.invalidateQueries({ queryKey: key, exact: true, refetchType: 'none' });
    try { await queryClient.fetchQuery({ queryKey: key, queryFn: () => getYearlyProfitLoss(storeId, year, closingTime), staleTime: 0 }); }
    catch { /* 화면이 오류와 다시 불러오기를 보인다. */ }
  }, [on, key, storeId, year, closingTime]);
  return {
    rows: (denied ? undefined : query.data) as PlMonthRow[] | undefined,
    loading: on && query.isPending && query.fetchStatus !== 'idle',
    error: on && !!query.error && !denied ? query.error : null,
    denied: on && denied,
    refetch,
  };
}
