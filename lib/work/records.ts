/**
 * 출퇴근 기록을 출근 날짜(work_date)별 하루 기록으로 묶는다. 익일 근무(#159)는 서버가 퇴근도 출근 날짜에 귀속하므로
 * 같은 날짜 칸에 남고, 퇴근이 다음 날 시각이면 overnight로 표시한다.
 */
import { kstDateOf } from './dates';

export interface PunchLike {
  id: string;
  employee_id: string;
  kind: 'clock_in' | 'clock_out';
  punched_at: string;
  work_date: string;
  event_order: number;
}

export interface DayRecord {
  date: string;
  employeeId: string;
  /** 그날 첫 출근 */
  clockIn: PunchLike | null;
  /** 그날 마지막 퇴근 */
  clockOut: PunchLike | null;
  /** 퇴근 없이 출근만 있고 아직 근무 중으로 볼 수 있는 경우 */
  working: boolean;
  /** 짝지은 출근~퇴근의 합(분). 짝이 하나도 없으면 null */
  workedMinutes: number | null;
  /** 마지막 퇴근이 출근 날짜 다음 날이다 */
  overnight: boolean;
}

/** QR 출퇴근이 한 근무로 묶는 시간(서버 OPEN_SHIFT_WINDOW와 같다). */
export const OPEN_SHIFT_MS = 16 * 3_600_000;

function ordered(rows: readonly PunchLike[]): PunchLike[] {
  return [...rows].sort((a, b) => Date.parse(a.punched_at) - Date.parse(b.punched_at) || a.event_order - b.event_order);
}

/** 한 직원 한 날짜의 기록. 출근 뒤 다음 퇴근을 짝으로 본다. */
export function dayRecord(date: string, employeeId: string, rows: readonly PunchLike[], nowMs: number): DayRecord {
  const list = ordered(rows);
  const clockIn = list.find(row => row.kind === 'clock_in') ?? null;
  const clockOut = [...list].reverse().find(row => row.kind === 'clock_out') ?? null;
  let open: PunchLike | null = null;
  let minutes = 0;
  let paired = false;
  for (const row of list) {
    if (row.kind === 'clock_in') { open = row; continue; }
    if (open) {
      minutes += Math.max(0, Math.floor((Date.parse(row.punched_at) - Date.parse(open.punched_at)) / 60_000));
      paired = true;
      open = null;
    }
  }
  const last = list[list.length - 1];
  const working = !!last && last.kind === 'clock_in' && nowMs - Date.parse(last.punched_at) <= OPEN_SHIFT_MS && nowMs >= Date.parse(last.punched_at) - 60_000;
  return {
    date, employeeId, clockIn, clockOut, working,
    workedMinutes: paired ? minutes : null,
    overnight: !!clockOut && kstDateOf(clockOut.punched_at) > date,
  };
}

/** 직원·날짜별 기록. 키는 `${employeeId}:${date}` */
export function groupRecords(rows: readonly PunchLike[], nowMs: number): Map<string, DayRecord> {
  const buckets = new Map<string, PunchLike[]>();
  for (const row of rows) {
    const key = `${row.employee_id}:${row.work_date}`;
    buckets.set(key, [...(buckets.get(key) ?? []), row]);
  }
  const result = new Map<string, DayRecord>();
  for (const [key, list] of buckets) {
    result.set(key, dayRecord(list[0].work_date, list[0].employee_id, list, nowMs));
  }
  return result;
}

export const recordKey = (employeeId: string, date: string): string => `${employeeId}:${date}`;
