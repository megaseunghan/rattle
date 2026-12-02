/**
 * 매출 달력(S25 B안) 계산. 화면은 이 결과만 그린다.
 * 직접 입력 합계 = 카드 + 현금(할인은 이미 빠진 금액이라 따로 기록만 한다). 모르는 값은 0원으로 만들지 않고 null.
 */
import type { DailySummary, ManualSale } from '../../types';
import { daysInMonth } from '../work/dates';
import { formatWon } from '../calendar/monthGrid';

export interface ManualMonthTotals {
  total: number;
  card: number;
  cash: number;
  discount: number;
  days: number;
}

export function manualSaleTotal(row: Pick<ManualSale, 'card_amount' | 'cash_amount'>): number {
  return Number(row.card_amount) + Number(row.cash_amount);
}

export function summarizeManualSales(rows: readonly ManualSale[]): ManualMonthTotals {
  return rows.reduce<ManualMonthTotals>((sum, row) => ({
    total: sum.total + manualSaleTotal(row),
    card: sum.card + Number(row.card_amount),
    cash: sum.cash + Number(row.cash_amount),
    discount: sum.discount + Number(row.discount_amount),
    days: sum.days + 1,
  }), { total: 0, card: 0, cash: 0, discount: 0, days: 0 });
}

export interface PosMonthTotals {
  total: number;
  orders: number;
  days: number;
}

export function summarizePosDays(rows: readonly DailySummary[]): PosMonthTotals {
  return rows.reduce<PosMonthTotals>((sum, row) => ({
    total: sum.total + row.totalAmount,
    orders: sum.orders + row.orderCount,
    days: sum.days + 1,
  }), { total: 0, orders: 0, days: 0 });
}

/** 진행 중인 달은 지난달 같은 날까지, 지난 달은 지난달 전체와 비교하려고 이전 달 행을 거른다. */
export function rowsUpToSameDay<T extends { date: string }>(rows: readonly T[], month: string, today: string): T[] {
  if (month !== today.slice(0, 7)) return [...rows];
  const day = Number(today.slice(8, 10));
  return rows.filter(row => Number(row.date.slice(8, 10)) <= day);
}

export interface MonthComparison {
  /** '지난달 같은 날까지보다' 같은 앞부분 */
  lead: string;
  /** '12,000원 많아요' 같은 강조 부분 */
  emphasis: string;
  /** up은 초록 강조(매출이 늘었어요). 매입·비용(쓴 돈)은 늘어도 좋은 일이 아니라 neutral(회색 강조)을 쓴다. */
  direction: 'up' | 'down' | 'same' | 'neutral';
}

/**
 * 이전 달 자료를 모르거나(조회 전·실패) 한 날도 없으면 비교하지 않는다(0원과 비교해 '많아요'로 보이지 않게).
 */
export function compareMonths(current: number, previous: number | null, previousDays: number, inProgress: boolean): MonthComparison | null {
  if (previous === null || previousDays === 0) return null;
  const base = inProgress ? '지난달 같은 날까지' : '지난달';
  const diff = current - previous;
  if (diff === 0) return { lead: inProgress ? `${base}와` : `${base}과`, emphasis: '같아요', direction: 'same' };
  return { lead: `${base}보다`, emphasis: `${formatWon(Math.abs(diff))} ${diff > 0 ? '많아요' : '적어요'}`, direction: diff > 0 ? 'up' : 'down' };
}

/**
 * 매출이 비어 있는 지난 날. 오늘·미래 날은 아직 입력 전이라 빼고, 매장을 만들기 전 날도 뺀다.
 */
export function emptyPastDates(month: string, filled: ReadonlySet<string>, today: string, firstDate?: string | null): string[] {
  const result: string[] = [];
  const total = daysInMonth(month);
  for (let day = 1; day <= total; day += 1) {
    const date = `${month}-${String(day).padStart(2, '0')}`;
    if (date >= today) break;
    if (firstDate && date < firstDate) continue;
    if (!filled.has(date)) result.push(date);
  }
  return result;
}

export const BEST_LEGEND = '짙은 파랑은 이 달 매출이 가장 높은 날이에요';

/**
 * 이 달 최고 매출인 날(같은 금액이면 모두). 매출이 있는 날이 이틀 이상일 때만 고른다(하루뿐이면 비교할 게 없다).
 */
export function bestSalesDates(rows: readonly { date: string; amount: number }[]): Set<string> {
  const positive = rows.filter(row => row.amount > 0);
  if (positive.length < 2) return new Set();
  const top = Math.max(...positive.map(row => row.amount));
  return new Set(positive.filter(row => row.amount === top).map(row => row.date));
}

export interface ShareChip {
  text: string;
  highlight: boolean;
}

/** 카드·현금 비율 칩(홈 손익 세부와 같은 형식). 합계가 0이면 칩을 두지 않는다. */
export function paymentShareChips(card: number, cash: number): { card: ShareChip | null; cash: ShareChip | null } {
  const total = card + cash;
  if (total <= 0) return { card: null, cash: null };
  const cardPercent = Math.round(card / total * 100);
  return {
    card: { text: `${cardPercent}%`, highlight: card >= cash },
    cash: { text: `${100 - cardPercent}%`, highlight: cash > card },
  };
}

/** 하루 시트 입력 검사. 카드+현금 합계가 0보다 커야 하고 금액은 1조 원 미만 정수. */
export function validateManualDraft(card: number, cash: number, discount: number): string | null {
  if (![card, cash, discount].every(value => Number.isSafeInteger(value) && value >= 0 && value < 1e12)) {
    return '금액은 1조 원 미만으로 입력해 주세요.';
  }
  if (card + cash <= 0) return '카드나 현금 금액을 입력해 주세요.';
  return null;
}
