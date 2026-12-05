/** 정규직 명세 만들기(calculate): 쉰 날 공제 날짜 연결과 퇴사 뒤 달 막기. 서비스는 mock이다. */
import { act, renderHook } from '@testing-library/react-native';
import { notifyManager } from '@tanstack/react-query';
import { usePayroll } from '../../lib/hooks/usePayroll';
import { queryClient as mockSharedQueryClient } from '../../lib/query/client';
import type { Employee } from '../../types';

notifyManager.setScheduler(callback => callback());
const mockCalculate = jest.fn(), mockUpsert = jest.fn(), mockHistory = jest.fn(), mockDeducted = jest.fn(), mockReplace = jest.fn(), mockGetMine = jest.fn();
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ store: { id: 's' }, canManageStore: true, permissionRevision: '1', access: { is_owner: true }, user: { id: 'u' } }) }));
jest.mock('../../lib/services/payroll', () => ({
  getPayrollByMonth: jest.fn().mockResolvedValue([]), deletePayroll: jest.fn(), updatePayrollDeductions: jest.fn(), saveWorkedMinutes: jest.fn(),
  calculatePayroll: (...args: unknown[]) => mockCalculate(...args), upsertPayroll: (...args: unknown[]) => mockUpsert(...args),
  replaceRegularPayroll: (...args: unknown[]) => mockReplace(...args), getMyPayroll: (...args: unknown[]) => mockGetMine(...args),
  REGULAR_PAYROLL_SAVE_MESSAGES: { REGULAR_SNAPSHOT_DEDUCTION_MISMATCH: '쉰 날 답이 바뀌었어요. 명세를 다시 만들어 주세요.', REGULAR_SNAPSHOT_EMPLOYMENT_END_MISMATCH: '마지막 근무일이 바뀌었어요. 명세를 다시 만들어 주세요.' },
  probationDayFactor: () => 1,
}));
jest.mock('../../lib/services/wageHistory', () => ({ getWageHistory: (...args: unknown[]) => mockHistory(...args) }));
jest.mock('../../lib/services/payrollClose', () => ({ getDeductedDates: (...args: unknown[]) => mockDeducted(...args) }));

const employee = { id: 'e', store_id: 's', employment_type: 'regular', joined_at: '2026-01-01', created_at: '2026-01-01T00:00:00Z',
  base_salary: 3_100_000, non_taxable: 0, hourly_wage: null } as unknown as Employee;

beforeEach(() => {
  mockSharedQueryClient.clear(); jest.clearAllMocks();
  mockHistory.mockResolvedValue([]); mockDeducted.mockResolvedValue([]);
  mockCalculate.mockImplementation(async (_e: unknown, _w: unknown, _m: unknown, gross: number) => ({ gross }));
  mockUpsert.mockImplementation(async (_s: string, employeeId: string, ym: string, value: object) => ({ id: 'p', employee_id: employeeId, year_month: ym, ...value }));
});

it('공제 날짜가 없으면 예전처럼 1판 스냅샷과 월급 그대로', async () => {
  const { result } = renderHook(() => usePayroll('2027-01'));
  await act(async () => { await result.current.calculate(employee); });
  expect(mockDeducted).toHaveBeenCalledWith('e', '2027-01');
  expect(mockCalculate.mock.calls[0][3]).toBe(3_100_000);
  expect(mockUpsert.mock.calls[0][3].regular_wage_snapshot.version).toBe(1);
});

it('하루치 공제로 답한 날은 스냅샷에서 빼고 세전을 줄인다', async () => {
  mockDeducted.mockResolvedValue(['2027-01-05']);
  const { result } = renderHook(() => usePayroll('2027-01'));
  await act(async () => { await result.current.calculate(employee); });
  expect(mockCalculate.mock.calls[0][3]).toBe(3_000_000);
  expect(mockUpsert.mock.calls[0][3].regular_wage_snapshot.version).toBe(2);
});

it('퇴사한 다음 달은 명세를 만들지 않고 안내한다', async () => {
  const { result } = renderHook(() => usePayroll('2027-02'));
  await act(async () => {
    await expect(result.current.calculate({ ...employee, resigned_on: '2027-01-15' } as Employee)).rejects.toThrow('퇴사한 뒤의 달');
  });
  expect(mockUpsert).not.toHaveBeenCalled();
});

it('저장 중 쉰 날 답이 바뀌어 서버가 공제 날짜가 다르다고 거절하면 다시 만들라고 안내한다', async () => {
  mockUpsert.mockRejectedValueOnce(new Error('REGULAR_SNAPSHOT_DEDUCTION_MISMATCH'));
  const { result } = renderHook(() => usePayroll('2027-01'));
  await act(async () => {
    await expect(result.current.calculate(employee)).rejects.toThrow('쉰 날 답이 바뀌었어요');
  });
});

it('정규직 명세에 마지막 근무일 뒤 날짜가 있다고 서버가 거절하면 다시 만들라고 안내한다', async () => {
  mockUpsert.mockRejectedValueOnce(new Error('REGULAR_SNAPSHOT_EMPLOYMENT_END_MISMATCH'));
  const { result } = renderHook(() => usePayroll('2027-01'));
  await act(async () => {
    await expect(result.current.calculate(employee)).rejects.toThrow('마지막 근무일이 바뀌었어요');
  });
});

describe('명세 다시 만들기(recalculate)', () => {
  const previous = { id: 'pay', store_id: 's', employee_id: 'e', year_month: '2027-01', revision: 7, gross: 3_100_000 } as never;

  it('이미 있는 명세는 새로 넣지 않고 그 명세를 바꾼다(공제 날짜 반영)', async () => {
    mockDeducted.mockResolvedValue(['2027-01-05']);
    mockReplace.mockImplementation(async (prev: { id: string }, value: object) => ({ ...prev, employee_id: 'e', year_month: '2027-01', ...value }));
    const { result } = renderHook(() => usePayroll('2027-01'));
    await act(async () => { await result.current.recalculate(employee, previous); });
    expect(mockUpsert).not.toHaveBeenCalled();
    expect(mockReplace).toHaveBeenCalledTimes(1);
    expect(mockReplace.mock.calls[0][0]).toBe(previous);
    expect(mockReplace.mock.calls[0][1].regular_wage_snapshot.version).toBe(2);
    expect(mockCalculate.mock.calls[0][3]).toBe(3_000_000);
  });

  it('다른 직원·달의 명세면 저장하지 않는다', async () => {
    const { result } = renderHook(() => usePayroll('2027-01'));
    await act(async () => {
      await expect(result.current.recalculate(employee, { ...(previous as object), year_month: '2026-12' } as never)).rejects.toThrow();
    });
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('파트타이머·일별 근무 명세는 다시 계산하지 않고 근무시간에서 다시 넣으라고 안내한다', async () => {
    const { result } = renderHook(() => usePayroll('2027-01'));
    await act(async () => {
      await expect(result.current.recalculate({ ...employee, employment_type: 'part_time' } as Employee, previous))
        .rejects.toThrow('파트타이머 급여는 근무시간에서 다시 넣어 주세요.');
      await expect(result.current.recalculate(employee, { ...(previous as object), daily_work_snapshot: [] } as never))
        .rejects.toThrow('파트타이머 급여는 근무시간에서 다시 넣어 주세요.');
    });
    expect(mockReplace).not.toHaveBeenCalled();
  });
});

describe('최신 명세로 다시 만들기(recalculateLatest)', () => {
  const latest = { id: 'pay', store_id: 's', employee_id: 'e', year_month: '2027-01', revision: 9, gross: 3_100_000, is_settled: false };
  beforeEach(() => {
    mockReplace.mockImplementation(async (prev: { id: string }, value: object) => ({ ...prev, ...value }));
  });

  it('정산된 명세에서 답을 바꿔 서버가 revision을 올렸어도 다시 읽은 최신 revision으로 다시 계산한다', async () => {
    mockGetMine.mockResolvedValue(latest);
    const { result } = renderHook(() => usePayroll('2027-01'));
    await act(async () => { await result.current.recalculateLatest(employee); });
    expect(mockGetMine).toHaveBeenCalledWith('e', '2027-01');
    expect(mockReplace.mock.calls[0][0]).toEqual(expect.objectContaining({ id: 'pay', revision: 9 }));
  });

  it('명세가 없으면 null이고 아무것도 바꾸지 않는다', async () => {
    mockGetMine.mockResolvedValue(null);
    const { result } = renderHook(() => usePayroll('2027-01'));
    let saved: unknown = 'x';
    await act(async () => { saved = await result.current.recalculateLatest(employee); });
    expect(saved).toBeNull();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('다시 만들 명세를 정했으면 그 명세가 아니거나 이미 정산됐을 때 null', async () => {
    const { result } = renderHook(() => usePayroll('2027-01'));
    for (const value of [{ ...latest, id: 'other' }, { ...latest, is_settled: true }]) {
      mockGetMine.mockResolvedValueOnce(value);
      let saved: unknown = 'x';
      await act(async () => { saved = await result.current.recalculateLatest(employee, 'pay'); });
      expect(saved).toBeNull();
    }
    expect(mockReplace).not.toHaveBeenCalled();
  });
});
