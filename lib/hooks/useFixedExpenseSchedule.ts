import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { queryClient, queryKeys, useQueryScope } from '../query';
import { STALE_TIME } from '../query/staleTimes';
import { getFixedExpenseSchedule, type FixedExpenseSchedule } from '../services/fixedExpenseSchedule';
import { getErrorMessage } from '../utils/error';

/**
 * 달의 반복 고정비 발생분(5분 재사용). 비용 도메인 키라 고정비 저장(매장 무효화)·비용 화면 복귀 때 함께 다시 받는다.
 * 관리 권한 여부가 키에 들어가 사장·정규직 응답이 섞이지 않는다.
 * 정규직·(손익을 공유받은) 파트타이머는 읽기 전용 get_fixed_expense_schedule로 받는다(권한 표 ③ 2026-12-03, 20261204140000).
 */
export function useFixedExpenseSchedule(yearMonth: string, active = true) {
  const { store, canManageStore } = useAuth();
  const scope = useQueryScope();
  const storeId = store?.id;
  const isAdmin = !!canManageStore;
  const key = useMemo(() => queryKeys.store(scope, storeId ?? '', 'expenses', 'fixed-schedule', yearMonth, isAdmin), [scope, storeId, yearMonth, isAdmin]);
  const query = useQuery<FixedExpenseSchedule>({ queryKey: key, queryFn: () => getFixedExpenseSchedule(storeId!, yearMonth, isAdmin),
    enabled: active && !!storeId, staleTime: STALE_TIME.entry }, queryClient);
  const refetch = useMemo(() => async () => { await query.refetch(); }, [query.refetch]);
  const data = storeId ? query.data : undefined;
  return { data: data ?? null, loading: !!storeId && query.isPending && !query.isError,
    error: storeId && query.isError ? getErrorMessage(query.error) : null, refetch };
}
