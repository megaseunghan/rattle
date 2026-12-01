/**
 * 요일별 고정 근무표를 날짜에 놓는다. 근무표는 지금 값만 있고 바뀐 이력이 없으므로,
 * 지난 날짜는 그 요일 근무표를 마지막으로 저장한 날(updated_at) 이후에만 맞춰 본다.
 * 그 전 날짜는 '근무표 없음'으로 두어 바뀌기 전 근무를 지금 근무표로 판정하지 않는다.
 */
import { clockMinutes, isOvernight, shiftMinutes } from '../utils/overnightShift';
import { kstDateOf, weekdayOf } from './dates';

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
