import { act, renderHook } from '@testing-library/react-native';
import { useCorrectionReview } from '../../lib/hooks/useStoreWork';

const mockReview = jest.fn();
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ store: { id: 's' }, user: { id: 'u' }, devPreviewMode: 'self', permissionRevision: 0 }) }));
jest.mock('../../lib/services/attendance', () => ({
  reviewAttendanceCorrection: (...args: unknown[]) => mockReview(...args), getAllAttendancePunches: jest.fn(), getAttendanceCorrections: jest.fn(),
}));

test('마감한 달 감액이라 거절되면 confirm_required로 알려 직원 확인 안내를 보이게 한다', async () => {
  mockReview.mockResolvedValue({ status: 'server_rejected', error: { code: 'PAY_REDUCTION_CONFIRM_REQUIRED', category: 'confirm' } });
  const refresh = jest.fn().mockResolvedValue(undefined);
  const { result } = renderHook(() => useCorrectionReview(refresh));
  await act(async () => { await result.current.review('r1', true, ''); });
  expect(result.current.outcome).toBe('confirm_required');
  expect(refresh).toHaveBeenCalled();
});
