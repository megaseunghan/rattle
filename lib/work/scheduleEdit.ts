/**
 * 근무표 편집(SCHED A안) 계산. 화면과 떨어진 순수 함수만 둔다.
 * 근무표는 요일별 고정 근무다(0=일 ~ 6=토). 한 사람의 한 주 = 길이 7 배열, 쉬는 날은 null.
 * 끝 < 시작은 익일 근무로 허용하고 시작 = 끝만 막는다(lib/utils/overnightShift, 서버 제약과 같은 기준).
 */
import { clockMinutes, shiftMinutes } from '../utils/overnightShift';
import { durationText } from './payEstimate';
import type { EmployeeSchedule, ScheduleChangeInput, ScheduleDayInput } from '../../types';

/** 화면에 보이는 요일 순서(월~일). */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
export const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'] as const;

export interface Shift {
  /** 'HH:MM' */
  start: string;
  /** 'HH:MM' */
  end: string;
}
export type DayShift = Shift | null;
export type Week = readonly DayShift[];
export type WeekMap = Readonly<Record<string, Week>>;

interface ScheduleRowLike {
  employee_id?: string;
  day_of_week: number;
  is_working: boolean;
  start_time: string | null;
  end_time: string | null;
}

export const EMPTY_WEEK: Week = Object.freeze([null, null, null, null, null, null, null]);

function shiftOf(row: Pick<ScheduleRowLike, 'is_working' | 'start_time' | 'end_time'>): DayShift {
  if (!row.is_working || clockMinutes(row.start_time) == null || clockMinutes(row.end_time) == null) return null;
  return { start: row.start_time!.slice(0, 5), end: row.end_time!.slice(0, 5) };
}

/** 근무표 행(근무하는 요일만 와도 된다)을 한 주로. 행이 없는 요일은 쉬는 날. */
export function toWeek(rows: readonly ScheduleRowLike[]): Week {
  const week: DayShift[] = [...EMPTY_WEEK];
  for (const row of rows) if (row.day_of_week >= 0 && row.day_of_week <= 6) week[row.day_of_week] = shiftOf(row);
  return week;
}

/** 직원별 한 주. 목록에 있는 직원은 근무표가 없어도 빈 주를 갖는다. */
export function toWeekMap(employeeIds: readonly string[], rows: readonly (ScheduleRowLike & { employee_id: string })[]): WeekMap {
  const map: Record<string, Week> = {};
  for (const id of employeeIds) map[id] = toWeek(rows.filter(row => row.employee_id === id));
  return map;
}

export function sameShift(a: DayShift, b: DayShift): boolean {
  if (!a || !b) return a === b;
  return clockMinutes(a.start) === clockMinutes(b.start) && clockMinutes(a.end) === clockMinutes(b.end);
}

/** 시작 = 끝처럼 저장할 수 없는 근무. */
export function isInvalidShift(shift: DayShift): boolean {
  return !!shift && shiftMinutes(shift.start, shift.end) == null;
}

/** 한 주 근무 분(길이를 알 수 없는 요일은 빼고 더한다). */
export function weekMinutes(week: Week): number {
  return week.reduce((sum, shift) => sum + (shift ? shiftMinutes(shift.start, shift.end) ?? 0 : 0), 0);
}

/** 한 주 합계 '45시간 30분'·'0시간'. */
export function weekTotalText(week: Week): string {
  const minutes = weekMinutes(week);
  return minutes ? durationText(minutes) : '0시간';
}

export function setDay(week: Week, day: number, shift: DayShift): Week {
  return week.map((value, index) => index === day ? shift : value);
}

export interface ChangedDay {
  employeeId: string;
  day: number;
}

/** 원래 근무표와 다른 곳(사람·요일). 목록 순서·월~일 순서. */
export function changedDays(base: WeekMap, draft: WeekMap, employeeIds: readonly string[]): ChangedDay[] {
  return employeeIds.flatMap(employeeId => WEEK_ORDER
    .filter(day => !sameShift(draft[employeeId]?.[day] ?? null, base[employeeId]?.[day] ?? null))
    .map(day => ({ employeeId, day })));
}

/** 고친 곳 가운데 저장할 수 없는(시작 = 끝) 곳의 수. */
export function invalidCount(draft: WeekMap, changes: readonly ChangedDay[]): number {
  return changes.filter(change => isInvalidShift(draft[change.employeeId]?.[change.day] ?? null)).length;
}

/** 저장 RPC 입력. 쉬는 날은 시각 없이 보낸다. */
export function toSaveChanges(draft: WeekMap, changes: readonly ChangedDay[]): ScheduleChangeInput[] {
  return changes.map(({ employeeId, day }) => {
    const shift = draft[employeeId]?.[day] ?? null;
    return { employee_id: employeeId, day_of_week: day, is_working: !!shift,
      start_time: shift ? `${shift.start}:00` : null, end_time: shift ? `${shift.end}:00` : null };
  });
}

/** 요일별 근무 인원(인덱스 = 요일). */
export function headcount(map: WeekMap, employeeIds: readonly string[]): number[] {
  return [0, 1, 2, 3, 4, 5, 6].map(day => employeeIds.filter(id => !!map[id]?.[day]).length);
}

/** 가장 적은 인원(사람이 없으면 null — 아무 요일도 회색으로 두지 않는다). */
export function lowestHeadcount(counts: readonly number[]): number | null {
  return counts.some(count => count > 0) ? Math.min(...counts) : null;
}

// ─── 스케줄 변경 신청 비교 ──────────────────────────────────

/** 신청의 요일 하나를 근무로. 형식이 맞지 않으면 쉬는 날로 본다. */
function requestShift(day: ScheduleDayInput): DayShift {
  return shiftOf(day);
}

/** 신청을 적용한 한 주. */
export function applyRequest(week: Week, days: readonly ScheduleDayInput[]): Week {
  let next = week;
  for (const day of days) if (day.day_of_week >= 0 && day.day_of_week <= 6) next = setDay(next, day.day_of_week, requestShift(day));
  return next;
}

export interface RequestDiffRow {
  day: number;
  before: DayShift;
  after: DayShift;
}

/** 바뀌는 요일만(월~일 순서). 신청에 있어도 지금과 같은 요일은 뺀다. */
export function requestDiff(week: Week, days: readonly ScheduleDayInput[]): RequestDiffRow[] {
  const after = applyRequest(week, days);
  const requested = new Set(days.map(day => day.day_of_week));
  return WEEK_ORDER.filter(day => requested.has(day) && !sameShift(week[day], after[day]))
    .map(day => ({ day, before: week[day], after: after[day] }));
}

/** 신청한 요일 가운데 지금 화면에서 고치던(저장 전) 요일 — 승인하면 신청한 시간으로 바뀐다. */
export function conflictingDays(base: Week, draft: Week, days: readonly ScheduleDayInput[]): number[] {
  const requested = new Set(days.map(day => day.day_of_week));
  return WEEK_ORDER.filter(day => requested.has(day) && !sameShift(base[day], draft[day]));
}

/** 승인 뒤 그 사람의 고치던 내용: 신청한 요일은 승인된 값(새 원본)으로 맞추고, 나머지 고친 요일은 그대로 둔다. */
/** 고친 요일만: 직원 → 요일(0~6) → 근무. 서버 근무표 위에 요일 단위로 덮는다. */
export type OverrideMap = Readonly<Record<string, Readonly<Partial<Record<number, DayShift>>>>>;

/** 고친 한 주에서 서버 값과 다른 요일만 남긴다. */
export function overridesFor(base: Week | undefined, week: Week): Partial<Record<number, DayShift>> {
  const from = base ?? EMPTY_WEEK;
  return Object.fromEntries(week.flatMap((shift, day) => sameShift(shift, from[day]) ? [] : [[day, shift]]));
}

export function applyOverrides(base: WeekMap, overrides: OverrideMap): WeekMap {
  return Object.fromEntries(Object.entries(base).map(([id, week]) => {
    const days = overrides[id];
    return [id, days ? week.map((shift, day) => day in days ? days[day] ?? null : shift) : week];
  }));
}

/** 서버 값과 같아진 고친 요일을 버린다. 버릴 게 없으면 같은 객체를 돌려준다(상태 갱신 반복 방지). */
export function pruneOverrides(base: WeekMap, overrides: OverrideMap): OverrideMap {
  let dropped = false;
  const next = Object.fromEntries(Object.entries(overrides).map(([id, days]) => {
    const week = base[id] ?? EMPTY_WEEK;
    const kept = Object.fromEntries(Object.entries(days).filter(([day, shift]) => !sameShift(shift ?? null, week[Number(day)])));
    if (Object.keys(kept).length !== Object.keys(days).length) dropped = true;
    return [id, kept];
  }));
  return dropped ? next : overrides;
}

/** 보낸 변경이 모두 서버 근무표에 들어 있는지(결과를 모르던 저장이 반영됐는지 판단). */
export function changesApplied(base: WeekMap, sent: readonly ScheduleChangeInput[]): boolean {
  return sent.length > 0 && sent.every(change => {
    const shift: DayShift = change.is_working && change.start_time && change.end_time
      ? { start: change.start_time.slice(0, 5), end: change.end_time.slice(0, 5) } : null;
    return sameShift(shift, (base[change.employee_id] ?? EMPTY_WEEK)[change.day_of_week]);
  });
}

/** 저장에 성공했지만 다시 받지 못했을 때, 보낸 변경을 받아 둔 근무표 행에 합친다(근무하는 행만 보관하는 조회와 같은 모양). */
export function mergeSavedRows(rows: readonly EmployeeSchedule[], sent: readonly ScheduleChangeInput[], storeId: string, now: string): EmployeeSchedule[] {
  const key = (employeeId: string, day: number) => `${employeeId}:${day}`;
  const sentKeys = new Set(sent.map(change => key(change.employee_id, change.day_of_week)));
  const kept = rows.filter(row => !sentKeys.has(key(row.employee_id, row.day_of_week)));
  const added = sent.filter(change => change.is_working).map(change => ({
    id: `saved:${key(change.employee_id, change.day_of_week)}`, store_id: storeId, employee_id: change.employee_id,
    day_of_week: change.day_of_week, is_working: true, start_time: change.start_time, end_time: change.end_time, updated_at: now,
  }));
  return [...kept, ...added];
}

/** 그 직원의 해당 요일 고친 값을 버린다(승인으로 신청 값이 원본이 됐을 때). */
export function dropDays(overrides: OverrideMap, employeeId: string, days: readonly number[]): OverrideMap {
  const current = overrides[employeeId];
  if (!current) return overrides;
  const drop = new Set(days.map(String));
  return { ...overrides, [employeeId]: Object.fromEntries(Object.entries(current).filter(([day]) => !drop.has(day))) };
}

/** '12:00–18:00', 익일이면 '22:00–익일 02:00', 쉬는 날은 '쉬는 날'. */
export function shiftText(shift: DayShift): string {
  if (!shift) return '쉬는 날';
  const from = clockMinutes(shift.start), to = clockMinutes(shift.end);
  return `${shift.start}–${from != null && to != null && to < from ? '익일 ' : ''}${shift.end}`;
}

/** 'HH:MM' ↔ 시·분. 휠에 24시가 없으니 끝 24:00은 23:59로 보인다(00시로 바뀌어 근무가 짧아지지 않게). */
export function splitTime(time: string): { hour: number; minute: number } {
  const minutes = Math.min(clockMinutes(time) ?? 0, 24 * 60 - 1);
  return { hour: Math.floor(minutes / 60) % 24, minute: minutes % 60 };
}
export function joinTime(hour: number, minute: number): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/** 새로 근무로 바꿀 때 넣는 기본 시간(다른 요일 근무가 있으면 그 시간, 없으면 09:00–18:00). */
export function defaultShift(week: Week): Shift {
  const sample = WEEK_ORDER.map(day => week[day]).find((shift): shift is Shift => !!shift);
  return sample ? { ...sample } : { start: '09:00', end: '18:00' };
}
