/**
 * 하루 근무 시트(확정 시안 O8)의 줄 값(순수 함수): 근무표 · 출근·퇴근과 근무표 차이 · 휴게 줄.
 * 근무표는 지금 값만 있어 그날 뒤에 바뀌었으면 보이지 않는다(lib/work/schedule.ts plannedShiftFor).
 */
import type { DailyWorkRecord } from '../../../../types';
import { clockMinutes } from '../../../utils/overnightShift';
import { kstTime } from '../../../work/dates';
import { dayRecord, type PunchLike } from '../../../work/records';
import { plannedShiftFor, plannedText, type PlannedShift, type ScheduleLike } from '../../../work/schedule';

const DAY_MINUTES = 24 * 60;

export interface PunchLine {
  time: string;
  /** '근무표보다 25분 일찍' — 근무표가 없거나 같으면 null */
  diff: string | null;
}

export type BreakLine =
  | { kind: 'deducted'; minutes: number }
  | { kind: 'waived' }
  | { kind: 'none' };

export interface DayDetail {
  planned: string | null;
  /** 근무표 시작·끝 'HH:MM'(출퇴근 기록 넣기 시트의 기본값). 근무표가 없으면 null */
  plannedStart: string | null;
  plannedEnd: string | null;
  clockIn: PunchLine | null;
  clockOut: PunchLine | null;
  /** 그날 마지막 기록이 퇴근 없는 출근이면 그 시각(ISO) */
  openClockInAt: string | null;
  /** 그날 출퇴근 기록이 하나라도 있는지 */
  hasPunches: boolean;
}

/** 하루 시트의 출퇴근 기록 넣기 버튼(관리자). 출근·퇴근이 다 있는 날은 고치지 않는다(서버 함수는 기록을 더하기만 한다). */
export type AttendanceFix =
  | { mode: 'clock_out'; label: string; clockInAt: string }
  | { mode: 'day'; label: string; clockInAt: null };

/** 근무표 시각과 찍힌 시각의 차이(분). 자정을 넘는 근무도 가까운 쪽으로 잰다. 양수면 늦게. */
export function minutesFromPlan(planned: string, actual: string): number | null {
  const plan = clockMinutes(planned);
  const real = clockMinutes(actual);
  if (plan == null || real == null) return null;
  const raw = (real - plan + DAY_MINUTES) % DAY_MINUTES;
  return raw > DAY_MINUTES / 2 ? raw - DAY_MINUTES : raw;
}

export function planDiffText(diff: number | null): string | null {
  if (diff == null || diff === 0) return null;
  return diff < 0 ? `근무표보다 ${-diff}분 일찍` : `근무표보다 ${diff}분 늦게`;
}

function punchLine(punch: PunchLike | null, planned: string | null): PunchLine | null {
  if (!punch) return null;
  const time = kstTime(punch.punched_at);
  return { time, diff: planned ? planDiffText(minutesFromPlan(planned, time)) : null };
}

/** 그 직원·그날의 근무표와 출퇴근 줄. 기록이 없으면 null인 줄은 그리지 않는다. */
export function dayDetailOf(args: {
  date: string; employeeId: string; joinedAt: string | null | undefined; today: string; nowMs: number;
  schedules: readonly (ScheduleLike & { employee_id: string })[] | undefined;
  punches: readonly PunchLike[] | undefined;
}): DayDetail {
  const mine = (args.schedules ?? []).filter(row => row.employee_id === args.employeeId);
  const shift: PlannedShift | null = plannedShiftFor(mine, args.date, { today: args.today, joinedAt: args.joinedAt });
  const punches = (args.punches ?? []).filter(row => row.employee_id === args.employeeId && row.work_date === args.date);
  const record = punches.length ? dayRecord(args.date, args.employeeId, punches, args.nowMs) : null;
  return {
    planned: shift ? plannedText(shift) : null,
    plannedStart: shift?.start ?? null,
    plannedEnd: shift?.end ?? null,
    clockIn: punchLine(record?.clockIn ?? null, shift?.start ?? null),
    clockOut: punchLine(record?.clockOut ?? null, shift?.end ?? null),
    openClockInAt: openClockIn(punches),
    hasPunches: punches.length > 0,
  };
}

/** 시각순으로 마지막 기록이 출근이면(짝 퇴근 없음) 그 시각. */
function openClockIn(punches: readonly PunchLike[]): string | null {
  const sorted = [...punches].sort((a, b) => Date.parse(a.punched_at) - Date.parse(b.punched_at) || a.event_order - b.event_order);
  const last = sorted[sorted.length - 1];
  return last?.kind === 'clock_in' ? last.punched_at : null;
}

/**
 * 퇴근 기록이 없으면 '퇴근 시각 넣기'(clock_out), 그날 기록이 아예 없으면 '근무 기록 넣기'(day).
 * 출근·퇴근이 다 있는 날이나 퇴근만 있는 날은 null(직원 정정 요청 → 관리자 승인 길을 쓴다).
 */
export function attendanceFixOf(detail: DayDetail | null): AttendanceFix | null {
  if (!detail) return null;
  if (detail.openClockInAt) return { mode: 'clock_out', label: '퇴근 시각 넣기', clockInAt: detail.openClockInAt };
  if (!detail.hasPunches) return { mode: 'day', label: '근무 기록 넣기', clockInAt: null };
  return null;
}

/** 휴게 줄. 휴게 규칙이 적용된 날(raw_minutes가 있는 날)만 보이고 그 밖은 null. */
export function breakLineOf(row: Pick<DailyWorkRecord, 'raw_minutes' | 'break_minutes' | 'break_waived'>): BreakLine | null {
  if (row.raw_minutes == null) return null;
  if (row.break_waived) return { kind: 'waived' };
  const minutes = Number(row.break_minutes ?? 0);
  return minutes > 0 ? { kind: 'deducted', minutes } : { kind: 'none' };
}
