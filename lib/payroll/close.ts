/**
 * S22 급여 마감 화면의 순수 계산(의도 docs/intent/급여-마감-화면.md).
 * 화면 상태(단계·합계·빠진 것)와 공제 항목 표시 규칙만 둔다. 서버 호출과 금액 계산식은 lib/services/payroll.ts가 맡는다.
 */
import type { AnsweredRestDay, Employee, EmploymentType, Payroll, PayrollCloseGaps } from '../../types';
import { deductionMode, type DeductionMode } from './incomeType';
import type { PayrollDeductions } from '../services/payroll';

export type DeductionKey = keyof PayrollDeductions;

/** 명세에 보이는 공제 이름. 3.3%는 소득세·지방소득세를 합친 한 칸으로 저장돼 있다. */
export const DEDUCTION_LABELS: Record<DeductionKey, string> = {
  national_pension: '국민연금',
  health_insurance: '건강보험',
  long_term_care: '장기요양',
  employment_insurance: '고용보험',
  income_tax: '소득세',
  local_income_tax: '지방소득세',
  withholding_tax: '3.3% 원천징수',
};

const DEDUCTION_ORDER: DeductionKey[] = ['national_pension', 'health_insurance', 'long_term_care', 'employment_insurance',
  'income_tax', 'local_income_tax', 'withholding_tax'];

const MODE_KEYS: Record<DeductionMode, DeductionKey[]> = {
  insured: ['national_pension', 'health_insurance', 'long_term_care', 'employment_insurance', 'income_tax', 'local_income_tax'],
  uninsured_employee: ['income_tax', 'local_income_tax'],
  freelancer: ['withholding_tax'],
  needs_hours: [],
};

export function deductionsOf(payroll: Pick<Payroll, DeductionKey>): PayrollDeductions {
  return Object.fromEntries(DEDUCTION_ORDER.map(key => [key, Number(payroll[key]) || 0])) as unknown as PayrollDeductions;
}

export function totalDeductions(deductions: PayrollDeductions): number {
  return DEDUCTION_ORDER.reduce((sum, key) => sum + deductions[key], 0);
}

/**
 * 펼친 명세에 보일 공제 줄. 공제 방식에 맞는 칸 + 저장값이나 예상값이 0이 아닌 칸.
 * 주 근무시간이 없어 계산하지 않은 사람은 저장된 공제가 있을 때만 줄을 보인다(없으면 '확인 필요').
 */
export function visibleDeductionKeys(mode: DeductionMode, saved: PayrollDeductions, expected: PayrollDeductions | null): DeductionKey[] {
  const base = new Set(MODE_KEYS[mode]);
  return DEDUCTION_ORDER.filter(key => base.has(key) || saved[key] !== 0 || (expected?.[key] ?? 0) !== 0);
}

/** 예상값과 다른 칸(= 사람이 고친 칸). 예상값을 아직 모르면 아무것도 고친 것으로 보지 않는다. */
export function editedKeys(saved: PayrollDeductions, expected: PayrollDeductions | null): DeductionKey[] {
  if (!expected) return [];
  return DEDUCTION_ORDER.filter(key => saved[key] !== expected[key]);
}

export interface CloseRow { employee: Employee; payroll: Payroll }

/** 명세가 없거나(정규직) 근무시간이 빈(파트타이머) 사람. */
export interface SlipGapRow { kind: 'regular_slip' | 'part_minutes'; employee: Employee }
/** 퇴근을 안 찍은 날(파트타이머). 채우기 전에는 정산할 수 없다. */
export interface OpenPunchGapRow { kind: 'open_punch'; employee: Employee; work_date: string; clock_in_at: string; punch_id: string }
/** 근무표에 있는데 기록이 없는 날. 답하기 전에는 정산할 수 없다. */
export interface RestDayGapRow { kind: 'rest_day'; employee: Employee; work_date: string; start_time: string | null; end_time: string | null }
/** 한 사람의 빠진 것(모든 줄에 employee가 있다). */
export type GapRow = SlipGapRow | OpenPunchGapRow | RestDayGapRow;
/** 근무표에 있던 사람이 모두 기록이 없는 날: 한 줄로 묶어 한 번만 답한다. 한 사람이 아니라 employee 대신 employees가 있다. */
export interface StoreClosedGapRow { kind: 'store_closed_day'; work_date: string; employees: Employee[] }
/** 급여 마감 1단계의 모든 줄. */
export type CloseGapRow = GapRow | StoreClosedGapRow;

/** 그 달에 재직한 날이 있는지: 재직자, 또는 마지막 근무일이 그 달 1일 이후인 퇴사자. 마지막 근무일이 없는 예전 퇴사자는 보지 않는다. */
/** 다시 켜진 직원(재입사)은 예전 퇴사일이 남아 있어도 재직으로 본다(is_active가 참이면 resigned_on을 보지 않는다). */
function employedInMonth(employee: Employee, yearMonth: string): boolean {
  if (employee.is_active) return true;
  return employee.resigned_on != null && employee.resigned_on >= `${yearMonth}-01`;
}

/**
 * 빠진 것: 그 달에 재직한 날이 있는데 명세가 없는 사람(정규직은 명세 작성, 파트타이머는 근무시간 입력) + 근무 분이 비어 있는 파트타이머 명세.
 * 0분은 입력 완료로 본다. 마지막 근무일이 그 달 전이거나 없는 퇴사자는 명세가 없어도 빠진 것으로 보지 않는다.
 * 작성 행은 빠진 것이 아닌 명세만 둔다(근무 분이 빈 명세의 금액은 합계에 넣지 않는다).
 * 서버가 찾는 빠진 것(퇴근 없는 날·쉰 날)은 serverCloseGapRows로 따로 만든다.
 */
export function splitCloseRows(employees: Employee[], payrolls: Payroll[], yearMonth: string): { rows: CloseRow[]; gaps: GapRow[] } {
  const monthPayrolls = payrolls.filter(p => p.year_month === yearMonth);
  const byEmployee = new Map(monthPayrolls.map(p => [p.employee_id, p]));
  const gaps: GapRow[] = [];
  const rows: CloseRow[] = [];
  for (const employee of employees) {
    const payroll = byEmployee.get(employee.id);
    const isPart = employee.employment_type === 'part_time';
    const employed = employedInMonth(employee, yearMonth);
    if (!payroll) {
      if (employed) gaps.push({ employee, kind: isPart ? 'part_minutes' : 'regular_slip' });
      continue;
    }
    // 근무 분 미입력도 그 달 재직한 사람만 빠진 것으로 본다(예전 퇴사자 명세는 정산을 막지 않는다).
    if (isPart && employed && payroll.worked_minutes == null) { gaps.push({ employee, kind: 'part_minutes' }); continue; }
    rows.push({ employee, payroll });
  }
  return { rows, gaps };
}

export interface ServerCloseGapResult {
  /** 퇴근 없는 날 → 매장이 쉰 날·쉰 날(날짜순) */
  rows: CloseGapRow[];
  /** 이미 답한 쉰 날('바꾸기'용) */
  answered: (AnsweredRestDay & { employee: Employee })[];
  /** 직원 목록에 없어 줄로 만들지 못한 사람(숨기지 않고 화면이 다시 불러오게 한다) */
  unknownEmployeeIds: string[];
}

const dayKey = (employeeId: string, date: string) => `${employeeId}:${date}`;
const GAP_ORDER: Record<CloseGapRow['kind'], number> = { regular_slip: 0, part_minutes: 0, open_punch: 1, store_closed_day: 2, rest_day: 2 };
function gapSortKey(gap: CloseGapRow): string {
  const sub = gap.kind === 'store_closed_day' ? '0' : `1${gap.employee.name}`;
  return `${GAP_ORDER[gap.kind]}|${'work_date' in gap ? gap.work_date : ''}|${sub}`;
}

/**
 * get_payroll_close_gaps 결과를 1단계 줄로 바꾼다.
 * - 퇴근 없는 날은 파트타이머만(정규직은 출퇴근이 급여에 쓰이지 않아 정산을 막지 않는다).
 * - 매장이 쉰 날 후보는 한 줄로 묶고, 그날 그 사람들의 쉰 날 줄은 따로 만들지 않는다.
 * - 이미 답한 날은 쉰 날 줄에서 뺀다.
 */
export function serverCloseGapRows(gaps: PayrollCloseGaps, employees: readonly Employee[]): ServerCloseGapResult {
  const byId = new Map(employees.map(e => [e.id, e]));
  const unknown = new Set<string>();
  const find = (id: string): Employee | null => { const e = byId.get(id); if (!e) unknown.add(id); return e ?? null; };
  const rows: CloseGapRow[] = [];
  for (const punch of gaps.open_punches) {
    const employee = find(punch.employee_id);
    if (employee?.employment_type === 'part_time') {
      rows.push({ kind: 'open_punch', employee, work_date: punch.work_date, clock_in_at: punch.clock_in_at, punch_id: punch.punch_id });
    }
  }
  const folded = new Set<string>();
  for (const candidate of gaps.store_closed_candidates) {
    const members = candidate.employee_ids.map(find).filter((e): e is Employee => e !== null);
    candidate.employee_ids.forEach(id => folded.add(dayKey(id, candidate.work_date)));
    if (members.length > 0) rows.push({ kind: 'store_closed_day', work_date: candidate.work_date, employees: members });
  }
  const answeredKeys = new Set(gaps.answered.map(a => dayKey(a.employee_id, a.work_date)));
  for (const day of gaps.rest_days) {
    const key = dayKey(day.employee_id, day.work_date);
    if (folded.has(key) || answeredKeys.has(key)) continue;
    const employee = find(day.employee_id);
    if (employee) rows.push({ kind: 'rest_day', employee, work_date: day.work_date, start_time: day.start_time, end_time: day.end_time });
  }
  const answered = gaps.answered.flatMap(a => { const employee = find(a.employee_id); return employee ? [{ ...a, employee }] : []; });
  return { rows: [...rows].sort((a, b) => gapSortKey(a).localeCompare(gapSortKey(b))), answered, unknownEmployeeIds: [...unknown].sort() };
}

/** 1단계 전체 줄: 명세가 빠진 사람 다음에 서버가 찾은 줄. */
export function mergeCloseGaps(slipGaps: readonly GapRow[], serverRows: readonly CloseGapRow[]): CloseGapRow[] {
  return [...slipGaps, ...serverRows];
}

/** 목록 key: 한 사람에게 여러 날이 있어도 겹치지 않는다. */
export function closeGapKey(gap: CloseGapRow): string {
  if (gap.kind === 'store_closed_day') return `store_closed_day:${gap.work_date}`;
  if (gap.kind === 'open_punch') return `open_punch:${gap.punch_id}`;
  if (gap.kind === 'rest_day') return `rest_day:${gap.employee.id}:${gap.work_date}`;
  return `${gap.kind}:${gap.employee.id}`;
}

export interface CloseGapSummary {
  total: number;
  slips: number;
  openPunches: number;
  restDays: number;
  storeClosedDays: number;
  /** 서버가 정산을 막는 줄(퇴근 없는 날·답 안 한 쉰 날·매장이 쉰 날) */
  settleBlocking: number;
}

export function closeGapSummary(gaps: readonly CloseGapRow[]): CloseGapSummary {
  const count = (kinds: CloseGapRow['kind'][]) => gaps.filter(g => kinds.includes(g.kind)).length;
  const openPunches = count(['open_punch']);
  const restDays = count(['rest_day']);
  const storeClosedDays = count(['store_closed_day']);
  return { total: gaps.length, slips: count(['regular_slip', 'part_minutes']), openPunches, restDays, storeClosedDays,
    settleBlocking: openPunches + restDays + storeClosedDays };
}

/** '승인한 결근'의 기본 유급 여부: 파트타이머 무급, 정규직 유급('바꾸기'에서만 반대로). */
export function restDayDefaultPaid(employmentType: EmploymentType): boolean {
  return employmentType !== 'part_time';
}

export type CloseStep = 1 | 2 | 3 | 'done';

/** 빠진 것이 있으면 1단계, 모두 정산했으면 완료, 아니면 고른 단계(기본 2, 일부만 정산된 달은 3). */
export function currentStep(rows: CloseRow[], gaps: readonly CloseGapRow[], chosen: 2 | 3 | null): CloseStep {
  if (gaps.length > 0) return 1;
  if (rows.length > 0 && rows.every(r => r.payroll.is_settled)) return 'done';
  if (chosen) return chosen;
  return rows.some(r => r.payroll.is_settled) ? 3 : 2;
}

/** 진행 막대 0~1. 2단계에서는 살펴본 비율만큼 조금씩 찬다. */
export function stepProgress(step: CloseStep, seenCount: number, rowCount: number): number {
  if (step === 'done') return 1;
  if (step === 3) return 2 / 3;
  if (step === 2) return 1 / 3 + (rowCount ? seenCount / rowCount : 0) * (1 / 3) * 0.9;
  return 0;
}

export function netTotal(rows: CloseRow[]): number {
  return rows.reduce((sum, r) => sum + Number(r.payroll.net_pay), 0);
}

export function needsHours(employee: Employee): boolean {
  return deductionMode(employee) === 'needs_hours';
}

export type UncalculatedRow = CloseRow & { reason: 'hours' | 'recalc' | 'unknown' };

/**
 * 정산 전에 다시 알릴 '공제 없이 계산된' 명세. 저장된 공제가 0원이고 세전이 있을 때만 본다.
 * - hours: 지금도 주 근무시간이 없어 공제를 계산할 수 없다(정하기).
 * - recalc: 주 근무시간 등을 정한 뒤라 지금 계산하면 공제가 있다(다시 계산).
 * - unknown: 예상값을 아직 모른다(계산 중·실패). 모르면 통과시키지 않고 경고에 남긴다.
 * 예상값이 계산됐고 공제가 0원이면(공제 대상이 아닌 금액) 넣지 않는다.
 */
export function uncalculatedRows(rows: CloseRow[], expectedOf: (row: CloseRow) => PayrollDeductions | null): UncalculatedRow[] {
  return rows.flatMap((row): UncalculatedRow[] => {
    if (Number(row.payroll.gross) <= 0 || totalDeductions(deductionsOf(row.payroll)) !== 0) return [];
    if (needsHours(row.employee)) return [{ ...row, reason: 'hours' }];
    const expected = expectedOf(row);
    if (!expected) return [{ ...row, reason: 'unknown' }];
    return totalDeductions(expected) > 0 ? [{ ...row, reason: 'recalc' }] : [];
  });
}

/**
 * 홈 '급여를 마감할 날이에요' 알림을 숨길지: 그 달 명세가 있고, 보는 사람이 정산할 명세가 모두 정산됐으면 숨긴다.
 * 점장은 본인 명세를 사장이 정산하므로 빼고 판정한다(권한 표 2026-12-03 · 질문함 #22). 사장은 매장 전체 기준(skipEmployeeId=null).
 */
export function closeDayDone(payrolls: Pick<Payroll, 'employee_id' | 'is_settled'>[], skipEmployeeId: string | null): boolean {
  return payrolls.length > 0 && payrolls.filter(p => !skipEmployeeId || p.employee_id !== skipEmployeeId).every(p => p.is_settled);
}

/** 정산 요청한 명세 중 다시 불러온 뒤에도 정산 전인 사람(= 바꾸지 못한 사람). */
export function failedToSettle(requestedIds: string[], rows: CloseRow[]): CloseRow[] {
  const requested = new Set(requestedIds);
  return rows.filter(r => requested.has(r.payroll.id) && !r.payroll.is_settled);
}

/** 일용근로자 묶음 줄: 사람 수·근무 일수(사람별 날짜 합)·지급 합계. 기록이 없으면 null. */
export function dailyLaborSummary(entries: { laborer_id: string; work_date: string; gross: number }[]): { people: number; days: number; gross: number } | null {
  if (entries.length === 0) return null;
  const people = new Set(entries.map(e => e.laborer_id)).size;
  const days = new Set(entries.map(e => `${e.laborer_id}:${e.work_date}`)).size;
  return { people, days, gross: entries.reduce((sum, e) => sum + Number(e.gross), 0) };
}

export function monthNumber(yearMonth: string): number {
  return Number(yearMonth.slice(5, 7));
}

/** '11월 1일~30일' */
export function periodLabel(yearMonth: string): string {
  const [year, month] = yearMonth.split('-').map(Number);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${month}월 1일~${last}일`;
}

/** 'n명 중 m명' 같은 이름 목록: '김하늘·이도윤 님' */
export function namesOf(rows: { employee: Pick<Employee, 'name'> }[]): string {
  return `${rows.map(r => r.employee.name).join('·')} 님`;
}
