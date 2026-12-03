/** 매장 정보 '마감 시간' 시트(S38을 S39에 합침, 2026-12-03) 표기·변환. 화면 없이 테스트할 수 있게 순수 함수만 둔다. */
import type { Meridiem } from '../store-setup/format';

export type { Meridiem };
export const MERIDIEMS: readonly Meridiem[] = ['오전', '오후'];
/** 서버 기본값(stores.closing_time 기본 23:00). */
const DEFAULT_HOUR = 23;

/** 'HH:MM(:SS)' → 0~23시. 분은 버린다(설정은 정시만). 못 읽으면 23시. */
export function parseClosingHour(time: string | null | undefined): number {
  const hour = Number((time ?? '').slice(0, 2));
  return Number.isInteger(hour) && hour >= 0 && hour <= 23 && /^\d{2}:/.test(time ?? '') ? hour : DEFAULT_HOUR;
}

export function hourTo12(hour24: number): { meridiem: Meridiem; hour12: number } {
  const rest = hour24 % 12;
  return { meridiem: hour24 < 12 ? '오전' : '오후', hour12: rest === 0 ? 12 : rest };
}

export function hourFrom12(meridiem: Meridiem, hour12: number): number {
  const rest = hour12 % 12;
  return meridiem === '오후' ? rest + 12 : rest;
}

/** 서버 저장 형식 'HH:00'. */
export function closingTimeValue(hour24: number): string {
  return `${String(hour24).padStart(2, '0')}:00`;
}

/** 줄 값·시트 문장: '오후 11시', '자정(오전 12시)', '낮 12시'. */
export function closingHourLabel(hour24: number): string {
  if (hour24 === 0) return '자정(오전 12시)';
  if (hour24 === 12) return '낮 12시';
  const { meridiem, hour12 } = hourTo12(hour24);
  return `${meridiem} ${hour12}시`;
}

/** 24시간 영업 매장은 닫는 시각이 아니라 하루를 나누는 시각이다. */
export function closingRowLabel(isOpen24h: boolean | null | undefined): string {
  return isOpen24h ? '하루 나누는 시각' : '마감 시간';
}
