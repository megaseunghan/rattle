/**
 * 휴게 기준 훅(docs/intent/결원-대타-주휴-인건비.md 「휴게」).
 * 기준 저장은 앞으로의 날짜에만 적용되므로 기준 조회만 다시 받는다.
 * '휴게 못 줬어요'는 그날 일별 근무·명세가 다시 계산되므로 금액 관련 캐시를 모두 다시 받는다.
 */
import { useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { queryClient } from '../query';
import { STALE_TIME } from '../query/staleTimes';
import { absenceKeys, BREAK_RULE_DOMAINS, BREAK_WAIVE_DOMAINS } from '../query/absenceKeys';
import { breakRuleFor, getStoreBreakRules, setDailyBreakWaived, setStoreBreakRule, type BreakRuleInput } from '../services/breakRules';
import type { BreakPayType } from '../../types';
import { useAbsenceSave, useAbsenceScope } from './useAbsenceSave';

/** O6: 매장 휴게 기준(시급제·월급제) 조회·저장. O8: '휴게 못 줬어요'. */
export function useBreakRules(active = true) {
  const { scope, storeId, ready } = useAbsenceScope();
  const key = useMemo(() => absenceKeys.breakRules(scope, storeId), [scope, storeId]);
  const query = useQuery({ queryKey: key, queryFn: () => getStoreBreakRules(storeId),
    enabled: ready && active, staleTime: STALE_TIME.config }, queryClient);
  const { saving, run } = useAbsenceSave();
  const rules = query.data ?? null;
  /** 켜져 있는 기준만. 없거나 꺼져 있으면 null. 조회 전이면 undefined. */
  const ruleFor = useCallback((payType: BreakPayType) => (rules ? breakRuleFor(rules, payType) : undefined), [rules]);
  /** 사장님만. 켜면 4시간·8시간 휴게 분(0~180)을 모두 적는다. */
  const setRule = useCallback((input: BreakRuleInput) => run(() => setStoreBreakRule(storeId, input), BREAK_RULE_DOMAINS), [run, storeId]);
  /** 그날 휴게를 주지 못했으면 waived=true(근무 분에서 휴게를 빼지 않는다). */
  const setWaived = useCallback((employeeId: string, workDate: string, waived: boolean) =>
    run(() => setDailyBreakWaived(employeeId, workDate, waived), BREAK_WAIVE_DOMAINS), [run]);
  return { rules, loading: query.isPending && ready && active, error: query.error, refetch: query.refetch,
    ruleFor, saving, setRule, setWaived };
}
