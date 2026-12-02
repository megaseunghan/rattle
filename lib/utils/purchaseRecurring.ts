/** 매입 등록의 '고정 지출에 추가'(S29 확정 2026-11-30): 이 매입을 매달 같은 날 비용 '고정비'로 함께 넣는다. */
import { koreaExpenseMonth, nextExpenseMonth } from './recurringExpense';

/** 말일. 서버(save_recurring_fixed_expense)는 31을 그달 마지막 날로 바꿔 넣는다. */
export const REPEAT_LAST_DAY = 31;
/** 고를 수 있는 날: 1~29일과 말일. 30일은 없는 달이 있어 고르지 않는다. */
export const REPEAT_DAYS: readonly number[] = [...Array.from({ length: 29 }, (_, i) => i + 1), REPEAT_LAST_DAY];

export function isRepeatDay(day: number): boolean {
  return REPEAT_DAYS.includes(day);
}

export function repeatDayLabel(day: number): string {
  return day === REPEAT_LAST_DAY ? '말일' : `${day}일`;
}

/** 산 날을 미리 고른다. 30·31일이면 말일. */
export function defaultRepeatDay(purchaseDate: string): number {
  const day = Number(purchaseDate.slice(8, 10));
  return day >= 30 ? REPEAT_LAST_DAY : Math.max(1, day);
}

/**
 * 이 매입이 그달 몫이므로 다음 달부터 넣는다. 서버는 이번 달(한국 시각)보다 이른 시작을 거절하므로
 * 지난 매입이면 이번 달부터 넣는다(사이 달은 채우지 않는다).
 */
export function purchaseRecurringStartMonth(purchaseDate: string, now = new Date()): string {
  const next = nextExpenseMonth(purchaseDate.slice(0, 7));
  const thisMonth = koreaExpenseMonth(now);
  return next < thisMonth ? thisMonth : next;
}
