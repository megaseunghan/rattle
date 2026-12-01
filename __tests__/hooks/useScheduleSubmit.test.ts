import { act, renderHook } from '@testing-library/react-native';
import { useSchedule } from '../../lib/hooks/useSchedule';

const mockSubmitRequest = jest.fn(), mockPending = jest.fn();
let mockStore: { id: string } | null = { id: 's' };
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../lib/hooks/usePreviewWriteGuard', () => ({ usePreviewWriteGuard: () => ({ assertCanWrite: () => undefined }) }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ store: mockStore }) }));
jest.mock('../../lib/services/schedule', () => ({
  getEmployeeSchedule: async () => [], getMyLastReviewedScheduleRequest: async () => null,
  getMyPendingScheduleRequest: (...a: unknown[]) => mockPending(...a),
  submitScheduleRequest: (...a: unknown[]) => mockSubmitRequest(...a),
}));
const days = [{ day_of_week: 1, is_working: true, start_time: '10:00:00', end_time: '19:00:00' }];
beforeEach(() => { jest.clearAllMocks(); mockStore = { id: 's' }; });

it('응답이 끊겨도 서버에 대기 요청이 생겼으면 보낸 것으로 본다', async () => {
  mockSubmitRequest.mockRejectedValue(new Error('network')); mockPending.mockResolvedValue({ id: 'saved' });
  const { result } = renderHook(() => useSchedule('e'));
  await act(async () => { await result.current.submit(days); });
  expect(result.current.pendingRequest).toEqual({ id: 'saved' });
});
it('대기 요청이 없으면 실패를 그대로 알린다', async () => {
  mockSubmitRequest.mockRejectedValue(new Error('network')); mockPending.mockResolvedValue(null);
  const { result } = renderHook(() => useSchedule('e'));
  await act(async () => { await expect(result.current.submit(days)).rejects.toThrow('network'); });
  expect(result.current.pendingRequest).toBeNull();
});
it('매장 정보가 없으면 조용히 끝내지 않고 실패로 알린다', async () => {
  mockStore = null;
  const { result } = renderHook(() => useSchedule('e'));
  await act(async () => { await expect(result.current.submit(days)).rejects.toThrow(); });
  expect(mockSubmitRequest).not.toHaveBeenCalled();
});
