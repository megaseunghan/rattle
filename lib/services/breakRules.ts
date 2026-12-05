/**
 * 매장 휴게 기준과 '휴게 못 줬어요'(20261206120000_break_rules.sql, docs/intent/결원-대타-주휴-인건비.md 「휴게」).
 * 기준은 사장만 정하고 적용일은 저장한 날(한국 날짜)이다. 지난 날짜는 다시 계산하지 않는다.
 */
import type { BreakPayType, StoreBreakRule } from '../../types';
import { UserFacingError } from '../utils/error';
import { callReadRpc, callWriteRpc, type ErrorTable } from './absenceRpc';

// set_daily_break_waived가 정산한 적 있는 달에 휴게를 다시 뺄 때 거절한다. 이 길에는 직원 확인을 요청하는 단계가 없다.
const SETTLED_REDUCTION = '정산을 마친 달이라 급여가 줄어드는 쪽으로는 바꿀 수 없어요.';

export const BREAK_RULE_ERROR_MESSAGES: ErrorTable = {
  STORE_ACCESS_DENIED: '이 매장의 휴게 기준을 볼 수 없어요. 매장을 다시 골라 주세요.',
  BREAK_RULE_OWNER_REQUIRED: '휴게 기준은 사장님이 정해요. 사장님에게 요청해 주세요.',
  BREAK_RULE_INVALID: '휴게 시간은 0분에서 180분 사이로 적어 주세요.',
  BREAK_WAIVE_FORBIDDEN: '이 직원의 휴게는 사장님이 바꿔요. 사장님에게 요청해 주세요.',
  BREAK_WAIVE_NOT_FOUND: '그날 출퇴근 기록이 없어요. 기록을 먼저 확인해 주세요.',
  PAYROLL_SETTLED_REDUCTION: SETTLED_REDUCTION,
};

export const BREAK_MINUTES_MAX = 180;

const toRule = (row: Record<string, unknown>): StoreBreakRule => ({
  pay_type: row.pay_type as BreakPayType,
  enabled: row.enabled === true,
  min4_minutes: Number(row.min4_minutes),
  min8_minutes: Number(row.min8_minutes),
  effective_from: String(row.effective_from),
});

/** 지금 적용되는 기준(형태별 한 줄, 꺼 둔 줄 포함). 서버 적용 전이면 규칙 없음. */
export function getStoreBreakRules(storeId: string): Promise<StoreBreakRule[]> {
  return callReadRpc<StoreBreakRule[]>('get_store_break_rules', { p_store_id: storeId }, () => [], BREAK_RULE_ERROR_MESSAGES,
    data => (Array.isArray(data) ? data.map(row => toRule(row as Record<string, unknown>)) : []));
}

/** 형태별로 지금 켜져 있는 기준. 없거나 꺼 두었으면 null('휴게 없음'으로 보여 준다). */
export function breakRuleFor(rules: readonly StoreBreakRule[], payType: BreakPayType): StoreBreakRule | null {
  const rule = rules.find(row => row.pay_type === payType);
  return rule?.enabled ? rule : null;
}

export interface BreakRuleInput {
  payType: BreakPayType;
  enabled: boolean;
  /** 4시간 이상 일한 날 뺄 분(끌 때는 null) */
  min4: number | null;
  /** 8시간 이상 일한 날 뺄 분(끌 때는 null) */
  min8: number | null;
}

const validMinutes = (value: number | null): boolean =>
  value === null || (Number.isInteger(value) && value >= 0 && value <= BREAK_MINUTES_MAX);

/** 휴게 기준 저장(사장만). 켤 때는 두 칸이 모두 0~180분 정수여야 한다. */
export async function setStoreBreakRule(storeId: string, input: BreakRuleInput): Promise<void> {
  const complete = !input.enabled || (input.min4 !== null && input.min8 !== null);
  if (!complete || !validMinutes(input.min4) || !validMinutes(input.min8)) {
    throw new UserFacingError(BREAK_RULE_ERROR_MESSAGES.BREAK_RULE_INVALID);
  }
  await callWriteRpc<null>('set_store_break_rule', {
    p_store_id: storeId, p_pay_type: input.payType, p_enabled: input.enabled, p_min4: input.min4, p_min8: input.min8,
  }, BREAK_RULE_ERROR_MESSAGES);
}

/** '휴게 못 줬어요' 켜기·끄기. 그날 일별 근무만 다시 계산된다. 정산한 달에 다시 빼기(끄기)는 서버가 막는다. */
export async function setDailyBreakWaived(employeeId: string, workDate: string, waived: boolean): Promise<void> {
  await callWriteRpc<null>('set_daily_break_waived', { p_employee_id: employeeId, p_work_date: workDate, p_waived: waived },
    BREAK_RULE_ERROR_MESSAGES);
}
