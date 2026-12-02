jest.mock('../../lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));
jest.mock('../../lib/services/recurringFixedExpenses', () => ({ getRecurringFixedExpenses: jest.fn() }));
import { supabase } from '../../lib/supabase';
import { getRecurringFixedExpenses } from '../../lib/services/recurringFixedExpenses';
import { getFixedExpenseSchedule } from '../../lib/services/fixedExpenseSchedule';

// 고정비 발생분 읽기: 사장·점장은 기존 관리자 함수, 정규직은 읽기 전용 함수(규칙 원문 없이 발생분만).
const rpc = supabase.rpc as jest.Mock;
const adminRead = getRecurringFixedExpenses as jest.Mock;
const occurrence = { id: 'recurring:r:2026-11', rule_id: 'r', year_month: '2026-11', name: '월세', amount: '2800000', payment_day: 25, occurred_on: '2026-11-25', status: 'due' };

beforeEach(() => jest.resetAllMocks());

it('정규직은 get_fixed_expense_schedule로 발생분과 옮겨진 원본만 받고 금액을 숫자로 바꾼다', async () => {
  rpc.mockResolvedValue({ data: { occurrences: [occurrence], adoptedSourceIds: ['src'] }, error: null });
  const result = await getFixedExpenseSchedule('store', '2026-11', false);
  expect(rpc).toHaveBeenCalledWith('get_fixed_expense_schedule', { p_store_id: 'store', p_year_month: '2026-11' });
  expect(adminRead).not.toHaveBeenCalled();
  expect(result).toEqual({ occurrences: [{ ...occurrence, amount: 2_800_000 }], adoptedSourceIds: ['src'] });
});

it('사장·점장은 기존 관리자 조회를 쓰고 규칙 원문은 돌려주지 않는다', async () => {
  adminRead.mockResolvedValue({ rules: [{ id: 'r' }], occurrences: [{ ...occurrence, amount: 2_800_000 }], adoptedSourceIds: [] });
  const result = await getFixedExpenseSchedule('store', '2026-11', true);
  expect(rpc).not.toHaveBeenCalled();
  expect(result).toEqual({ occurrences: [{ ...occurrence, amount: 2_800_000 }], adoptedSourceIds: [] });
  expect(result).not.toHaveProperty('rules');
});

it('서버 거절(SQL 미적용·권한 없음)이나 모양이 다른 응답은 빈 고정비로 바꾸지 않고 실패로 올린다', async () => {
  rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'missing' } });
  await expect(getFixedExpenseSchedule('store', '2026-11', false)).rejects.toMatchObject({ code: 'PGRST202' });
  rpc.mockResolvedValue({ data: { occurrences: null }, error: null });
  await expect(getFixedExpenseSchedule('store', '2026-11', false)).rejects.toThrow('INVALID_FIXED_EXPENSE_SCHEDULE');
});

it('달 형식이 틀리면 서버를 부르지 않는다', async () => {
  await expect(getFixedExpenseSchedule('store', '2026-13', false)).rejects.toThrow();
  expect(rpc).not.toHaveBeenCalled();
});
