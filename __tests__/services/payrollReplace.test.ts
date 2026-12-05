/** 정규직 '명세 다시 만들기'(replaceRegularPayroll): 이미 있는 명세를 revision 조건으로 바꾼다. supabase·캐시 무효화는 mock이다. */
import { supabase } from '../../lib/supabase';
import { PayrollRevisionConflictError, REGULAR_PAYROLL_SAVE_MESSAGES, replaceRegularPayroll } from '../../lib/services/payroll';

jest.mock('../../lib/supabase', () => ({ supabase: { from: jest.fn() } }));
const mockInvalidate = jest.fn();
jest.mock('../../lib/services/cacheInvalidation', () => ({ invalidateCachedStore: (...args: unknown[]) => mockInvalidate(...args) }));

const calculated = {
  calculation_version: 'v', gross: 3_000_000, taxable_base: 2_800_000, national_pension: 1, health_insurance: 2, long_term_care: 3,
  employment_insurance: 4, income_tax: 5, local_income_tax: 6, withholding_tax: 0, net_pay: 2_999_979,
  regular_wage_snapshot: { version: 2 },
} as never;

function query(data: unknown, error: unknown = null) {
  const q = { update: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(), select: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data, error }) };
  (supabase.from as jest.Mock).mockReturnValue(q);
  return q;
}

beforeEach(() => { jest.clearAllMocks(); mockInvalidate.mockResolvedValue(undefined); });

it('계산 결과 전체와 스냅샷을 바꾸고 정산을 풀며, 읽은 revision일 때만 바꾼다', async () => {
  const q = query({ id: 'pay', revision: 5 });
  const saved = await replaceRegularPayroll({ id: 'pay', revision: 4 }, calculated);
  expect(supabase.from).toHaveBeenCalledWith('payroll');
  expect(q.update).toHaveBeenCalledWith({ ...(calculated as object), is_settled: false, settled_at: null });
  expect(q.eq).toHaveBeenCalledWith('id', 'pay');
  expect(q.eq).toHaveBeenCalledWith('revision', 4);
  expect(saved).toEqual({ id: 'pay', revision: 5 });
  expect(mockInvalidate).toHaveBeenCalled();
});

it('revision이 없으면 0으로 본다', async () => {
  const q = query({ id: 'pay' });
  await replaceRegularPayroll({ id: 'pay', revision: undefined } as never, calculated);
  expect(q.eq).toHaveBeenCalledWith('revision', 0);
});

it('그사이 바뀌어 줄이 없으면 revision 충돌', async () => {
  query(null);
  await expect(replaceRegularPayroll({ id: 'pay', revision: 4 }, calculated)).rejects.toBeInstanceOf(PayrollRevisionConflictError);
  expect(mockInvalidate).not.toHaveBeenCalled();
});

it.each([
  ['REGULAR_SNAPSHOT_DEDUCTION_MISMATCH', '쉰 날 답이 바뀌었어요'],
  ['REGULAR_SNAPSHOT_EMPLOYMENT_END_MISMATCH', '마지막 근무일이 바뀌었어요'],
  ['PAYROLL_OWNER_REQUIRED', '점장 본인 급여는 사장님이 바꿔요'],
])('서버 고정 코드 %s를 안내 문구로 바꾼다', async (code, text) => {
  query(null, { code: 'P0001', message: code });
  await expect(replaceRegularPayroll({ id: 'pay', revision: 4 }, calculated)).rejects.toThrow(text);
  expect(REGULAR_PAYROLL_SAVE_MESSAGES[code]).toContain(text);
});

it('모르는 서버 오류는 원문 대신 그대로 오류로 던진다(화면은 getErrorMessage로 기본 안내)', async () => {
  query(null, { code: 'XX000', message: 'boom' });
  await expect(replaceRegularPayroll({ id: 'pay', revision: 4 }, calculated)).rejects.toThrow('boom');
});
