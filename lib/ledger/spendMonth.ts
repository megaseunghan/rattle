/**
 * 매입·비용 달력(S06 v2)이 함께 쓰는 '쓴 돈' 계산. 화면은 이 결과만 그린다.
 * 비교 기준(2026-11-30 확정): 진행 중인 달은 지난 두 달의 '1일~오늘과 같은 날까지', 지난 달은 달 전체.
 * 모르는 값(조회 전·실패)은 0원으로 만들지 않고 null로 둔다.
 */
import type { MonthComparison, ShareChip } from '../sales/salesMonth';
import { formatWon, shiftMonth } from '../calendar/monthGrid';
import { daysInMonth } from '../work/dates';

const MAN = 10_000;
/** 이보다 작은 차이는 '비슷해요'로 본다(시안 기준 1만 원). */
const SIMILAR_WON = 10_000;

/** 비교 차이 글자: 1만 원 이상은 만 단위('42만원'), 그보다 작으면 원 단위. */
export function formatManWon(amount: number): string {
  const absolute = Math.abs(amount);
  if (absolute >= MAN) return `${Math.round(absolute / MAN).toLocaleString('ko-KR')}만원`;
  return formatWon(absolute);
}

/** '지난달 이때와' / '9월과'(받침 있는 '월' 뒤는 '과'). */
function withParticle(inProgress: boolean): string {
  return inProgress ? '와' : '과';
}

/** 진행 중인 달이면 오늘 날짜(일), 지난 달이면 null(달 전체와 비교). */
export function comparisonDay(month: string, today: string): number | null {
  return month === today.slice(0, 7) ? Number(today.slice(8, 10)) : null;
}

interface Dated { date: string | null; amount: number }

/** day 날까지의 합계. 날짜를 모르는 행(예전 월 단위 기록)은 달 전체에 속하므로 늘 더한다. day가 null이면 달 전체. */
export function sumUpToDay(rows: readonly Dated[], day: number | null): number {
  return rows.reduce((sum, row) => {
    if (day === null || !row.date || Number(row.date.slice(8, 10)) <= day) return sum + row.amount;
    return sum;
  }, 0);
}

export function sumAmounts(rows: readonly { amount: number }[]): number {
  return rows.reduce((sum, row) => sum + row.amount, 0);
}

/**
 * 위 카드 비교 문구. previous가 null이면(지난달을 모름) 비교하지 않는다.
 * 이번 달에 아직 쓴 게 없으면 '지난달 이때까지는 N원을 썼어요'로 빈 달도 채운다.
 */
export function compareSpend(current: number, previous: number | null, month: string, today: string, what: string): MonthComparison | null {
  if (previous === null) return null;
  const inProgress = comparisonDay(month, today) !== null;
  const who = inProgress ? '지난달 이때' : `${Number(shiftMonth(month, -1).slice(5, 7))}월`;
  if (inProgress && current === 0) {
    if (previous === 0) return null;
    return { lead: `${who}까지는 ${what}`, emphasis: `${formatWon(previous)}을 썼어요`, direction: 'neutral' };
  }
  const diff = current - previous;
  if (Math.abs(diff) < SIMILAR_WON) return { lead: `${who}${withParticle(inProgress)}`, emphasis: '비슷하게 썼어요', direction: 'neutral' };
  return { lead: `${who}보다`, emphasis: `${formatManWon(diff)} ${diff > 0 ? '더' : '덜'} 썼어요`, direction: 'neutral' };
}

/** 카테고리·분류 줄의 한 줄 비교. 지난달을 모르면 null. */
export function diffLine(current: number, previous: number | null, month: string, today: string): string | null {
  if (previous === null) return null;
  const inProgress = comparisonDay(month, today) !== null;
  const who = inProgress ? '지난달 이때' : `${Number(shiftMonth(month, -1).slice(5, 7))}월`;
  const diff = current - previous;
  if (Math.abs(diff) < SIMILAR_WON) return `${who}${withParticle(inProgress)} 비슷해요`;
  return `${who}보다 ${formatManWon(diff)} ${diff > 0 ? '더' : '덜'}`;
}

/** 비율 칩. 합계가 0이면 칩이 없다. 가장 큰 값 하나만 파랑. */
export function shareChip(value: number, total: number, highlight: boolean): ShareChip | null {
  if (total <= 0 || value <= 0) return null;
  return { text: `${Math.round(value / total * 100)}%`, highlight };
}

export interface MonthBar {
  month: string;
  label: string;
  /** null이면 모름(불러오는 중·실패) */
  value: number | null;
  selected: boolean;
}

/** 세 달 막대(오래된 달 → 고른 달). 값은 부모가 같은 날까지 기준으로 계산해 넘긴다. */
export function buildMonthBars(month: string, values: readonly [number | null, number | null, number | null]): MonthBar[] {
  return [-2, -1, 0].map((offset, index) => {
    const target = shiftMonth(month, offset);
    return { month: target, label: `${Number(target.slice(5, 7))}월`, value: values[index], selected: offset === 0 };
  });
}

/** 위 카드 제목: '11월 매입 · 29일까지'(진행 중인 달), '10월 매입'(지난 달). */
export function summaryTitle(month: string, today: string, what: string): string {
  const day = comparisonDay(month, today);
  const base = `${Number(month.slice(5, 7))}월 ${what}`;
  return day === null ? base : `${base} · ${Math.min(day, daysInMonth(month))}일까지`;
}

/** 날짜별 합계(달력 칸). 날짜를 모르는 행은 칸에 넣지 않는다. */
export function dailyTotals(rows: readonly Dated[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const row of rows) {
    if (!row.date) continue;
    totals.set(row.date, (totals.get(row.date) ?? 0) + row.amount);
  }
  return totals;
}
