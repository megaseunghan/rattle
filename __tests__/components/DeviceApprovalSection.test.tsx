import { Alert } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { DeviceApprovalSection } from '../../lib/components/members/DeviceApprovalSection';

const mockList = jest.fn(), mockApprove = jest.fn(), mockRevoke = jest.fn();
let mockManage = true;
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'boss' }, store: { id: 'store' }, canManageStore: mockManage, devPreviewMode: 'self', permissionRevision: '1' }) }));
jest.mock('../../lib/hooks/useScopedWriteGuard', () => ({ useScopedWriteGuard: () => () => true }));
jest.mock('../../lib/services/attendanceDeviceApproval', () => ({ listPendingAttendanceDevices: (...a: unknown[]) => mockList(...a) }));
jest.mock('../../lib/services/attendance', () => ({
  approveAttendanceDevice: (...a: unknown[]) => mockApprove(...a), revokeAttendanceDevice: (...a: unknown[]) => mockRevoke(...a),
}));

const row = { device_id: 'd1', employee_id: 'e1', employee_name: '가상직원', label: '내 휴대폰', requested_at: '2026-12-04T01:00:00Z', can_approve: true };
beforeEach(() => {
  mockManage = true;
  mockList.mockReset().mockResolvedValue({ status: 'success', data: [row] });
  mockApprove.mockReset().mockResolvedValue({ status: 'success', data: null });
  mockRevoke.mockReset().mockResolvedValue({ status: 'success', data: null });
});

it('승인 대기 휴대폰을 보여주고 승인하면 목록에서 빼고 결과를 알린다', async () => {
  const screen = render(<DeviceApprovalSection />);
  await waitFor(() => expect(screen.getByText('가상직원')).toBeTruthy());
  mockList.mockResolvedValue({ status: 'success', data: [] });
  fireEvent.press(screen.getByLabelText('가상직원 님 새 휴대폰 승인'));
  await waitFor(() => expect(screen.getByText('승인했어요. 이제 새 휴대폰으로 출퇴근해요.')).toBeTruthy());
  expect(mockApprove).toHaveBeenCalledWith({ p_device_id: 'd1' });
  expect(screen.queryByText('가상직원')).toBeNull();
});

it('거절은 한 번 더 묻고 해제로 처리한다', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => { buttons?.find(b => b.text === '거절')?.onPress?.(); });
  const screen = render(<DeviceApprovalSection />);
  await waitFor(() => expect(screen.getByText('가상직원')).toBeTruthy());
  fireEvent.press(screen.getByLabelText('가상직원 님 새 휴대폰 거절'));
  await waitFor(() => expect(mockRevoke).toHaveBeenCalledWith({ p_device_id: 'd1', p_reason: expect.any(String) }));
  alert.mockRestore();
});

it('본인 요청(점장 본인 휴대폰)은 승인·거절 단추 없이 안내만 한다', async () => {
  mockList.mockResolvedValue({ status: 'success', data: [{ ...row, can_approve: false }] });
  const screen = render(<DeviceApprovalSection />);
  await waitFor(() => expect(screen.getByText('내 요청이에요. 사장님이 승인해요')).toBeTruthy());
  expect(screen.queryByLabelText('가상직원 님 새 휴대폰 승인')).toBeNull();
});

it('대기 요청이 없으면 아무것도 그리지 않고, 관리자가 아니면 부르지도 않는다', async () => {
  mockList.mockResolvedValue({ status: 'success', data: [] });
  const screen = render(<DeviceApprovalSection />);
  await waitFor(() => expect(mockList).toHaveBeenCalledWith('store'));
  expect(screen.queryByTestId('device-approval-section')).toBeNull();
  mockManage = false; mockList.mockClear();
  render(<DeviceApprovalSection />);
  expect(mockList).not.toHaveBeenCalled();
});

it('결과를 모르면 목록을 다시 받아 빠졌으면 처리된 것으로 본다', async () => {
  mockApprove.mockResolvedValue({ status: 'unknown', error: { code: 'ATTENDANCE_TIMEOUT' } });
  const screen = render(<DeviceApprovalSection />);
  await waitFor(() => expect(screen.getByText('가상직원')).toBeTruthy());
  mockList.mockResolvedValue({ status: 'success', data: [] });
  fireEvent.press(screen.getByLabelText('가상직원 님 새 휴대폰 승인'));
  await waitFor(() => expect(screen.getByText('승인했어요. 이제 새 휴대폰으로 출퇴근해요.')).toBeTruthy());
});

it('승인 뒤 목록을 다시 받지 못하면 남은 줄 단추를 끄고 다시 불러오게 한다', async () => {
  const other = { ...row, device_id: 'd2', employee_id: 'e2', employee_name: '다른직원' };
  mockList.mockResolvedValue({ status: 'success', data: [row, other] });
  const screen = render(<DeviceApprovalSection />);
  await waitFor(() => expect(screen.getByText('다른직원')).toBeTruthy());
  mockList.mockResolvedValue({ status: 'failed', error: { code: 'ATTENDANCE_UNKNOWN', category: 'transport' } });
  fireEvent.press(screen.getByLabelText('가상직원 님 새 휴대폰 승인'));
  await waitFor(() => expect(screen.getByText('최신 요청을 불러오지 못했어요. 다시 불러온 뒤 처리해 주세요.')).toBeTruthy());
  expect(screen.getByLabelText('다른직원 님 새 휴대폰 승인').props.accessibilityState).toEqual({ disabled: true });
  expect(screen.getByLabelText('다른직원 님 새 휴대폰 거절').props.accessibilityState).toEqual({ disabled: true });
  mockList.mockResolvedValue({ status: 'success', data: [other] });
  fireEvent.press(screen.getByText('다시 불러오기'));
  await waitFor(() => expect(screen.queryByText('최신 요청을 불러오지 못했어요. 다시 불러온 뒤 처리해 주세요.')).toBeNull());
});
