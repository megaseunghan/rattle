/**
 * S04 홈 근무표: 매장의 요일별 고정 근무. 스케줄 저장·승인은 'schedule' 무효화로 바로 반영된다.
 * 매장 구성원 누구나 동료 근무(이름·구분·요일·시간)를 받는다. 급여·연락처는 오지 않는다(get_store_crew_schedule).
 */
import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../contexts/AuthContext';
import { queryClient, queryKeys, useQueryScope } from '../query';
import { STALE_TIME } from '../query/staleTimes';
import { getStoreCrewSchedule } from '../services/schedule';

export function useHomeWeekSchedule(active: boolean, refreshKey: number) {
  const { store } = useAuth();
  const scope = useQueryScope();
  const query = useQuery({
    queryKey: queryKeys.store(scope, store?.id ?? '', 'schedule', 'store-crew'),
    queryFn: () => getStoreCrewSchedule(store!.id),
    enabled: active && !!store, staleTime: STALE_TIME.config,
  }, queryClient);
  const lastRefresh = useRef(refreshKey);
  const { refetch } = query;
  useEffect(() => {
    if (lastRefresh.current === refreshKey) return;
    lastRefresh.current = refreshKey;
    if (active && store) void refetch();
  }, [refreshKey, active, store?.id, refetch]);
  return query;
}
