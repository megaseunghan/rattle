/**
 * 요일별 고정 근무표를 날짜에 놓는다. 근무표는 지금 값만 있고 바뀐 이력이 없으므로,
 * 지난 날짜는 그 요일 근무표를 마지막으로 저장한 날(updated_at) 이후에만 맞춰 본다.
 * 그 전 날짜는 '근무표 없음'으로 두어 바뀌기 전 근무를 지금 근무표로 판정하지 않는다.
 */
import { clockMinutes, isOvernight, shiftMinutes } from '../utils/overnightShift';
import { kstDateOf, weekdayOf } from './dates';
import type { ScheduleDayException, ScheduleDayExceptionKind } from '../../types';

export interface ScheduleLike {
  day_of_week: number;
  is_working: boolean;
  start_time: string | null;
  end_time: string | null;
  updated_at?: string | null;
}

export interface PlannedShift {
  start: string; // 'HH:MM'
  end: string;   // 'HH:MM'
  overnight: boolean;
  /** 근무 길이(분). 시작 = 끝처럼 길이를 알 수 없으면 null */
  minutes: number | null;
}

export interface ScheduleContext {
  today: string;
  /** 입사일. 그 전 날짜에는 근무표를 놓지 않는다 */
  joinedAt?: string | null;
}

/** 그 날짜의 근무표. 쉬는 요일·시간 미설정·입사 전·근무표 저장 전 지난 날은 null */
export function plannedShiftFor(schedules: readonly ScheduleLike[] | undefined, date: string, context: ScheduleContext): PlannedShift | null {
  if (!schedules?.length) return null;
  if (context.joinedAt && date < context.joinedAt) return null;
  const row = schedules.find(item => item.day_of_week === weekdayOf(date));
  if (!row?.is_working || clockMinutes(row.start_time) == null || clockMinutes(row.end_time) == null) return null;
  if (date < context.today && row.updated_at && kstDateOf(row.updated_at) > date) return null;
  return {
    start: row.start_time!.slice(0, 5),
    end: row.end_time!.slice(0, 5),
    overnight: isOvernight(row.start_time, row.end_time),
    minutes: shiftMinutes(row.start_time, row.end_time),
  };
}

/** '11:00–17:00', 익일이면 '22:00–익일 02:00' */
export function plannedText(shift: PlannedShift): string {
  return `${shift.start}–${shift.overnight ? '익일 ' : ''}${shift.end}`;
}

// ─── 날짜별 근무표 예외(결원·대타, docs/intent/결원-대타-주휴-인건비.md) ─────────────
/** get_store_day_exceptions 한 줄 중 판정에 쓰는 칸. 금액은 없다. */
export type DayExceptionLike = Pick<ScheduleDayException, 'employee_id' | 'employee_name' | 'work_date' | 'kind' | 'start_time' | 'end_time' | 'counterpart_name'>;
/** 대타 짝: in = 대신 근무, out = 대타로 쉼. counterpart는 상대 이름(모르면 null) */
export interface CoverMark { side: 'in' | 'out'; counterpart: string | null }
/** 표시만 하는 예외: 승인한 결근 / 무단결근 / 매장이 쉰 날 */
export type AbsenceKind = Exclude<ScheduleDayExceptionKind, 'cover_in' | 'cover_out'>;
/**
 * planned: 그날 근무(본인 근무가 없으면 대타 근무). extra: 본인 근무가 있는 날 따로 맡은 대타 근무(겹치지 않는 다른 시간).
 * cover가 side 'in'이고 extra가 있으면 그 표시는 extra(대타 근무)를 가리킨다.
 */
export interface DayShift { planned: PlannedShift | null; cover: CoverMark | null; absence: AbsenceKind | null; extra: PlannedShift | null }
/** 직원·날짜 → 그날 예외 줄 */
export type DayExceptionIndex = ReadonlyMap<string, readonly DayExceptionLike[]>;

export const COVER_OFF_TEXT = '대타로 쉼';
export const COVER_TEXT = '대타';
/** 본인 근무에 더해 따로 맡은 대타 근무가 있는 날 칸 표시 */
export const COVER_EXTRA_TEXT = '+대타';
/** 달력·근무 보드 칸에 쓰는 짧은 말 */
export const ABSENCE_TEXT: Readonly<Record<AbsenceKind, string>> = {
  absence_approved: '쉰 날', absence_unexcused: '무단결근', store_closed: '매장 쉰 날',
};

export function exceptionKey(employeeId: string, date: string): string {
  return `${employeeId}:${date}`;
}

export function indexDayExceptions(rows: readonly DayExceptionLike[] | null | undefined): DayExceptionIndex {
  const index = new Map<string, DayExceptionLike[]>();
  for (const row of rows ?? []) {
    const key = exceptionKey(row.employee_id, row.work_date);
    index.set(key, [...(index.get(key) ?? []), row]);
  }
  return index;
}

/** 예외 줄에 복사된 근무 시각. 시각을 모르면 null */
export function exceptionShift(row: Pick<DayExceptionLike, 'start_time' | 'end_time'>): PlannedShift | null {
  if (clockMinutes(row.start_time) == null || clockMinutes(row.end_time) == null) return null;
  return {
    start: row.start_time!.slice(0, 5), end: row.end_time!.slice(0, 5),
    overnight: isOvernight(row.start_time, row.end_time), minutes: shiftMinutes(row.start_time, row.end_time),
  };
}

/** 'HH:mm:ss' 두 개 → '11:00–17:00'(익일이면 '22:00–익일 02:00'). 모르면 빈 글자 */
export function shiftTimeText(start: string | null, end: string | null): string {
  const shift = exceptionShift({ start_time: start, end_time: end });
  return shift ? plannedText(shift) : '';
}

/**
 * 근무표에 그날 예외를 얹는다. 예외가 없으면 근무표 그대로다.
 * 대타 근무(cover_in)는 근무표가 없을 때 예외 시각으로 근무를 더하고, 대타로 쉼(cover_out)은 그날 근무를 없앤다.
 * 결근·매장이 쉰 날은 근무표를 그대로 두고 표시만 붙인다.
 */
export function applyDayExceptions(base: PlannedShift | null, rows: readonly DayExceptionLike[] | undefined): DayShift {
  if (!rows?.length) return { planned: base, cover: null, absence: null, extra: null };
  const coverIn = rows.find(row => row.kind === 'cover_in');
  const coverOut = rows.find(row => row.kind === 'cover_out');
  if (coverIn) {
    // 대타 근무는 본인 근무와 별개다. 본인 근무를 대타로 내놓았으면(cover_out) 대타 근무만 남는다.
    const own = coverOut ? null : base;
    const shift = exceptionShift(coverIn);
    const cover: CoverMark = { side: 'in', counterpart: coverIn.counterpart_name };
    return own ? { planned: own, cover, absence: null, extra: shift } : { planned: shift, cover, absence: null, extra: null };
  }
  if (coverOut) return { planned: null, cover: { side: 'out', counterpart: coverOut.counterpart_name }, absence: null, extra: null };
  const absence = rows.find(row => row.kind !== 'cover_in' && row.kind !== 'cover_out');
  return { planned: base, cover: null, absence: (absence?.kind as AbsenceKind | undefined) ?? null, extra: null };
}
