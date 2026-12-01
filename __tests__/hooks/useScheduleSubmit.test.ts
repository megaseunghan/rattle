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
  mockSubmitRequest.mockRejectedValue(new Error('network')); mockPending.mockResolvedValue({ id: 'saved', days: [{ ...days[0], start_time: '10:00:00+00' }] });
  const { result } = renderHook(() => useSchedule('e'));
  await act(async () => { await result.current.submit(days); });
  expect(result.current.pendingRequest?.id).toBe('saved');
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
it('서버의 대기 요청이 보낸 내용과 다르면 성공으로 보지 않고 대기 중이라고 알린다', async () => {
  mockSubmitRequest.mockRejectedValue(new Error('network'));
  mockPending.mockResolvedValue({ id: 'other', days: [{ day_of_week: 2, is_working: false, start_time: null, end_time: null }] });
  const { result } = renderHook(() => useSchedule('e'));
  await act(async () => { await expect(result.current.submit(days)).rejects.toThrow('이미 승인 대기 중인 요청이 있어요'); });
  expect(result.current.pendingRequest?.id).toBe('other');
});
it('복구 조회도 실패하면 원래 오류를 알린다', async () => {
  mockSubmitRequest.mockRejectedValue(new Error('network')); mockPending.mockRejectedValue(new Error('again'));
  const { result } = renderHook(() => useSchedule('e'));
  await act(async () => { await expect(result.current.submit(days)).rejects.toThrow('network'); });
});
it('요청 전에 시작한 조회 응답이 늦게 와도 방금 보낸 요청의 대기 상태를 지우지 않는다', async () => {
  let resolvePending: (v: unknown) => void = () => {};
  mockPending.mockImplementationOnce(() => new Promise(r => { resolvePending = r; }));
  mockSubmitRequest.mockResolvedValue({ id: 'new', days });
  const { result } = renderHook(() => useSchedule('e'));
  let slow: Promise<void> = Promise.resolve();
  act(() => { slow = result.current.refetch(); });
  await act(async () => { await result.current.submit(days); });
  await act(async () => { resolvePending(null); await slow; });
  expect(result.current.pendingRequest?.id).toBe('new');
});
