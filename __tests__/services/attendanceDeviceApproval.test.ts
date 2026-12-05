const mockRpc = jest.fn();
jest.mock('../../lib/supabase', () => ({ supabase: { rpc: (...a: unknown[]) => mockRpc(...a) } }));
import { listPendingAttendanceDevices } from '../../lib/services/attendanceDeviceApproval';

const row = { device_id: 'd1', employee_id: 'e1', employee_name: '가상직원', label: '내 휴대폰', requested_at: '2026-12-05T01:00:00Z', can_approve: true };

beforeEach(() => { mockRpc.mockReset(); });

test('20261205210000 적용 전 서버처럼 waiting_other_stores 칸이 없어도 목록으로 받는다', async () => {
  // Arrange
  mockRpc.mockResolvedValue({ data: [row], error: null });
  // Act
  const result = await listPendingAttendanceDevices('store');
  // Assert
  expect(mockRpc).toHaveBeenCalledWith('list_pending_attendance_devices', { p_store_id: 'store' });
  expect(result).toEqual({ status: 'success', data: [row] });
});

test('다른 매장 대기 칸이 boolean이면 그대로 받는다', async () => {
  // Arrange
  const waiting = { ...row, can_approve: false, waiting_other_stores: true };
  mockRpc.mockResolvedValue({ data: [waiting], error: null });
  // Act
  const result = await listPendingAttendanceDevices('store');
  // Assert
  expect(result).toEqual({ status: 'success', data: [waiting] });
});

test('다른 매장 대기 칸의 모양이 틀리면 목록을 믿지 않는다', async () => {
  // Arrange
  mockRpc.mockResolvedValue({ data: [{ ...row, waiting_other_stores: 'yes' }], error: null });
  // Act
  const result = await listPendingAttendanceDevices('store');
  // Assert
  expect(result.status).not.toBe('success');
});
