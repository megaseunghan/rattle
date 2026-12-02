/**
 * 인건비 화면(S05) 매출 대비 비율의 분모: 그 달 매출(진행 중인 달은 오늘까지).
 * 홈 손익과 같은 서버 월 요약(get_financial_summaries_v2)을 같은 쿼리 키로 쓴다 — 새 서버 집계·추가 요청을 만들지 않는다.
 * 손익을 볼 수 없으면(canReadFinancials=false) 조회하지 않는다.
 */
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../contexts/AuthContext';
import { queryClient, useQueryScope } from '../query';
import { financialSummaryOptions } from '../query/financial';

export function useMonthRevenue(yearMonth: string, active: boolean) {
  const { store, canManageStore, canReadFinancials } = useAuth();
  const scope = useQueryScope();
  const enabled = active && !!store && canReadFinancials;
  const query = useQuery({
    ...financialSummaryOptions(scope, store?.id ?? '', store?.closing_time ?? '23:00', yearMonth, canManageStore),
    enabled,
  }, queryClient);
  const value = enabled && query.data && Number.isFinite(query.data.revenue) ? query.data.revenue : null;
  return {
    allowed: canReadFinancials,
    value,
    loading: enabled && query.data === undefined && !query.isError,
    error: enabled && query.isError,
    refetch: query.refetch,
  };
}
