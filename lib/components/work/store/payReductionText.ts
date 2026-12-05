/** 마감 뒤 감액 정정(확정 시안 O9) 문구(순수 함수). 금액·분을 모르면(null) 그 줄을 만들지 않는다(0원으로 보이지 않게). */
import { durationText } from '../../../work/payEstimate';
import { shortDateText } from '../../../work/dates';

export interface ChangeAmounts {
  before_minutes: number | null;
  after_minutes: number | null;
  before_gross: number | null;
  after_gross: number | null;
}

const minutesLabel = (minutes: number) => (minutes === 0 ? '0분' : durationText(minutes));

/** '근무 5시간 → 고친 뒤 4시간'. 둘 중 하나라도 모르면 null. */
export function minutesChangeText(amounts: ChangeAmounts): string | null {
  if (amounts.before_minutes == null || amounts.after_minutes == null) return null;
  return `근무 ${minutesLabel(amounts.before_minutes)} → 고친 뒤 ${minutesLabel(amounts.after_minutes)}`;
}

/** '급여 −10,320원'. 둘 중 하나라도 모르면 null. */
export function grossChangeText(amounts: ChangeAmounts): string | null {
  if (amounts.before_gross == null || amounts.after_gross == null) return null;
  const diff = Math.round(amounts.after_gross - amounts.before_gross);
  const sign = diff < 0 ? '−' : diff > 0 ? '+' : '';
  return `급여 ${sign}${Math.abs(diff).toLocaleString('ko-KR')}원`;
}

/** 비교 상자 첫 줄: '12월 3일(목) 근무 5시간 → 고친 뒤 4시간'(분을 모르면 날짜만). */
export function changeLine(workDate: string | null, amounts: ChangeAmounts): string | null {
  const minutes = minutesChangeText(amounts);
  const date = workDate ? shortDateText(workDate) : null;
  if (!date) return minutes;
  return minutes ? `${date} ${minutes}` : date;
}

export const CONSENT_NOTE_MAX = 1000;

/** 관리자 동의 기록 메모 검사(1~1000자, 앞뒤 공백 제외). 문제없으면 null. */
export function consentNoteError(note: string): string | null {
  const trimmed = note.trim();
  if (!trimmed) return '어떻게 동의를 받았는지 적어 주세요.';
  if (trimmed.length > CONSENT_NOTE_MAX) return `메모는 ${CONSENT_NOTE_MAX}자까지 적을 수 있어요.`;
  return null;
}
