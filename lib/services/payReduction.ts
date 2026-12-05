/**
 * 마감한 달 급여가 줄어드는 정정의 직원 확인(20261206140000 예정, docs/intent/결원-대타-주휴-인건비.md 「마감 뒤 정정」).
 * 정산을 한 번이라도 마친 달의 날짜를 관리자가 줄이는 쪽으로 고치면, 직원이 동의해야 반영된다.
 * 앱을 안 쓰는 직원·퇴사자는 관리자가 "동의를 받았어요"를 메모와 함께 적는다.
 */
import type { PayReductionStatus } from '../../types';
import type { PayReductionOutcome, PayReductionRequestV2 } from '../types/payrollAbsence';
import { UserFacingError } from '../utils/error';
import { callReadRpc, callWriteRpc, serverCodeIn, type ErrorTable } from './absenceRpc';

export const PAY_REDUCTION_CONFIRM_REQUIRED_MESSAGE = '정산을 마친 달이라 급여가 줄어드는 변경은 직원 확인이 필요해요.';
export const PAY_REDUCTION_NOTE_MAX = 1000;

export const PAY_REDUCTION_ERROR_MESSAGES: ErrorTable = {
  STORE_ACCESS_DENIED: '이 매장의 정정 요청을 볼 수 없어요. 매장을 다시 골라 주세요.',
  PAY_REDUCTION_FORBIDDEN: '이 정정은 처리할 수 없어요. 화면을 새로고침한 뒤 다시 확인해 주세요.',
  PAY_REDUCTION_CLOSED: '이미 처리됐거나 취소된 정정이에요.',
  PAY_REDUCTION_NOTE_REQUIRED: '동의를 어떻게 받았는지 적어 주세요.',
  PAY_REDUCTION_CONFIRM_REQUIRED: PAY_REDUCTION_CONFIRM_REQUIRED_MESSAGE,
  PAYROLL_SETTLED_REDUCTION: PAY_REDUCTION_CONFIRM_REQUIRED_MESSAGE,
};

/**
 * 처리 결과(status)별 안내. cancelled는 확인을 기다리는 사이 그 날 기록이 바뀌어 서버가 정정을 취소한 것이다(아무것도 바뀌지 않음).
 */
export const PAY_REDUCTION_OUTCOME_MESSAGES: Record<Exclude<PayReductionStatus, 'pending'>, string> = {
  confirmed: '동의했어요. 바뀐 근무로 급여에 반영했어요.',
  declined: '동의하지 않았어요. 사장님·점장님께 알렸어요.',
  admin_recorded: '동의를 받았다고 적고 급여에 반영했어요.',
  cancelled: '기록이 그사이에 바뀌어 정정이 취소됐어요. 목록을 다시 확인해 주세요.',
};

/** 서버 칸이 비어 있으면(null) 0으로 바꾸지 않는다(pay_reduction_confirmations의 분·금액 칸은 비어 있을 수 있다). */
const num = (value: unknown): number | null => (value == null || !Number.isFinite(Number(value)) ? null : Number(value));

function toRequest(row: Record<string, unknown>): PayReductionRequestV2 {
  return {
    id: String(row.id), employee_id: String(row.employee_id), employee_name: String(row.employee_name ?? ''),
    work_date: String(row.work_date),
    before_minutes: num(row.before_minutes), after_minutes: num(row.after_minutes),
    before_gross: num(row.before_gross), after_gross: num(row.after_gross),
    reason: row.reason == null ? null : String(row.reason), status: row.status as PayReductionStatus,
    requested_at: String(row.requested_at), is_mine: row.is_mine === true,
  };
}

/** 직원은 본인 것, 관리자는 매장 것. 서버 적용 전이면 빈 목록. */
export function getPayReductionRequests(storeId: string): Promise<PayReductionRequestV2[]> {
  return callReadRpc<PayReductionRequestV2[]>('get_pay_reduction_requests', { p_store_id: storeId }, () => [], PAY_REDUCTION_ERROR_MESSAGES,
    data => (Array.isArray(data) ? data.map(row => toRequest(row as Record<string, unknown>)) : []));
}

/** 직원 본인: 동의하면 그때 반영되고, 동의하지 않으면 아무것도 바뀌지 않는다(관리자에게 알림). */
export function respondPayReduction(id: string, agree: boolean): Promise<PayReductionOutcome> {
  return callWriteRpc<PayReductionOutcome>('respond_pay_reduction', { p_id: id, p_agree: agree }, PAY_REDUCTION_ERROR_MESSAGES);
}

/** 관리자: 앱을 안 쓰는 직원에게 동의를 받았다고 적고 반영한다(메모 필수). */
export async function recordPayReductionConsent(id: string, note: string): Promise<PayReductionOutcome> {
  const trimmed = note.trim();
  if (!trimmed) throw new UserFacingError(PAY_REDUCTION_ERROR_MESSAGES.PAY_REDUCTION_NOTE_REQUIRED);
  if (trimmed.length > PAY_REDUCTION_NOTE_MAX) throw new UserFacingError(`메모는 ${PAY_REDUCTION_NOTE_MAX}자까지 적을 수 있어요. 줄여 주세요.`);
  return callWriteRpc<PayReductionOutcome>('record_pay_reduction_consent', { p_id: id, p_note: trimmed }, PAY_REDUCTION_ERROR_MESSAGES);
}

/**
 * 예전 출퇴근 함수(review_attendance_correction·record_manual_attendance)가 마감한 달 감액이라 거절한 경우의 문구.
 * 해당하지 않으면 null(화면의 기존 오류 안내를 쓴다).
 */
export function payReductionErrorMessage(error: unknown): string | null {
  // 예전 출퇴근 함수 결과(AttendanceFailure.error)는 원문 없이 code만 남는다.
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 'PAY_REDUCTION_CONFIRM_REQUIRED') return PAY_REDUCTION_CONFIRM_REQUIRED_MESSAGE;
  return serverCodeIn(error, { PAY_REDUCTION_CONFIRM_REQUIRED: '' }) ? PAY_REDUCTION_CONFIRM_REQUIRED_MESSAGE : null;
}
