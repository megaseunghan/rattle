/**
 * 마감한 달 급여가 줄어드는 정정의 직원 확인 훅(docs/intent/결원-대타-주휴-인건비.md 「마감 뒤 정정」).
 * 확인 요청을 보냈을 때와 직원이 답했을 때 휴대폰 알림을 내보내 달라고 서버에 알린다(실패해도 저장은 성공).
 * 동의·관리자 기록으로 정정이 반영되면 출퇴근·일별 근무·명세·손익 캐시를 다시 받는다.
 */
import { useCallback, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { queryClient } from '../query';
import { STALE_TIME } from '../query/staleTimes';
import { absenceKeys, PAY_REDUCTION_DOMAINS } from '../query/absenceKeys';
import { getPayReductionRequests, recordPayReductionConsent, respondPayReduction } from '../services/payReduction';
import {
  recordManualAttendanceV2, reviewAttendanceCorrectionV2, type AttendanceChangeV2Result,
} from '../services/attendance';
import type { AttendanceCallOptions } from '../services/attendanceTransport';
import type { CorrectionReviewV2Args, ManualAttendanceV2Args } from '../types/payrollAbsence';
import { requestSchedulePush } from '../push/schedulePush';
import { usePreviewWriteGuard } from './usePreviewWriteGuard';
import { useAbsenceSave, useAbsenceScope } from './useAbsenceSave';

/** E5(직원 확인 카드)·O9(관리자 목록): 이 매장의 정정 확인 요청, 직원 동의·거절, 관리자 동의 기록. */
export function usePayReductions(active = true) {
  const { scope, storeId, ready } = useAbsenceScope();
  const key = useMemo(() => absenceKeys.payReductions(scope, storeId), [scope, storeId]);
  const query = useQuery({ queryKey: key, queryFn: () => getPayReductionRequests(storeId),
    enabled: ready && active, staleTime: STALE_TIME.homeStatus }, queryClient);
  const { saving, run } = useAbsenceSave();
  /** 직원 본인: 동의하면 정정이 반영되고, 거절하면 사장·점장에게 알린다. data.status는 PAY_REDUCTION_OUTCOME_MESSAGES로 안내한다(cancelled 포함). */
  const respond = useCallback(async (id: string, agree: boolean) => {
    const result = await run(() => respondPayReduction(id, agree), PAY_REDUCTION_DOMAINS);
    // 서버는 직원의 거절(declined)에만 관리자 알림을 만든다. 동의·취소에는 보낼 알림이 없다.
    if (result.data.status === 'declined') void requestSchedulePush({ payReductionId: id });
    return result;
  }, [run]);
  /** 관리자: 직원에게 따로 동의를 받았다고 기록(어떻게 받았는지 1~1000자). 정정이 반영된다. */
  const recordConsent = useCallback((id: string, note: string) =>
    run(() => recordPayReductionConsent(id, note), PAY_REDUCTION_DOMAINS), [run]);
  return { requests: query.data ?? null, loading: query.isPending && ready && active, error: query.error, refetch: query.refetch,
    saving, respond, recordConsent };
}

/**
 * O9: 출퇴근 정정 승인·관리자 기록(v2). 마감한 달 급여가 줄면 confirm_required(아무것도 안 바뀜, 전·후만)를 돌려준다.
 * 화면이 '직원에게 확인 요청'을 고르면 p_send_confirm=true로 다시 불러 confirm_sent를 받고, 그때 알림을 보낸다.
 * not_ready면 서버에 v2가 아직 없다(기존 v1 함수로 처리한다). 캐시 무효화는 서비스가 한다.
 */
export function useAttendanceChangeV2() {
  const { assertCanWrite } = usePreviewWriteGuard();
  const [saving, setSaving] = useState(false);
  const settle = useCallback(async (call: () => Promise<AttendanceChangeV2Result>) => {
    assertCanWrite();
    setSaving(true);
    try {
      const result = await call();
      if (result.status === 'success' && result.data.status === 'confirm_sent' && result.data.confirmation_id) {
        void requestSchedulePush({ payReductionId: result.data.confirmation_id });
      }
      return result;
    } finally {
      setSaving(false);
    }
  }, [assertCanWrite]);
  const review = useCallback((args: CorrectionReviewV2Args, options?: AttendanceCallOptions) =>
    settle(() => reviewAttendanceCorrectionV2(args, options)), [settle]);
  const record = useCallback((args: ManualAttendanceV2Args, options?: AttendanceCallOptions) =>
    settle(() => recordManualAttendanceV2(args, options)), [settle]);
  return { saving, review, record };
}
