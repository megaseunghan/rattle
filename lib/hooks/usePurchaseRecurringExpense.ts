import { useCallback } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useStorePermissions } from './useStorePermissions';
import { saveRecurringFixedExpense } from '../services/recurringFixedExpenses';
import { UserFacingError } from '../utils/error';
import { isRepeatDay, purchaseRecurringStartMonth } from '../utils/purchaseRecurring';

export interface AddPurchaseRecurringInput {
  /** 화면에서 한 번 만들어 다시 넣기에도 같은 값을 쓴다(서버가 같은 규칙·같은 내용이면 하나로 본다). */
  ruleId: string;
  purchaseDate: string;
  supplier: string;
  amount: number;
  day: number;
  now?: Date;
}

/**
 * 매입 등록에서 '고정 지출에 추가'(사장·점장·정규직, 손익 공유 매장 — 권한 표 ③ 2026-12-03). 기존 반복 고정비 규칙(save_recurring_fixed_expense)을 그대로 쓴다.
 * 화면 판단은 canAdd, 서버는 can_write_fixed_expenses로 다시 막는다. 미리보기(직원 화면 보기)에서는 쓰지 않는다.
 */
export function usePurchaseRecurringExpense() {
  const { store } = useAuth();
  const { canWriteLedger } = useStorePermissions();
  const canAdd = !!store && canWriteLedger;
  const storeId = store?.id;
  const add = useCallback(async (input: AddPurchaseRecurringInput): Promise<string> => {
    if (!canAdd || !storeId) throw new UserFacingError('고정 지출에 추가는 사장·점장·직원만 할 수 있어요.');
    if (!isRepeatDay(input.day)) throw new UserFacingError('매달 나가는 날을 다시 골라 주세요.');
    return saveRecurringFixedExpense({
      rule_id: input.ruleId, store_id: storeId, effective_month: purchaseRecurringStartMonth(input.purchaseDate, input.now),
      name: input.supplier.trim(), amount: input.amount, payment_day: input.day,
      active: true, end_month: null, source_expense_id: null, expected_revision: null,
    });
  }, [canAdd, storeId]);
  return { canAdd, add };
}
