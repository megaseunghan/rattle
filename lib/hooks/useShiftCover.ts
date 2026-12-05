/**
 * 대타 훅(docs/intent/결원-대타-주휴-인건비.md 「대타」).
 * 신청·수락 뒤에는 휴대폰 알림을 내보내 달라고 서버에 알린다(실패해도 저장은 성공, 게시판과 같은 방식).
 * 저장 뒤에는 대타 상태·근무 보드/달력(예외 줄)·알림·마감 쉰 날 후보를 다시 받는다.
 */
import { useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { queryClient } from '../query';
import { STALE_TIME } from '../query/staleTimes';
import { absenceKeys, SHIFT_COVER_DOMAINS } from '../query/absenceKeys';
import { acceptShiftCover, cancelShiftCover, getMyShiftCoverState, getStoreDayExceptions, requestShiftCover } from '../services/shiftCover';
import { requestSchedulePush } from '../push/schedulePush';
import { useAbsenceSave, useAbsenceScope } from './useAbsenceSave';

/** E1~E4·M1: 내 대타(보낸 요청)와 내가 맡을 수 있는 요청, 신청·수락·취소. */
export function useShiftCover(active = true) {
  const { scope, storeId, ready } = useAbsenceScope();
  const key = useMemo(() => absenceKeys.shiftCoverState(scope, storeId), [scope, storeId]);
  const query = useQuery({ queryKey: key, queryFn: () => getMyShiftCoverState(storeId),
    enabled: ready && active, staleTime: STALE_TIME.homeStatus }, queryClient);
  const { saving, run } = useAbsenceSave();

  /** 이 날 근무의 대타 구하기. data는 새 요청 id. */
  const request = useCallback(async (workDate: string) => {
    const result = await run(() => requestShiftCover(storeId, workDate), SHIFT_COVER_DOMAINS);
    void requestSchedulePush({ coverRequestId: result.data });
    return result;
  }, [run, storeId]);
  /** 동료의 대타 요청 맡기. 먼저 누른 한 사람만 성공한다(나머지는 SHIFT_COVER_CLOSED 문구). */
  const accept = useCallback(async (requestId: string) => {
    const result = await run(() => acceptShiftCover(requestId), SHIFT_COVER_DOMAINS);
    void requestSchedulePush({ coverRequestId: result.data.request_id || requestId });
    return result;
  }, [run]);
  /** 내가 보낸 대타 요청 취소(아직 아무도 맡지 않았을 때만). */
  const cancel = useCallback((requestId: string) => run(() => cancelShiftCover(requestId), SHIFT_COVER_DOMAINS), [run]);

  return { state: query.data ?? null, loading: query.isPending && ready && active, error: query.error, refetch: query.refetch,
    saving, request, accept, cancel };
}

/** E4·M1·근무 보드: 기간 안의 날짜별 근무 예외(대타·쉰 날·매장이 쉰 날). 기간은 62일까지. */
export function useStoreDayExceptions(from: string, to: string, active = true) {
  const { scope, storeId, ready } = useAbsenceScope();
  const key = useMemo(() => absenceKeys.dayExceptions(scope, storeId, from, to), [scope, storeId, from, to]);
  const query = useQuery({ queryKey: key, queryFn: () => getStoreDayExceptions(storeId, from, to),
    enabled: ready && active && !!from && !!to, staleTime: STALE_TIME.homeStatus }, queryClient);
  return { exceptions: query.data ?? null, loading: query.isPending && ready && active, error: query.error, refetch: query.refetch };
}
