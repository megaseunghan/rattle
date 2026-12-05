/**
 * 휴게 차감 규칙(docs/intent/결원-대타-주휴-인건비.md 「휴게」).
 * 서버 private.break_minutes와 같은 규칙이다. 한쪽만 바꾸지 말고 공유 사례 표
 * (scripts/fixtures/break-rule-cases.json)로 양쪽 테스트를 함께 돌린다.
 * 금액 계산(시급제)은 서버가 하고, 앱은 화면 표시와 월급제 근무시간 표시에만 쓴다.
 */
import type { BreakPayType, StoreBreakRule } from '../../types';
import { durationLabel } from './duration';

/** 그날 찍힌 시간이 이 분 이상이면 min4 규칙(4시간). */
export const BREAK_THRESHOLD_4H_MINUTES = 4 * 60;
/** 그날 찍힌 시간이 이 분 이상이면 min8 규칙(8시간). */
export const BREAK_THRESHOLD_8H_MINUTES = 8 * 60;

export interface BreakInput {
  /** 그날 찍힌 분 합계(쌍 사이 빈 시간 제외) */
  raw: number;
  /** 출퇴근 쌍 사이 빈 시간(이미 쉰 것으로 본다). 없으면 0 */
  gap?: number;
  min4: number;
  min8: number;
}

function assertMinutes(...values: number[]): void {
  if (values.some(value => !Number.isFinite(value) || value < 0)) throw new RangeError('INVALID_BREAK_INPUT');
}

/** 그날 뺄 휴게(분): 구간 규칙 − 이미 쉰 빈 시간, 0 이상·찍힌 시간 이하. */
export function breakMinutes({ raw, gap = 0, min4, min8 }: BreakInput): number {
  assertMinutes(raw, gap, min4, min8);
  const rule = raw >= BREAK_THRESHOLD_8H_MINUTES ? min8 : raw >= BREAK_THRESHOLD_4H_MINUTES ? min4 : 0;
  return Math.min(raw, Math.max(0, rule - gap));
}

/** 그 날짜에 적용되는 규칙: 같은 고용 형태 중 그 날짜까지 가장 늦게 켠 줄. 없으면 null(설정 전). */
export function ruleOn(rules: readonly StoreBreakRule[], payType: BreakPayType, date: string): StoreBreakRule | null {
  return rules
    .filter(rule => rule.pay_type === payType && rule.effective_from <= date)
    .reduce<StoreBreakRule | null>((latest, rule) => (!latest || rule.effective_from > latest.effective_from ? rule : latest), null);
}

export interface BreakOnInput {
  raw: number;
  gap?: number;
  rules: readonly StoreBreakRule[];
  payType: BreakPayType;
  date: string;
  /** '휴게 못 줬어요'를 누른 날 */
  waived?: boolean;
}

/** 못 준 날, 설정을 켜기 전 날짜, 꺼 둔 고용 형태는 빼지 않는다. */
export function breakMinutesOn({ raw, gap = 0, rules, payType, date, waived = false }: BreakOnInput): number {
  const rule = ruleOn(rules, payType, date);
  if (waived || !rule || !rule.enabled) {
    assertMinutes(raw, gap);
    return 0;
  }
  return breakMinutes({ raw, gap, min4: rule.min4_minutes, min8: rule.min8_minutes });
}

const NO_BREAK_LABEL = '휴게를 빼지 않아요';

/** 매장 설정에 보일 규칙 문구: '4시간 이상 30분 · 8시간 이상 1시간'. 없거나 꺼졌으면 빼지 않는다고 쓴다. */
export function breakRuleLabel(rule: Pick<StoreBreakRule, 'enabled' | 'min4_minutes' | 'min8_minutes'> | null): string {
  if (!rule || !rule.enabled) return NO_BREAK_LABEL;
  const parts = [
    rule.min4_minutes > 0 ? `4시간 이상 ${durationLabel(rule.min4_minutes)}` : null,
    rule.min8_minutes > 0 ? `8시간 이상 ${durationLabel(rule.min8_minutes)}` : null,
  ].filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join(' · ') : NO_BREAK_LABEL;
}

/** 일별 근무 줄에 붙일 문구. 뺀 것도 못 준 것도 없으면 null(아무것도 안 보인다). */
export function breakDeductionLabel(minutes: number, waived: boolean): string | null {
  if (waived) return '휴게 못 줬어요';
  return minutes > 0 ? `휴게 ${durationLabel(minutes)} 뺐어요` : null;
}
