/**
 * 홈 근무표 사장·점장 보기(2026-12-04 확정 시안 1안): 막대 옆 실제 출근 상태 칩.
 * 판정은 내 근무 매장판과 같은 storeBoard(todayCrew·boardCell)를 쓴다 — 두 화면이 같은 사람을 다르게 말하지 않게.
 * 근무표 없이 출근한 사람은 초록 막대 줄로 더한다. 금액은 다루지 않는다.
 */
import { addDays, kstTime } from '../../../work/dates';
import { recordKey, type DayRecord } from '../../../work/records';
import { plannedShiftFor } from '../../../work/schedule';
import { clockMinutes } from '../../../utils/overnightShift';
import {
  boardCell, todayCrew, type BoardState, type CrewStatus, type Person, type PersonDay,
} from '../../../work/storeBoard';
import { toMinutes, type CrewRow, type CrewType, type DayKind } from './weekSchedule';

export type ChipTone = 'on' | 'late' | 'done' | 'plan';
export type BarTone = 'on' | 'late' | 'done' | 'plan' | 'miss' | 'extra';

export interface CrewStatusInfo {
  /** 칩 글자. 없으면 칩을 그리지 않는다(앞날·출퇴근 기록을 쓰지 않는 매장의 지난 근무) */
  text: string | null;
  chip: ChipTone;
  bar: BarTone;
  day: PersonDay;
}

export interface ManagerDay {
  /** 줄 키(crewRowKey) → 상태 */
  status: ReadonlyMap<string, CrewStatusInfo>;
  /** 근무표 없이 출근한 사람(초록 막대) */
  extras: CrewRow[];
}

const TODAY_STATUS: Record<CrewStatus, Pick<CrewStatusInfo, 'text' | 'chip' | 'bar'>> = {
  working: { text: '근무 중', chip: 'on', bar: 'on' },
  planned: { text: '예정', chip: 'plan', bar: 'plan' },
  notYet: { text: '출근 전', chip: 'late', bar: 'late' },
  left: { text: '퇴근', chip: 'done', bar: 'done' },
  noOut: { text: '퇴근 없음', chip: 'late', bar: 'done' },
  onShift: { text: '근무 시간', chip: 'plan', bar: 'on' },
  shiftOver: { text: '근무 끝', chip: 'plan', bar: 'done' },
};

const DAY_STATUS: Record<Exclude<BoardState, 'off'>, Pick<CrewStatusInfo, 'text' | 'chip' | 'bar'>> = {
  done: { text: '근무함', chip: 'done', bar: 'done' },
  working: { text: '근무 중', chip: 'on', bar: 'on' },
  planned: { text: null, chip: 'plan', bar: 'plan' },
  missed: { text: '빠짐', chip: 'late', bar: 'miss' },
  noOut: { text: '퇴근 없음', chip: 'late', bar: 'done' },
  past: { text: null, chip: 'plan', bar: 'done' },
};

export function crewRowKey(row: Pick<CrewRow, 'employeeId' | 'carry'>): string {
  return `${row.carry ? 'carry:' : ''}${row.employeeId}`;
}

/** 근무표 없이 출근한 기록을 막대로: 출근~퇴근(근무 중이면 지금까지). 어제 시작한 기록은 앞에 '어제'. */
export function extraRow(person: Person, type: CrewType, record: DayRecord, carry: boolean, nowMinutes: number, sameDay: boolean): CrewRow | null {
  const startText = record.clockIn ? kstTime(record.clockIn.punched_at) : null;
  const endText = record.clockOut && !record.working ? kstTime(record.clockOut.punched_at) : null;
  const start = toMinutes(startText ?? endText);
  if (start == null) return null;
  const rawEnd = endText ? toMinutes(endText) ?? start : record.working && sameDay ? nowMinutes : start;
  const end = rawEnd < start ? rawEnd + 24 * 60 : rawEnd;
  const range = startText && endText ? `${startText}–${endText}` : startText ? `${startText} 출근` : `${endText} 퇴근`;
  return { employeeId: person.employeeId, name: person.name, type, start, end: Math.max(end, start + 30), label: carry ? `어제 ${range}` : range, carry: carry || undefined };
}

/**
 * 서버는 출근을 출근 시각의 날짜로 묶는다. 어제 익일 근무(예: 22:00–02:00)에 자정 넘어 늦게 출근하면 기록이 오늘에 붙으므로,
 * 그날 근무표가 없거나 아직 시작 전이고 출근 시각이 어제 근무 끝 전이면 그 기록을 어제 근무로 옮겨 본다(새 Map, 원본 그대로).
 */
export function withLateOvernight(people: readonly Person[], records: ReadonlyMap<string, DayRecord>, today: string): ReadonlyMap<string, DayRecord> {
  let moved: Map<string, DayRecord> | null = null;
  for (const record of records.values()) {
    if (!record.clockIn) continue;
    const person = people.find(item => item.employeeId === record.employeeId);
    if (!person) continue;
    const previous = addDays(record.date, -1);
    const context = { today, joinedAt: person.joinedAt };
    const overnight = plannedShiftFor(person.schedules, previous, context);
    if (!overnight?.overnight) continue;
    const prior = records.get(recordKey(person.employeeId, previous));
    if (prior?.clockIn || prior?.clockOut) continue;
    const inMinutes = clockMinutes(kstTime(record.clockIn.punched_at));
    const end = clockMinutes(overnight.end);
    const ownPlan = plannedShiftFor(person.schedules, record.date, context);
    const ownStart = ownPlan ? clockMinutes(ownPlan.start) : null;
    if (inMinutes == null || end == null || inMinutes >= end || (ownStart != null && inMinutes >= ownStart)) continue;
    moved ??= new Map(records);
    moved.delete(recordKey(person.employeeId, record.date));
    moved.set(recordKey(person.employeeId, previous), { ...record, date: previous });
  }
  return moved ?? records;
}

export interface ManagerDayInput {
  people: readonly Person[];
  /** 그날 근무표 줄(오늘이면 어제부터 이어진 줄 포함) */
  crew: readonly CrewRow[];
  date: string;
  kind: DayKind;
  today: string;
  nowMinutes: number;
  records: ReadonlyMap<string, DayRecord>;
  tracks: boolean;
  typeOf: (employeeId: string) => CrewType;
}

/** 오늘은 todayCrew, 다른 날은 boardCell로 사람마다 상태를 정한다. */
export function managerDay({ people, crew, date, kind, today, nowMinutes, records: rawRecords, tracks, typeOf }: ManagerDayInput): ManagerDay {
  const records = withLateOvernight(people, rawRecords, today);
  const keys = new Set(crew.map(crewRowKey));
  const status = new Map<string, CrewStatusInfo>();
  const extras: CrewRow[] = [];
  if (kind === 'today') {
    for (const row of todayCrew(people, today, nowMinutes, records, tracks)) {
      const key = crewRowKey({ employeeId: row.person.employeeId, carry: row.carry });
      const day: PersonDay = { person: row.person, date: row.carry ? addDays(today, -1) : today, planned: row.planned, record: row.record, minutes: row.planned?.minutes ?? null };
      if (!keys.has(key)) {
        // 근무표 줄이 없는데 출근 기록이 있으면 초록 막대로 더한다(예정만 있고 기록이 없으면 서버 근무표와 어긋난 것이라 그리지 않는다).
        const extra = row.record ? extraRow(row.person, typeOf(row.person.employeeId), row.record, row.carry, nowMinutes, true) : null;
        if (!extra) continue;
        extras.push(extra);
        status.set(key, { ...TODAY_STATUS[row.status], bar: 'extra', day });
        continue;
      }
      status.set(key, { ...TODAY_STATUS[row.status], day });
    }
    // 어제 시작한 익일 근무 줄인데 지금 근무 중이 아니면(퇴근했거나 아직 출근하지 않음) 어제 기록으로 판정한다.
    const yesterday = addDays(today, -1);
    for (const row of crew) {
      const key = crewRowKey(row);
      const person = row.carry && !status.has(key) ? people.find(item => item.employeeId === row.employeeId) : undefined;
      if (!person) continue;
      const cell = boardCell(person, yesterday, today, records, tracks);
      if (cell.state === 'off') continue;
      const day: PersonDay = { person, date: yesterday, planned: cell.planned, record: cell.record, minutes: cell.minutes };
      // 아직 끝나지 않은 근무(이 줄은 끝나면 빠진다)라 기록이 없으면 빠짐이 아니라 오늘 줄과 같은 '출근 전'·'근무 시간'으로 본다.
      status.set(key, { ...(cell.record ? DAY_STATUS[cell.state] : TODAY_STATUS[tracks ? 'notYet' : 'onShift']), day });
    }
  } else {
    for (const person of people) {
      const cell = boardCell(person, date, today, records, tracks);
      if (cell.state === 'off') continue;
      const key = crewRowKey({ employeeId: person.employeeId });
      const day: PersonDay = { person, date, planned: cell.planned, record: cell.record, minutes: cell.minutes };
      if (!keys.has(key)) {
        const extra = cell.record ? extraRow(person, typeOf(person.employeeId), cell.record, false, nowMinutes, false) : null;
        if (!extra) continue;
        extras.push(extra);
        status.set(key, { ...DAY_STATUS[cell.state], bar: 'extra', day });
        continue;
      }
      status.set(key, { ...DAY_STATUS[cell.state], day });
    }
  }
  return { status, extras: extras.sort((a, b) => a.start - b.start || a.name.localeCompare(b.name, 'ko')) };
}
