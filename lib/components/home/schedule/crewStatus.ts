/**
 * 홈 근무표 사장·점장 보기(2026-12-04 확정 시안 1안): 막대 옆 실제 출근 상태 칩.
 * 판정은 내 근무 매장판과 같은 storeBoard(todayCrew·boardCell)를 쓴다 — 두 화면이 같은 사람을 다르게 말하지 않게.
 * 근무표 없이 출근한 사람은 초록 막대 줄로 더한다. 금액은 다루지 않는다.
 */
import { addDays, kstTime } from '../../../work/dates';
import { recordKey, type DayRecord } from '../../../work/records';
import { COVER_OFF_TEXT, plannedShiftFor, type CoverMark, type DayExceptionIndex, type DayExceptionLike } from '../../../work/schedule';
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
  coverOff: { text: COVER_OFF_TEXT, chip: 'plan', bar: 'done' },
};

const DAY_STATUS: Record<Exclude<BoardState, 'off'>, Pick<CrewStatusInfo, 'text' | 'chip' | 'bar'>> = {
  done: { text: '근무함', chip: 'done', bar: 'done' },
  working: { text: '근무 중', chip: 'on', bar: 'on' },
  planned: { text: null, chip: 'plan', bar: 'plan' },
  missed: { text: '빠짐', chip: 'late', bar: 'miss' },
  noOut: { text: '퇴근 없음', chip: 'late', bar: 'done' },
  past: { text: null, chip: 'plan', bar: 'done' },
  coverOff: { text: COVER_OFF_TEXT, chip: 'plan', bar: 'done' },
};

/**
 * 홈 근무표 줄 + 대타 표시. coverOff: 대타로 쉼(막대 대신 회색 글자), cover: 대타 근무(칩 '대타' + 'n 님 대신').
 * coverExtra: 본인 근무 줄이 따로 있는 날의 대타 근무 줄(같은 사람 두 줄이라 키를 나눈다).
 */
export type CoverCrewRow = CrewRow & { coverOff?: boolean; cover?: CoverMark; coverExtra?: boolean };

/**
 * 그날 대타 예외를 홈 근무표 줄에 얹는다(어제부터 이어진 줄은 그대로). 예외가 없으면 줄을 그대로 돌려준다.
 * 대타로 쉬는 사람 줄은 coverOff로 바꾸고, 대타 근무는 본인 근무와 별개로 예외에 복사된 시각의 줄을 더한다.
 * 대타 근무자의 구분은 근무표에서 찾고, 없으면 같은 구분끼리만 대타를 주고받으므로 쉬는 사람의 구분을 쓴다.
 */
export function withCoverRows(crew: readonly CrewRow[], exceptions: readonly DayExceptionLike[], date: string, typeOf: (employeeId: string) => CrewType | null): CoverCrewRow[] {
  const day = exceptions.filter(row => row.work_date === date && (row.kind === 'cover_in' || row.kind === 'cover_out'));
  if (!day.length) return [...crew];
  const coverIn = new Map(day.filter(row => row.kind === 'cover_in').map(row => [row.employee_id, row]));
  const coverOut = new Map(day.filter(row => row.kind === 'cover_out').map(row => [row.employee_id, row]));
  const rows: CoverCrewRow[] = crew.map(row => {
    const given = row.carry ? undefined : coverOut.get(row.employeeId);
    return given ? { ...row, coverOff: true, cover: { side: 'out', counterpart: given.counterpart_name } } : row;
  });
  const present = new Set(crew.filter(row => !row.carry).map(row => row.employeeId));
  for (const taken of coverIn.values()) {
    const added = coverRow(taken, typeOf(taken.employee_id) ?? partnerType(taken, day, typeOf));
    if (added) rows.push(present.has(taken.employee_id) ? { ...added, coverExtra: true } : added);
  }
  return rows.sort((a, b) => a.start - b.start || a.end - b.end || a.name.localeCompare(b.name));
}

/**
 * 대타 근무자의 구분을 근무표에서 못 찾았을 때 쉬는 사람(짝)의 구분을 쓴다. 예외 조회가 상대 id를 주지 않아
 * 같은 날·같은 시각이고 서로의 이름이 짝으로 맞는 cover_out 줄만 짝으로 본다(동명이인 오인을 줄인다).
 */
function partnerType(taken: DayExceptionLike, day: readonly DayExceptionLike[], typeOf: (employeeId: string) => CrewType | null): CrewType {
  const partner = day.find(row => row.kind === 'cover_out' && row.employee_name === taken.counterpart_name && row.counterpart_name === taken.employee_name
    && row.start_time === taken.start_time && row.end_time === taken.end_time);
  return (partner && typeOf(partner.employee_id)) ?? 'part';
}

/** 예외에 복사된 시각으로 만든 대타 근무 줄. 시각을 모르면 만들지 않는다. */
function coverRow(taken: DayExceptionLike, type: CrewType): CoverCrewRow | null {
  const start = toMinutes(taken.start_time), rawEnd = toMinutes(taken.end_time);
  if (start == null || rawEnd == null || start === rawEnd) return null;
  const end = rawEnd < start ? rawEnd + 24 * 60 : rawEnd;
  return {
    employeeId: taken.employee_id, name: taken.employee_name, type, start, end,
    label: `${taken.start_time!.slice(0, 5)}–${taken.end_time!.slice(0, 5)}`, cover: { side: 'in', counterpart: taken.counterpart_name },
  };
}

export function crewRowKey(row: Pick<CoverCrewRow, 'employeeId' | 'carry' | 'coverExtra'>): string {
  return `${row.coverExtra ? 'cover:' : ''}${row.carry ? 'carry:' : ''}${row.employeeId}`;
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
  /** 날짜별 근무표 예외(대타·쉰 날). 없으면 근무표 그대로 */
  exceptions?: DayExceptionIndex;
}

/** 오늘은 todayCrew, 다른 날은 boardCell로 사람마다 상태를 정한다. */
export function managerDay({ people, crew, date, kind, today, nowMinutes, records: rawRecords, tracks, typeOf, exceptions }: ManagerDayInput): ManagerDay {
  const records = withLateOvernight(people, rawRecords, today);
  const keys = new Set(crew.map(crewRowKey));
  const status = new Map<string, CrewStatusInfo>();
  const extras: CrewRow[] = [];
  if (kind === 'today') {
    for (const row of todayCrew(people, today, nowMinutes, records, tracks, exceptions)) {
      const key = crewRowKey({ employeeId: row.person.employeeId, carry: row.carry });
      const day: PersonDay = { person: row.person, date: row.carry ? addDays(today, -1) : today, planned: row.planned, record: row.record, minutes: row.planned?.minutes ?? null,
        ...(row.cover ? { cover: row.cover } : {}), ...(row.coverShift ? { coverShift: row.coverShift } : {}) };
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
      const cell = boardCell(person, date, today, records, tracks, exceptions);
      if (cell.state === 'off') continue;
      const key = crewRowKey({ employeeId: person.employeeId });
      const day: PersonDay = { person, date, planned: cell.planned, record: cell.record, minutes: cell.minutes,
        ...(cell.cover ? { cover: cell.cover } : {}), ...(cell.coverShift ? { coverShift: cell.coverShift } : {}), ...(cell.absence ? { absence: cell.absence } : {}) };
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
