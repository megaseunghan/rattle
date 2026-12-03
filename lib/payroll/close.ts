/**
 * S22 급여 마감 화면의 순수 계산(의도 docs/intent/급여-마감-화면.md).
 * 화면 상태(단계·합계·빠진 것)와 공제 항목 표시 규칙만 둔다. 서버 호출과 금액 계산식은 lib/services/payroll.ts가 맡는다.
 */
import type { Employee, Payroll } from '../../types';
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
export interface GapRow { employee: Employee; kind: 'regular_slip' | 'part_minutes' }

/**
 * 빠진 것: 명세가 없는 재직자(정규직은 명세 작성, 파트타이머는 근무시간 입력) + 근무 분이 비어 있는 파트타이머 명세.
 * 0분은 입력 완료로 본다. 퇴사자는 명세가 없어도 빠진 것으로 보지 않는다.
 * 작성 행은 빠진 것이 아닌 명세만 둔다(근무 분이 빈 명세의 금액은 합계에 넣지 않는다).
 */
export function splitCloseRows(employees: Employee[], payrolls: Payroll[], yearMonth: string): { rows: CloseRow[]; gaps: GapRow[] } {
  const monthPayrolls = payrolls.filter(p => p.year_month === yearMonth);
  const byEmployee = new Map(monthPayrolls.map(p => [p.employee_id, p]));
  const gaps: GapRow[] = [];
  const rows: CloseRow[] = [];
  for (const employee of employees) {
    const payroll = byEmployee.get(employee.id);
    const isPart = employee.employment_type === 'part_time';
    if (!payroll) {
      if (employee.is_active) gaps.push({ employee, kind: isPart ? 'part_minutes' : 'regular_slip' });
      continue;
    }
    // 기존 getPayrollSettlementGaps와 같이 근무 분 미입력도 재직자만 빠진 것으로 본다(퇴사자 명세는 정산을 막지 않는다).
    if (isPart && employee.is_active && payroll.worked_minutes == null) { gaps.push({ employee, kind: 'part_minutes' }); continue; }
    rows.push({ employee, payroll });
  }
  return { rows, gaps };
}

export type CloseStep = 1 | 2 | 3 | 'done';

/** 빠진 것이 있으면 1단계, 모두 정산했으면 완료, 아니면 고른 단계(기본 2, 일부만 정산된 달은 3). */
export function currentStep(rows: CloseRow[], gaps: GapRow[], chosen: 2 | 3 | null): CloseStep {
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
