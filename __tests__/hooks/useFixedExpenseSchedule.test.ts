import { act, renderHook, waitFor } from '@testing-library/react-native';
import { notifyManager } from '@tanstack/react-query';
import { queryClient as mockSharedQueryClient } from '../../lib/query/client';
import { useFixedExpenseSchedule } from '../../lib/hooks/useFixedExpenseSchedule';
import { getFixedExpenseSchedule } from '../../lib/services/fixedExpenseSchedule';

// 고정비 발생분: 사장·정규직은 받아 오고, 파트타이머는 예전처럼 받지 않는다(서버 함수가 파트타이머를 거절하므로 오류 화면이 되지 않게).
notifyManager.setScheduler(callback => callback());
let mockAuth: Record<string, unknown> = {};
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => mockAuth }));
jest.mock('../../lib/services/fixedExpenseSchedule', () => ({ getFixedExpenseSchedule: jest.fn() }));
const read = getFixedExpenseSchedule as jest.Mock;
const schedule = { occurrences: [{ id: 'recurring:r:2026-11', amount: 10 }], adoptedSourceIds: ['a'] };

beforeEach(() => { mockSharedQueryClient.clear(); jest.clearAllMocks(); read.mockResolvedValue(schedule); });

it('정규직은 관리자 아님으로 읽기 전용 조회를 한다', async () => {
  mockAuth = { store: { id: 's' }, user: { id: 'e' }, storeRole: 'employee', canManageStore: false };
  const { result } = renderHook(() => useFixedExpenseSchedule('2026-11'));
  await waitFor(() => expect(result.current.data).toEqual(schedule));
  expect(read).toHaveBeenCalledWith('s', '2026-11', false);
});

it('사장은 관리자 조회를 한다', async () => {
  mockAuth = { store: { id: 's' }, user: { id: 'o' }, storeRole: 'owner', canManageStore: true };
  const { result } = renderHook(() => useFixedExpenseSchedule('2026-11'));
  await waitFor(() => expect(result.current.data).toEqual(schedule));
  expect(read).toHaveBeenCalledWith('s', '2026-11', true);
});

it('손익을 공유받은 파트타이머도 읽기 전용 조회로 매달 나가는 고정비를 받는다(권한 표 ③ 2026-12-03)', async () => {
  mockAuth = { store: { id: 's' }, user: { id: 'p' }, storeRole: 'part_timer', canManageStore: false };
  const { result } = renderHook(() => useFixedExpenseSchedule('2026-11'));
  await waitFor(() => expect(result.current.data).toEqual(schedule));
  expect(read).toHaveBeenCalledWith('s', '2026-11', false);
  await act(async () => { await result.current.refetch(); });
  expect(read).toHaveBeenCalledTimes(2);
});

it('조회 실패는 빈 고정비로 바꾸지 않고 오류로 돌려준다', async () => {
  mockAuth = { store: { id: 's' }, user: { id: 'e' }, storeRole: 'employee', canManageStore: false };
  read.mockRejectedValue(new Error('FIXED_EXPENSE_READ_FORBIDDEN'));
  const { result } = renderHook(() => useFixedExpenseSchedule('2026-11'));
  await waitFor(() => expect(result.current.error).toBeTruthy(), { timeout: 5000 });
  expect(result.current.data).toBeNull();
});
