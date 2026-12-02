/**
 * S09 전체 매장(B안) 자료. 사장님이 가진 매장 전체의 달별 매출·영업이익을 한 번에 받아
 * 카드(전체·매장별)·매장별 추이가 같은 표에서 계산되게 한다.
 * 고른 달은 탭 공통 selectedMonth를 쓰고, 연도별은 이 화면 안에서만 고른 해를 가진다.
 */
import { useCallback, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { queryClient, useQueryScope, isAccessDenied } from '../query';
import { useAuth } from '../contexts/AuthContext';
import { getMultiStoreMonthGrid } from '../services/adminDashboard';
import { monthKey, neededMonths, shiftMonth, type DashboardPeriod, type SummaryGrid } from '../components/allStores/allStoresModel';

function currentMonthKey(): string {
  const now = new Date();
  return monthKey(now.getFullYear(), now.getMonth() + 1);
}

export function useAllStoresDashboard(selectedMonth: string | undefined, setSelectedMonth: (month: string) => void) {
  const { user, stores, canViewOwnerDashboard, devPreviewMode } = useAuth();
  const ownedStores = useMemo(() => canViewOwnerDashboard && devPreviewMode === 'self'
    ? stores.filter(store => store.owner_id === user?.id) : [], [stores, user?.id, canViewOwnerDashboard, devPreviewMode]);
  const currentMonth = currentMonthKey();
  const month = selectedMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(selectedMonth) && selectedMonth <= currentMonth ? selectedMonth : currentMonth;
  const [kind, setKind] = useState<'month' | 'year'>('month');
  const [year, setYear] = useState(() => Number(month.slice(0, 4)));
  const period: DashboardPeriod = kind === 'month' ? { kind, month } : { kind, year };

  const identity = useQueryScope();
  const storeScope = ownedStores.map(store => `${store.id}:${store.closing_time}`).sort().join(',');
  const months = neededMonths(period, currentMonth);
  const enabled = !!user && ownedStores.length > 0;
  const query = useQuery({
    queryKey: ['rattle', identity, 'integrated', 'financial', storeScope, 'grid', months.join(',')],
    queryFn: (): Promise<SummaryGrid> => getMultiStoreMonthGrid(ownedStores, months, identity),
    meta: { storeIds: ownedStores.map(store => store.id) }, enabled,
  }, queryClient);

  const refetch = useCallback(async () => {
    if (!enabled) return;
    // 월 요약 캐시를 먼저 무효로 해야 표를 다시 받을 때 새 요약을 읽는다(cancel → invalidate 순서).
    const filters = { predicate: (item: { queryKey: readonly unknown[] }) =>
      item.queryKey[0] === 'rattle' && item.queryKey[1] === identity && item.queryKey[3] === 'financial' };
    await queryClient.cancelQueries(filters);
    await queryClient.invalidateQueries({ ...filters, refetchType: 'none' });
    await queryClient.refetchQueries({ queryKey: ['rattle', identity, 'integrated', 'financial'], type: 'active' });
  }, [enabled, identity]);

  const canGoNext = kind === 'month' ? month < currentMonth : year < Number(currentMonth.slice(0, 4));
  const step = useCallback((delta: number) => {
    if (delta > 0 && !canGoNext) return;
    if (kind === 'month') setSelectedMonth(shiftMonth(month, delta));
    else setYear(value => value + delta);
  }, [kind, month, canGoNext, setSelectedMonth]);
  const choose = useCallback((next: DashboardPeriod) => {
    if (next.kind === 'month') { if (next.month <= currentMonth) setSelectedMonth(next.month); }
    else if (next.year <= Number(currentMonth.slice(0, 4))) setYear(next.year);
  }, [currentMonth, setSelectedMonth]);
  const changeKind = useCallback((next: 'month' | 'year', toMonth?: string) => {
    if (next === 'year') setYear(Number(month.slice(0, 4)));
    else if (toMonth && toMonth <= currentMonth) setSelectedMonth(toMonth);
    setKind(next);
  }, [month, currentMonth, setSelectedMonth]);

  // 세션 만료(JWT·PGRST30x·401)는 권한이 없는 게 아니므로 '다시 불러오기'로 보낸다.
  const failure = query.error as { code?: string; status?: number; message?: string } | null;
  const sessionError = /^PGRST30/.test(failure?.code ?? '') || failure?.status === 401 || /JWT expired/i.test(failure?.message ?? '');
  const denied = isAccessDenied(query.error) && !sessionError;
  return {
    ownedStores, period, currentMonth, canGoNext,
    grid: !enabled || denied ? null : query.data ?? null,
    enabled,
    loading: enabled && query.isPending,
    error: enabled && query.isError && !denied,
    denied,
    refetch, step, choose, changeKind,
  };
}
