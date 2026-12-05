import {
  BREAK_RULE_ERROR_MESSAGES, breakRuleFor, getStoreBreakRules, setDailyBreakWaived, setStoreBreakRule,
} from '../../lib/services/breakRules';
import { NOT_READY_MESSAGE } from '../../lib/services/absenceRpc';

const mockRpc = jest.fn();
jest.mock('../../lib/supabase', () => ({ supabase: { rpc: (...args: unknown[]) => mockRpc(...args) } }));

beforeEach(() => { mockRpc.mockReset().mockResolvedValue({ data: null, error: null }); });

const hourly = { pay_type: 'hourly', enabled: true, min4_minutes: 30, min8_minutes: 60, effective_from: '2026-12-06' };

test('휴게 기준 조회: 서버 적용 전이면 규칙 없음, 숫자 칸은 숫자로', async () => {
  mockRpc.mockResolvedValueOnce({ data: [{ ...hourly, min4_minutes: '30' }], error: null });
  expect(await getStoreBreakRules('s')).toEqual([hourly]);
  expect(mockRpc).toHaveBeenCalledWith('get_store_break_rules', { p_store_id: 's' });
  mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'x' } });
  expect(await getStoreBreakRules('s')).toEqual([]);
});

test('형태별 지금 규칙: 꺼 둔 규칙과 없는 규칙은 null', () => {
  expect(breakRuleFor([hourly as never], 'hourly')).toEqual(hourly);
  expect(breakRuleFor([{ ...hourly, enabled: false } as never], 'hourly')).toBeNull();
  expect(breakRuleFor([hourly as never], 'monthly')).toBeNull();
});

test('휴게 기준 저장: 인자 이름을 맞추고 0~180분 정수가 아니면 서버에 보내지 않는다', async () => {
  await setStoreBreakRule('s', { payType: 'hourly', enabled: true, min4: 30, min8: 60 });
  expect(mockRpc).toHaveBeenCalledWith('set_store_break_rule', { p_store_id: 's', p_pay_type: 'hourly', p_enabled: true, p_min4: 30, p_min8: 60 });
  await setStoreBreakRule('s', { payType: 'monthly', enabled: false, min4: null, min8: null });
  expect(mockRpc).toHaveBeenLastCalledWith('set_store_break_rule', { p_store_id: 's', p_pay_type: 'monthly', p_enabled: false, p_min4: null, p_min8: null });
  mockRpc.mockClear();
  await expect(setStoreBreakRule('s', { payType: 'hourly', enabled: true, min4: 181, min8: 60 })).rejects.toThrow(BREAK_RULE_ERROR_MESSAGES.BREAK_RULE_INVALID);
  await expect(setStoreBreakRule('s', { payType: 'hourly', enabled: true, min4: 30, min8: null })).rejects.toThrow(BREAK_RULE_ERROR_MESSAGES.BREAK_RULE_INVALID);
  expect(mockRpc).not.toHaveBeenCalled();
});

test('휴게 기준 저장: 사장이 아니면 사장님에게 요청하라고 안내한다', async () => {
  mockRpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'BREAK_RULE_OWNER_REQUIRED' } });
  await expect(setStoreBreakRule('s', { payType: 'hourly', enabled: true, min4: 30, min8: 60 })).rejects.toThrow('사장님');
});

test("'휴게 못 줬어요': 인자·정산한 달 감액 막기·서버 적용 전", async () => {
  await setDailyBreakWaived('e', '2027-01-04', true);
  expect(mockRpc).toHaveBeenCalledWith('set_daily_break_waived', { p_employee_id: 'e', p_work_date: '2027-01-04', p_waived: true });
  mockRpc.mockResolvedValueOnce({ data: null, error: { code: '55000', message: 'PAYROLL_SETTLED_REDUCTION' } });
  await expect(setDailyBreakWaived('e', '2027-01-04', false)).rejects.toThrow('정산을 마친 달이라 급여가 줄어드는 변경은 직원 확인이 필요해요.');
  mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'x' } });
  await expect(setDailyBreakWaived('e', '2027-01-04', true)).rejects.toThrow(NOT_READY_MESSAGE);
});

test('모든 문구는 해요체이고 서버 코드를 드러내지 않는다', () => {
  for (const message of Object.values(BREAK_RULE_ERROR_MESSAGES)) {
    expect(message).toMatch(/요\.$/);
    expect(message).not.toMatch(/[A-Z_]{4,}/);
  }
});
