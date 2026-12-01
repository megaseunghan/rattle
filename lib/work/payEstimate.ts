/**
 * 내 급여 요약 카드(시안 WORK A안 · S05 직원 본인). 모두 '세전 · 예상'이다.
 * 파트타이머: 오늘까지 = 일별 근무(payroll_daily_work, 그날 시급 스냅샷) 세전 합,
 *            월말 예상 = 오늘까지 + 남은 근무표 × 현재 시급(날짜별 원 단위 반올림). 수습·주휴는 넣지 않는다(의도 문서).
 * 정규직: 이번 달 월급(수습 비율 반영)을 말일 기준 날수로 나눠 오늘까지를 보인다.
 * 알 수 없는 금액은 0원이 아니라 null이다.
 */
import { addDays, daysInMonth } from './dates';
import { plannedShiftFor, ScheduleContext, ScheduleLike } from './schedule';

export interface DailyWorkLike {
  work_date: string;
  worked_minutes: number;
  gross: number;
  status: 'pending' | 'approved' | 'rejected';
}

export interface PartTimeEstimate {
  kind: 'part_time';
  toDateGross: number;
  toDateMinutes: number;
  /** 남은 근무표가 있는데 시급을 모르면 null */
  monthEndGross: number | null;
  hourlyWage: number | null;
}

export interface RegularEstimate {
  kind: 'regular';
  toDateGross: number;
  monthEndGross: number;
  elapsedDays: number;
  totalDays: number;
}

export type PayEstimate = PartTimeEstimate | RegularEstimate;

/** 하루 세전(분 × 시급 / 60, 원 단위 반올림). 서버 일별 근무와 같은 반올림이다 */
export function dayGross(minutes: number, hourlyWage: number): number {
  return Math.round(minutes * hourlyWage / 60);
}

export function estimatePartTime(input: {
  month: string;
  dailyRows: readonly DailyWorkLike[];
  schedules: readonly ScheduleLike[] | undefined;
  context: ScheduleContext;
  hourlyWage: number | null;
}): PartTimeEstimate {
  const { month, context } = input;
  const counted = input.dailyRows.filter(row => row.work_date.startsWith(month) && row.status !== 'rejected' && row.work_date <= context.today);
  const toDateGross = counted.reduce((sum, row) => sum + Number(row.gross), 0);
  const toDateMinutes = counted.reduce((sum, row) => sum + Number(row.worked_minutes), 0);
  const recorded = new Set(counted.map(row => row.work_date));
  const wage = input.hourlyWage != null && Number.isFinite(input.hourlyWage) && input.hourlyWage > 0 ? input.hourlyWage : null;
  let remaining = 0;
  let unknown = false;
  const total = daysInMonth(month);
  for (let index = 0; index < total; index++) {
    const date = addDays(`${month}-01`, index);
    if (date < context.today || recorded.has(date)) continue;
    const shift = plannedShiftFor(input.schedules, date, context);
    if (!shift) continue;
    if (shift.minutes == null || wage == null) { unknown = true; continue; }
    remaining += dayGross(shift.minutes, wage);
  }
  return { kind: 'part_time', toDateGross, toDateMinutes, monthEndGross: unknown ? null : toDateGross + remaining, hourlyWage: wage };
}

export interface RegularInput {
  month: string;
  today: string;
  monthlyGross: number;
  /** 입사일. 이번 달에 입사했으면 입사일부터 일할한다 */
  joinedAt?: string | null;
  /** 지금 급여가 적용된 날. 이번 달 근무 시작일보다 늦으면 그 전 날들의 급여를 몰라 예상하지 않는다(null) */
  wageSince?: string | null;
}

/** 정규직 이번 달 예상(일할). 최초 조건은 입사일부터, 이번 달 중간 변경은 알 수 없으므로 null */
export function estimateRegular(input: RegularInput): RegularEstimate | null {
  const totalDays = daysInMonth(input.month);
  const first = `${input.month}-01`;
  const last = `${input.month}-${String(totalDays).padStart(2, '0')}`;
  const start = input.joinedAt && input.joinedAt > first ? input.joinedAt : first;
  if (input.wageSince && input.wageSince > start && input.wageSince <= last) return null;
  const startDay = start > last ? totalDays + 1 : Number(start.slice(8));
  const throughDay = input.today < first ? 0 : input.today.startsWith(input.month) ? Number(input.today.slice(8)) : totalDays;
  const daysUntil = (day: number) => Math.max(0, day - startDay + 1);
  const elapsedDays = daysUntil(throughDay);
  return {
    kind: 'regular', totalDays, elapsedDays,
    monthEndGross: Math.floor(input.monthlyGross * daysUntil(totalDays) / totalDays),
    toDateGross: Math.floor(input.monthlyGross * elapsedDays / totalDays),
  };
}

/** '73시간 24분', '6시간', '45분' */
export function durationText(minutes: number): string {
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  if (!hours) return `${rest}분`;
  return rest ? `${hours}시간 ${rest}분` : `${hours}시간`;
}

export const won = (value: number): string => `${Math.round(value).toLocaleString('ko-KR')}원`;
