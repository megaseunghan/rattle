/**
 * 급여 마감 화면 훅(docs/intent/결원-대타-주휴-인건비.md 「급여 마감」「주휴」「5인 이상 안내」「상시 근로자」).
 * 조회는 매장·달을 키에 넣어 매장·달을 바꿔도 이전 응답이 섞이지 않는다. 금액은 메모리 캐시에만 있다.
 * active=false면 조회하지 않는다(더보기 바로가기 화면 관례).
 */
import { useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { queryClient } from '../query';
import { STALE_TIME } from '../query/staleTimes';
import { absenceKeys, REST_DAY_DOMAINS, WEEKLY_REST_DOMAINS } from '../query/absenceKeys';
import {
  answerRestDay, answerStoreClosedDay, confirmAllWeeklyRest, confirmWeeklyRest, getHeadcountReference, getPayrollCloseGaps,
  getPayrollCloseNotices, getWeeklyRestEstimates, isWeeklyRestChanged, type RestDayAnswerInput, type WeeklyRestConfirmInput, type WeeklyRestConfirmItem,
} from '../services/payrollClose';
import { refreshAbsenceCache, useAbsenceSave, useAbsenceScope } from './useAbsenceSave';

/** O1·O1b·O2: 마감 '빠진 것'(퇴근 없는 날·쉰 날·매장이 쉰 날 후보·이미 답한 날)과 답하기. */
export function usePayrollCloseGaps(yearMonth: string, active = true) {
  const { scope, storeId, ready } = useAbsenceScope();
  const key = useMemo(() => absenceKeys.closeGaps(scope, storeId, yearMonth), [scope, storeId, yearMonth]);
  const query = useQuery({ queryKey: key, queryFn: () => getPayrollCloseGaps(storeId, yearMonth),
    enabled: ready && active, staleTime: STALE_TIME.moneyDetail }, queryClient);
  const { saving, run } = useAbsenceSave();
  /** 쉰 날 한 칸에 답하기(kind=null이면 답 지우기). */
  const answer = useCallback((input: RestDayAnswerInput) => run(() => answerRestDay(input), REST_DAY_DOMAINS), [run]);
  /** 매장이 쉰 날로 한 번에 답하기. data는 답한 칸 수. */
  const answerStoreClosed = useCallback((workDate: string) =>
    run(() => answerStoreClosedDay(storeId, workDate), REST_DAY_DOMAINS), [run, storeId]);
  return { gaps: query.data ?? null, loading: query.isPending && ready && active, error: query.error, refetch: query.refetch,
    saving, answer, answerStoreClosed };
}

/** O3: 주휴 예상과 확인('더하기'·'모두 더하기'). */
export function useWeeklyRest(yearMonth: string, active = true) {
  const { scope, storeId, ready } = useAbsenceScope();
  const key = useMemo(() => absenceKeys.weeklyRest(scope, storeId, yearMonth), [scope, storeId, yearMonth]);
  const query = useQuery({ queryKey: key, queryFn: () => getWeeklyRestEstimates(storeId, yearMonth),
    enabled: ready && active, staleTime: STALE_TIME.moneyDetail }, queryClient);
  const { saving, run } = useAbsenceSave();
  /** 한 사람의 주휴를 더하거나(amount) 빼기(null). 새 세전으로 공제를 다시 계산해 함께 보낸다. */
  const confirm = useCallback(async (input: WeeklyRestConfirmInput) => {
    try {
      return await run(() => confirmWeeklyRest(input), WEEKLY_REST_DOMAINS);
    } catch (error) {
      // 근무가 바뀌어 거절됐으면 화면 자료(명세·예상)가 낡았다. 새로 받게 하고, 화면은 '급여에 다시 넣기'로 안내한다.
      if (isWeeklyRestChanged(error)) await refreshAbsenceCache(storeId, WEEKLY_REST_DOMAINS);
      throw error;
    }
  }, [run, storeId]);
  /**
   * 여러 사람을 차례로 더한다. 일부만 성공할 수 있으니 succeeded·failed·unknown을 나눠 보여 준다.
   * failed[].code가 'WEEKLY_REST_CHANGED'인 사람은 일별 근무를 급여에 다시 넣은 뒤 다시 확인해야 한다.
   */
  const confirmAll = useCallback((items: readonly WeeklyRestConfirmItem[]) =>
    run(() => confirmAllWeeklyRest(items), WEEKLY_REST_DOMAINS), [run]);
  return { estimates: query.data ?? null, loading: query.isPending && ready && active, error: query.error, refetch: query.refetch,
    saving, confirm, confirmAll };
}

/** O4: 마감 안내(5인 이상 매장 확인 안내·설정과 어긋난 상시 근로자 참고값). 둘 다 null이면 안내 없음. */
export function usePayrollCloseNotices(yearMonth: string, active = true) {
  const { scope, storeId, ready } = useAbsenceScope();
  const key = useMemo(() => absenceKeys.closeNotices(scope, storeId, yearMonth), [scope, storeId, yearMonth]);
  const query = useQuery({ queryKey: key, queryFn: () => getPayrollCloseNotices(storeId, yearMonth),
    enabled: ready && active, staleTime: STALE_TIME.moneyDetail }, queryClient);
  return { notices: query.data ?? null, loading: query.isPending && ready && active, error: query.error, refetch: query.refetch };
}

/** O5: 상시 근로자 설정 시트의 참고값(최근 30일 하루 평균). */
export function useHeadcountReference(active = true) {
  const { scope, storeId, ready } = useAbsenceScope();
  const key = useMemo(() => absenceKeys.headcount(scope, storeId), [scope, storeId]);
  const query = useQuery({ queryKey: key, queryFn: () => getHeadcountReference(storeId),
    enabled: ready && active, staleTime: STALE_TIME.moneyDetail }, queryClient);
  return { reference: query.data ?? null, loading: query.isPending && ready && active, error: query.error, refetch: query.refetch };
}
