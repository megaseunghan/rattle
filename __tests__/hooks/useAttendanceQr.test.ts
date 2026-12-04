import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { useAttendanceQr } from '../../lib/hooks/useAttendanceQr';
let mockMode = 'self'; const mockGet = jest.fn(), mockSet = jest.fn(), mockDelete = jest.fn(), mockIssue = jest.fn(), mockRegister = jest.fn(), mockStatus = jest.fn();
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'person' }, store: { id: 'store' }, devPreviewMode: mockMode, permissionRevision: '1' }) }));
jest.mock('expo-secure-store', () => ({ getItemAsync: (...a: unknown[]) => mockGet(...a), setItemAsync: (...a: unknown[]) => mockSet(...a), deleteItemAsync: (...a: unknown[]) => mockDelete(...a), WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' }));
jest.mock('../../lib/services/attendance', () => ({ issueAttendanceQr: (...a: unknown[]) => mockIssue(...a), registerAttendanceDevice: (...a: unknown[]) => mockRegister(...a) }));
jest.mock('../../lib/services/attendanceDeviceApproval', () => ({ getMyAttendanceDeviceState: (...a: unknown[]) => mockStatus(...a) }));
jest.mock('../../lib/utils/attendanceHmac', () => ({ defaultAttendanceHmacSha256: jest.fn() }));
beforeEach(() => { Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active' }); mockMode = 'self'; mockGet.mockReset().mockResolvedValue(null); mockSet.mockReset().mockResolvedValue(undefined); mockDelete.mockReset().mockResolvedValue(undefined); mockIssue.mockReset(); mockRegister.mockReset(); mockStatus.mockReset().mockResolvedValue({ status: 'success', data: 'pending' }); });
it('미등록은 자동으로 기기를 만들지 않고 명시 행동을 기다린다', async () => {
  const { result } = renderHook(() => useAttendanceQr('employee')); await waitFor(() => expect(result.current.state).toBe('unregistered'));
  expect(mockRegister).not.toHaveBeenCalled(); expect(mockIssue).not.toHaveBeenCalled();
});
it('기기 등록 응답 유실을 저장 실패로 표시하거나 재등록하지 않는다', async () => {
  mockRegister.mockResolvedValue({ status: 'unknown' }); const { result } = renderHook(() => useAttendanceQr('employee'));
  await waitFor(() => expect(result.current.state).toBe('unregistered'));
  await act(async () => { await result.current.register(); }); expect(result.current.state).toBe('unknown');
  expect(mockSet).toHaveBeenCalledWith('attendance.device.person', JSON.stringify({ registration_unknown: true }), expect.any(Object));
  mockGet.mockResolvedValue(JSON.stringify({ registration_unknown: true }));
  await act(async () => { await result.current.register(); }); expect(mockRegister).toHaveBeenCalledTimes(1);
});
it('미리보기로 바꾸면 기존 등록 콜백도 서버에 쓰지 못한다', async () => {
  const { result, rerender } = renderHook(() => useAttendanceQr('employee')); await waitFor(() => expect(result.current.state).toBe('unregistered'));
  const oldRegister = result.current.register; mockMode = 'regular'; rerender({});
  await act(async () => { await oldRegister(); }); expect(mockRegister).not.toHaveBeenCalled(); expect(result.current.qr).toBe('');
});
it('등록 요청 뒤 포커스를 잃어도 응답의 자격정보를 보존하고 숨은 화면에서 QR은 발급하지 않는다', async () => {
  let finish!: (value: unknown) => void;
  mockRegister.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const view = renderHook(({ focused }: { focused: boolean }) => useAttendanceQr('employee', focused), { initialProps: { focused: true } });
  await waitFor(() => expect(view.result.current.state).toBe('unregistered'));
  let pending!: Promise<void>;
  await act(async () => { pending = view.result.current.register(); });
  view.rerender({ focused: false });
  await act(async () => { finish({ status: 'success', data: { device_id: 'new-device', secret: 'fake-secret', status: 'active' } }); await pending; });
  expect(mockSet).toHaveBeenCalledWith('attendance.device.person.new-device', 'fake-secret', expect.any(Object));
  expect(mockSet).toHaveBeenCalledWith('attendance.device.person', JSON.stringify({ device_id: 'new-device', status: 'active' }), expect.any(Object));
  expect(mockIssue).not.toHaveBeenCalled();
});
it('다른 휴대폰으로 바뀌어 이 기기가 풀리면 남은 자격정보를 지우고 이 휴대폰으로 바꾸기를 안내한다', async () => {
  mockGet.mockImplementation(async (key: string) => key === 'attendance.device.person'
    ? JSON.stringify({ device_id: 'old-device', status: 'active' }) : key === 'attendance.device.person.old-device' ? 'old-secret' : null);
  mockIssue.mockResolvedValue({ status: 'server_rejected', error: { code: 'ATTENDANCE_DEVICE_INACTIVE' } });
  const { result } = renderHook(() => useAttendanceQr('employee'));
  await waitFor(() => expect(result.current.state).toBe('replaced'));
  expect(mockDelete).toHaveBeenCalledWith('attendance.device.person.old-device');
  expect(mockDelete).toHaveBeenCalledWith('attendance.device.person');
  mockGet.mockReset().mockResolvedValue(null);
  mockRegister.mockResolvedValue({ status: 'success', data: { device_id: 'new-device', secret: 'new-secret', status: 'active' } });
  mockIssue.mockResolvedValue({ status: 'success', data: { nonce: 'n', expires_at: new Date(Date.now() + 45_000).toISOString() } });
  await act(async () => { await result.current.register(); });
  expect(mockRegister).toHaveBeenCalledTimes(1);
  expect(mockIssue).toHaveBeenLastCalledWith({ p_device_id: 'new-device' });
  expect(mockSet).toHaveBeenCalledWith('attendance.device.person', JSON.stringify({ device_id: 'new-device', status: 'active' }), expect.any(Object));
});
it('승인 대기로 저장된 등록은 지우지 않고 대기 안내를 유지한다(SQL 적용 전 서버에서 재등록 반복 방지)', async () => {
  mockGet.mockImplementation(async (key: string) => key === 'attendance.device.person'
    ? JSON.stringify({ device_id: 'pending-device', status: 'pending' }) : key === 'attendance.device.person.pending-device' ? 'secret' : null);
  mockIssue.mockResolvedValue({ status: 'server_rejected', error: { code: 'ATTENDANCE_DEVICE_INACTIVE' } });
  const { result } = renderHook(() => useAttendanceQr('employee'));
  await waitFor(() => expect(result.current.state).toBe('pending'));
  expect(mockDelete).not.toHaveBeenCalled();
});
it('바뀐 기기 정리 중 저장소에 다른 기기가 기록돼 있으면 그 기록은 지우지 않는다', async () => {
  let pointerReads = 0;
  mockGet.mockImplementation(async (key: string) => {
    if (key === 'attendance.device.person') return JSON.stringify({ device_id: pointerReads++ === 0 ? 'old-device' : 'newer-device', status: 'active' });
    return key === 'attendance.device.person.old-device' ? 'old-secret' : null;
  });
  mockIssue.mockResolvedValue({ status: 'server_rejected', error: { code: 'ATTENDANCE_DEVICE_INACTIVE' } });
  const { result } = renderHook(() => useAttendanceQr('employee'));
  await waitFor(() => expect(result.current.state).toBe('replaced'));
  expect(mockDelete).toHaveBeenCalledWith('attendance.device.person.old-device');
  expect(mockDelete).not.toHaveBeenCalledWith('attendance.device.person');
});
it('관리자가 휴대폰 변경을 승인하지 않으면 거절 안내를 보이고 기록은 지우지 않는다(질문함 #48)', async () => {
  mockGet.mockImplementation(async (key: string) => key === 'attendance.device.person'
    ? JSON.stringify({ device_id: 'pending-device', status: 'pending' }) : key === 'attendance.device.person.pending-device' ? 'secret' : null);
  mockIssue.mockResolvedValue({ status: 'server_rejected', error: { code: 'ATTENDANCE_DEVICE_INACTIVE' } });
  mockStatus.mockResolvedValue({ status: 'success', data: 'declined' });
  const { result } = renderHook(() => useAttendanceQr('employee'));
  await waitFor(() => expect(result.current.state).toBe('declined'));
  expect(mockStatus).toHaveBeenCalledWith('pending-device');
  expect(mockDelete).not.toHaveBeenCalled();
});
it('다른 휴대폰의 새 요청으로 대체된 요청은 거절이 아니라 다시 요청 안내를 보인다(20261204181000)', async () => {
  mockGet.mockImplementation(async (key: string) => key === 'attendance.device.person'
    ? JSON.stringify({ device_id: 'pending-device', status: 'pending' }) : key === 'attendance.device.person.pending-device' ? 'secret' : null);
  mockIssue.mockResolvedValue({ status: 'server_rejected', error: { code: 'ATTENDANCE_DEVICE_INACTIVE' } });
  mockStatus.mockResolvedValue({ status: 'success', data: 'superseded' });
  const { result } = renderHook(() => useAttendanceQr('employee'));
  await waitFor(() => expect(result.current.state).toBe('superseded'));
  expect(mockDelete).not.toHaveBeenCalled();
});
it('승인 대기였던 기기가 다른 휴대폰이 켜져 풀렸으면 이 기기 기록만 지우고 바꾸기 안내를 보인다', async () => {
  mockGet.mockImplementation(async (key: string) => key === 'attendance.device.person'
    ? JSON.stringify({ device_id: 'pending-device', status: 'pending' }) : key === 'attendance.device.person.pending-device' ? 'secret' : null);
  mockIssue.mockResolvedValue({ status: 'server_rejected', error: { code: 'ATTENDANCE_DEVICE_INACTIVE' } });
  mockStatus.mockResolvedValue({ status: 'success', data: 'replaced' });
  const { result } = renderHook(() => useAttendanceQr('employee'));
  await waitFor(() => expect(result.current.state).toBe('replaced'));
  expect(mockDelete).toHaveBeenCalledWith('attendance.device.person');
  expect(mockDelete).toHaveBeenCalledWith('attendance.device.person.pending-device');
});
it('상태를 확인하지 못하면 거절로 단정하지 않고 승인 대기로 둔다', async () => {
  mockGet.mockImplementation(async (key: string) => key === 'attendance.device.person'
    ? JSON.stringify({ device_id: 'pending-device', status: 'pending' }) : key === 'attendance.device.person.pending-device' ? 'secret' : null);
  mockIssue.mockResolvedValue({ status: 'server_rejected', error: { code: 'ATTENDANCE_DEVICE_INACTIVE' } });
  mockStatus.mockResolvedValue({ status: 'unknown', error: { code: 'ATTENDANCE_TIMEOUT' } });
  const { result } = renderHook(() => useAttendanceQr('employee'));
  await waitFor(() => expect(result.current.state).toBe('pending'));
});
it('승인된 뒤 첫 QR을 받으면 저장된 상태를 사용 중으로 바꾼다', async () => {
  mockGet.mockImplementation(async (key: string) => key === 'attendance.device.person'
    ? JSON.stringify({ device_id: 'pending-device', status: 'pending' }) : key === 'attendance.device.person.pending-device' ? 'secret' : null);
  mockIssue.mockResolvedValue({ status: 'success', data: { nonce: 'n', expires_at: new Date(Date.now() + 60_000).toISOString() } });
  const { result } = renderHook(() => useAttendanceQr('employee'));
  // QR 서명은 이 테스트에서 가짜라 화면 상태는 보지 않고, 발급 성공 뒤 저장 상태만 확인한다.
  await waitFor(() => expect(mockSet).toHaveBeenCalledWith('attendance.device.person', JSON.stringify({ device_id: 'pending-device', status: 'active' }), expect.any(Object)));
  expect(result.current.state).not.toBe('pending');
});
it('승인 대기 화면에서 사용자가 다시 등록하면 그 기록만 지우고 이 휴대폰을 새로 등록한다', async () => {
  let pointer: string | null = JSON.stringify({ device_id: 'pending-device', status: 'pending' });
  mockGet.mockImplementation(async (key: string) => key === 'attendance.device.person' ? pointer : key === 'attendance.device.person.pending-device' ? 'secret' : null);
  mockDelete.mockImplementation(async (key: string) => { if (key === 'attendance.device.person') pointer = null; });
  mockIssue.mockResolvedValueOnce({ status: 'server_rejected', error: { code: 'ATTENDANCE_DEVICE_INACTIVE' } });
  mockRegister.mockResolvedValue({ status: 'success', data: { device_id: 'fresh-device', secret: 'fresh-secret', status: 'active' } });
  mockIssue.mockResolvedValue({ status: 'success', data: { nonce: 'n', expires_at: new Date(Date.now() + 60_000).toISOString() } });
  const { result } = renderHook(() => useAttendanceQr('employee'));
  await waitFor(() => expect(result.current.state).toBe('pending'));
  expect(mockDelete).not.toHaveBeenCalled();
  await act(async () => { await result.current.reRegister(); });
  expect(mockDelete.mock.calls.map(c => c[0])).toEqual(['attendance.device.person', 'attendance.device.person.pending-device']);
  expect(mockRegister).toHaveBeenCalledTimes(1);
  expect(mockIssue).toHaveBeenLastCalledWith({ p_device_id: 'fresh-device' });
});
