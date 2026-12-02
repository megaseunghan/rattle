import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { queryClient, queryKeys, useQueryScope } from '../query';
import { STALE_TIME } from '../query/staleTimes';
import { getFixedExpenseSchedule, type FixedExpenseSchedule } from '../services/fixedExpenseSchedule';
import { getErrorMessage } from '../utils/error';

/** 파트타이머는 반복 고정비 발생분을 받지 않는다. 매입·비용 화면은 파트타이머에게 경로·서버 쓰기 모두 막혀 있어(2026-12-02) 방어용 분기다. */
const NO_SCHEDULE: FixedExpenseSchedule = { occurrences: [], adoptedSourceIds: [] };
const skipRefetch = async (): Promise<void> => undefined;

/**
 * 달의 반복 고정비 발생분(5분 재사용). 비용 도메인 키라 고정비 저장(매장 무효화)·비용 화면 복귀 때 함께 다시 받는다.
 * 관리 권한 여부가 키에 들어가 사장·정규직 응답이 섞이지 않는다.
 */
export function useFixedExpenseSchedule(yearMonth: string, active = true) {
  const { store, canManageStore, storeRole } = useAuth();
  const scope = useQueryScope();
  const storeId = store?.id;
  const isAdmin = !!canManageStore;
  const skip = !isAdmin && storeRole === 'part_timer';
  const key = useMemo(() => queryKeys.store(scope, storeId ?? '', 'expenses', 'fixed-schedule', yearMonth, isAdmin), [scope, storeId, yearMonth, isAdmin]);
  const query = useQuery<FixedExpenseSchedule>({ queryKey: key, queryFn: () => getFixedExpenseSchedule(storeId!, yearMonth, isAdmin),
    enabled: active && !!storeId && !skip, staleTime: STALE_TIME.entry }, queryClient);
  const refetch = useMemo(() => (skip ? skipRefetch : async () => { await query.refetch(); }), [skip, query.refetch]);
  if (skip) return { data: storeId ? NO_SCHEDULE : null, loading: false, error: null, refetch };
  const data = storeId ? query.data : undefined;
  return { data: data ?? null, loading: !!storeId && query.isPending && !query.isError,
    error: storeId && query.isError ? getErrorMessage(query.error) : null, refetch };
}
