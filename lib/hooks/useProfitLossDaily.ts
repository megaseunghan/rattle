/**
 * S27 일·주 막대 자료(매출·매입·비용). 새 서버 집계 없이 홈 손익 칸의 일별 계산(getHomeFinancialTimeline)을 쓴다.
 * 고른 달 끝(이번 달이면 지금) 기준 한 번 + 앞 달 끝 기준 한 번이면 고른 달과 앞 달 전체, 그 앞 달 일부가 모인다.
 * 홈과 같은 캐시 키를 써서 이번 달·지난달은 다시 받지 않는다.
 */
import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../contexts/AuthContext';
import { queryClient, queryKeys, useQueryScope, isAccessDenied } from '../query';
import { STALE_TIME } from '../query/staleTimes';
import { getHomeFinancialTimeline } from '../services/homeFinancialTimeline';
import { financialPeriod, type HomeValues } from '../utils/homeFinancialCard';
import { dailyValues } from '../components/home/profit/profitPeriods';
import { shiftMonth } from '../components/profitLoss/plModel';

/** 그 달 마지막 순간(한국 시각). */
function monthEnd(month: string): Date {
  return new Date(Date.parse(`${shiftMonth(month, 1)}-01T00:00:00+09:00`) - 1);
}

function useNow(active: boolean): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!active) return;
    setNow(new Date());
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

/**
 * @param needSameDay 이번 달 월 막대의 '지난달 같은 날' 비교만 필요할 때(고른 달 기준 한 번만 받음)
 * @param needSeries 일·주 막대가 필요할 때(앞 달 기준까지 받음)
 */
export function useProfitLossDaily(month: string, needSameDay: boolean, needSeries: boolean) {
  const { store, canManageStore } = useAuth();
  const scope = useQueryScope();
  const now = useNow(needSameDay || needSeries);
  const currentMonth = financialPeriod(now).month;
  const asOf = month >= currentMonth ? now : monthEnd(month);
  const previousAsOf = monthEnd(shiftMonth(month, -1));
  const storeId = store?.id ?? '';
  const closing = store?.closing_time ?? '23:00';
  const admin = !!store && canManageStore;
  const isCurrent = month === currentMonth;
  const main = useQuery({
    queryKey: queryKeys.store(scope, storeId, 'financial', 'home-daily', financialPeriod(asOf).date, store?.closing_time, canManageStore, isCurrent ? 'live' : 'closed'),
    queryFn: () => getHomeFinancialTimeline(storeId, closing, asOf),
    enabled: admin && (needSameDay || needSeries), staleTime: isCurrent ? STALE_TIME.financialCurrent : STALE_TIME.financialPast,
  }, queryClient);
  const before = useQuery({
    queryKey: queryKeys.store(scope, storeId, 'financial', 'home-daily', financialPeriod(previousAsOf).date, store?.closing_time, canManageStore, 'closed'),
    queryFn: () => getHomeFinancialTimeline(storeId, closing, previousAsOf),
    enabled: admin && needSeries, staleTime: STALE_TIME.financialPast,
  }, queryClient);

  const daily = useMemo(() => {
    const map = new Map<string, HomeValues>();
    const add = (values: Map<string, HomeValues>) => values.forEach((value, date) => map.set(date, value));
    const previousMonth = shiftMonth(month, -1);
    if (before.data) { add(dailyValues(shiftMonth(month, -2), before.data.previous)); add(dailyValues(previousMonth, before.data.current)); }
    if (main.data) add(dailyValues(month, main.data.current));
    return map;
  }, [month, main.data, before.data]);

  const sameDay = main.data ? { now: main.data.current.at(-1)?.values ?? null, base: main.data.previous.at(-1)?.values ?? null } : null;
  const queries = needSeries ? [main, before] : needSameDay ? [main] : [];
  return {
    daily,
    sameDay,
    today: financialPeriod(now).date,
    /** 고른 달의 마지막 날(이번 달이면 오늘) */
    endDate: isCurrent ? financialPeriod(now).date : financialPeriod(monthEnd(month)).date,
    loading: admin && queries.some(query => query.isPending && query.fetchStatus !== 'idle'),
    error: admin && queries.some(query => !!query.error),
    denied: queries.some(query => isAccessDenied(query.error)),
    /** 켜진 조회만 다시 받는다(꺼진 조회의 refetch는 TanStack v5에서 요청을 보낸다). */
    refetch: async () => { await Promise.all(queries.map(query => query.refetch())); },
  };
}
