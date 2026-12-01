/** 내 근무 탭 날짜 계산. 모든 날짜는 한국 시각 'YYYY-MM-DD'다. */
const KST_OFFSET_MS = 9 * 3_600_000;
const DAY_MS = 86_400_000;
export const WEEKDAY_LETTERS = ['일', '월', '화', '수', '목', '금', '토'] as const;

export function kstDate(nowMs: number = Date.now()): string {
  return new Date(nowMs + KST_OFFSET_MS).toISOString().slice(0, 10);
}

/** 한국 시각 자정 이후 분. */
export function kstMinutes(nowMs: number = Date.now()): number {
  const shifted = new Date(nowMs + KST_OFFSET_MS);
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
}

/** ISO 시각을 한국 시각 'HH:MM'으로. */
export function kstTime(iso: string): string {
  return new Date(Date.parse(iso) + KST_OFFSET_MS).toISOString().slice(11, 16);
}

/** ISO 시각이 속한 한국 날짜. */
export function kstDateOf(iso: string): string {
  return kstDate(Date.parse(iso));
}

export function addDays(date: string, offset: number): string {
  return new Date(Date.parse(`${date}T12:00:00Z`) + offset * DAY_MS).toISOString().slice(0, 10);
}

/** 0=일요일 ~ 6=토요일 */
export function weekdayOf(date: string): number {
  return new Date(`${date}T12:00:00Z`).getUTCDay();
}

export function daysInMonth(month: string): number {
  const [year, value] = month.split('-').map(Number);
  return new Date(Date.UTC(year, value, 0)).getUTCDate();
}

export function shiftMonth(month: string, offset: number): string {
  const [year, value] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, value - 1 + offset, 1));
  return date.toISOString().slice(0, 7);
}

/** 그 주 월요일. */
export function mondayOf(date: string): string {
  return addDays(date, -((weekdayOf(date) + 6) % 7));
}

/** 월요일부터 일요일까지 7일. */
export function weekDates(monday: string): string[] {
  return Array.from({ length: 7 }, (_, index) => addDays(monday, index));
}

/** '11월 26일 목요일' */
export function longDateText(date: string): string {
  const [, month, day] = date.split('-').map(Number);
  return `${month}월 ${day}일 ${WEEKDAY_LETTERS[weekdayOf(date)]}요일`;
}

/** '11월 21일(토)' */
export function shortDateText(date: string): string {
  const [, month, day] = date.split('-').map(Number);
  return `${month}월 ${day}일(${WEEKDAY_LETTERS[weekdayOf(date)]})`;
}

/** '11.23' */
export function dotDateText(date: string): string {
  const [, month, day] = date.split('-').map(Number);
  return `${month}.${day}`;
}
