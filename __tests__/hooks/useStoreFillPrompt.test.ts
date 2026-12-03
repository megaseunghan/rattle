import { act, renderHook, waitFor } from '@testing-library/react-native';
import { notifyManager } from '@tanstack/react-query';
import { queryClient as mockSharedQueryClient } from '../../lib/query/client';
import { resetFillPromptMemory, useStoreFillPrompt } from '../../lib/hooks/useStoreFillPrompt';

notifyManager.setScheduler(callback => callback());

const EMPTY = {
  id: 'store', payroll_close_day: null, payday_month_offset: null, payday_day: null, payday_holiday_rule: null,
  headcount_class: null, business_entity_type: null, vat_type: null, business_number: null,
  social_insurance_enrolled: null, industrial_accident_industry: null,
};
const FULL = {
  ...EMPTY, payroll_close_day: 0, payday_month_offset: 1, payday_day: 10, payday_holiday_rule: 'before',
  headcount_class: 'under_five', business_entity_type: 'individual', vat_type: 'general',
  social_insurance_enrolled: false,
};

let mockAuth: { user: { id: string }; store: { id: string; owner_id: string }; currentRole: 'admin' | 'member'; access?: { is_owner: boolean; employee_id: string | null } };
let mockFill: Record<string, unknown> = EMPTY;
const mockGetItem = jest.fn();
const mockSetItem = jest.fn();
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => mockAuth }));
jest.mock('../../lib/services/stores', () => ({
  getStoreFill: async () => mockFill,
  updateStoreFill: jest.fn(),
}));
const mockGetPayrollByMonth = jest.fn();
jest.mock('../../lib/services/payroll', () => ({ getPayrollByMonth: (...args: unknown[]) => mockGetPayrollByMonth(...args) }));
jest.mock('../../lib/utils/secureStorageAdapter', () => ({
  secureStorageAdapter: { getItem: (...args: unknown[]) => mockGetItem(...args), setItem: (...args: unknown[]) => mockSetItem(...args) },
}));

beforeEach(() => {
  mockSharedQueryClient.clear();
  resetFillPromptMemory();
  jest.useFakeTimers({ advanceTimers: true });
  jest.setSystemTime(new Date('2026-12-07T03:00:00Z')); // KST 2026-12-07 12:00
  mockAuth = { user: { id: 'owner' }, store: { id: 'store', owner_id: 'owner' }, currentRole: 'admin' };
  mockFill = EMPTY;
  mockGetItem.mockReset().mockResolvedValue(null);
  mockSetItem.mockReset().mockResolvedValue(undefined);
  mockGetPayrollByMonth.mockReset().mockResolvedValue([]);
});
afterEach(() => { jest.useRealTimers(); });

test('사장님이 오늘 처음 열면 시트를 띄우고, 보인 뒤 오늘 날짜를 남긴다', async () => {
  const { result } = renderHook(() => useStoreFillPrompt('store', { active: true }));
  await waitFor(() => expect(result.current.shouldShowSheet).toBe(true));
  expect(result.current.canEdit).toBe(true);
  expect(result.current.alert).toEqual({ title: '급여 마감일·지급일을 정해 주세요', body: '정하면 월급날 3일 전과 당일에 알려 드릴게요' });
  act(() => { result.current.onSheetShown(); });
  expect(mockSetItem).toHaveBeenCalledWith('rattle.fillPrompt.store', '2026-12-07');
  act(() => { result.current.onLater(); });
  expect(result.current.shouldShowSheet).toBe(false);
  expect(result.current.alert).not.toBeNull();
});

test('오늘 이미 띄웠으면 다시 띄우지 않는다', async () => {
  mockGetItem.mockResolvedValue('2026-12-07');
  const { result } = renderHook(() => useStoreFillPrompt('store', { active: true }));
  await waitFor(() => expect(result.current.values).not.toBeNull());
  await act(async () => { await Promise.resolve(); });
  expect(mockGetItem).toHaveBeenCalledWith('rattle.fillPrompt.store');
  expect(result.current.shouldShowSheet).toBe(false);
});

test('어제 띄웠으면 오늘 다시 띄운다', async () => {
  mockGetItem.mockResolvedValue('2026-12-06');
  const { result } = renderHook(() => useStoreFillPrompt('store', { active: true }));
  await waitFor(() => expect(result.current.shouldShowSheet).toBe(true));
});

test('기록을 못 읽으면 띄우되 같은 실행에서는 다시 띄우지 않는다', async () => {
  mockGetItem.mockRejectedValue(new Error('keychain'));
  const first = renderHook(() => useStoreFillPrompt('store', { active: true }));
  await waitFor(() => expect(first.result.current.shouldShowSheet).toBe(true));
  first.unmount();
  const second = renderHook(() => useStoreFillPrompt('store', { active: true }));
  await waitFor(() => expect(second.result.current.values).not.toBeNull());
  await act(async () => { await Promise.resolve(); });
  expect(second.result.current.shouldShowSheet).toBe(false);
});

test('점장은 채울 수 없으므로 시트도 마저 채우기 알림 카드도 받지 않는다(권한 표 2026-12-03)', async () => {
  mockAuth = { ...mockAuth, user: { id: 'manager' } };
  mockFill = { ...EMPTY, headcount_class: 'unknown' };
  const { result } = renderHook(() => useStoreFillPrompt('store', { active: true }));
  await waitFor(() => expect(result.current.values).not.toBeNull());
  expect(result.current.canEdit).toBe(false);
  expect(result.current.filledCount).toBe(1);
  expect(result.current.shouldShowSheet).toBe(false);
  expect(result.current.alert).toBeNull();
  expect(mockGetItem).not.toHaveBeenCalled();
});

test('점장도 급여 날짜를 정한 매장이면 월급날 알림은 받는다', async () => {
  mockAuth = { ...mockAuth, user: { id: 'manager' } };
  mockFill = FULL;
  const { result } = renderHook(() => useStoreFillPrompt('store', { active: true }));
  await waitFor(() => expect(result.current.values).not.toBeNull());
  expect(result.current.alert).toBeNull();
  expect(result.current.paydayAlert).toEqual({ kind: 'd3', title: '3일 뒤 월급날이에요', body: '12월 10일(목) · 11월 근무분' });
});

test('직원·미리보기는 아무것도 읽지 않는다', async () => {
  mockAuth = { ...mockAuth, currentRole: 'member' };
  const { result } = renderHook(() => useStoreFillPrompt('store', { active: true }));
  await act(async () => { await Promise.resolve(); });
  expect(result.current).toMatchObject({ values: null, alert: null, paydayAlert: null, shouldShowSheet: false, loading: false });
});

test('화면이 비활성이면 시트를 띄우지 않는다', async () => {
  const { result } = renderHook(() => useStoreFillPrompt('store', { active: false }));
  await act(async () => { await Promise.resolve(); });
  expect(result.current.shouldShowSheet).toBe(false);
});

test('다 채우면 시트·알림이 없고, 지급일 3일 전엔 월급날 알림이 생긴다', async () => {
  mockFill = FULL;
  const { result } = renderHook(() => useStoreFillPrompt('store', { active: true }));
  await waitFor(() => expect(result.current.isComplete).toBe(true));
  expect(result.current.filledCount).toBe(4);
  expect(result.current.alert).toBeNull();
  expect(result.current.shouldShowSheet).toBe(false);
  expect(result.current.paydayAlert).toEqual({ kind: 'd3', title: '3일 뒤 월급날이에요', body: '12월 10일(목) · 11월 근무분' });
});

test('급여 날짜를 안 정했으면 월급날 알림이 없다', async () => {
  const { result } = renderHook(() => useStoreFillPrompt('store', { active: true }));
  await waitFor(() => expect(result.current.values).not.toBeNull());
  expect(result.current.paydayAlert).toBeNull();
});

describe('급여 마감일 홈 알림(S22)', () => {
  const CLOSE_DAY = new Date('2026-11-30T03:00:00Z'); // KST 2026-11-30, 말일 마감
  test('마감일 당일에 정산 전 명세가 있으면 그 달 알림을 보이고 급여 마감 캐시 키로 읽는다', async () => {
    jest.setSystemTime(CLOSE_DAY);
    mockFill = FULL;
    mockGetPayrollByMonth.mockResolvedValue([{ id: 'p', is_settled: false }]);
    const { result } = renderHook(() => useStoreFillPrompt('store', { active: true }));
    await waitFor(() => expect(result.current.closeDayAlert).toEqual({ yearMonth: '2026-11', title: '11월 급여를 마감할 날이에요', body: '명세를 살펴보고 정산을 마쳐 주세요 · 지급일 12월 10일(목)' }));
    expect(mockGetPayrollByMonth).toHaveBeenCalledWith('store', '2026-11');
    const keys = mockSharedQueryClient.getQueryCache().getAll().map(q => q.queryKey);
    expect(keys).toContainEqual(expect.arrayContaining(['rattle', 'store', 'payroll', '2026-11']));
  });

  test('모두 정산한 달은 알림을 숨긴다', async () => {
    jest.setSystemTime(CLOSE_DAY);
    mockFill = FULL;
    mockGetPayrollByMonth.mockResolvedValue([{ id: 'p', is_settled: true }]);
    const { result } = renderHook(() => useStoreFillPrompt('store', { active: true }));
    await waitFor(() => expect(mockGetPayrollByMonth).toHaveBeenCalled());
    await waitFor(() => expect(result.current.closeDayAlert).toBeNull());
  });

  test('점장은 본인 명세를 빼고 판정해, 나머지를 모두 정산했으면 알림을 숨긴다', async () => {
    jest.setSystemTime(CLOSE_DAY);
    mockFill = FULL;
    mockAuth = { user: { id: 'mgr-user' }, store: { id: 'store', owner_id: 'owner' }, currentRole: 'admin', access: { is_owner: false, employee_id: 'mgr' } };
    mockGetPayrollByMonth.mockResolvedValue([{ id: 'p1', employee_id: 'a', is_settled: true }, { id: 'p2', employee_id: 'mgr', is_settled: false }]);
    const { result } = renderHook(() => useStoreFillPrompt('store', { active: true }));
    await waitFor(() => expect(mockGetPayrollByMonth).toHaveBeenCalled());
    await waitFor(() => expect(result.current.closeDayAlert).toBeNull());
  });

  test('사장은 점장 명세가 정산 전이면 알림을 남긴다(매장 전체 기준)', async () => {
    jest.setSystemTime(CLOSE_DAY);
    mockFill = FULL;
    mockAuth = { ...mockAuth, access: { is_owner: true, employee_id: null } };
    mockGetPayrollByMonth.mockResolvedValue([{ id: 'p1', employee_id: 'a', is_settled: true }, { id: 'p2', employee_id: 'mgr', is_settled: false }]);
    const { result } = renderHook(() => useStoreFillPrompt('store', { active: true }));
    await waitFor(() => expect(result.current.closeDayAlert?.yearMonth).toBe('2026-11'));
  });

  test('명세를 못 읽어도 알림은 남긴다(정산 여부를 모르면 숨기지 않는다)', async () => {
    jest.setSystemTime(CLOSE_DAY);
    mockFill = FULL;
    mockGetPayrollByMonth.mockRejectedValue(new Error('network'));
    const { result } = renderHook(() => useStoreFillPrompt('store', { active: true }));
    await waitFor(() => expect(result.current.closeDayAlert?.yearMonth).toBe('2026-11'));
  });

  test('말일이 아닌 날 마감하는 매장은 마감일이어도 알림이 없다(기간 전환 전까지)', async () => {
    jest.setSystemTime(new Date('2026-11-25T03:00:00Z'));
    mockFill = { ...FULL, payroll_close_day: 25, payday_day: 10 };
    const { result } = renderHook(() => useStoreFillPrompt('store', { active: true }));
    await waitFor(() => expect(result.current.values).not.toBeNull());
    expect(result.current.closeDayAlert).toBeNull();
    expect(mockGetPayrollByMonth).not.toHaveBeenCalled();
  });

  test('마감일이 아니면 명세를 읽지 않고 알림도 없다', async () => {
    mockFill = FULL;
    const { result } = renderHook(() => useStoreFillPrompt('store', { active: true }));
    await waitFor(() => expect(result.current.values).not.toBeNull());
    expect(result.current.closeDayAlert).toBeNull();
    expect(mockGetPayrollByMonth).not.toHaveBeenCalled();
  });

  test('관리자가 아니면 마감일이어도 읽지 않는다', async () => {
    jest.setSystemTime(CLOSE_DAY);
    mockFill = FULL;
    mockAuth = { ...mockAuth, currentRole: 'member' };
    const { result } = renderHook(() => useStoreFillPrompt('store', { active: true }));
    await act(async () => { await Promise.resolve(); });
    expect(result.current.closeDayAlert).toBeNull();
    expect(mockGetPayrollByMonth).not.toHaveBeenCalled();
  });
});
