/**
 * 직원 '내 근무' 월 달력(시안 WORK A안). 칸마다 출근·퇴근 두 줄, 빠짐, 근무 중, 확인 대기 점,
 * 남은 근무일은 점선 칸 + 근무표 시각, 근무표에 있는데 기록이 없는 지난날은 '기록 없음'.
 */
import { addDays, daysInMonth, kstDateOf, kstTime, weekdayOf } from './dates';
import { DayRecord, recordKey } from './records';
import {
  ABSENCE_TEXT, AbsenceKind, applyDayExceptions, COVER_OFF_TEXT, CoverMark, DayExceptionIndex, exceptionKey,
  PlannedShift, plannedShiftFor, ScheduleContext, ScheduleLike,
} from './schedule';

/**
 * pastPlanned: 출퇴근 기록을 쓰지 않는 매장의 지난 근무표(빠짐·기록 없음으로 판단하지 않는다)
 * checking: 대타·쉰 날 표시를 못 받아 기록 없는 지난 근무를 '확인 중'으로 둔 칸(대타로 쉰 날을 빠짐으로 몰지 않는다)
 * dayOff: 대타로 쉰 날, 또는 급여 마감 때 답한 쉰 날(승인한 결근·무단결근·매장이 쉰 날). offText를 보인다
 */
export type CellKind = 'record' | 'planned' | 'pastPlanned' | 'noRecord' | 'dayOff' | 'checking' | 'empty';

export interface MonthCell {
  date: string;
  day: number;
  isToday: boolean;
  kind: CellKind;
  /** record: 출근 시각 또는 '빠짐' */
  inText?: string;
  /** record: 퇴근 시각, '빠짐', '근무 중' */
  outText?: string;
  working?: boolean;
  /** 퇴근이 다음 날(익일) */
  overnight?: boolean;
  planned: PlannedShift | null;
  /** 확인 대기 중인 정정 요청이 있다 */
  pending: boolean;
  /** 대타 짝(예외가 있을 때만) */
  cover?: CoverMark;
  /** 본인 근무와 따로 맡은 대타 근무(있을 때만). cover 표시는 이 근무를 가리킨다 */
  coverShift?: PlannedShift;
  /** 급여 마감 때 답한 쉰 날 종류(예외가 있을 때만) */
  absence?: AbsenceKind;
  /** dayOff 칸 글자 */
  offText?: string;
}

export const MISSING_TEXT = '빠짐';
export const WORKING_TEXT = '근무 중';
export const NO_RECORD_TEXT = '기록 없음';
export const CHECKING_TEXT = '확인 중';

export interface PendingLike {
  status: string;
  action: string;
  kind?: string | null;
  requested_time: string | null;
  original_snapshot: { work_date: string } | null;
}

export interface RequestDateInput {
  employeeId: string;
  records: ReadonlyMap<string, DayRecord>;
  schedules: readonly ScheduleLike[] | undefined;
  context: ScheduleContext;
}

/**
 * 정정 요청이 걸린 근무일. 바꾸기·지우기는 원래 기록의 근무일.
 * 추가는 요청 시각의 날짜인데, 익일 퇴근 추가(전날 출근이 열려 있거나 전날 근무표가 자정을 넘김)는 전날 근무일로 본다.
 */
export function requestWorkDate(request: PendingLike, input: RequestDateInput): string | null {
  if (request.original_snapshot?.work_date) return request.original_snapshot.work_date;
  if (!request.requested_time) return null;
  const date = kstDateOf(request.requested_time);
  if (request.action !== 'add' || request.kind !== 'clock_out') return date;
  const at = Date.parse(request.requested_time);
  const current = input.records.get(recordKey(input.employeeId, date));
  if (current?.clockIn && Date.parse(current.clockIn.punched_at) <= at) return date;
  const previousDate = addDays(date, -1);
  const previous = input.records.get(recordKey(input.employeeId, previousDate));
  if (previous?.clockIn && !previous.clockOut) return previousDate;
  if (plannedShiftFor(input.schedules, previousDate, input.context)?.overnight) return previousDate;
  return date;
}

/** 확인 대기 정정 요청이 걸린 근무일 모음 */
export function pendingDates(requests: readonly PendingLike[], input: RequestDateInput): Set<string> {
  const dates = new Set<string>();
  for (const request of requests) {
    if (request.status !== 'pending') continue;
    const date = requestWorkDate(request, input);
    if (date) dates.add(date);
  }
  return dates;
}

export interface MonthInput {
  month: string; // 'YYYY-MM'
  employeeId: string;
  records: ReadonlyMap<string, DayRecord>;
  schedules: readonly ScheduleLike[] | undefined;
  context: ScheduleContext;
  pending: ReadonlySet<string>;
  /** 출퇴근 기록을 쓰는지(최근 기록이 있는지). false면 지난 근무표를 '기록 없음'으로 보지 않는다. 기본 true */
  tracksAttendance?: boolean;
  /** 날짜별 근무표 예외(대타·쉰 날). 없으면 근무표 그대로 */
  exceptions?: DayExceptionIndex;
  /** 예외를 못 받았다. 기록 없는 지난 근무를 '기록 없음' 대신 '확인 중'으로 둔다 */
  exceptionsUnavailable?: boolean;
}

export function monthCell(date: string, input: Omit<MonthInput, 'month'>): MonthCell {
  const { today } = input.context;
  const record = input.records.get(recordKey(input.employeeId, date));
  const shift = applyDayExceptions(plannedShiftFor(input.schedules, date, input.context), input.exceptions?.get(exceptionKey(input.employeeId, date)));
  const planned = shift.planned;
  // 예외가 없으면 칸 모양을 예전과 똑같이 둔다(칸에 cover·absence 칸 자체를 만들지 않는다).
  const base = {
    date, day: Number(date.slice(8)), isToday: date === today, planned, pending: input.pending.has(date),
    ...(shift.cover ? { cover: shift.cover } : {}), ...(shift.extra ? { coverShift: shift.extra } : {}), ...(shift.absence ? { absence: shift.absence } : {}),
  };
  if (record && (record.clockIn || record.clockOut)) {
    const outText = record.clockOut && !record.working ? kstTime(record.clockOut.punched_at) : record.working ? WORKING_TEXT : MISSING_TEXT;
    return {
      ...base, kind: 'record', working: record.working,
      inText: record.clockIn ? kstTime(record.clockIn.punched_at) : MISSING_TEXT,
      outText, overnight: record.overnight && !record.working,
    };
  }
  // 대타로 쉬는 날은 결근·빠짐이 아니다.
  if (shift.cover?.side === 'out') return { ...base, kind: 'dayOff', offText: COVER_OFF_TEXT };
  if (planned && date >= today) return { ...base, kind: 'planned' };
  if (planned && shift.absence) return { ...base, kind: 'dayOff', offText: ABSENCE_TEXT[shift.absence] };
  if (planned && date < today) return { ...base, kind: input.tracksAttendance === false ? 'pastPlanned' : input.exceptionsUnavailable ? 'checking' : 'noRecord' };
  return { ...base, kind: 'empty' };
}

/** 월요일 시작 주 단위 칸. 달 밖 자리는 null */
export function monthGrid(input: MonthInput): (MonthCell | null)[][] {
  const first = `${input.month}-01`;
  const lead = (weekdayOf(first) + 6) % 7;
  const total = daysInMonth(input.month);
  const cells: (MonthCell | null)[] = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: total }, (_, index) => monthCell(addDays(first, index), input)),
  ];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, week) => cells.slice(week * 7, week * 7 + 7));
}
