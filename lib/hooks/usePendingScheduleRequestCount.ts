/**
 * 홈 겹친 알림용: 처리 전 스케줄 변경 신청 수(사장·점장만, 사용자 결정 2026-12-01 Q4). 점장 본인 신청은 사장님만 처리하므로 점장 화면 수에서 뺀다.
 * 근무표 편집·요청함과 같은 쿼리 키라 승인·반려 뒤 무효화가 함께 반영된다. 조회 실패면 null(카드를 띄우지 않는다).
 */
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../contexts/AuthContext';
import { queryClient, queryKeys, useQueryScope } from '../query';
import { STALE_TIME } from '../query/staleTimes';
import { getPendingScheduleRequests } from '../services/schedule';

export function usePendingScheduleRequestCount(active: boolean): { count: number | null; refetch: () => Promise<unknown> } {
  const { store, access, canManageStore } = useAuth();
  const scope = useQueryScope();
  const storeId = store?.id ?? '';
  const query = useQuery({
    queryKey: queryKeys.store(scope, storeId, 'schedule', 'requests'),
    queryFn: () => getPendingScheduleRequests(storeId),
    enabled: active && !!store && canManageStore, staleTime: STALE_TIME.homeStatus,
  }, queryClient);
  const count = !canManageStore || !query.data ? null
    : query.data.filter(row => access.is_owner || !access.employee_id || row.employee_id !== access.employee_id).length;
  return { count, refetch: query.refetch };
}
