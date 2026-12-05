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

/** v2 쓰기 결과(types의 AttendanceChangeResult와 같다. 화면이 쓰는 이름이라 별칭으로 남긴다). */
export type AttendanceChangeV2Data = AttendanceChangeResult;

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

/** types의 WeeklyRestEstimate와 같다(stale 포함). 화면이 쓰는 이름이라 별칭으로 남긴다. */
export type WeeklyRestEstimateV2 = WeeklyRestEstimate;
/** paid_amount: 유급으로 답한 결근 금액(파트타이머만, 모르면 null). */
export type AnsweredRestDayV2 = AnsweredRestDay & { paid_amount: number | null };
/**
 * 정산하면 내용이 지금과 달라 거절될, 아직 정산 안 된 명세. daily = 파트타이머(일별 근무를 급여에 다시 넣기),
 * regular = 정규직(명세 다시 만들기). 서버가 이 칸을 안 보내면 서비스가 []로 채운다.
 */
export interface PayrollNeedsReapply { employee_id: string; payroll_id: string; kind: 'daily' | 'regular' }
export type PayrollCloseGapsV2 = Omit<PayrollCloseGaps, 'answered'> & { answered: AnsweredRestDayV2[]; needs_reapply?: PayrollNeedsReapply[] };
/** types의 PayReductionRequest와 같다(분·금액은 number | null). 화면이 쓰는 이름이라 별칭으로 남긴다. */
export type PayReductionRequestV2 = PayReductionRequest;
