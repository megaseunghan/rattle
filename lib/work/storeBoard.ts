/**
 * 사장·점장 '내 근무'(시안 WORK E안). 오늘 탭: 오늘 근무표 순서로 사람마다 근무 상태.
 * 이번 주 탭: 사람 × 요일(월~일) 근무표. 칸 숫자는 시간 소수 한 자리, 주 합계는 정확히.
 * 근무표에는 이름·시간·출근 여부만 둔다(금액 없음).
 */
import { durationText } from './payEstimate';
import { addDays, kstTime } from './dates';
import { DayRecord, recordKey } from './records';
import {
  AbsenceKind, applyDayExceptions, CoverMark, DayExceptionIndex, DayShift, exceptionKey, PlannedShift, plannedShiftFor, ScheduleLike,
} from './schedule';
import { clockMinutes } from '../utils/overnightShift';

export interface Person {
  employeeId: string;
  name: string;
  joinedAt: string | null;
  /** '점장' | '정규직' | '파트타이머' */
  roleLabel: string;
  schedules: readonly ScheduleLike[];
}

/** 시간 소수 한 자리(9시간 30분 = 9.5, 7시간 45분 = 7.8, 정시는 '9') */
export function hoursDecimal(minutes: number): string {
  const tenths = Math.round(minutes / 6);
  return tenths % 10 === 0 ? String(tenths / 10) : (tenths / 10).toFixed(1);
}

export { durationText };

// ─── 이번 주 근무표 ──────────────────────────────────────
/** coverOff: 대타로 쉬는 날(빠짐이 아니다) */
export type BoardState = 'done' | 'working' | 'planned' | 'missed' | 'past' | 'off' | 'noOut' | 'coverOff';

export interface BoardCell {
  date: string;
  state: BoardState;
  /** 칸 숫자에 쓰는 분: 근무표가 있으면 근무표 길이, 없이 일했으면 실제 일한 분 */
  minutes: number | null;
  planned: PlannedShift | null;
  record: DayRecord | null;
  /** 대타 짝(예외가 있을 때만) */
  cover?: CoverMark;
  /** 본인 근무와 따로 맡은 대타 근무(있을 때만). minutes에 더해져 있다 */
  coverShift?: PlannedShift;
  /** 급여 마감 때 답한 쉰 날(예외가 있을 때만) */
  absence?: AbsenceKind;
}

export interface BoardRow {
  person: Person;
  cells: BoardCell[];
  totalMinutes: number;
  worksToday: boolean;
  todayStart: number | null;
}

/** 그 사람·그날 근무표 + 예외(대타·쉰 날). 예외가 없으면 근무표 그대로 */
export function shiftOn(person: Person, date: string, today: string, exceptions?: DayExceptionIndex): DayShift {
  return applyDayExceptions(plannedShiftFor(person.schedules, date, { today, joinedAt: person.joinedAt }), exceptions?.get(exceptionKey(person.employeeId, date)));
}

/** 예외가 있을 때만 칸에 붙이는 표시(예외가 없으면 칸 모양을 예전과 같게 둔다) */
function marks(shift: DayShift): Pick<BoardCell, 'cover' | 'coverShift' | 'absence'> {
  return { ...(shift.cover ? { cover: shift.cover } : {}), ...(shift.extra ? { coverShift: shift.extra } : {}), ...(shift.absence ? { absence: shift.absence } : {}) };
}

/**
 * tracks가 false(출퇴근 기록을 쓰지 않는 매장)면 지난 근무표를 빠짐이 아니라 지난 근무표(past)로 본다.
 * exceptions가 있으면 대타로 쉬는 사람은 coverOff(빠짐 아님), 대타 근무는 근무표처럼 본다.
 */
export function boardCell(person: Person, date: string, today: string, records: ReadonlyMap<string, DayRecord>, tracks = true, exceptions?: DayExceptionIndex): BoardCell {
  const shift = shiftOn(person, date, today, exceptions);
  const planned = shift.planned;
  const found = records.get(recordKey(person.employeeId, date));
  const record = found && (found.clockIn || found.clockOut) ? found : null;
  const own = planned?.minutes ?? record?.workedMinutes ?? null;
  // 따로 맡은 대타 근무는 근무표 길이에 더한다(두 근무 모두 그날 근무다).
  const minutes = shift.extra?.minutes != null ? (own ?? 0) + shift.extra.minutes : own;
  const base = { date, planned, record, minutes, ...marks(shift) };
  // 출근만 있고 근무 중 판정 시간이 지나면 퇴근이 빠진 것 — 근무함으로 보이지 않는다.
  if (record) return { ...base, state: record.working ? 'working' : record.clockIn && !record.clockOut ? 'noOut' : 'done' };
  if (shift.cover?.side === 'out') return { ...base, state: 'coverOff' };
  if (!planned) return { ...base, state: 'off' };
  if (date >= today) return { ...base, state: 'planned' };
  return { ...base, state: tracks ? 'missed' : 'past' };
}

/** 오늘 근무하는 사람 먼저(출근 예정 순), 나머지는 이름 순 */
export function buildBoard(people: readonly Person[], dates: readonly string[], today: string, records: ReadonlyMap<string, DayRecord>, tracks = true, exceptions?: DayExceptionIndex): BoardRow[] {
  const rows = people.map(person => {
    const cells = dates.map(date => boardCell(person, date, today, records, tracks, exceptions));
    const todayPlan = shiftOn(person, today, today, exceptions).planned;
    const todayRecord = records.get(recordKey(person.employeeId, today));
    const worksToday = !!todayPlan || !!todayRecord?.clockIn || !!todayRecord?.clockOut;
    const todayStart = todayPlan ? clockMinutes(todayPlan.start) : todayRecord?.clockIn ? clockMinutes(kstTime(todayRecord.clockIn.punched_at)) : null;
    return { person, cells, worksToday, todayStart, // 빠진 날·퇴근이 빠진 날은 근무 시간을 모르므로 주 합계에 넣지 않는다.
    totalMinutes: cells.reduce((sum, cell) => sum + (cell.state === 'missed' || cell.state === 'noOut' ? 0 : cell.minutes ?? 0), 0) };
  });
  return rows.sort((a, b) => Number(b.worksToday) - Number(a.worksToday)
    || (a.todayStart ?? 0) - (b.todayStart ?? 0)
    || a.person.name.localeCompare(b.person.name, 'ko'));
}

/** 출퇴근 기록을 쓰지 않는 매장에서 근무표 시간이 지났는지(익일 근무는 오늘 안에 끝나지 않는다) */
function shiftEnded(planned: PlannedShift | null, nowMinutes: number): boolean {
  if (!planned || planned.overnight) return false;
  const end = clockMinutes(planned.end);
  return end != null && nowMinutes >= end;
}

// ─── 오늘 탭 ─────────────────────────────────────────────
/** coverOff: 오늘 대타로 쉬는 사람(출근 전·빠짐으로 세지 않는다) */
export type CrewStatus = 'working' | 'planned' | 'notYet' | 'left' | 'noOut' | 'onShift' | 'shiftOver' | 'coverOff';

export interface TodayCrewRow {
  person: Person;
  status: CrewStatus;
  planned: PlannedShift | null;
  record: DayRecord | null;
  /** 어제 시작한 익일 근무가 이어지는 중 */
  carry: boolean;
  sortKey: number;
  /** 대타 짝(오늘 예외가 있을 때만) */
  cover?: CoverMark;
  /** 본인 근무와 따로 맡은 대타 근무(있을 때만) */
  coverShift?: PlannedShift;
}

/**
 * 오늘 근무표에 있거나 오늘 출근한 사람, 그리고 어제 시작해 아직 끝나지 않은 익일 근무.
 * 기록이 있으면 근무 중/퇴근했어요, 없으면 출근 시각 전은 예정, 지나면 출근 전.
 */
export function todayCrew(people: readonly Person[], today: string, nowMinutes: number, records: ReadonlyMap<string, DayRecord>, tracks = true, exceptions?: DayExceptionIndex): TodayCrewRow[] {
  const yesterday = addDays(today, -1);
  const rows: TodayCrewRow[] = [];
  for (const person of people) {
    const context = { today, joinedAt: person.joinedAt };
    const shift = shiftOn(person, today, today, exceptions);
    const planned = shift.planned;
    const found = records.get(recordKey(person.employeeId, today));
    const record = found && (found.clockIn || found.clockOut) ? found : null;
    const prevRecord = records.get(recordKey(person.employeeId, yesterday));
    const prevPlan = plannedShiftFor(person.schedules, yesterday, context);
    if (!record && prevRecord?.working) {
      rows.push({ person, status: 'working', planned: prevPlan, record: prevRecord, carry: true, sortKey: -1 });
      if (!planned) continue;
    }
    if (!record && shift.cover?.side === 'out') {
      // 대타로 쉬는 사람: 원래 근무표 시각 순서에 두고 '대타로 쉼'으로 보인다.
      const original = plannedShiftFor(person.schedules, today, context);
      rows.push({ person, status: 'coverOff', planned: null, record: null, carry: false, sortKey: original ? clockMinutes(original.start) ?? 0 : 0, cover: shift.cover });
      continue;
    }
    if (!planned && !record) continue;
    const start = planned ? clockMinutes(planned.start) ?? 0 : record?.clockIn ? clockMinutes(kstTime(record.clockIn.punched_at)) ?? 0 : 0;
    const status: CrewStatus = record ? (record.working ? 'working' : record.clockOut ? 'left' : record.clockIn ? 'noOut' : 'notYet')
      : nowMinutes < start ? 'planned' : tracks ? 'notYet' : shiftEnded(planned, nowMinutes) ? 'shiftOver' : 'onShift';
    rows.push({ person, status, planned, record, carry: false, sortKey: start, ...(shift.cover ? { cover: shift.cover } : {}), ...(shift.extra ? { coverShift: shift.extra } : {}) });
  }
  return rows.sort((a, b) => a.sortKey - b.sortKey || a.person.name.localeCompare(b.person.name, 'ko'));
}

// ─── 사람·그날(하루 시트) ─────────────────────────────────
export interface PersonDay {
  person: Person; date: string; planned: PlannedShift | null; record: DayRecord | null; minutes: number | null;
  /** 대타 짝·따로 맡은 대타 근무·쉰 날(예외가 있을 때만). 금액은 없다 */
  cover?: CoverMark; coverShift?: PlannedShift; absence?: AbsenceKind;
}

/** 재직 직원 + 근무표 행 → 판정용 사람 목록. 점장 지정 직원은 '점장'. */
export function peopleFrom(employees: readonly EmployeeLike[], schedules: readonly (ScheduleLike & { employee_id: string })[], managerEmployeeId: string | null): Person[] {
  const byEmployee = new Map<string, (ScheduleLike & { employee_id: string })[]>();
  for (const row of schedules) byEmployee.set(row.employee_id, [...(byEmployee.get(row.employee_id) ?? []), row]);
  return employees.filter(employee => employee.is_active).map(employee => ({
    employeeId: employee.id, name: employee.name, joinedAt: employee.joined_at,
    roleLabel: employee.id === managerEmployeeId ? '점장' : employee.employment_type === 'part_time' ? '파트타이머' : '정규직',
    schedules: byEmployee.get(employee.id) ?? [],
  }));
}

export interface EmployeeLike {
  id: string;
  name: string;
  is_active: boolean;
  joined_at: string | null;
  employment_type: string | null;
}
