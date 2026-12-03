/**
 * S27 비용 탭: 그 달 유효 비용 행(고정비 두 줄·분류별 세부)과 반복 고정비 규칙(남은 회차). 관리자 전용 서버 함수를 읽기만 한다.
 */
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../contexts/AuthContext';
import { queryClient, queryKeys, useQueryScope } from '../query';
import { STALE_TIME } from '../query/staleTimes';
import { getEffectiveExpenseRows, getRecurringFixedExpenses } from '../services/recurringFixedExpenses';

export function useFixedExpenseMonth(month: string, enabled: boolean) {
  const { store, canManageStore } = useAuth();
  const scope = useQueryScope();
  const storeId = store?.id ?? '';
  const on = enabled && !!store && canManageStore;
  const rows = useQuery({
    queryKey: queryKeys.store(scope, storeId, 'financial', 'pl-effective-expenses', month),
    queryFn: () => getEffectiveExpenseRows(storeId, month), enabled: on, staleTime: STALE_TIME.entry,
  }, queryClient);
  const rules = useQuery({
    queryKey: queryKeys.store(scope, storeId, 'financial', 'pl-recurring-rules', month),
    queryFn: () => getRecurringFixedExpenses(storeId, month), enabled: on, staleTime: STALE_TIME.entry,
  }, queryClient);
  return {
    rows: rows.data,
    rules: rules.data?.rules,
    loading: on && [rows, rules].some(query => query.isPending && query.fetchStatus !== 'idle'),
    error: on && (!!rows.error || !!rules.error),
    refetch: async () => { await Promise.all([rows.refetch(), rules.refetch()]); },
  };
}
