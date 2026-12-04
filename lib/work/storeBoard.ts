/**
 * 사장·점장 '내 근무'(시안 WORK E안). 오늘 탭: 오늘 근무표 순서로 사람마다 근무 상태.
 * 이번 주 탭: 사람 × 요일(월~일) 근무표. 칸 숫자는 시간 소수 한 자리, 주 합계는 정확히.
 * 근무표에는 이름·시간·출근 여부만 둔다(금액 없음).
 */
import { durationText } from './payEstimate';
import { addDays, kstTime } from './dates';
import { DayRecord, recordKey } from './records';
import { PlannedShift, plannedShiftFor, ScheduleLike } from './schedule';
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
export type BoardState = 'done' | 'working' | 'planned' | 'missed' | 'past' | 'off' | 'noOut';

export interface BoardCell {
  date: string;
  state: BoardState;
  /** 칸 숫자에 쓰는 분: 근무표가 있으면 근무표 길이, 없이 일했으면 실제 일한 분 */
  minutes: number | null;
  planned: PlannedShift | null;
  record: DayRecord | null;
}

export interface BoardRow {
  person: Person;
  cells: BoardCell[];
  totalMinutes: number;
  worksToday: boolean;
  todayStart: number | null;
}

/** tracks가 false(출퇴근 기록을 쓰지 않는 매장)면 지난 근무표를 빠짐이 아니라 지난 근무표(past)로 본다 */
export function boardCell(person: Person, date: string, today: string, records: ReadonlyMap<string, DayRecord>, tracks = true): BoardCell {
  const planned = plannedShiftFor(person.schedules, date, { today, joinedAt: person.joinedAt });
  const found = records.get(recordKey(person.employeeId, date));
  const record = found && (found.clockIn || found.clockOut) ? found : null;
  const minutes = planned?.minutes ?? record?.workedMinutes ?? null;
  const base = { date, planned, record, minutes };
  // 출근만 있고 근무 중 판정 시간이 지나면 퇴근이 빠진 것 — 근무함으로 보이지 않는다.
  if (record) return { ...base, state: record.working ? 'working' : record.clockIn && !record.clockOut ? 'noOut' : 'done' };
  if (!planned) return { ...base, state: 'off' };
  if (date >= today) return { ...base, state: 'planned' };
  return { ...base, state: tracks ? 'missed' : 'past' };
}

/** 오늘 근무하는 사람 먼저(출근 예정 순), 나머지는 이름 순 */
export function buildBoard(people: readonly Person[], dates: readonly string[], today: string, records: ReadonlyMap<string, DayRecord>, tracks = true): BoardRow[] {
  const rows = people.map(person => {
    const cells = dates.map(date => boardCell(person, date, today, records, tracks));
    const todayPlan = plannedShiftFor(person.schedules, today, { today, joinedAt: person.joinedAt });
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
export type CrewStatus = 'working' | 'planned' | 'notYet' | 'left' | 'noOut' | 'onShift' | 'shiftOver';
export const CREW_STATUS_TEXT: Record<CrewStatus, string> = { working: '근무 중', planned: '예정', notYet: '출근 전', left: '퇴근했어요', noOut: '퇴근 기록 없음', onShift: '근무 시간', shiftOver: '근무 끝' };

export interface TodayCrewRow {
  person: Person;
  status: CrewStatus;
  planned: PlannedShift | null;
  record: DayRecord | null;
  /** 어제 시작한 익일 근무가 이어지는 중 */
  carry: boolean;
  sortKey: number;
}

/**
 * 오늘 근무표에 있거나 오늘 출근한 사람, 그리고 어제 시작해 아직 끝나지 않은 익일 근무.
 * 기록이 있으면 근무 중/퇴근했어요, 없으면 출근 시각 전은 예정, 지나면 출근 전.
 */
export function todayCrew(people: readonly Person[], today: string, nowMinutes: number, records: ReadonlyMap<string, DayRecord>, tracks = true): TodayCrewRow[] {
  const yesterday = addDays(today, -1);
  const rows: TodayCrewRow[] = [];
  for (const person of people) {
    const context = { today, joinedAt: person.joinedAt };
    const planned = plannedShiftFor(person.schedules, today, context);
    const found = records.get(recordKey(person.employeeId, today));
    const record = found && (found.clockIn || found.clockOut) ? found : null;
    const prevRecord = records.get(recordKey(person.employeeId, yesterday));
    const prevPlan = plannedShiftFor(person.schedules, yesterday, context);
    if (!record && prevRecord?.working) {
      rows.push({ person, status: 'working', planned: prevPlan, record: prevRecord, carry: true, sortKey: -1 });
      if (!planned) continue;
    }
    if (!planned && !record) continue;
    const start = planned ? clockMinutes(planned.start) ?? 0 : record?.clockIn ? clockMinutes(kstTime(record.clockIn.punched_at)) ?? 0 : 0;
    const status: CrewStatus = record ? (record.working ? 'working' : record.clockOut ? 'left' : record.clockIn ? 'noOut' : 'notYet')
      : nowMinutes < start ? 'planned' : tracks ? 'notYet' : shiftEnded(planned, nowMinutes) ? 'shiftOver' : 'onShift';
    rows.push({ person, status, planned, record, carry: false, sortKey: start });
  }
  return rows.sort((a, b) => a.sortKey - b.sortKey || a.person.name.localeCompare(b.person.name, 'ko'));
}

// ─── 사람·그날(하루 시트) ─────────────────────────────────
export interface PersonDay { person: Person; date: string; planned: PlannedShift | null; record: DayRecord | null; minutes: number | null }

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
