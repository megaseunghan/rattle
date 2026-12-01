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

export function estimateRegular(input: { month: string; today: string; monthlyGross: number }): RegularEstimate {
  const totalDays = daysInMonth(input.month);
  const elapsedDays = input.today < `${input.month}-01` ? 0 : input.today.startsWith(input.month) ? Number(input.today.slice(8)) : totalDays;
  return {
    kind: 'regular', totalDays, elapsedDays, monthEndGross: input.monthlyGross,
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
