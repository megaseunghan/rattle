/**
 * 결원·대타·주휴 서비스·훅 전용 타입(docs/intent/결원-대타-주휴-인건비.md).
 * 서버 결과 모양은 types/index.ts에 있다. 여기에는 앱 쪽 인자·결과 묶음만 둔다.
 * 통합 계획: types/index.ts 소유자가 정리할 때 AttendanceRpcContracts에 *_v2 두 줄을 옮기고 이 파일의 같은 타입을 지운다.
 */
import type { AnsweredRestDay, AttendanceChangeResult, AttendanceRpcArgs, PayReductionRequest, PayReductionStatus, PayrollCloseGaps, WeeklyRestEstimate } from '../../types';

/** record_manual_attendance_v2 인자: 기존 인자 + 마감한 달 감액이면 직원에게 확인 요청을 보낼지 */
export type ManualAttendanceV2Args = AttendanceRpcArgs<'record_manual_attendance'> & { p_send_confirm: boolean };

/** review_attendance_correction_v2 인자: 기존 인자 + p_send_confirm */
export type CorrectionReviewV2Args = AttendanceRpcArgs<'review_attendance_correction'> & { p_send_confirm: boolean };

/** v2 쓰기 결과. not_ready는 서버에 v2 함수가 아직 없어 아무것도 바뀌지 않은 상태다. */
export type AttendanceChangeV2Data = AttendanceChangeResult & {
  /** 바뀐 근무일(20261206140000). 거절(p_approve=false)이면 null */
  work_date?: string | null;
};

/** respond_pay_reduction / record_pay_reduction_consent 결과 */
export interface PayReductionOutcome { status: PayReductionStatus }

/** 저장 훅 결과: 저장은 끝났고 화면 새로고침만 실패했으면 refreshRequired(다시 저장하게 하지 않는다) */
export interface AbsenceSaveResult<T> { data: T; refreshRequired: boolean }

/** 여러 명세를 차례로 저장한 결과('모두 더하기'). 일부만 성공할 수 있다. */
export interface AbsenceBatchResult {
  succeeded: string[];
  /** code: 서버 고정 코드(있을 때). 'WEEKLY_REST_CHANGED'면 급여에 다시 넣은 뒤 확인해야 한다 */
  failed: { employeeId: string; message: string; code?: string }[];
  /** 결과를 모르는 사람(응답을 못 받음). 새로고침으로 확인한다 */
  unknown: string[];
}

/**
 * 서버(20261206130000)가 더 보내는 칸. 통합 때 types/index.ts의 같은 타입에 옮긴다.
 * stale: 주휴를 더했지만 그 뒤 근무가 바뀌어 다시 확인해야 함('아직 안 더함'과 구분).
 */
export type WeeklyRestEstimateV2 = WeeklyRestEstimate & { stale: boolean };
/** paid_amount: 유급으로 답한 결근 금액(파트타이머만, 모르면 null). */
export type AnsweredRestDayV2 = AnsweredRestDay & { paid_amount: number | null };
export type PayrollCloseGapsV2 = Omit<PayrollCloseGaps, 'answered'> & { answered: AnsweredRestDayV2[] };
/** get_pay_reduction_requests 한 줄. 분·금액 칸은 서버(20261206140000)에서 비어 있을 수 있어 number | null(0원으로 바꾸지 않는다). */
export type PayReductionRequestV2 = Omit<PayReductionRequest, 'before_minutes' | 'after_minutes' | 'before_gross' | 'after_gross'> & {
  before_minutes: number | null; after_minutes: number | null; before_gross: number | null; after_gross: number | null;
};
