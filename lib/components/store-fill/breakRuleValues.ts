/* design-system: DESIGN.md — 매장 휴게 시간 시트(O6) 계산(순수 함수). 규칙 판정은 lib/payroll/breakRule.ts가 맡는다. */
import type { BreakPayType, StoreBreakRule } from '../../../types';
import { breakRuleLabel } from '../../payroll/breakRule';
import { durationLabel } from '../../payroll/duration';

/** 고를 수 있는 휴게 분(서버 허용 범위 0~180분 안). */
export const BREAK_MINUTE_OPTIONS: readonly number[] = [0, 15, 30, 45, 60, 90, 120];
/** 처음 켤 때의 기본값(4시간 이상 30분, 8시간 이상 1시간). */
export const DEFAULT_BREAK_DRAFT: BreakDraft = { enabled: true, min4: 30, min8: 60 };

export const BREAK_TITLES: Readonly<Record<BreakPayType, string>> = { hourly: '시급제 휴게 시간', monthly: '월급제 휴게 시간' };
/** 저장은 됐는데 다시 불러오지 못했을 때(다시 저장하게 하지 않는다). */
export const BREAK_SAVED_NEEDS_REFRESH = '저장했어요. 바뀐 내용을 불러오지 못했어요.';
export const BREAK_ROW_LABELS: Readonly<Record<BreakPayType, string>> = { hourly: '시급제', monthly: '월급제' };

export interface BreakDraft {
  enabled: boolean;
  min4: number;
  min8: number;
}

/** 형태별 지금 규칙(꺼 둔 줄 포함). 한 번도 정하지 않았으면 null. */
export function currentBreakRule(rules: readonly StoreBreakRule[] | null | undefined, payType: BreakPayType): StoreBreakRule | null {
  return rules?.find(rule => rule.pay_type === payType) ?? null;
}

/** 줄에 보일 값. 정한 적이 없으면 null(회색 '아직 안 정했어요'). */
export function breakRowValue(rule: StoreBreakRule | null): string | null {
  return rule ? breakRuleLabel(rule) : null;
}

/** 시트를 열 때의 값: 정한 규칙이 있으면 그 값, 없으면 기본값. 꺼 둔 규칙도 분은 그대로 보여 준다. */
export function initialBreakDraft(rule: StoreBreakRule | null): BreakDraft {
  if (!rule) return DEFAULT_BREAK_DRAFT;
  return { enabled: rule.enabled, min4: rule.min4_minutes, min8: rule.min8_minutes };
}

/** 저장할 만큼 바뀌었는지. 정한 적이 없으면 언제나 저장할 수 있다. */
export function isBreakDraftChanged(rule: StoreBreakRule | null, draft: BreakDraft): boolean {
  if (!rule) return true;
  if (rule.enabled !== draft.enabled) return true;
  return draft.enabled && (rule.min4_minutes !== draft.min4 || rule.min8_minutes !== draft.min8);
}

/** 시트를 연 뒤 값을 바꿨는지(닫을 때 버릴지 묻는 기준). 처음 정할 때는 기본값과 비교한다. */
export function isBreakDraftEdited(rule: StoreBreakRule | null, draft: BreakDraft): boolean {
  const start = initialBreakDraft(rule);
  return start.enabled !== draft.enabled || start.min4 !== draft.min4 || start.min8 !== draft.min8;
}

export function isBreakMinutesValid(minutes: number): boolean {
  return Number.isInteger(minutes) && minutes >= 0 && minutes <= 180;
}

/** 시트 저장 값. 끄면 분은 보내지 않는다(서버가 비워 둔다). */
export function breakRuleInput(payType: BreakPayType, draft: BreakDraft): { payType: BreakPayType; enabled: boolean; min4: number | null; min8: number | null } {
  return draft.enabled
    ? { payType, enabled: true, min4: draft.min4, min8: draft.min8 }
    : { payType, enabled: false, min4: null, min8: null };
}

export function breakMinuteText(minutes: number): string {
  return durationLabel(minutes);
}

/** 오늘 날짜 안내: '오늘(12월 14일) 근무부터 적용해요. 지난 기록은 바뀌지 않아요.' */
export function breakStartNote(today: string): string {
  return `오늘(${Number(today.slice(5, 7))}월 ${Number(today.slice(8, 10))}일) 근무부터 적용해요. 지난 기록은 바뀌지 않아요.`;
}
