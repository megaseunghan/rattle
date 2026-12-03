import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useAttendanceScanners } from '../../lib/hooks/useAttendanceScanners';

let mockMode = 'self';
let mockCanManage = true;
let mockStore = 'store';
const mockList = jest.fn(), mockRevoke = jest.fn();
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'owner' }, store: { id: mockStore }, devPreviewMode: mockMode, canManageStore: mockCanManage, permissionRevision: '1' }) }));
jest.mock('../../lib/services/attendance', () => ({
  getAttendanceScanners: (...args: unknown[]) => mockList(...args),
  revokeAttendanceScanner: (...args: unknown[]) => mockRevoke(...args),
}));
const phone = (id: string, revoked: string | null = null) => ({ id, store_id: 'store', label: '매장폰', created_by: 'owner', created_at: '2026-11-20T01:00:00Z', last_seen_at: null, revoked_at: revoked, revoked_by: null });
const page = (rows: unknown[]) => ({ status: 'success', data: { rows, nextOffset: null } });

beforeEach(() => {
  mockMode = 'self'; mockCanManage = true; mockStore = 'store';
  mockList.mockReset().mockResolvedValue(page([phone('a'), phone('b'), phone('old', '2026-11-25T00:00:00Z')]));
  mockRevoke.mockReset();
});

it('해제된 매장폰은 목록에서 뺀다', async () => {
  const { result } = renderHook(() => useAttendanceScanners());
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.rows.map(row => row.id)).toEqual(['a', 'b']);
  expect(mockList).toHaveBeenCalledWith('store', { offset: 0, pageSize: 50 });
});

it('미리보기나 권한 없는 사람은 조회하지 않는다', async () => {
  mockMode = 'regular';
  const { result } = renderHook(() => useAttendanceScanners());
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.allowed).toBe(false);
  expect(mockList).not.toHaveBeenCalled();
  await act(async () => { await result.current.revoke('a'); });
  expect(mockRevoke).not.toHaveBeenCalled();
});

it('해제하면 목록에서 빠지고 다시 받는다', async () => {
  mockRevoke.mockResolvedValue({ status: 'success', data: null });
  const { result } = renderHook(() => useAttendanceScanners());
  await waitFor(() => expect(result.current.loading).toBe(false));
  mockList.mockResolvedValue(page([phone('b')]));
  await act(async () => { await result.current.revoke('a'); });
  expect(mockRevoke).toHaveBeenCalledWith({ p_scanner_id: 'a' });
  await waitFor(() => expect(result.current.rows.map(row => row.id)).toEqual(['b']));
  expect(result.current.outcome).toBe('revoked');
});

it('결과를 모르면 다시 받아 목록에 남아 있으면 확인 중으로 두고, 두 번 보내지 않는다', async () => {
  mockRevoke.mockResolvedValue({ status: 'unknown', error: { code: 'ATTENDANCE_TIMEOUT' } });
  const { result } = renderHook(() => useAttendanceScanners());
  await waitFor(() => expect(result.current.loading).toBe(false));
  await act(async () => { await result.current.revoke('a'); });
  expect(result.current.outcome).toBe('unknown');
  expect(result.current.busyId).toBe('a');
  mockList.mockResolvedValue(page([phone('b')]));
  await act(async () => { await result.current.recheck(); });
  expect(result.current.outcome).toBe('revoked');
  expect(mockRevoke).toHaveBeenCalledTimes(1);
});

it('결과를 몰랐는데 다시 받은 목록에서 빠져 있으면 해제된 것으로 본다', async () => {
  mockRevoke.mockRejectedValue(new Error('network'));
  const { result } = renderHook(() => useAttendanceScanners());
  await waitFor(() => expect(result.current.loading).toBe(false));
  mockList.mockResolvedValue(page([phone('b')]));
  await act(async () => { await result.current.revoke('a'); });
  expect(result.current.outcome).toBe('revoked');
  expect(result.current.busyId).toBeNull();
});

it('서버가 거절하면 실패로 알린다', async () => {
  mockRevoke.mockResolvedValue({ status: 'server_rejected', error: { code: 'ATTENDANCE_ADMIN_REQUIRED' } });
  const { result } = renderHook(() => useAttendanceScanners());
  await waitFor(() => expect(result.current.loading).toBe(false));
  await act(async () => { await result.current.revoke('a'); });
  expect(result.current.outcome).toBe('failed');
  expect(result.current.rows.map(row => row.id)).toEqual(['a', 'b']);
});

it('매장을 바꾼 뒤 조회가 실패하면 이전 매장 목록을 비우고 해제하지 않는다', async () => {
  const { result, rerender } = renderHook(() => useAttendanceScanners());
  await waitFor(() => expect(result.current.rows).toHaveLength(2));
  mockList.mockResolvedValue({ status: 'unknown', error: { code: 'ATTENDANCE_TIMEOUT' } });
  mockStore = 'other-store'; rerender({});
  await waitFor(() => expect(result.current.error).toBe(true));
  expect(result.current.rows).toEqual([]);
  await act(async () => { await result.current.revoke('a'); });
  expect(mockRevoke).not.toHaveBeenCalled();
});

it('같은 매장에서 다시 받기가 실패하면 해제를 막는다', async () => {
  const { result } = renderHook(() => useAttendanceScanners());
  await waitFor(() => expect(result.current.rows).toHaveLength(2));
  mockList.mockRejectedValue(new Error('network'));
  await act(async () => { await result.current.refetch(); });
  expect(result.current.error).toBe(true);
  await act(async () => { await result.current.revoke('a'); });
  expect(mockRevoke).not.toHaveBeenCalled();
});

it('해제된 행이 많아도 다음 쪽까지 받아 사용 중인 매장폰을 모두 보인다', async () => {
  const revoked = Array.from({ length: 50 }, (_, i) => phone(`old${i}`, '2026-11-25T00:00:00Z'));
  mockList.mockReset()
    .mockResolvedValueOnce({ status: 'success', data: { rows: revoked, nextOffset: 50 } })
    .mockResolvedValueOnce({ status: 'success', data: { rows: [phone('kept')], nextOffset: null } });
  const { result } = renderHook(() => useAttendanceScanners());
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.rows.map(row => row.id)).toEqual(['kept']);
  expect(mockList).toHaveBeenLastCalledWith('store', { offset: 50, pageSize: 50 });
});
