/**
 * S27 상세 손익(2026-12-02 확정 B안)의 순수 계산. 화면은 이 값을 그리기만 한다.
 * 모르는 금액은 0원으로 바꾸지 않는다(amount null + 이유). 매출 기록이 없는 달은 '매출 기록 없음'.
 */
import type { ProfitLossDetail } from '../../types/profitLossDetail';
import type { EffectiveExpenseRow, RecurringFixedExpenseRule } from '../../types/recurringExpenses';
import { sumKnown } from '../../utils/financialCoverage';
import type { HomeMetric, HomeValues } from '../../utils/homeFinancialCard';
import { sharePercents } from '../home/profit/profitBreakdown';
import { compareAmounts, weekStart, type Comparison } from '../home/profit/profitPeriods';

export type PlMetric = HomeMetric;
export type PlPeriod = 'day' | 'week' | 'month';
/** 금액이 없을 때의 이유. norev = 그 달 매출 기록이 한 건도 없음, unknown = 확인 필요. */
export type PlMissing = 'norev' | 'unknown';
export interface PlValue { amount: number | null; missing: PlMissing | null }
export interface PlMonthRow { month: number; data: ProfitLossDetail }

export const PL_METRICS: readonly PlMetric[] = ['profit', 'revenue', 'purchase', 'labor', 'expense'];
export const PL_LABELS: Record<PlMetric, string> = { profit: '영업이익', revenue: '매출', purchase: '매입', labor: '인건비', expense: '비용' };
export const PERIOD_LABELS: Record<PlPeriod, string> = { day: '일', week: '주', month: '월' };
/** 영업이익·인건비는 하루·주 단위 자료가 없어 월로만 본다(Q4). */
export function isMonthOnly(metric: PlMetric): boolean { return metric === 'profit' || metric === 'labor'; }

const known = (amount: number): PlValue => ({ amount, missing: null });
const missing = (reason: PlMissing): PlValue => ({ amount: null, missing: reason });

/** 사업주 부담(예상). 열이 없는 옛 응답(undefined)은 0, 요율을 확인 못 한 달(null)은 모름. */
export function employerOf(data: ProfitLossDetail): number | null {
  return data.employerInsurance === undefined ? 0 : data.employerInsurance;
}

/** 이 화면의 인건비 = 직원 + 파트타이머 + 일용근로자 + 사업주 부담(예상). 이익 계산 네 줄이 맞게 한다. */
export function laborWithEmployer(data: ProfitLossDetail): number | null {
  return data.laborCost == null ? null : sumKnown([data.laborCost, employerOf(data)]);
}

export function monthValue(data: ProfitLossDetail | undefined, metric: PlMetric): PlValue {
  if (!data) return missing('unknown');
  switch (metric) {
    case 'revenue': return data.hasRevenueRecords ? known(data.revenue) : missing('norev');
    case 'profit':
      if (!data.hasRevenueRecords) return missing('norev');
      return data.operatingProfit == null ? missing('unknown') : known(data.operatingProfit);
    case 'purchase': return known(data.purchaseCost);
    case 'labor': { const labor = laborWithEmployer(data); return labor == null ? missing('unknown') : known(labor); }
    case 'expense': return known(data.fixedExpense + data.variableExpense);
  }
}

export function missingText(value: PlValue): string {
  return value.missing === 'norev' ? '매출 기록 없음' : '확인 필요';
}

export function wonText(value: PlValue | number | null): string {
  const amount = typeof value === 'object' && value !== null ? value.amount : value;
  if (amount == null) return typeof value === 'object' && value !== null ? missingText(value) : '확인 필요';
  return `${amount < 0 ? '−' : ''}${Math.abs(Math.round(amount)).toLocaleString('ko-KR')}원`;
}

export interface PlBar {
  key: string;
  /** 막대 아래 이름 */
  label: string;
  /** 머리글·비교 문구의 기간 이름 */
  name: string;
  value: PlValue;
  current: boolean;
  /** 월 막대면 그 달(YYYY-MM) */
  month?: string;
  /** 끝난 달의 마지막 주처럼 한 주를 다 채우지 못한 막대. 온전한 주와 비교하지 않는다. */
  partial?: boolean;
}

const monthNumber = (month: string) => Number(month.slice(5, 7));
export function shiftMonth(month: string, offset: number): string {
  const [year, m] = month.split('-').map(Number);
  return new Date(Date.UTC(year, m - 1 + offset, 1)).toISOString().slice(0, 7);
}
export function lastDayOf(month: string): string {
  const [year, m] = month.split('-').map(Number);
  return `${month}-${String(new Date(Date.UTC(year, m, 0)).getUTCDate()).padStart(2, '0')}`;
}

/** 같은 해 안에서 고른 달까지 최대 6달(1월 앞으로는 넘어가지 않음). */
export function monthBars(rows: readonly PlMonthRow[], selected: string, currentMonth: string, metric: PlMetric, count = 6): PlBar[] {
  const year = selected.slice(0, 4);
  const last = monthNumber(selected);
  const bars: PlBar[] = [];
  for (let m = Math.max(1, last - count + 1); m <= last; m++) {
    const month = `${year}-${String(m).padStart(2, '0')}`;
    const current = month === currentMonth;
    bars.push({ key: month, month, label: current ? '이번 달' : `${m}월`, name: `${m}월`, current,
      value: monthValue(rows.find(row => row.month === m)?.data, metric) });
  }
  return bars;
}

function addDays(date: string, offset: number): string {
  return new Date(Date.parse(`${date}T12:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
}
const dayName = (date: string) => `${monthNumber(date)}월 ${Number(date.slice(8))}일`;
const shortDate = (date: string) => `${monthNumber(date)}/${Number(date.slice(8))}`;

function dailyAmount(daily: ReadonlyMap<string, HomeValues>, date: string, metric: PlMetric): number | null | undefined {
  const values = daily.get(date);
  return values ? values[metric] : undefined;
}

/** endDate로 끝나는 최근 7일. 일별 자료가 빠진 날부터 앞쪽은 보여 주지 않는다(추정하지 않음). */
export function dayBars(daily: ReadonlyMap<string, HomeValues>, endDate: string, today: string, metric: PlMetric, count = 7): PlBar[] {
  const bars: PlBar[] = [];
  for (let index = 0; index < count; index++) {
    const date = addDays(endDate, -index);
    const amount = dailyAmount(daily, date, metric);
    if (amount === undefined) { if (index === 0) continue; break; }
    const isToday = date === today;
    bars.unshift({ key: date, label: isToday ? '오늘' : `${Number(date.slice(8))}일`, name: isToday ? '오늘' : dayName(date),
      value: amount == null ? missing('unknown') : known(amount), current: isToday });
  }
  return bars;
}

function sumDays(daily: ReadonlyMap<string, HomeValues>, from: string, through: string, metric: PlMetric): number | null | undefined {
  const list: (number | null)[] = [];
  for (let date = from; date <= through; date = addDays(date, 1)) {
    const amount = dailyAmount(daily, date, metric);
    if (amount === undefined) return undefined;
    list.push(amount);
  }
  return sumKnown(list);
}

/** 월요일 시작 5주. 마지막 주는 endDate까지. 일별 자료가 빠진 주부터 앞쪽은 보여 주지 않는다. */
export function weekBars(daily: ReadonlyMap<string, HomeValues>, endDate: string, today: string, metric: PlMetric, count = 5): PlBar[] {
  const bars: PlBar[] = [];
  const lastWeek = weekStart(endDate);
  for (let index = 0; index < count; index++) {
    const start = addDays(lastWeek, -7 * index);
    const through = index === 0 ? endDate : addDays(start, 6);
    const amount = sumDays(daily, start, through, metric);
    if (amount === undefined) break;
    const current = index === 0 && endDate === today;
    const partial = !current && through !== addDays(start, 6);
    const single = partial && through === start;
    const partialLabel = single ? shortDate(start) : `${shortDate(start)}~${Number(through.slice(8))}`;
    const partialName = single ? dayName(start) : `${dayName(start)}~${Number(through.slice(8))}일`;
    bars.unshift({ key: start, label: current ? '이번 주' : partial ? partialLabel : shortDate(start),
      name: current ? '이번 주' : partial ? partialName : `${dayName(start)} 주`,
      value: amount == null ? missing('unknown') : known(amount), current, partial });
  }
  return bars;
}

/** 진행 중인 주와 비교할 지난주 같은 요일까지 합계. */
export function previousWeekSameDays(daily: ReadonlyMap<string, HomeValues>, today: string, metric: PlMetric): number | null {
  const start = addDays(weekStart(today), -7);
  return sumDays(daily, start, addDays(today, -7), metric) ?? null;
}

/** hidden = 비교 줄을 아예 두지 않음(정의가 다른 값끼리이거나 기간 길이가 달라 오해를 부르는 경우). */
export interface PlComparison { comparison: Comparison | null; label: string | null; hidden?: boolean }

/**
 * 비교 한 줄. 이번 달 막대는 지난달 같은 날까지(sameDay), 진행 중인 주는 지난주 같은 요일까지,
 * 그 밖은 바로 앞 막대와 비교한다. 비교할 값이 없으면 comparison null.
 */
export function comparisonFor(params: {
  period: PlPeriod; bars: readonly PlBar[]; index: number; metric: PlMetric;
  sameDay: { now: number | null; base: number | null } | null; weekBase: number | null;
}): PlComparison {
  const { period, bars, index, metric, sameDay, weekBase } = params;
  const bar = bars[index];
  if (!bar || bar.value.amount == null) return { comparison: null, label: null };
  // 같은 날 비교는 홈 일별 계산을 쓰는데, 일별 인건비·이익에는 사업주 부담(예상)이 없어 이 화면 금액과 정의가 다르다(교차검증 M1).
  if (bar.current && period === 'month' && (metric === 'labor' || metric === 'profit')) return { comparison: null, label: null, hidden: true };
  if (bar.partial || bars[index - 1]?.partial) return { comparison: null, label: null, hidden: true };
  if (bar.current && period === 'month' && bar.month) {
    return { comparison: sameDay ? compareAmounts(sameDay.now, sameDay.base, metric) : null,
      label: `${monthNumber(shiftMonth(bar.month, -1))}월 같은 날보다` };
  }
  if (bar.current && period === 'week') return { comparison: compareAmounts(bar.value.amount, weekBase, metric), label: '지난주 같은 요일보다' };
  const previous = bars[index - 1];
  if (!previous) return { comparison: null, label: null };
  return { comparison: compareAmounts(bar.value.amount, previous.value.amount, metric), label: `${previous.name}보다` };
}

export interface PlLine {
  key: string;
  label: string;
  amount: number | null;
  /** 기준(매출·항목 합계) 대비 % */
  percent: number | null;
  top: boolean;
  estimate: boolean;
}

function lines(entries: { key: string; label: string; amount: number | null; estimate?: boolean }[]): PlLine[] {
  const shown = entries.filter(entry => entry.amount !== 0)
    .sort((a, b) => (a.amount == null ? 1 : 0) - (b.amount == null ? 1 : 0) || (b.amount ?? 0) - (a.amount ?? 0));
  const percents = sharePercents(shown.map(entry => entry.amount));
  const best = Math.max(-1, ...percents.map(value => value ?? -1));
  const topIndex = best > 0 ? percents.indexOf(best) : -1;
  return shown.map((entry, index) => ({ key: entry.key, label: entry.label, amount: entry.amount, percent: percents[index],
    top: index === topIndex, estimate: !!entry.estimate }));
}

/** 항목 탭별 '나눠 보기' 줄. 영업이익은 profitCalc를 쓴다. */
export function breakdownLines(data: ProfitLossDetail, metric: Exclude<PlMetric, 'profit'>): PlLine[] {
  if (metric === 'revenue') {
    const manual = data.manualRevenue;
    const card = data.cardRevenue - manual.cardRevenue, cash = data.cashRevenue - manual.cashRevenue;
    const unclassified = data.revenue - data.cardRevenue - data.cashRevenue;
    return lines([
      { key: 'card', label: '카드', amount: card }, { key: 'cash', label: '현금·계좌이체', amount: cash },
      { key: 'manual', label: '직접 입력', amount: manual.total },
      ...(Math.abs(unclassified) > 0.01 ? [{ key: 'unclassified', label: '결제수단 미분류', amount: unclassified }] : []),
    ]);
  }
  if (metric === 'purchase') {
    return lines(Object.entries(data.purchaseByCategory ?? {}).map(([category, amount]) => ({ key: `purchase:${category}`, label: category, amount: amount ?? 0 })));
  }
  if (metric === 'labor') {
    return lines([
      { key: 'regular', label: data.regularHeadcount ? `직원 ${data.regularHeadcount}명` : '직원', amount: data.regularGross },
      { key: 'part', label: data.partTimeHeadcount ? `파트타이머 ${data.partTimeHeadcount}명` : '파트타이머', amount: data.partTimeGross },
      { key: 'employer', label: '사업주 부담 4대보험', amount: employerOf(data), estimate: true },
      { key: 'daily', label: '일용근로자', amount: data.dailyLaborGross ?? 0 },
    ]);
  }
  return lines([
    { key: 'expense:고정비', label: '고정비', amount: data.fixedExpense },
    { key: 'expense:공과금', label: '공과금', amount: data.utilitiesExpense },
    { key: 'expense:시설보수', label: '시설보수', amount: data.maintenanceExpense },
    { key: 'expense:마케팅', label: '마케팅', amount: data.marketingExpense },
    { key: 'expense:기타', label: '기타', amount: data.otherExpense },
    { key: 'cardFee', label: '카드 수수료', amount: data.cardFeeExpense, estimate: true },
  ]);
}

export interface ProfitCalcLine { key: PlMetric; label: string; value: PlValue; percent: number | null; ratio: number | null }

/** 이익 계산: 매출 − 매입 − 인건비 − 비용 = 영업이익. 비율·막대는 매출 대비. */
export function profitCalc(data: ProfitLossDetail): ProfitCalcLine[] {
  const revenue = monthValue(data, 'revenue').amount;
  return (['revenue', 'purchase', 'labor', 'expense', 'profit'] as const).map(key => {
    const value = monthValue(data, key);
    const usable = revenue != null && revenue > 0 && value.amount != null;
    const ratio = usable ? Math.max(0, Math.min(1, Math.abs(value.amount!) / revenue!)) : null;
    const percent = usable && key !== 'revenue' ? Math.round(value.amount! / revenue! * 100) : null;
    return { key, label: key === 'revenue' ? '매출' : key === 'profit' ? '= 영업이익' : `− ${PL_LABELS[key]}`, value,
      percent, ratio: key === 'profit' && value.amount != null && value.amount < 0 ? 0 : ratio };
  });
}

/** 세부 시트의 한 단계 아래 줄. */
export interface PlItem { key: string; label: string; amount: number; note?: string }

export function purchaseSuppliers(data: ProfitLossDetail, category: string): PlItem[] {
  return Object.entries(data.purchaseByCategorySupplier?.[category] ?? {})
    .map(([supplier, amount]) => ({ key: supplier, label: supplier, amount }))
    .sort((a, b) => b.amount - a.amount);
}

export function expenseItems(rows: readonly EffectiveExpenseRow[], category: string): PlItem[] {
  return rows.filter(row => row.category === category && Number(row.amount) !== 0)
    .map(row => ({ key: row.id, label: row.name || category, amount: Number(row.amount) }))
    .sort((a, b) => b.amount - a.amount);
}

/** 이번 달(month)을 포함해 끝 달(endMonth)까지 남은 회차. 끝 달이 없거나 지났으면 null. */
export function remainingOccurrences(month: string, endMonth: string | null | undefined): number | null {
  if (!endMonth || !/^\d{4}-\d{2}/.test(endMonth)) return null;
  const toIndex = (value: string) => Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7));
  const left = toIndex(endMonth) - toIndex(month) + 1;
  return left >= 1 ? left : null;
}

export interface FixedItem { key: string; name: string; amount: number; note: string; remaining: number | null; carried: boolean }
export interface FixedSplit { paid: FixedItem[]; pending: FixedItem[]; paidTotal: number; pendingTotal: number }

/**
 * 고정 지출 두 줄. '나간' = 그 달에 적은 고정비 + 날짜가 지난 반복 고정비,
 * '아직 안 적은(예상)' = 지난달 금액을 이어받은 것 + 날짜가 아직 안 온 반복 고정비. 합계 계산은 손익과 같다(같은 서버 행).
 */
export function splitFixed(rows: readonly EffectiveExpenseRow[], rules: readonly RecurringFixedExpenseRule[], month: string): FixedSplit {
  const ruleEnd = new Map(rules.map(rule => [rule.id, (rule.current ?? rule.latest)?.end_month ?? null]));
  const paid: FixedItem[] = [], pending: FixedItem[] = [];
  for (const row of rows) {
    if (row.category !== '고정비') continue;
    const day = row.occurred_on ? Number(row.occurred_on.slice(8, 10)) : null;
    const carried = row.origin === 'carry';
    const scheduled = row.schedule_status === 'scheduled';
    const note = carried ? '지난달 금액'
      : row.origin === 'recurring' ? (day ? (scheduled ? `매달 ${day}일 · 예정` : `매달 ${day}일`) : '매달')
      : day ? (scheduled ? `${day}일 예정` : `${day}일`) : '';
    const item: FixedItem = { key: row.id, name: row.name || '고정비', amount: Number(row.amount), note, carried,
      remaining: row.origin === 'recurring' && row.recurring_rule_id ? remainingOccurrences(month, ruleEnd.get(row.recurring_rule_id)) : null };
    (carried || scheduled ? pending : paid).push(item);
  }
  const total = (list: FixedItem[]) => list.reduce((sum, item) => sum + item.amount, 0);
  return { paid, pending, paidTotal: total(paid), pendingTotal: total(pending) };
}

/** 막대 높이 비율(0~1). 모르는 값은 null, 아는 값은 최소 비율을 둔다. */
export function barRatios(values: readonly (number | null)[], minimum = 0.03): (number | null)[] {
  const max = Math.max(0, ...values.map(value => Math.abs(value ?? 0)));
  return values.map(value => value == null ? null : max === 0 ? minimum : Math.max(minimum, Math.abs(value) / max));
}

/** 막대 위 짧은 금액. 만 원 단위, 만 원 미만은 원 단위. */
export function shortAmount(value: number | null): string {
  if (value == null) return '';
  const sign = value < 0 ? '−' : '';
  const abs = Math.abs(Math.round(value));
  if (abs < 10_000) return `${sign}${abs.toLocaleString('ko-KR')}원`;
  return `${sign}${Math.round(abs / 10_000).toLocaleString('ko-KR')}만`;
}

/** 머리글의 기간 이름. 진행 중인 달은 'n월 1일~d일'. */
export function periodTitle(bar: PlBar | undefined, period: PlPeriod, today: string): string {
  if (!bar) return '';
  if (period === 'month' && bar.current && bar.month) return `${monthNumber(bar.month)}월 1일~${Number(today.slice(8))}일`;
  if (period === 'day' && bar.current) return '오늘';
  return bar.name;
}
