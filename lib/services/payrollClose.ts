/**
 * 급여 마감의 쉰 날·퇴근 누락('빠진 것'), 주휴 예상·확인, 마감 안내, 상시 근로자 참고값
 * (20261206130000·20261206140000 예정, docs/intent/결원-대타-주휴-인건비.md 「정산 막기」「주휴수당」「쉰 날」「5인 이상 안내」).
 * 계산은 서버가 하고 여기서는 부르고 모양만 맞춘다. 주휴 확인만은 새 세전으로 공제를 다시 계산해 함께 보낸다
 * (apply_daily_payroll과 같은 방식, lib/services/dailyWork.ts의 applyDailyPayroll).
 */
import type {
  Employee, HeadcountReference, Payroll, PayrollCloseNotices, RestDayAnswer, RestDayAnswerKind, WeeklyRestWeek,
} from '../../types';
import type {
  AbsenceBatchResult, AnsweredRestDayV2, PayrollCloseGapsV2, PayrollNeedsReapply, WeeklyRestEstimateV2,
} from '../types/payrollAbsence';
import { supabase } from '../supabase';
import { UserFacingError } from '../utils/error';
import { regularSnapshotNonTaxable } from '../utils/regularWages';
import { calculatePayroll } from './payroll';
import {
  AbsenceServiceError, callReadRpc, callWriteRpc, isFunctionMissing, SAVE_FAILED_MESSAGE, serverCodeIn, toReadError, type ErrorTable,
} from './absenceRpc';

// answer_rest_day·answer_store_closed_day가 정산한 적 있는 달에서 급여를 줄이는 답을 거절할 때. 쉰 날 답에는 직원 확인을 요청하는 길이 없다.
const SETTLED_REDUCTION = '정산을 마친 달이라 급여가 줄어드는 쪽으로는 바꿀 수 없어요.';

export const PAYROLL_CLOSE_ERROR_MESSAGES: ErrorTable = {
  STORE_ACCESS_DENIED: '이 매장의 정보를 볼 수 없어요. 매장을 다시 골라 주세요.',
  PAYROLL_CLOSE_FORBIDDEN: '급여 마감은 사장님이나 점장님이 볼 수 있어요.',
  INVALID_YEAR_MONTH: '대상 월을 확인해 주세요.',
  REST_DAY_FORBIDDEN: '이 직원의 쉰 날은 사장님이 답해요. 사장님에게 요청해 주세요.',
  REST_DAY_NOT_CANDIDATE: '이미 기록이 생겼거나 답할 필요가 없는 날이에요. 새로고침해 주세요.',
  REST_DAY_INVALID: '답을 다시 골라 주세요.',
  PAYROLL_SETTLED_REDUCTION: SETTLED_REDUCTION,
  WEEKLY_REST_FORBIDDEN: '이 직원의 주휴수당은 사장님이 더해요. 사장님에게 요청해 주세요.',
  // 명세가 그사이 바뀐 경우(다시 불러오면 됨)와 근무가 바뀐 경우(급여에 다시 넣어야 함)를 서버가 같은 코드로 준다. 두 경우 모두 맞는 문구.
  WEEKLY_REST_CHANGED: '다시 불러온 뒤 다시 확인해 주세요. 근무가 바뀌었으면 급여에 다시 넣어야 해요.',
  WEEKLY_REST_INVALID: '주휴수당 금액을 다시 확인해 주세요.',
  PAYROLL_OWNER_REQUIRED: '점장 본인 급여는 사장님이 바꿔요. 사장님에게 요청해 주세요.',
  // get_paid_absence_total·apply_daily_payroll: 점장 본인 줄, 파트타이머가 아닌 직원, 없는 직원에 모두 같은 코드를 준다.
  DAILY_WORK_FORBIDDEN: '이 직원의 급여는 여기서 바꿀 수 없어요. 사장님에게 확인해 주세요.',
  PAYROLL_SETTLE_OPEN_PUNCH: '퇴근 기록이 없는 날이 있어요. 퇴근 시각을 먼저 넣어 주세요.',
  PAYROLL_SETTLE_REST_DAY_PENDING: '쉰 날을 먼저 확인해 주세요.',
};

/** 정산을 마친 달의 주휴수당을 줄이거나 풀 때 서버가 PAYROLL_SETTLED_REDUCTION으로 거절하면 보여 줄 문구. */
export const WEEKLY_REST_REDUCTION_MESSAGE = '정산을 마친 달이라 주휴수당을 줄일 수 없어요.';
const WEEKLY_REST_CONFIRM_MESSAGES: ErrorTable = { ...PAYROLL_CLOSE_ERROR_MESSAGES, PAYROLL_SETTLED_REDUCTION: WEEKLY_REST_REDUCTION_MESSAGE };

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
function assertMonth(yearMonth: string): void {
  if (!MONTH.test(yearMonth)) throw new UserFacingError('대상 월을 확인해 주세요.');
}
const list = <T>(value: unknown): T[] => (Array.isArray(value) ? value as T[] : []);
const numberOrNull = (value: unknown): number | null => (value == null ? null : Number(value));

// ─── 빠진 것(쉰 날·퇴근 누락) ─────────────────────────────────────
export const EMPTY_CLOSE_GAPS: PayrollCloseGapsV2 = Object.freeze({ open_punches: [], rest_days: [], store_closed_candidates: [], answered: [], needs_reapply: [] });

function toAnswered(row: AnsweredRestDayV2): AnsweredRestDayV2 {
  return { ...row, deduct_pay: row.deduct_pay === true, deduct_amount: numberOrNull(row.deduct_amount), paid_amount: numberOrNull(row.paid_amount) };
}

/** O1·O1b·O2: 그 달 퇴근 없는 날·쉰 날 후보·매장이 쉰 날 후보·답한 쉰 날. 서버 적용 전이면 빠진 것 없음. */
export async function getPayrollCloseGaps(storeId: string, yearMonth: string): Promise<PayrollCloseGapsV2> {
  assertMonth(yearMonth);
  return callReadRpc<PayrollCloseGapsV2>('get_payroll_close_gaps', { p_store_id: storeId, p_year_month: yearMonth },
    () => EMPTY_CLOSE_GAPS, PAYROLL_CLOSE_ERROR_MESSAGES, data => {
      const value = data as Partial<PayrollCloseGapsV2>;
      return { open_punches: list(value.open_punches), rest_days: list(value.rest_days),
        store_closed_candidates: list(value.store_closed_candidates), answered: list<AnsweredRestDayV2>(value.answered).map(toAnswered),
        needs_reapply: list<PayrollNeedsReapply>(value.needs_reapply) };
    });
}

export interface RestDayAnswerInput {
  employeeId: string;
  workDate: string;
  /** null이면 답을 지운다 */
  kind: RestDayAnswerKind | null;
  /** 승인한 결근의 유급 여부. null·생략이면 서버 기본값(파트타이머 무급, 정규직 유급) */
  isPaid?: boolean | null;
  /** 정규직 하루치 공제(무단결근·무급으로 바꾼 승인 결근에서만) */
  deduct?: boolean;
}

/** 쉰 날 한 줄에 답한다(답 지우기 포함). 지운 경우 null. */
export async function answerRestDay(input: RestDayAnswerInput): Promise<RestDayAnswer | null> {
  const data = await callWriteRpc<RestDayAnswer | null>('answer_rest_day', {
    p_employee_id: input.employeeId, p_work_date: input.workDate, p_kind: input.kind,
    p_is_paid: input.isPaid ?? null, p_deduct: input.deduct ?? false,
  }, PAYROLL_CLOSE_ERROR_MESSAGES);
  return data ? { ...data, deduct_pay: data.deduct_pay === true, deduct_amount: numberOrNull(data.deduct_amount) } : null;
}

/** 매장이 통째로 쉰 날로 한 번에 답한다. 답한 사람 수를 돌려준다. */
export async function answerStoreClosedDay(storeId: string, workDate: string): Promise<number> {
  return Number(await callWriteRpc<number>('answer_store_closed_day', { p_store_id: storeId, p_work_date: workDate }, PAYROLL_CLOSE_ERROR_MESSAGES));
}

/** 사람별 유급 결근 합계(get_paid_absence_total). 서버에 없으면 undefined(매장 전체 조회로 돌아간다). 시급을 모르면 null. */
async function paidAbsenceFromServer(employeeId: string, yearMonth: string): Promise<number | null | undefined> {
  const { data, error } = await supabase.rpc('get_paid_absence_total', { p_employee_id: employeeId, p_year_month: yearMonth });
  if (error) {
    if (isFunctionMissing(error)) return undefined;
    if (String((error as { message?: string }).message ?? '').includes('DAILY_WORK_RATE_REQUIRED')) return null;
    throw toReadError(error, PAYROLL_CLOSE_ERROR_MESSAGES);
  }
  const value = data == null ? NaN : Number(data);
  return Number.isFinite(value) ? value : null;
}

/**
 * 파트타이머 한 사람의 그 달 유급 승인 결근 합계(급여 반영 때 세전에 더한다). 금액을 모르는 날이 있으면 null(0으로 만들지 않는다).
 * 사람별 서버 함수를 먼저 쓰고, 서버에 아직 없으면 '빠진 것'의 이미 답한 날에서 더한다. 둘 다 없으면 0(유급 결근이 없던 때와 같다).
 */
export async function getPaidAbsenceTotal(storeId: string, employeeId: string, yearMonth: string): Promise<number | null> {
  assertMonth(yearMonth);
  const direct = await paidAbsenceFromServer(employeeId, yearMonth);
  if (direct !== undefined) return direct;
  const gaps = await getPayrollCloseGaps(storeId, yearMonth);
  const paid = gaps.answered.filter(row => row.employee_id === employeeId && row.kind === 'absence_approved' && row.is_paid === true);
  if (paid.some(row => row.paid_amount == null)) return null;
  return paid.reduce((sum, row) => sum + (row.paid_amount ?? 0), 0);
}

// ─── 주휴 ─────────────────────────────────────────────────────
function toWeek(row: WeeklyRestWeek): WeeklyRestWeek {
  return { ...row, promised_minutes: Number(row.promised_minutes), hourly_wage: numberOrNull(row.hourly_wage), amount: Number(row.amount) };
}
function toEstimate(row: WeeklyRestEstimateV2): WeeklyRestEstimateV2 {
  return { ...row, payroll_id: row.payroll_id ?? null, total: Number(row.total), confirmed: row.confirmed === true, stale: row.stale === true,
    confirmed_amount: numberOrNull(row.confirmed_amount), edited: row.edited === true, weeks: list<WeeklyRestWeek>(row.weeks).map(toWeek) };
}

/** O3: 사람별 주휴 예상과 주별 내역(서버 계산). 서버 적용 전이면 빈 목록. */
export async function getWeeklyRestEstimates(storeId: string, yearMonth: string): Promise<WeeklyRestEstimateV2[]> {
  assertMonth(yearMonth);
  return callReadRpc<WeeklyRestEstimateV2[]>('get_weekly_rest_estimates', { p_store_id: storeId, p_year_month: yearMonth },
    () => [], PAYROLL_CLOSE_ERROR_MESSAGES, data => list<WeeklyRestEstimateV2>(data).map(toEstimate));
}

export interface WeeklyRestConfirmInput {
  employee: Employee;
  payroll: Payroll;
  /** 더할 금액(원). null이면 확인을 푼다 */
  amount: number | null;
  /** 서버 계산과 다른 금액으로 고쳤는지 */
  edited: boolean;
}

/** 주휴를 바꾼 뒤의 세전: 지금 세전에서 이미 더한 주휴를 빼고 새 금액을 더한다. */
function grossWithWeeklyRest(payroll: Payroll, amount: number | null): number {
  return Number(payroll.gross) - Number(payroll.weekly_rest_pay ?? 0) + (amount ?? 0);
}

function assertConfirmInput({ employee, payroll, amount }: WeeklyRestConfirmInput): void {
  if (payroll.employee_id !== employee.id || payroll.store_id !== employee.store_id) throw new UserFacingError('직원과 대상 월을 다시 확인해 주세요.');
  if (amount !== null && (!Number.isSafeInteger(amount) || amount < 0)) throw new UserFacingError('주휴수당 금액을 0원 이상으로 적어 주세요.');
}

/**
 * 주휴 확인(더하기·고치기·풀기). 새 세전으로 공제를 다시 계산해 p_calculated로 함께 보낸다.
 * p_calculated 모양은 apply_daily_payroll과 같다(calculatePayroll 결과 그대로). 저장된 명세를 돌려준다.
 */
export async function confirmWeeklyRest(input: WeeklyRestConfirmInput): Promise<Payroll> {
  assertConfirmInput(input);
  const { employee, payroll, amount, edited } = input;
  const gross = grossWithWeeklyRest(payroll, amount);
  const calculated = payroll.regular_wage_snapshot
    ? await calculatePayroll({ ...employee, non_taxable: regularSnapshotNonTaxable(payroll.regular_wage_snapshot) }, undefined, payroll.year_month, gross)
    : await calculatePayroll(employee, { minutes: 0, hourlyWage: 1 }, payroll.year_month, gross);
  return callWriteRpc<Payroll>('confirm_weekly_rest', {
    p_payroll_id: payroll.id, p_revision: payroll.revision ?? null, p_amount: amount, p_edited: edited, p_calculated: calculated,
  }, WEEKLY_REST_CONFIRM_MESSAGES);
}

export interface WeeklyRestConfirmItem { employee: Employee; payroll: Payroll; amount: number }

/** '모두 더하기': 명세마다 차례로 확인한다. 하나가 실패해도 나머지는 계속하고 성공·실패·결과 모름을 나눠 돌려준다. */
export async function confirmAllWeeklyRest(items: readonly WeeklyRestConfirmItem[]): Promise<AbsenceBatchResult> {
  const result: AbsenceBatchResult = { succeeded: [], failed: [], unknown: [] };
  for (const item of items) {
    try {
      await confirmWeeklyRest({ ...item, edited: false });
      result.succeeded.push(item.employee.id);
    } catch (error) {
      // 서버 호출 오류는 모두 AbsenceServiceError다. 그 밖의 오류는 보내기 전(계산 중)에 멈춘 것이라 거절로 본다.
      if (error instanceof AbsenceServiceError && error.outcome === 'unknown') result.unknown.push(item.employee.id);
      else result.failed.push({ employeeId: item.employee.id, message: error instanceof UserFacingError ? error.message : SAVE_FAILED_MESSAGE,
        ...(error instanceof AbsenceServiceError && error.serverCode ? { code: error.serverCode } : {}) });
    }
  }
  return result;
}

// ─── 안내·상시 근로자 ───────────────────────────────────────────
const EMPTY_NOTICES = (): PayrollCloseNotices => ({ five_or_more: null, headcount: null });
const EMPTY_HEADCOUNT = (): HeadcountReference => ({ store_avg: null, owner_total_avg: null, owner_store_count: null });

/** O4·O5: 5인 이상 안내 건수와 상시 근로자 숫자(해당할 때만 값, 아니면 null). 서버 적용 전이면 안내 없음. */
export async function getPayrollCloseNotices(storeId: string, yearMonth: string): Promise<PayrollCloseNotices> {
  assertMonth(yearMonth);
  return callReadRpc<PayrollCloseNotices>('get_payroll_close_notices', { p_store_id: storeId, p_year_month: yearMonth },
    EMPTY_NOTICES, PAYROLL_CLOSE_ERROR_MESSAGES, data => ({ ...EMPTY_NOTICES(), ...(data as Partial<PayrollCloseNotices>) }));
}

/** 상시 근로자 참고값(매장 평균, 사장님에게만 매장 합산). 서버 적용 전이면 모두 null. */
export function getHeadcountReference(storeId: string): Promise<HeadcountReference> {
  return callReadRpc<HeadcountReference>('get_headcount_reference', { p_store_id: storeId }, EMPTY_HEADCOUNT, PAYROLL_CLOSE_ERROR_MESSAGES,
    data => {
      const value = data as Partial<HeadcountReference>;
      return { store_avg: numberOrNull(value.store_avg), owner_total_avg: numberOrNull(value.owner_total_avg),
        owner_store_count: numberOrNull(value.owner_store_count) };
    });
}

// ─── 정규직 공제 날짜·정산 막기 ───────────────────────────────────
const TABLE_MISSING = new Set(['42P01', 'PGRST205']);

/**
 * 정규직 명세를 만들 때 빼는 날(그 달 살아 있는 쉰 날 답 중 '하루치 빼기'를 고른 날).
 * 표가 아직 없는 서버면 공제 없음. 권한·연결 오류는 그대로 던진다(공제를 빠뜨린 명세를 만들지 않게).
 */
export async function getDeductedDates(employeeId: string, yearMonth: string): Promise<string[]> {
  assertMonth(yearMonth);
  const [year, month] = yearMonth.split('-').map(Number);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const { data, error } = await supabase.from('schedule_day_exceptions').select('work_date')
    .eq('employee_id', employeeId).eq('deduct_pay', true).is('revoked_at', null)
    .gte('work_date', `${yearMonth}-01`).lte('work_date', `${yearMonth}-${String(last).padStart(2, '0')}`)
    .order('work_date');
  if (error) {
    if (TABLE_MISSING.has(String((error as { code?: string }).code))) return [];
    throw new AbsenceServiceError('공제한 날을 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.', { code: (error as { code?: string }).code });
  }
  return [...new Set(list<{ work_date: string }>(data).map(row => row.work_date))];
}

/** 정산 완료(settlePayrolls)가 정산 막기 코드로 거절됐을 때의 문구. 해당하지 않으면 null(기존 안내를 쓴다). */
/**
 * 주휴 확인이 '근무가 바뀌었다'로 거절됐는지. 이때는 주휴만 다시 눌러도 또 거절된다.
 * 화면은 일별 근무를 급여에 다시 넣고(applyDailyPayroll) 새 예상으로 주휴를 다시 확인하게 안내한다.
 */
export function isWeeklyRestChanged(error: unknown): boolean {
  return error instanceof AbsenceServiceError && error.serverCode === 'WEEKLY_REST_CHANGED';
}

/** 정산 완료(settlePayrolls)를 서버가 막을 때의 고정 코드. 문구는 화면이 정한다. */
export const SETTLE_BLOCK_CODES = [
  'PAYROLL_SETTLE_OPEN_PUNCH', 'PAYROLL_SETTLE_REST_DAY_PENDING', 'DAILY_WORK_REVIEW_REQUIRED', 'WEEKLY_REST_CHANGED',
  'REGULAR_SNAPSHOT_DEDUCTION_MISMATCH', 'REGULAR_SNAPSHOT_EMPLOYMENT_END_MISMATCH',
] as const;
export type SettleBlockCode = typeof SETTLE_BLOCK_CODES[number];

/** 정산 완료 오류에서 막힌 이유 코드를 꺼낸다(settlePayrolls는 서버 메시지를 그대로 Error.message에 담는다). 모르면 null. */
export function settleBlockCode(error: unknown): SettleBlockCode | null {
  const message = String((error as { message?: unknown } | null | undefined)?.message ?? '');
  if (!message) return null;
  // 긴 코드부터 본다(짧은 코드가 긴 코드의 일부여도 섞이지 않게).
  return [...SETTLE_BLOCK_CODES].sort((a, b) => b.length - a.length).find(code => message.includes(code)) ?? null;
}

export function settleBlockMessage(error: unknown): string | null {
  const code = serverCodeIn(error, { PAYROLL_SETTLE_OPEN_PUNCH: '', PAYROLL_SETTLE_REST_DAY_PENDING: '' });
  return code ? PAYROLL_CLOSE_ERROR_MESSAGES[code] : null;
}
