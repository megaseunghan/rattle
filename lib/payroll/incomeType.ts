import type { Employee, IncomeType } from '../../types';
import { addMonthsInclusiveEnd, daysInMonth } from './period';
import type { EmploymentInsuranceRule } from './rates';

export type { IncomeType };
/** 주 15시간(900분) 이상이면 4대보험 대상 근로자로 본다(건강보험·국민연금 판정). */
export const INSURED_WEEKLY_MINUTES = 15 * 60;
/** 고용보험이 월 보수 기준으로 바뀌는 날(고용보험법 10조 개정, 2027-01-01 시행). 그 전 입사자는 기존 적용을 유지한다. */
export const EMPLOYMENT_RULE_CHANGE_DATE = '2027-01-01';
/** 기준 미만이어도 고용보험을 적용하는 계속 근로 개월 수(고용보험법 10조 2항). */
export const EMPLOYMENT_CONTINUOUS_MONTHS = 3;

export type DeductionMode =
  | 'insured'            // 근로자, 4대보험 + 간이세액표
  | 'uninsured_employee' // 근로자, 주 15시간 미만: 4대보험 없이 간이세액표만
  | 'freelancer'         // 사업소득 3.3%
  | 'needs_hours';       // 파트타이머인데 주 근무시간이 비어 있음: 공제하지 않고 입력을 안내

export type IncomeEmployee = Pick<Employee, 'employment_type'> & {
  income_type?: IncomeType | null;
  weekly_minutes?: number | null;
};

/** 근무시간으로 3.3%를 자동 결정하지 않는다. 3.3%는 사장님이 프리랜서로 정한 경우뿐이다. */
export function deductionMode(employee: IncomeEmployee): DeductionMode {
  if (employee.income_type === 'freelancer') return 'freelancer';
  if (employee.employment_type === 'regular') return 'insured';
  if (employee.weekly_minutes == null) return 'needs_hours';
  return employee.weekly_minutes >= INSURED_WEEKLY_MINUTES ? 'insured' : 'uninsured_employee';
}

export type EmploymentInsuranceEmployee = IncomeEmployee & { joined_at?: string | null };

export interface EmploymentInsuranceContext {
  yearMonth: string;
  /** 그 달 명세의 보수(비과세 제외 과세 대상 금액) */
  monthlyPay: number;
  /** 직전 달 명세에 고용보험이 있었는지. 모르면 넘기지 않는다 */
  coveredLastMonth?: boolean;
}

/** 그 달 말일까지 입사일부터 계속 근로 3개월을 채웠는지. */
function continuousMonthsMet(joinedAt: string | null | undefined, yearMonth: string): boolean {
  if (!joinedAt) return false;
  const monthEnd = `${yearMonth}-${String(daysInMonth(yearMonth)).padStart(2, '0')}`;
  return addMonthsInclusiveEnd(joinedAt, EMPLOYMENT_CONTINUOUS_MONTHS) <= monthEnd;
}

/** 2027 전 입사했고 옛 기준(정규직 또는 주 15시간 이상)으로 적용되던 사람(법 부칙: 기존 적용 유지). */
function legacyCovered(employee: EmploymentInsuranceEmployee): boolean {
  return !!employee.joined_at && employee.joined_at < EMPLOYMENT_RULE_CHANGE_DATE && deductionMode(employee) === 'insured';
}

/**
 * 고용보험 적용 여부. 건강보험·국민연금 판정(deductionMode)과 따로 본다.
 * - weekly_minutes: 지금 기준(주 15시간). deductionMode가 'insured'일 때만 적용(2026 계산과 같다).
 * - monthly_pay: 그 달 보수 ≥ 기준, 입사 3개월 이상, 직전 달 적용, 2027 전 입사자 기존 적용 중 하나면 적용.
 * 판단할 자료가 없으면(주 근무시간 없음, 직전 달 적용 여부 모름) 추정하지 않고 null을 돌려준다.
 */
export function employmentInsuranceApplies(rule: EmploymentInsuranceRule, employee: EmploymentInsuranceEmployee, context: EmploymentInsuranceContext): boolean | null {
  if (employee.income_type === 'freelancer') return false;
  if (rule.kind === 'weekly_minutes') {
    if (employee.employment_type === 'regular') return true;
    if (employee.weekly_minutes == null) return null;
    return employee.weekly_minutes >= rule.min;
  }
  if (context.monthlyPay >= rule.min) return true;
  if (continuousMonthsMet(employee.joined_at, context.yearMonth) || legacyCovered(employee)) return true;
  if (context.coveredLastMonth === undefined) return null;
  return context.coveredLastMonth;
}
