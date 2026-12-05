import { DailyWorkHistory, DailyWorkRecord, DailyWorkSnapshot, Employee, Payroll } from '../../types';
import { supabase } from '../supabase';
import { calculatePayroll } from './payroll';
import { invalidateCachedStore } from './cacheInvalidation';
import { UserFacingError } from '../utils/error';
import { isWageDate } from '../utils/wageCondition';
import { getPaidAbsenceTotal, getWeeklyRestEstimates } from './payrollClose';

export function parseDailyMinutes(value: string): number {
  if (!/^\d+$/.test(value.trim()) || !Number.isSafeInteger(Number(value)) || Number(value) > 1440) {
    throw new UserFacingError('하루 근무시간을 0~1,440 사이의 정수 분으로 입력해 주세요.');
  }
  return Number(value);
}
export function dailyWorkSnapshot(rows: DailyWorkRecord[]): DailyWorkSnapshot[] {
  return [...rows].sort((a, b) => a.work_date.localeCompare(b.work_date)).map(({ id, revision, work_date, worked_minutes, applied_hourly_wage, gross, status }) =>
    ({ id, revision, work_date, worked_minutes: Number(worked_minutes), applied_hourly_wage: Number(applied_hourly_wage), gross: Number(gross), status }));
}
export function dailyWorkTotals(rows: DailyWorkSnapshot[]) {
  const approved = rows.filter(row => row.status === 'approved');
  return { minutes: approved.reduce((sum, row) => sum + Number(row.worked_minutes), 0), gross: approved.reduce((sum, row) => sum + Number(row.gross), 0),
    pending: rows.filter(row => row.status !== 'approved').length };
}
function fail(error: { message?: string }) {
  const code = error.message ?? '';
  const message = code.includes('TOTAL_MISMATCH') ? '쉰 날이나 주휴 내역이 바뀌었어요. 다시 불러온 뒤 반영해 주세요.'
    // 서버는 이 코드를 정산한 달에 주휴만 뺀 세전을 보냈을 때 준다.
    : code.includes('PAYROLL_SETTLED_REDUCTION') ? '정산을 마친 달이라 주휴수당을 뺄 수 없어요. 다시 불러온 뒤 넣어 주세요.'
    : code.includes('CHANGED') ? '다른 곳에서 내역이 변경됐어요. 다시 불러온 뒤 확인해 주세요.'
    : code.includes('RATE_REQUIRED') ? '해당 날짜에 적용할 시급이 없어요. 관리자에게 시급 등록을 요청해 주세요.'
    : code.includes('REVIEW_REQUIRED') ? '모든 날짜의 근무시간을 확인한 뒤 월 급여에 반영해 주세요.'
    : code.includes('FORBIDDEN') ? '근무시간을 변경할 권한이 없어요.'
    : code.includes('LEGACY_OVERWRITE') ? '일별 기록으로 작성한 급여예요. 일별 근무시간에서 수정해 주세요.'
    : '처리하지 못했어요. 입력값과 연결 상태를 확인하고 다시 시도해 주세요.';
  throw new UserFacingError(message);
}
function monthBounds(month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new UserFacingError('대상 월을 확인해 주세요.');
  const [year, value] = month.split('-').map(Number);
  const next = value === 12 ? `${year + 1}-01` : `${year}-${String(value + 1).padStart(2, '0')}`;
  return { from: `${month}-01`, to: `${next}-01` };
}
export async function getDailyWork(storeId: string, employeeId: string, month: string): Promise<DailyWorkRecord[]> {
  const { from, to } = monthBounds(month);
  const { data, error } = await supabase.from('payroll_daily_work').select('*').eq('store_id', storeId).eq('employee_id', employeeId).gte('work_date', from).lt('work_date', to).order('work_date');
  if (error) fail(error);
  return (data ?? []) as DailyWorkRecord[];
}
export async function getDailyWorkHistory(storeId: string, employeeId: string, date: string): Promise<DailyWorkHistory[]> {
  const { data, error } = await supabase.from('payroll_daily_work_history').select('*').eq('store_id', storeId).eq('employee_id', employeeId).eq('work_date', date).order('changed_at', { ascending: false }).limit(100);
  if (error) fail(error);
  return (data ?? []) as DailyWorkHistory[];
}
export async function saveDailyWork(employeeId: string, date: string, minutes: string, note: string, revision?: number): Promise<DailyWorkRecord> {
  if (!isWageDate(date)) throw new UserFacingError('근무일을 YYYY-MM-DD 형식으로 입력해 주세요.');
  const value = parseDailyMinutes(minutes);
  if (!note.trim() || note.trim().length > 1000) throw new UserFacingError('입력 근거 또는 수정 사유를 1~1,000자로 적어 주세요.');
  const { data, error } = await supabase.rpc('save_daily_work', { p_employee_id: employeeId, p_work_date: date, p_minutes: value, p_note: note.trim(), p_revision: revision ?? null });
  if (error) fail(error);
  return data as DailyWorkRecord;
}
export async function reviewDailyWork(row: DailyWorkRecord, status: 'approved' | 'rejected', note: string): Promise<DailyWorkRecord> {
  if (status === 'rejected' && !note.trim()) throw new UserFacingError('반려 사유를 적어 주세요.');
  const { data, error } = await supabase.rpc('review_daily_work', { p_id: row.id, p_revision: row.revision, p_status: status, p_note: note.trim() });
  if (error) fail(error);
  return data as DailyWorkRecord;
}
const RATE_REQUIRED_MESSAGE = '해당 날짜에 적용할 시급이 없어요. 관리자에게 시급 등록을 요청해 주세요.';
type AppliedPayroll = Payroll & { cacheRefreshFailed?: boolean; weeklyRestReleased?: boolean };

/** 공제를 다시 계산해 반영한다. 서버가 세전 합계가 다르다고 거절하면 그 오류를 그대로 돌려준다(던지지 않는다). */
async function sendDailyPayroll(employee: Employee, month: string, snapshot: DailyWorkSnapshot[], gross: number, revision: number | null) {
  const calculated = await calculatePayroll(employee, { minutes: 0, hourlyWage: 1 }, month, gross);
  return supabase.rpc('apply_daily_payroll', { p_employee_id: employee.id, p_year_month: month, p_snapshot: snapshot, p_calculated: calculated, p_revision: revision });
}

/**
 * 일별 근무 합계를 월 명세에 반영한다. 세전 = 일별 합계 + 유급 결근 + 확인해 둔 주휴(20261206130000 apply_daily_payroll).
 * 확인해 둔 주휴는 넣어 보내 유지한다. 그 뒤 근무가 바뀌어 서버가 유지할 수 없다고(합계 불일치) 거절하면,
 * 주휴를 뺀 세전으로 한 번만 다시 보낸다(서버가 확인을 푼다 → weeklyRestReleased, 급여 마감에서 다시 더한다).
 * 둘 다 없으면 예전과 같은 요청이다.
 */
/** 더한 주휴가 지금 근무와 어긋나(stale, 또는 이번 달 주휴가 없어짐) 유지할 수 없는지. 조회 실패(권한·네트워크)는 그대로 던진다(주휴를 풀지 않는다). */
async function weeklyRestNeedsRecheck(employee: Employee, month: string): Promise<boolean> {
  const row = (await getWeeklyRestEstimates(employee.store_id, month)).find(item => item.employee_id === employee.id);
  return !row || row.stale;
}

export async function applyDailyPayroll(employee: Employee, month: string, rows: DailyWorkRecord[], previous?: Payroll): Promise<AppliedPayroll> {
  if (previous && (previous.employee_id !== employee.id || previous.store_id !== employee.store_id || previous.year_month !== month)) throw new UserFacingError('직원과 대상 월을 다시 확인해 주세요.');
  const snapshot = dailyWorkSnapshot(rows);
  const totals = dailyWorkTotals(snapshot);
  if (!snapshot.length || totals.pending) throw new UserFacingError('모든 날짜의 근무시간을 확인한 뒤 월 급여에 반영해 주세요.');
  const paid = await getPaidAbsenceTotal(employee.store_id, employee.id, month);
  if (paid === null) throw new UserFacingError(RATE_REQUIRED_MESSAGE);
  const restConfirmed = previous?.weekly_rest_pay != null;
  const rest = Number(previous?.weekly_rest_pay ?? 0);
  const revision = previous?.revision ?? null;
  let { data, error } = await sendDailyPayroll(employee, month, snapshot, totals.gross + paid + rest, revision);
  // 합계 불일치는 주휴가 '다시 확인 필요'(stale)일 때만 주휴를 빼고 한 번 더 보낸다(서버가 주휴 확인을 푼다).
  // 그 밖의 원인(유급 결근 금액이 그사이 바뀜 등)이면 주휴를 풀지 않고 다시 불러오라고 안내한다.
  if (error && restConfirmed && String(error.message ?? '').includes('DAILY_PAYROLL_TOTAL_MISMATCH')
    && await weeklyRestNeedsRecheck(employee, month)) {
    ({ data, error } = await sendDailyPayroll(employee, month, snapshot, totals.gross + paid, revision));
  }
  if (error) fail(error);
  const weeklyRestReleased = restConfirmed && (data as Payroll | null)?.weekly_rest_pay == null;
  const saved: AppliedPayroll = weeklyRestReleased ? { ...(data as Payroll), weeklyRestReleased } : data as Payroll;
  try { await invalidateCachedStore(employee.store_id); }
  catch { return { ...saved, cacheRefreshFailed: true }; }
  return saved;
}
