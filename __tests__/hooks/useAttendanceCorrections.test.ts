import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useAttendanceCorrections } from '../../lib/hooks/useAttendanceCorrections';
let mockMode = 'self';
const mockRead = jest.fn(), mockCancel = jest.fn(), mockSubmit = jest.fn();
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'person' }, store: { id: 'store' }, devPreviewMode: mockMode, permissionRevision: '1' }) }));
jest.mock('../../lib/services/attendance', () => ({ getAttendanceCorrections: (...args: unknown[]) => mockRead(...args), cancelAttendanceCorrection: (...args: unknown[]) => mockCancel(...args), requestAttendanceCorrection: (...args: unknown[]) => mockSubmit(...args) }));
beforeEach(() => { mockMode = 'self'; mockRead.mockReset().mockResolvedValue({ status: 'success', data: { rows: [{ id: 'pending', status: 'pending' }] } }); mockCancel.mockReset(); mockSubmit.mockReset(); });
it('취소 결과가 불분명하면 같은 요청을 다시 취소하지 않는다', async () => {
  mockCancel.mockResolvedValue({ status: 'unknown' });
  const { result } = renderHook(() => useAttendanceCorrections('employee'));
  await waitFor(() => expect(result.current.loading).toBe(false));
  await act(async () => { await result.current.cancel('pending'); });
  expect(result.current.outcome).toBe('unknown');
  await act(async () => { await result.current.cancel('pending'); });
  expect(mockCancel).toHaveBeenCalledTimes(1);
});
it('미리보기로 바뀐 뒤 이전 확인창 콜백은 취소하지 않는다', async () => {
  const { result, rerender } = renderHook(() => useAttendanceCorrections('employee'));
  await waitFor(() => expect(result.current.loading).toBe(false));
  const oldCancel = result.current.cancel; mockMode = 'regular'; rerender({});
  await act(async () => { await oldCancel('pending'); });
  expect(mockCancel).not.toHaveBeenCalled();
});
it('새 고치기를 열면 지난 보내기 결과를 지운다', async () => {
  mockSubmit.mockResolvedValue({ status: 'success', data: { id: 'new' } });
  const { result } = renderHook(() => useAttendanceCorrections('employee'));
  await waitFor(() => expect(result.current.loading).toBe(false));
  await act(async () => { await result.current.submit({ p_action: 'add', p_target_punch_id: null, p_kind: 'clock_in', p_time: '2026-11-18T00:00:00Z', p_reason: '추가' } as any); });
  expect(result.current.outcome).toBe('saved');
  act(() => result.current.resetOutcome());
  expect(result.current.outcome).toBe('');
});

const addArgs = { p_action: 'add', p_target_punch_id: null, p_kind: 'clock_out', p_time: '2026-11-18T09:00:00.000Z', p_reason: '추가' } as any;
it('보내기 결과를 모르면 새 고치기를 열어도 잠금이 풀리지 않아 두 번 보내지 않는다', async () => {
  mockSubmit.mockResolvedValue({ status: 'unknown' });
  const { result } = renderHook(() => useAttendanceCorrections('employee'));
  await waitFor(() => expect(result.current.loading).toBe(false));
  await act(async () => { await result.current.submit(addArgs); });
  expect(result.current.outcome).toBe('unknown');
  act(() => result.current.resetOutcome());
  expect(result.current.outcome).toBe('unknown');
  await act(async () => { await result.current.submit(addArgs); });
  expect(mockSubmit).toHaveBeenCalledTimes(1);
});
it('결과를 몰랐던 요청이 다시 받은 목록에 확인 대기로 있으면 보낸 것으로 본다', async () => {
  mockSubmit.mockResolvedValue({ status: 'unknown' });
  const { result } = renderHook(() => useAttendanceCorrections('employee'));
  await waitFor(() => expect(result.current.loading).toBe(false));
  mockRead.mockResolvedValue({ status: 'success', data: { rows: [
    { id: 'landed', status: 'pending', action: 'add', target_punch_id: null, kind: 'clock_out', requested_time: '2026-11-18T18:00:00+09:00' },
  ] } });
  await act(async () => { await result.current.submit(addArgs); });
  expect(result.current.outcome).toBe('saved');
});
