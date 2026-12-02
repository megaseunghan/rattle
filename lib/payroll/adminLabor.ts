/**
 * 인건비 관리자 화면(S05 v2 A안) 계산. 화면 없이 테스트할 수 있게 순수 함수로 둔다.
 * - 오늘까지(세전): 정규직은 급여 이력 기준 일할 누적, 파트타이머는 작성된 월 급여(일별 근무 합).
 * - 월말 예상: 정규직은 말일까지 일할, 파트타이머는 오늘까지 + 남은 근무표 × 현재 시급(내 근무 탭과 같은 계산).
 * - 알 수 없는 금액은 0원이 아니라 null이다(AGENTS.md 불완전 자료 규칙).
 */
import type { CrewSchedule, Employee, Payroll, PayrollWorkSubmission, WageHistory } from '../../types';
import { getPayrollSettlementGaps, probationDayFactor } from '../services/payroll';
import { accruedRegularPayroll, regularEmployeesForAccrual } from '../utils/regularWages';
import { addDays, daysInMonth } from '../work/dates';
import { dayGross } from '../work/payEstimate';
import { plannedShiftFor, type ScheduleLike } from '../work/schedule';

export type PayrollStatus = 'none' | 'review' | 'settled';
export const PAYROLL_STATUS_LABEL: Record<PayrollStatus, string> = { none: '작성 전', review: '검토 필요', settled: '정산 완료' };

export interface LaborRow {
  employee: Employee;
  payroll: Payroll | undefined;
  isPart: boolean;
  /** 오늘까지(세전). 모르면 null */
  accrued: number | null;
  status: PayrollStatus;
}

export interface LaborTotals {
  regular: number | null;
  part: number;
  total: number | null;
  regularCount: number;
  partCount: number;
}

export interface LaborInput {
  employees: readonly Employee[];
  /** 비활성 직원까지 포함한 전체(이전 명세 이름·이력 찾기용) */
  allEmployees: readonly Employee[];
  monthPayrolls: readonly Payroll[];
  yearMonth: string;
  now: Date;
  /** 급여 이력. 불러오는 중이거나 실패면 null — 정규직 금액을 null로 둔다 */
  history: Record<string, WageHistory[]> | null;
}

export function payrollStatus(payroll: Payroll | undefined): PayrollStatus {
  if (!payroll) return 'none';
  return payroll.is_settled ? 'settled' : 'review';
}

/** 파트타이머로 계산하는 명세(시급 명세, 일별 근무, 예전 출퇴근 기록)인지. 고용 형태가 바뀌어도 그 달 명세 기준을 따른다. */
export function partTimePayrolls(monthPayrolls: readonly Payroll[], allEmployees: readonly Employee[]): Payroll[] {
  return monthPayrolls.filter(p => p.applied_hourly_wage != null || p.daily_work_snapshot != null
    || allEmployees.some(e => e.id === p.employee_id && e.employment_type === 'part_time') || p.work_source === 'legacy_attendance');
}

function regularAccrued(employee: Employee | undefined, payroll: Payroll | undefined, input: LaborInput, asOf: Date): number | null {
  if (!input.history) return null;
  try {
    const value = accruedRegularPayroll(employee, employee ? input.history[employee.id] ?? [] : [], payroll, input.yearMonth, asOf,
      employee ? probationDayFactor(employee) : 1);
    return Number.isFinite(value) ? value : null;
  } catch { return null; }
}

export function buildLaborRows(input: LaborInput): LaborRow[] {
  const parts = partTimePayrolls(input.monthPayrolls, input.allEmployees);
  return input.employees.map(employee => {
    const payroll = input.monthPayrolls.find(row => row.employee_id === employee.id);
    const isPart = employee.employment_type === 'part_time' || parts.some(p => p.employee_id === employee.id);
    const accrued = isPart ? (payroll ? Number(payroll.gross) : null) : regularAccrued(employee, payroll, input, input.now);
    return { employee, payroll, isPart, accrued, status: payrollStatus(payroll) };
  });
}

/** 요약 카드 합계. 정규직 중 하나라도 모르면 정규직·전체를 null로 둔다(0원으로 만들지 않음). */
export function laborTotals(input: LaborInput): LaborTotals {
  const parts = partTimePayrolls(input.monthPayrolls, input.allEmployees);
  const regularEmployees = regularEmployeesForAccrual([...input.employees], parts);
  const savedRegular = input.monthPayrolls.filter(row => !parts.includes(row));
  const regularValues = [
    ...regularEmployees.map(employee => regularAccrued(employee, input.monthPayrolls.find(row => row.employee_id === employee.id), input, input.now)),
    // 목록에 없는(퇴사 등) 직원의 이번 달 정규직 명세도 합계에 넣는다.
    ...savedRegular.filter(row => !regularEmployees.some(employee => employee.id === row.employee_id))
      .map(row => regularAccrued(input.allEmployees.find(e => e.id === row.employee_id), row, input, input.now)),
  ];
  const regular = regularValues.some(value => value == null) ? null : regularValues.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const part = parts.reduce((sum, row) => sum + Number(row.gross), 0);
  const partIds = new Set(parts.map(row => row.employee_id));
  return {
    regular, part, total: regular == null ? null : regular + part,
    regularCount: input.employees.filter(e => e.employment_type !== 'part_time' && !partIds.has(e.id)).length,
    partCount: input.employees.filter(e => e.employment_type === 'part_time' || partIds.has(e.id)).length,
  };
}

/** 'YYYY-MM' 달의 말일 정오(한국 시각). 일할 계산의 기준 시각으로 쓴다. */
export function monthEndInstant(yearMonth: string): Date {
  const last = String(daysInMonth(yearMonth)).padStart(2, '0');
  return new Date(`${yearMonth}-${last}T12:00:00+09:00`);
}

function crewScheduleFor(crew: readonly CrewSchedule[], employeeId: string): ScheduleLike[] {
  return crew.filter(row => row.employee_id === employeeId)
    .map(row => ({ day_of_week: row.day_of_week, is_working: true, start_time: row.start_time, end_time: row.end_time }));
}

/** 파트타이머 한 명의 남은 근무표 금액. 근무표가 있는데 시급·길이를 모르면 null */
export function remainingScheduledGross(employee: Employee, payroll: Payroll | undefined, crew: readonly CrewSchedule[], yearMonth: string, today: string): number | null {
  const schedules = crewScheduleFor(crew, employee.id);
  if (!schedules.length) return 0;
  const recorded = new Set((payroll?.daily_work_snapshot ?? []).map(day => day.work_date));
  // 일별 근무가 없는 예전 월 합계 명세는 오늘 근무가 이미 들어 있을 수 있어 내일부터 센다.
  const from = payroll && !payroll.daily_work_snapshot ? addDays(today, 1) : today;
  const wage = employee.hourly_wage != null && Number(employee.hourly_wage) > 0 ? Number(employee.hourly_wage) : null;
  let remaining = 0;
  for (let index = 0; index < daysInMonth(yearMonth); index++) {
    const date = addDays(`${yearMonth}-01`, index);
    if (date < from || recorded.has(date)) continue;
    const shift = plannedShiftFor(schedules, date, { today, joinedAt: employee.joined_at });
    if (!shift) continue;
    if (shift.minutes == null || wage == null) return null;
    remaining += dayGross(shift.minutes, wage);
  }
  return remaining;
}

/**
 * 월말 예상(세전). 지난 달은 오늘까지와 같고, 다음 달 이후는 내지 않는다(null).
 * 이번 달 근무표를 못 불러왔으면(crew = null) null — 화면은 문장만 숨긴다.
 */
export function projectedMonthEnd(input: LaborInput & { crew: readonly CrewSchedule[] | null; today: string }): number | null {
  const current = input.today.slice(0, 7);
  if (input.yearMonth > current) return null;
  const totals = laborTotals(input);
  if (input.yearMonth < current) return totals.total;
  if (!input.crew || !input.history) return null;
  const end = monthEndInstant(input.yearMonth);
  const parts = partTimePayrolls(input.monthPayrolls, input.allEmployees);
  const regularEmployees = regularEmployeesForAccrual([...input.employees], parts);
  const savedRegular = input.monthPayrolls.filter(row => !parts.includes(row));
  const regularValues = [
    ...regularEmployees.map(employee => regularAccrued(employee, input.monthPayrolls.find(row => row.employee_id === employee.id), input, end)),
    ...savedRegular.filter(row => !regularEmployees.some(employee => employee.id === row.employee_id))
      .map(row => regularAccrued(input.allEmployees.find(e => e.id === row.employee_id), row, input, end)),
  ];
  if (regularValues.some(value => value == null)) return null;
  const partIds = new Set(parts.map(row => row.employee_id));
  const partEmployees = input.employees.filter(e => e.employment_type === 'part_time' || partIds.has(e.id));
  let remaining = 0;
  for (const employee of partEmployees) {
    const value = remainingScheduledGross(employee, input.monthPayrolls.find(row => row.employee_id === employee.id), input.crew, input.yearMonth, input.today);
    if (value == null) return null;
    remaining += value;
  }
  return regularValues.reduce<number>((sum, value) => sum + (value ?? 0), 0) + totals.part + remaining;
}

/** 매출 대비 비율(소수 첫째 자리). 매출이 없거나 0 이하이면 null */
export function revenueRatio(amount: number | null, revenue: number | null | undefined): number | null {
  if (amount == null || revenue == null || !Number.isFinite(revenue) || revenue <= 0) return null;
  return Math.round(amount / revenue * 1000) / 10;
}

export type CheckKind = 'missingRegular' | 'missingPart' | 'minutes' | 'joinedAt';
export interface CheckItem { key: string; kind: CheckKind; employee: Employee }

/** 정산 전 확인할 것 중 직원·명세로 판정하는 것(근무시간 제출·QR 기록 실패는 따로 센다). */
export function payrollCheckItems(employees: Employee[], monthPayrolls: Payroll[]): CheckItem[] {
  const { missingPayroll, missingPartTimeMinutes } = getPayrollSettlementGaps(employees, monthPayrolls);
  return [
    ...missingPayroll.map(employee => ({ key: `missing:${employee.id}`, kind: (employee.employment_type === 'part_time' ? 'missingPart' : 'missingRegular') as CheckKind, employee })),
    ...missingPartTimeMinutes.map(employee => ({ key: `minutes:${employee.id}`, kind: 'minutes' as const, employee })),
    ...employees.filter(employee => employee.is_active !== false && !employee.joined_at).map(employee => ({ key: `joined:${employee.id}`, kind: 'joinedAt' as const, employee })),
  ];
}

/** 처리할 근무시간 제출: 직원별 최신 제출이 확인 대기이거나, 확인했지만 아직 급여에 반영하지 않은 것. */
export function openSubmissionCount(rows: readonly PayrollWorkSubmission[], monthPayrolls: readonly Payroll[]): number {
  const latest = new Map<string, PayrollWorkSubmission>();
  for (const row of rows) if (!latest.has(row.employee_id)) latest.set(row.employee_id, row);
  return [...latest.values()].filter(row => row.status === 'pending'
    || (row.status === 'approved' && monthPayrolls.find(p => p.employee_id === row.employee_id)?.work_submission_id !== row.id)).length;
}
