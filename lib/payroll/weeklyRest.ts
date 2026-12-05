import type { WeeklyRestBasis, WeeklyRestEstimate, WeeklyRestReason, WeeklyRestWeek } from '../../types';
import { durationLabel } from './duration';
import { addDays, addMonthsInclusiveEnd, weekStart } from './period';
import { weeklyRestMinutes } from './minimumWage';

/** 실제 근무 분으로 낸 주별 예상(아래 estimateWeeklyRest). 서버 계산 결과는 types의 WeeklyRestEstimate다. */
export interface ActualWeeklyRestEstimate { week_start: string; worked_minutes: number; rest_minutes: number; amount: number }

/**
 * 주휴수당을 시급과 별도로 주기로 한 파트타이머의 예상 주휴수당.
 * 실제 근무 분을 주(월~일)별로 묶어 15시간 이상인 주만 계산한다. 결근·개근 판단은 하지 않는 예상값이다.
 * 결원·주휴 규칙이 적용되는 달은 서버 계산(get_weekly_rest_estimates)을 아래 weeklyRestView로 보여 준다.
 */
export function estimateWeeklyRest(days: { date: string; minutes: number }[], hourlyWage: number): ActualWeeklyRestEstimate[] {
  const weeks = new Map<string, number>();
  for (const day of days) {
    if (!Number.isFinite(day.minutes) || day.minutes < 0) continue;
    const key = weekStart(day.date);
    weeks.set(key, (weeks.get(key) ?? 0) + day.minutes);
  }
  return [...weeks.entries()].sort(([a], [b]) => a.localeCompare(b)).flatMap(([week_start, worked]) => {
    const rest = weeklyRestMinutes(worked);
    return rest > 0 ? [{ week_start, worked_minutes: worked, rest_minutes: rest, amount: Math.round(rest * hourlyWage / 60) }] : [];
  });
}

export interface MonthWeeklyRest { amount: number; partialWeeks: number }

/**
 * 한 달 명세의 예상 주휴수당. 달 안에서 월~일이 다 들어가는 주만 계산하고,
 * 달을 넘는 주(앞뒤 달 근무를 합쳐야 판단 가능)는 partialWeeks로 세어 '확인 필요'로 안내한다.
 * 각 주의 시급은 그 주 마지막 근무일의 적용 시급이다.
 */
export function monthWeeklyRest(days: { date: string; minutes: number; hourlyWage: number }[], yearMonth: string): MonthWeeklyRest {
  const first = `${yearMonth}-01`;
  const last = addMonthsInclusiveEnd(first, 1);
  const byWeek = new Map<string, typeof days>();
  for (const day of days) {
    const key = weekStart(day.date);
    byWeek.set(key, [...(byWeek.get(key) ?? []), day]);
  }
  let amount = 0;
  let partialWeeks = 0;
  for (const [start, weekDays] of byWeek) {
    if (start < first || addDays(start, 6) > last) { partialWeeks++; continue; }
    const wage = [...weekDays].sort((a, b) => a.date.localeCompare(b.date)).at(-1)!.hourlyWage;
    amount += estimateWeeklyRest(weekDays, wage).reduce((sum, week) => sum + week.amount, 0);
  }
  return { amount, partialWeeks };
}

// ─── 서버 주휴 계산(get_weekly_rest_estimates)을 화면용으로 ─────────────────────

/** 주휴 결과 이유 → 화면 문구. ok는 문구가 없다. 무단결근은 weeklyRestReasonLabel로 날짜 수를 붙인다. */
export const WEEKLY_REST_REASON_LABELS: Record<WeeklyRestReason, string | null> = {
  ok: null,
  under_15h: '주 15시간 미만',
  unexcused_absence: '무단결근',
  no_work: '일한 날 없음 · 따로 확인해 주세요',
  left_before_week_end: '주 중간에 그만둠 · 따로 확인해 주세요',
  included_in_wage: '시급에 포함',
};

/** '약속한 시간'을 어디서 가져왔는지 → 화면 문구. */
export const WEEKLY_REST_BASIS_LABELS: Record<WeeklyRestBasis, string> = {
  schedule: '근무표 기준',
  contract: '계약 시간 기준',
  actual: '실제 근무 기준',
};

/** 0원이고 사장님이 따로 확인해야 하는 이유(금액을 적을 수 있게). */
const NEEDS_CHECK: ReadonlySet<WeeklyRestReason> = new Set<WeeklyRestReason>(['no_work', 'left_before_week_end']);

/** '12/28~1/3' */
export function weekRangeLabel(start: string, end: string): string {
  const short = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
  return `${short(start)}~${short(end)}`;
}

/** 이유 문구. 무단결근은 그 주 안의 무단결근 날짜 수를 붙인다('2일 무단결근'). 날짜를 모르면 '무단결근'. */
export function weeklyRestReasonLabel(week: Pick<WeeklyRestWeek, 'reason' | 'week_start' | 'week_end'>, unexcusedDates: readonly string[] = []): string | null {
  if (week.reason !== 'unexcused_absence') return WEEKLY_REST_REASON_LABELS[week.reason];
  const count = new Set(unexcusedDates.filter(date => week.week_start <= date && date <= week.week_end)).size;
  return count > 0 ? `${count}일 무단결근` : WEEKLY_REST_REASON_LABELS.unexcused_absence;
}

export interface WeeklyRestWeekView {
  key: string;
  weekLabel: string;
  promisedLabel: string;
  basisLabel: string;
  reasonLabel: string | null;
  amount: number;
  needsCheck: boolean;
}

export interface WeeklyRestEstimateView {
  employeeId: string;
  payrollId: string | null;
  total: number;
  confirmed: boolean;
  confirmedAmount: number | null;
  edited: boolean;
  weeks: WeeklyRestWeekView[];
  needsCheckCount: number;
}

/** 한 사람의 주휴 예상을 화면용으로. unexcusedDates는 그 사람의 무단결근 날짜(get_store_day_exceptions의 absence_unexcused). */
export function weeklyRestView(estimate: WeeklyRestEstimate, unexcusedDates: readonly string[] = []): WeeklyRestEstimateView {
  const weeks = estimate.weeks.map((week): WeeklyRestWeekView => ({
    key: week.week_start,
    weekLabel: weekRangeLabel(week.week_start, week.week_end),
    promisedLabel: `주 ${durationLabel(week.promised_minutes)}`,
    basisLabel: WEEKLY_REST_BASIS_LABELS[week.basis],
    reasonLabel: weeklyRestReasonLabel(week, unexcusedDates),
    amount: week.amount,
    needsCheck: NEEDS_CHECK.has(week.reason),
  }));
  return {
    employeeId: estimate.employee_id, payrollId: estimate.payroll_id, total: estimate.total, confirmed: estimate.confirmed,
    confirmedAmount: estimate.confirmed_amount, edited: estimate.edited, weeks, needsCheckCount: weeks.filter(w => w.needsCheck).length,
  };
}

export interface WeeklyRestTotals {
  /** 서버가 계산한 예상 합계 */
  estimated: number;
  /** 더한 금액 합계. 더했다는데 금액을 모르는 사람이 있으면 null(0원으로 만들지 않는다) */
  confirmed: number | null;
  /** 명세가 있고 아직 더하지 않은 사람 수('모두 더하기' 대상) */
  toConfirmCount: number;
  /** 명세가 없어 더할 수 없는 사람 수 */
  withoutPayslipCount: number;
  /** 따로 확인해야 하는 주 수 */
  needsCheckWeeks: number;
}

export function weeklyRestTotals(estimates: readonly WeeklyRestEstimate[]): WeeklyRestTotals {
  const confirmedRows = estimates.filter(e => e.confirmed);
  const confirmed = confirmedRows.some(e => e.confirmed_amount == null)
    ? null : confirmedRows.reduce((sum, e) => sum + Number(e.confirmed_amount), 0);
  return {
    estimated: estimates.reduce((sum, e) => sum + Number(e.total), 0),
    confirmed,
    toConfirmCount: weeklyRestToConfirm(estimates).length,
    withoutPayslipCount: estimates.filter(e => e.payroll_id == null).length,
    needsCheckWeeks: estimates.reduce((sum, e) => sum + e.weeks.filter(w => NEEDS_CHECK.has(w.reason)).length, 0),
  };
}

/** '모두 더하기' 대상: 명세가 있고 아직 더하지 않은 사람. */
export function weeklyRestToConfirm<T extends Pick<WeeklyRestEstimate, 'payroll_id' | 'confirmed'>>(estimates: readonly T[]): T[] {
  return estimates.filter(e => e.payroll_id != null && !e.confirmed);
}
