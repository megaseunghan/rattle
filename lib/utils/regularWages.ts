import type { Employee, Payroll, WageHistory } from '../../types';

export interface RegularWageDay {
  date: string;
  base_salary: number;
  non_taxable: number;
  factor: number;
  /** 2판: 하루치 공제를 고른 날. 금액 합계에서 빠진다(비과세는 그대로). */
  deducted?: true;
}

/**
 * The stored timeline is a calculation snapshot, never a join to today's employee conditions.
 * 1판: 입사일~말일. 2판(docs/intent/결원-대타-주휴-인건비.md 「정규직 공제·퇴사」): 마지막 근무일(employment_end) 뒤 날짜는 없고,
 * 공제한 날은 deducted로 표시한다. 퇴사·공제가 없는 달은 1판으로 만든다(서버가 2판을 알기 전에도 저장되게).
 */
export interface RegularWageSnapshot {
  version: 1 | 2;
  year_month: string;
  employment_start: string | null;
  /** 2판: 그 달 안의 마지막 근무일(그 달 1일 전이면 그 날짜). 공제만 있는 달은 null */
  employment_end?: string | null;
  days: RegularWageDay[];
}
type WageEmployee = Pick<Employee, 'id' | 'store_id' | 'joined_at' | 'created_at' | 'base_salary' | 'hourly_wage' | 'non_taxable'>
  & { resigned_on?: string | null; is_active?: boolean };
const ISO_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
function monthDayCount(yearMonth: string): number {
  const [year, month] = yearMonth.split('-').map(Number);
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}
export function koreanDate(date = new Date()): string {
  return new Date(date.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
}
export function initialWageDate(employee: WageEmployee): string {
  if (employee.joined_at) return employee.joined_at;
  const created = new Date(employee.created_at);
  if (!Number.isFinite(created.getTime())) throw new Error('MISSING_EMPLOYMENT_DATE');
  return koreanDate(created);
}
export function sortWages(history: WageHistory[]): WageHistory[] {
  return [...history].sort((a, b) => a.effective_date.localeCompare(b.effective_date)
    || (a.created_at ?? '').localeCompare(b.created_at ?? '') || a.id.localeCompare(b.id));
}
/** Latest version per effective date wins. The first known rate starts at hire, not data-entry day. */
export function normalizeWageHistory(employee: WageEmployee, history: WageHistory[]): WageHistory[] {
  const byDate = new Map<string, WageHistory>();
  for (const row of sortWages(history)) byDate.set(row.effective_date, row);
  const sorted = [...byDate.values()];
  const start = initialWageDate(employee);
  if (sorted[0] && sorted[0].effective_date <= start) return sorted;
  const first = sorted[0];
  return [{ id: `baseline:${employee.id}`, employee_id: employee.id, store_id: employee.store_id,
    effective_date: start, base_salary: first ? first.base_salary : employee.base_salary,
    hourly_wage: first ? first.hourly_wage : employee.hourly_wage,
    non_taxable: first ? first.non_taxable : employee.non_taxable,
    memo: '입사일 기준 최초 급여', created_at: employee.created_at }, ...sorted];
}
/** 날짜별 지급 계수(수습 90% 등). 숫자면 모든 날짜에 같은 값을 쓴다. */
export type DayFactor = number | ((date: string) => number);
function factorAt(factor: DayFactor, date: string): number {
  const value = typeof factor === 'function' ? factor(date) : factor;
  if (!Number.isFinite(value) || value < 0) throw new Error('INVALID_WAGE_PERIOD');
  return value;
}
export interface RegularSnapshotOptions {
  /** 하루치 공제를 고른 날짜(그 달 무단결근·무급 결근 중 '빼기'로 답한 날) */
  deductedDates?: readonly string[];
}
/**
 * 그 달 안에서 의미 있는 마지막 근무일. 다음 달 이후거나 없으면 null(그 달은 퇴사 영향 없음).
 * 그 달 1일 전에 퇴사했으면 그 달 명세를 만들지 않는다(EMPLOYMENT_ENDED): 급여 마감도 그 달을 빠진 것으로 보지 않고
 * (lib/payroll/close.ts employedInMonth), 서버도 다른 달 퇴사일을 담은 스냅샷을 거절한다.
 */
function employmentEndIn(employee: WageEmployee, yearMonth: string): string | null {
  // 다시 켜진 직원(재입사)은 예전 퇴사일이 남아 있어도 보지 않는다.
  const end = employee.is_active === true ? null : employee.resigned_on;
  if (end == null) return null;
  if (!ISO_DATE.test(end)) throw new Error('INVALID_WAGE_PERIOD');
  if (end < `${yearMonth}-01`) throw new Error('EMPLOYMENT_ENDED');
  return end <= `${yearMonth}-${String(monthDayCount(yearMonth)).padStart(2, '0')}` ? end : null;
}
function rateDays(employee: WageEmployee, history: WageHistory[], yearMonth: string, factor: DayFactor, end: string | null): RegularWageDay[] {
  const start = initialWageDate(employee);
  const rates = normalizeWageHistory(employee, history);
  const days: RegularWageDay[] = [];
  for (let day = 1; day <= monthDayCount(yearMonth); day++) {
    const date = `${yearMonth}-${String(day).padStart(2, '0')}`;
    if (date < start || (end != null && date > end)) continue;
    const rate = rates.filter(row => row.effective_date <= date).at(-1);
    if (!rate || rate.base_salary == null || rate.non_taxable == null || !Number.isFinite(Number(rate.base_salary)) || !Number.isFinite(Number(rate.non_taxable)) || Number(rate.base_salary) < 0 || Number(rate.non_taxable) < 0) throw new Error('INVALID_WAGE_RATE');
    days.push({ date, base_salary: Number(rate.base_salary), non_taxable: Number(rate.non_taxable), factor: factorAt(factor, date) });
  }
  return days;
}
export function buildRegularWageSnapshot(employee: WageEmployee, history: WageHistory[], yearMonth: string, factor: DayFactor = 1,
  options: RegularSnapshotOptions = {}): RegularWageSnapshot {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(yearMonth) || (typeof factor === 'number' && (!Number.isFinite(factor) || factor < 0))) throw new Error('INVALID_WAGE_PERIOD');
  const end = employmentEndIn(employee, yearMonth);
  const days = rateDays(employee, history, yearMonth, factor, end);
  const deducted = new Set(options.deductedDates ?? []);
  const known = new Set(days.map(day => day.date));
  if ([...deducted].some(date => !known.has(date))) throw new Error('INVALID_DEDUCTED_DATE');
  const start = initialWageDate(employee);
  if (end == null && deducted.size === 0) return { version: 1, year_month: yearMonth, employment_start: start, days };
  return { version: 2, year_month: yearMonth, employment_start: start, employment_end: end,
    days: days.map(day => (deducted.has(day.date) ? { ...day, deducted: true as const } : day)) };
}
export function regularSnapshotGross(snapshot: RegularWageSnapshot, through?: string): number {
  const count = monthDayCount(snapshot.year_month);
  return Math.round(snapshot.days.reduce((sum, day) => sum + (!day.deducted && (!through || day.date <= through) ? day.base_salary * day.factor / count : 0), 0));
}
/** 2판에서 공제로 표시한 날짜(1판은 없음). */
export function regularSnapshotDeductedDates(snapshot: RegularWageSnapshot): string[] {
  return snapshot.days.filter(day => day.deducted).map(day => day.date);
}
/** 정규직 하루치 공제액: 그날 기본급 × 수습 계수 ÷ 그 달 달력 일수, 원 단위 반올림. */
export function regularDayDeduction({ baseSalary, factor, yearMonth }: { baseSalary: number; factor: number; yearMonth: string }): number {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(yearMonth) || !Number.isFinite(baseSalary) || baseSalary < 0 || !Number.isFinite(factor) || factor < 0) {
    throw new Error('INVALID_WAGE_PERIOD');
  }
  return Math.round(baseSalary * factor / monthDayCount(yearMonth));
}
/** Existing monthly slips are preserved. Legacy current-month slips use a clearly labelled day estimate. */
export function accruedRegularPayroll(employee: WageEmployee | undefined, history: WageHistory[], payroll: (Payroll & { regular_wage_snapshot?: RegularWageSnapshot | null }) | undefined,
  yearMonth: string, asOf: Date, factor: DayFactor = 1): number {
  const through = koreanDate(asOf);
  if (through.slice(0, 7) < yearMonth) return 0;
  if (payroll && through.slice(0, 7) > yearMonth) return Number(payroll.gross);
  if (payroll?.regular_wage_snapshot) return regularSnapshotGross(payroll.regular_wage_snapshot, through);
  if (payroll) {
    const [year, month] = yearMonth.split('-').map(Number);
    const monthEnd = `${yearMonth}-${new Date(Date.UTC(year, month, 0)).getUTCDate()}`;
    const start = [yearMonth + '-01', employee ? initialWageDate(employee) : yearMonth + '-01'].sort().at(-1)!;
    if (start > monthEnd || through < start) return 0;
    const fullDays = Math.round((Date.parse(monthEnd) - Date.parse(start)) / 86400000) + 1;
    const elapsed = Math.min(fullDays, Math.round((Date.parse(through) - Date.parse(start)) / 86400000) + 1);
    return Math.round(Number(payroll.gross) * elapsed / fullDays);
  }
  if (!employee) throw new Error('MISSING_EMPLOYEE');
  return regularSnapshotGross(buildRegularWageSnapshot(employee, history, yearMonth, factor), through);
}

/** Non-taxable allowance uses the saved monthly conditions, prorated for employed calendar days. */
export function regularSnapshotNonTaxable(snapshot: RegularWageSnapshot): number {
  const count = monthDayCount(snapshot.year_month);
  return Math.round(snapshot.days.reduce((sum, day) => sum + day.non_taxable / count, 0));
}

/** A historical hourly slip must not also accrue as salary after an employment-type change. */
export function regularEmployeesForAccrual(employees: Employee[], hourlyPayrolls: Payroll[]): Employee[] {
  const hourlyIds = new Set(hourlyPayrolls.map(payroll => payroll.employee_id));
  return employees.filter(employee => employee.employment_type !== 'part_time' && !hourlyIds.has(employee.id));
}
