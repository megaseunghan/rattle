/**
 * 달력 먼저 화면(매출 S25, 다음에 매입·비용 S06)이 함께 쓰는 날짜 계산. 모든 날짜는 한국 시각 'YYYY-MM-DD'다.
 * 달력은 월요일 시작이다(DESIGN.md 「탭 구조·주요 화면 시안 확정 · 2026-11-30」).
 */
import { daysInMonth, shiftMonth, weekdayOf, WEEKDAY_LETTERS } from '../work/dates';

export { kstDate, shiftMonth } from '../work/dates';

/** 월요일 시작 요일 글자. */
export const MONDAY_FIRST_LETTERS = ['월', '화', '수', '목', '금', '토', '일'] as const;

export interface CalendarDay {
  date: string;
  day: number;
  isToday: boolean;
  isFuture: boolean;
}

/** 달의 날짜를 월요일 시작 주 단위로 나눈다. 앞뒤 빈칸은 null. */
export function buildMondayGrid(month: string, today: string): (CalendarDay | null)[][] {
  const total = daysInMonth(month);
  const leading = (weekdayOf(`${month}-01`) + 6) % 7;
  const cells: (CalendarDay | null)[] = Array.from({ length: leading }, () => null);
  for (let day = 1; day <= total; day += 1) {
    const date = `${month}-${String(day).padStart(2, '0')}`;
    cells.push({ date, day, isToday: date === today, isFuture: date > today });
  }
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: (CalendarDay | null)[][] = [];
  for (let index = 0; index < cells.length; index += 7) weeks.push(cells.slice(index, index + 7));
  return weeks;
}

/** 다음 달이 오늘 기준 미래 달이면 넘기지 않는다. */
export function canGoNextMonth(month: string, today: string): boolean {
  return shiftMonth(month, 1) <= today.slice(0, 7);
}

/** '11월 5일(수)' */
export function formatDayLabel(date: string): string {
  return `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일(${WEEKDAY_LETTERS[weekdayOf(date)]})`;
}

/** '11월' 또는 다른 해면 '2025년 11월'. */
export function formatMonthLabel(month: string, today: string): string {
  const label = `${Number(month.slice(5, 7))}월`;
  return month.slice(0, 4) === today.slice(0, 4) ? label : `${month.slice(0, 4)}년 ${label}`;
}

const MAN = 10_000;
const EOK = 100_000_000;

/** 달력 칸 금액. 1만 원 이상은 만 단위 반올림, 1억 이상은 억 단위 한 자리. 그보다 작으면 원 단위 그대로. */
export function formatCompactWon(amount: number): string {
  const absolute = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  if (absolute >= EOK) return `${sign}${(Math.round(absolute / EOK * 10) / 10).toLocaleString('ko-KR')}억`;
  if (absolute >= MAN) return `${sign}${Math.round(absolute / MAN).toLocaleString('ko-KR')}만`;
  return `${sign}${Math.round(absolute).toLocaleString('ko-KR')}`;
}

export function formatWon(amount: number): string {
  return `${Math.round(amount).toLocaleString('ko-KR')}원`;
}
