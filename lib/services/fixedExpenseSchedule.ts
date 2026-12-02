/**
 * 이번 달 반복 고정비 발생분(읽기만). 사장·점장은 기존 관리자 함수, 정규직은 읽기 전용 함수
 * get_fixed_expense_schedule(20261202120000, 손익 공유 허용 매장의 재직 정규직까지)를 쓴다.
 * 두 함수의 발생분 계산은 같다(scripts/validate-fixed-expense-schedule-sql.mjs).
 */
import { supabase } from '../supabase';
import { validateExpenseMonth } from '../utils/recurringExpense';
import type { RecurringFixedExpenseMonth } from '../types/recurringExpenses';
import { getRecurringFixedExpenses } from './recurringFixedExpenses';

export type FixedExpenseSchedule = Pick<RecurringFixedExpenseMonth, 'occurrences' | 'adoptedSourceIds'>;

function parseSchedule(data: unknown): FixedExpenseSchedule {
  if (!data || typeof data !== 'object') throw new Error('EMPTY_FIXED_EXPENSE_SCHEDULE');
  const value = data as Partial<FixedExpenseSchedule>;
  if (!Array.isArray(value.occurrences) || !Array.isArray(value.adoptedSourceIds)) throw new Error('INVALID_FIXED_EXPENSE_SCHEDULE');
  return {
    occurrences: value.occurrences.map(item => ({ ...item, amount: Number(item.amount) })),
    adoptedSourceIds: value.adoptedSourceIds.map(String),
  };
}

export async function getFixedExpenseSchedule(storeId: string, yearMonth: string, isAdmin: boolean): Promise<FixedExpenseSchedule> {
  validateExpenseMonth(yearMonth);
  if (isAdmin) {
    const month = await getRecurringFixedExpenses(storeId, yearMonth);
    return parseSchedule({ occurrences: month.occurrences, adoptedSourceIds: month.adoptedSourceIds });
  }
  const { data, error } = await supabase.rpc('get_fixed_expense_schedule', { p_store_id: storeId, p_year_month: yearMonth });
  if (error) throw error;
  return parseSchedule(data);
}
