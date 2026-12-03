import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { notifyManager } from '@tanstack/react-query';
import { clearQueryData, queryClient } from '../../lib/query/client';
import { ScheduleEditScreen } from '../../lib/components/work/schedule-edit/ScheduleEditScreen';

const mockPush = jest.fn(), mockSave = jest.fn(), mockReview = jest.fn(), mockRows = jest.fn(), mockRequests = jest.fn();
let mockOwner = true, mockStoreId = 's';
const mockListeners: Array<(e: any) => void> = [];
jest.mock('expo-router', () => ({
  router: { push: (...a: unknown[]) => mockPush(...a), back: jest.fn(), canGoBack: () => true, replace: jest.fn() },
  useNavigation: () => ({ addListener: (_: string, fn: (e: any) => void) => { mockListeners.push(fn); return () => undefined; }, dispatch: jest.fn() }),
}));
jest.mock('react-native-safe-area-context', () => {
  const { View } = require('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../../lib/components/ui', () => {
  const { Text } = require('react-native');
  return { AppBar: ({ title }: any) => <Text>{title}</Text> };
});
jest.mock('../../lib/components/work/WorkSheet', () => ({ WorkSheet: ({ visible, title, children }: any) => {
  const { Text, View } = require('react-native');
  return visible ? <View testID="sheet"><Text>{title}</Text>{children}</View> : null;
} }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({
  store: { id: mockStoreId }, user: { id: 'u' }, realRole: 'admin', currentRole: 'admin', canManageStore: true, devPreviewMode: 'self',
  permissionRevision: 'p', access: { is_owner: mockOwner, employee_id: mockOwner ? null : 'mgr', manager_employee_id: 'mgr' },
}) }));
jest.mock('../../lib/hooks/useEmployees', () => ({ useEmployees: () => ({ loading: false, error: null, refetch: jest.fn(), employees: [
  { id: 'mgr', name: '김도윤', employment_type: 'regular', is_active: true },
  { id: 'a', name: '한소율', employment_type: 'regular', is_active: true },
  { id: 'b', name: '윤채원', employment_type: 'part_time', is_active: true },
  { id: 'gone', name: '퇴사자', employment_type: 'part_time', is_active: false },
] }) }));
let mockCanWrite = true;
jest.mock('../../lib/hooks/useScopedWriteGuard', () => ({ useScopedWriteGuard: () => () => mockCanWrite }));
jest.mock('../../lib/services/schedule', () => ({
  getStoreScheduleRows: (...a: unknown[]) => mockRows(...a),
  getPendingScheduleRequests: (...a: unknown[]) => mockRequests(...a),
  saveStoreSchedules: (...a: unknown[]) => mockSave(...a),
  reviewScheduleRequestAtomic: (...a: unknown[]) => mockReview(...a),
}));

const row = (employee_id: string, day_of_week: number, start_time: string, end_time: string) =>
  ({ id: `${employee_id}${day_of_week}`, store_id: 's', employee_id, day_of_week, is_working: true, start_time, end_time, updated_at: '2026-11-01T00:00:00Z' });
const rows = [row('mgr', 1, '09:00:00', '18:00:00'), row('a', 1, '09:00:00', '18:30:00'), row('a', 2, '09:00:00', '18:00:00'),
  row('b', 3, '11:00:00', '17:00:00'), row('b', 6, '12:00:00', '18:00:00')];
const requestB = { id: 'rb', store_id: 's', employee_id: 'b', employee_name: '윤채원', status: 'pending', requested_at: new Date().toISOString(),
  reviewed_at: null, reviewed_by: null, days: [{ day_of_week: 3, is_working: false, start_time: null, end_time: null },
    { day_of_week: 5, is_working: true, start_time: '11:00:00', end_time: '17:00:00' }] };
const requestMgr = { ...requestB, id: 'rm', employee_id: 'mgr', employee_name: '김도윤', days: [{ day_of_week: 5, is_working: true, start_time: '09:00:00', end_time: '15:00:00' }] };

beforeAll(() => notifyManager.setNotifyFunction(callback => { act(() => callback()); }));
afterAll(() => notifyManager.setNotifyFunction(callback => callback()));
beforeEach(async () => {
  await act(async () => { await clearQueryData(); });
  jest.clearAllMocks(); mockListeners.length = 0; mockOwner = true; mockCanWrite = true; mockStoreId = 's';
  mockRows.mockResolvedValue(rows); mockRequests.mockResolvedValue([requestB, requestMgr]);
  mockSave.mockResolvedValue({ status: 'success' }); mockReview.mockResolvedValue({ status: 'success' });
});

async function mount(props: { openRequests?: boolean } = {}) {
  render(<ScheduleEditScreen {...props} />);
  await waitFor(() => expect(screen.getByTestId('schedule-person-a')).toBeTruthy());
}

it('재직 직원만 보이고 한 주 합계·요일별 인원·신청 안내를 보인다', async () => {
  await mount();
  expect(screen.queryByText('퇴사자')).toBeNull();
  expect(within(screen.getByTestId('schedule-person-a')).getByText('18시간 30분')).toBeTruthy();
  expect(screen.getByTestId('schedule-day-counts').props.accessibilityLabel).toContain('월 2명');
  expect(screen.getByText('이미 신청된 스케줄이 2건 있어요')).toBeTruthy();
  expect(screen.getByTestId('schedule-save').props.accessibilityState.disabled).toBe(true);
});

it('요일을 쉬는 날로 바꾸면 고친 곳을 세고, 저장하기로 바뀐 곳만 한 번에 저장한다', async () => {
  await mount();
  fireEvent.press(screen.getByTestId('schedule-person-a'));
  fireEvent.press(screen.getByTestId('schedule-edit-day-2'));
  fireEvent.press(within(screen.getByTestId('schedule-edit-day-editor-2')).getByText('쉬는 날'));
  expect(screen.getByText(/원래/)).toBeTruthy();
  fireEvent.press(screen.getByTestId('schedule-person-done'));
  expect(within(screen.getByTestId('schedule-person-a')).getByText('1곳 고침')).toBeTruthy();
  expect(within(screen.getByTestId('schedule-save-bar')).getByText(/고친 곳/)).toBeTruthy();
  mockRows.mockResolvedValue(rows.filter(r => !(r.employee_id === 'a' && r.day_of_week === 2)));
  await act(async () => { fireEvent.press(screen.getByTestId('schedule-save')); });
  expect(mockSave).toHaveBeenCalledWith('s', [{ employee_id: 'a', day_of_week: 2, is_working: false, start_time: null, end_time: null }]);
  await waitFor(() => expect(screen.getByText('근무표를 저장했어요')).toBeTruthy());
  expect(screen.getByTestId('schedule-save').props.accessibilityState.disabled).toBe(true);
});

it('시작 = 끝이면 그 자리에서 알리고 저장을 막는다(익일은 허용)', async () => {
  await mount();
  fireEvent.press(screen.getByTestId('schedule-person-a'));
  fireEvent.press(screen.getByTestId('schedule-edit-day-2'));
  fireEvent.press(screen.getByTestId('schedule-edit-field-end'));
  fireEvent.press(within(screen.getByTestId('schedule-edit-wheel-end-hour')).getByText('02'));
  expect(screen.getByText(/다음 날 끝나요/)).toBeTruthy();
  fireEvent.press(within(screen.getByTestId('schedule-edit-wheel-end-hour')).getByText('09'));
  expect(screen.getByTestId('schedule-edit-same-time')).toBeTruthy();
  fireEvent.press(screen.getByTestId('schedule-person-done'));
  expect(screen.getByText(/시간을 확인할 곳이/)).toBeTruthy();
  expect(screen.getByTestId('schedule-save').props.accessibilityState.disabled).toBe(true);
});

it('저장에 실패하면 고친 내용을 그대로 두고 다시 저장하기를 보인다', async () => {
  mockSave.mockResolvedValueOnce({ status: 'unknown' });
  await mount();
  fireEvent.press(screen.getByTestId('schedule-person-a'));
  fireEvent.press(screen.getByTestId('schedule-edit-day-2'));
  fireEvent.press(within(screen.getByTestId('schedule-edit-day-editor-2')).getByText('쉬는 날'));
  fireEvent.press(screen.getByTestId('schedule-person-done'));
  await act(async () => { fireEvent.press(screen.getByTestId('schedule-save')); });
  expect(screen.getByText('저장하지 못했어요')).toBeTruthy();
  expect(screen.getByText('다시 저장하기')).toBeTruthy();
  expect(within(screen.getByTestId('schedule-person-a')).getByText('1곳 고침')).toBeTruthy();
});

it('신청이 있는 사람은 먼저 신청 확인을 묻고, 바뀌는 요일만 비교한다', async () => {
  await mount();
  fireEvent.press(screen.getByTestId('schedule-person-b'));
  expect(screen.getByText('이미 신청된 스케줄이 있어요')).toBeTruthy();
  fireEvent.press(screen.getByTestId('schedule-ask-request'));
  const card = screen.getByTestId('schedule-request-rb');
  expect(within(card).getByText('수')).toBeTruthy();
  expect(within(card).getByText('금')).toBeTruthy();
  expect(within(card).queryByText('토')).toBeNull();
  await act(async () => { fireEvent.press(within(card).getByTestId('schedule-approve')); });
  expect(mockReview).toHaveBeenCalledWith(expect.objectContaining({ id: 'rb' }), true, '');
});

it('반려는 사유를 적어야 켜지고, 적은 사유와 함께 보낸다', async () => {
  await mount({ openRequests: true });
  await waitFor(() => expect(screen.getByText('스케줄 변경 신청 2건')).toBeTruthy());
  const card = screen.getByTestId('schedule-request-rb');
  fireEvent.press(within(card).getByTestId('schedule-reject'));
  expect(within(card).getByTestId('schedule-reject-confirm').props.accessibilityState.disabled).toBe(true);
  fireEvent.changeText(within(card).getByTestId('schedule-reject-note'), '토요일은 오후 인원이 모자라요');
  await act(async () => { fireEvent.press(within(card).getByTestId('schedule-reject-confirm')); });
  expect(mockReview).toHaveBeenCalledWith(expect.objectContaining({ id: 'rb' }), false, '토요일은 오후 인원이 모자라요');
});

it('고치던 요일에 신청이 걸려 있으면 승인하면 신청한 시간으로 바뀐다고 알린다', async () => {
  await mount();
  fireEvent.press(screen.getByTestId('schedule-person-b'));
  fireEvent.press(screen.getByTestId('schedule-ask-edit'));
  fireEvent.press(screen.getByTestId('schedule-edit-day-3'));
  fireEvent.press(within(screen.getByTestId('schedule-edit-day-editor-3')).getByText('쉬는 날'));
  fireEvent.press(screen.getByText('신청 보기'));
  expect(screen.getByText('승인하면 고치던 수요일 시간은 신청한 시간으로 바뀌어요')).toBeTruthy();
});

it('점장 화면: 본인 줄도 직접 고쳐 저장하고 본인 신청도 목록에 보인다(권한 표 2026-12-03)', async () => {
  mockOwner = false;
  await mount();
  expect(screen.getByText('이미 신청된 스케줄이 2건 있어요')).toBeTruthy();
  const own = screen.getByTestId('schedule-person-mgr');
  expect(within(own).getByText('나')).toBeTruthy();
  expect(within(own).getByText('신청 있음')).toBeTruthy();
  expect(within(own).queryByText('변경 신청으로 바꿔요')).toBeNull();
  fireEvent.press(own);
  expect(mockPush).not.toHaveBeenCalled();
  fireEvent.press(screen.getByTestId('schedule-ask-edit'));
  fireEvent.press(screen.getByTestId('schedule-edit-day-1'));
  fireEvent.press(within(screen.getByTestId('schedule-edit-day-editor-1')).getByText('쉬는 날'));
  fireEvent.press(screen.getByTestId('schedule-person-done'));
  await act(async () => { fireEvent.press(screen.getByTestId('schedule-save')); });
  expect(mockSave).toHaveBeenCalledWith('s', [{ employee_id: 'mgr', day_of_week: 1, is_working: false, start_time: null, end_time: null }]);
});

it('저장하지 않고 나가려 하면 고친 곳 수와 함께 확인한다', async () => {
  const { Alert } = require('react-native');
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await mount();
  fireEvent.press(screen.getByTestId('schedule-person-a'));
  fireEvent.press(screen.getByTestId('schedule-edit-day-1'));
  fireEvent.press(within(screen.getByTestId('schedule-edit-day-editor-1')).getByText('쉬는 날'));
  fireEvent.press(screen.getByTestId('schedule-person-done'));
  const event = { preventDefault: jest.fn(), data: { action: {} } };
  act(() => { mockListeners[mockListeners.length - 1](event); });
  expect(event.preventDefault).toHaveBeenCalled();
  expect(alert).toHaveBeenCalledWith('저장하지 않고 나갈까요?', '고친 근무 1곳이 사라져요.', expect.arrayContaining([expect.objectContaining({ text: '계속 고치기' })]));
  alert.mockRestore();
});

it('저장은 됐는데 근무표를 다시 받지 못하면 다시 저장 대신 다시 불러오기를 안내한다', async () => {
  await mount();
  fireEvent.press(screen.getByTestId('schedule-person-a'));
  fireEvent.press(screen.getByTestId('schedule-edit-day-2'));
  fireEvent.press(within(screen.getByTestId('schedule-edit-day-editor-2')).getByText('쉬는 날'));
  fireEvent.press(screen.getByTestId('schedule-person-done'));
  mockRows.mockRejectedValueOnce(new Error('offline'));
  await act(async () => { fireEvent.press(screen.getByTestId('schedule-save')); });
  await waitFor(() => expect(screen.getByText('저장했어요')).toBeTruthy());
  expect(screen.queryByText('다시 저장하기')).toBeNull();
  expect(mockSave).toHaveBeenCalledTimes(1);
  mockRows.mockResolvedValue(rows.filter(r => !(r.employee_id === 'a' && r.day_of_week === 2)));
  await act(async () => { fireEvent.press(screen.getByTestId('schedule-refresh')); });
  await waitFor(() => expect(screen.getByText('근무표를 저장했어요')).toBeTruthy());
  expect(within(screen.getByTestId('schedule-person-a')).queryByText('1곳 고침')).toBeNull();
});

it('저장 중에 계정·매장이 바뀌면 잠금을 풀어 화면에 갇히지 않는다', async () => {
  await mount();
  fireEvent.press(screen.getByTestId('schedule-person-a'));
  fireEvent.press(screen.getByTestId('schedule-edit-day-2'));
  fireEvent.press(within(screen.getByTestId('schedule-edit-day-editor-2')).getByText('쉬는 날'));
  fireEvent.press(screen.getByTestId('schedule-person-done'));
  mockSave.mockImplementationOnce(async () => { mockCanWrite = false; return { status: 'success' }; });
  await act(async () => { fireEvent.press(screen.getByTestId('schedule-save')); });
  expect(screen.queryByText('저장하는 중이에요')).toBeNull();
  expect(screen.queryByText('근무표를 저장했어요')).toBeNull();
});

function restA(day = 2) {
  fireEvent.press(screen.getByTestId('schedule-person-a'));
  fireEvent.press(screen.getByTestId(`schedule-edit-day-${day}`));
  fireEvent.press(within(screen.getByTestId(`schedule-edit-day-editor-${day}`)).getByText('쉬는 날'));
  fireEvent.press(screen.getByTestId('schedule-person-done'));
}

it("'다시 불러오기' 안내 중에 새로 고치면 다시 저장할 수 있고, 나갈 때 확인한다", async () => {
  const { Alert } = require('react-native');
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await mount();
  restA(2);
  mockRows.mockRejectedValueOnce(new Error('offline'));
  await act(async () => { fireEvent.press(screen.getByTestId('schedule-save')); });
  await waitFor(() => expect(screen.getByTestId('schedule-refresh')).toBeTruthy());
  restA(1);
  expect(screen.queryByTestId('schedule-refresh')).toBeNull();
  expect(screen.getByTestId('schedule-save').props.accessibilityState.disabled).toBe(false);
  const event = { preventDefault: jest.fn(), data: { action: {} } };
  act(() => { mockListeners[mockListeners.length - 1](event); });
  expect(event.preventDefault).toHaveBeenCalled();
  alert.mockRestore();
});

it('결과를 모르던 저장이 실제로 반영됐으면 다시 받은 뒤 저장된 것으로 안내한다', async () => {
  mockSave.mockResolvedValueOnce({ status: 'unknown' });
  await mount();
  restA(2);
  await act(async () => { fireEvent.press(screen.getByTestId('schedule-save')); });
  expect(screen.getByText('저장하지 못했어요')).toBeTruthy();
  mockRows.mockResolvedValue(rows.filter(r => !(r.employee_id === 'a' && r.day_of_week === 2)));
  await act(async () => { await queryClient.invalidateQueries(); });
  await waitFor(() => expect(screen.getByText('근무표를 저장했어요')).toBeTruthy());
  expect(screen.queryByText('저장하지 못했어요')).toBeNull();
});

it('결과를 모르던 승인이 아직 처리 전이면 다시 처리할 수 있다', async () => {
  mockReview.mockResolvedValueOnce({ status: 'unknown' });
  await mount({ openRequests: true });
  await waitFor(() => expect(screen.getByTestId('schedule-request-rb')).toBeTruthy());
  await act(async () => { fireEvent.press(within(screen.getByTestId('schedule-request-rb')).getByTestId('schedule-approve')); });
  await act(async () => { fireEvent.press(within(screen.getByTestId('schedule-request-rb')).getByTestId('schedule-approve')); });
  expect(mockReview).toHaveBeenCalledTimes(2);
});

it('승인하면 그 사람의 신청 요일 고친 값만 버리고 다른 요일 고친 값은 남긴다', async () => {
  await mount();
  fireEvent.press(screen.getByTestId('schedule-person-b'));
  fireEvent.press(screen.getByTestId('schedule-ask-edit'));
  fireEvent.press(screen.getByTestId('schedule-edit-day-3'));
  fireEvent.press(within(screen.getByTestId('schedule-edit-day-editor-3')).getByText('쉬는 날'));
  fireEvent.press(screen.getByTestId('schedule-edit-day-6'));
  fireEvent.press(within(screen.getByTestId('schedule-edit-day-editor-6')).getByText('쉬는 날'));
  fireEvent.press(screen.getByTestId('schedule-person-done'));
  expect(within(screen.getByTestId('schedule-person-b')).getByText('2곳 고침')).toBeTruthy();
  fireEvent.press(screen.getByTestId('schedule-person-b'));
  fireEvent.press(screen.getByTestId('schedule-ask-request'));
  mockRequests.mockResolvedValue([requestMgr]);
  await act(async () => { fireEvent.press(within(screen.getByTestId('schedule-request-rb')).getByTestId('schedule-approve')); });
  await waitFor(() => expect(within(screen.getByTestId('schedule-person-b')).getByText('1곳 고침')).toBeTruthy());
});

it('다른 매장으로 바뀌면 고치던 내용을 버린다', async () => {
  const view = render(<ScheduleEditScreen />);
  await waitFor(() => expect(screen.getByTestId('schedule-person-a')).toBeTruthy());
  restA(2);
  expect(within(screen.getByTestId('schedule-person-a')).getByText('1곳 고침')).toBeTruthy();
  mockStoreId = 's2';
  view.rerender(<ScheduleEditScreen />);
  await waitFor(() => expect(screen.getByTestId('schedule-person-a')).toBeTruthy());
  expect(within(screen.getByTestId('schedule-person-a')).queryByText('1곳 고침')).toBeNull();
  expect(mockRows).toHaveBeenLastCalledWith('s2');
});

it('결과를 모르던 저장 뒤 직접 되돌려도 저장했다고 안내하지 않는다', async () => {
  mockSave.mockResolvedValueOnce({ status: 'unknown' });
  await mount();
  restA(2);
  await act(async () => { fireEvent.press(screen.getByTestId('schedule-save')); });
  fireEvent.press(screen.getByTestId('schedule-person-a'));
  fireEvent.press(screen.getByTestId('schedule-edit-day-2'));
  // '근무'를 고르면 다른 요일 시간(09:00–18:30)이 들어온다 → 끝 분을 00으로 맞춰 원래 09:00–18:00으로 되돌린다.
  fireEvent.press(within(screen.getByTestId('schedule-edit-day-editor-2')).getByText('근무'));
  fireEvent.press(screen.getByTestId('schedule-edit-field-end'));
  fireEvent.press(within(screen.getByTestId('schedule-edit-wheel-end-minute')).getByText('00'));
  fireEvent.press(screen.getByTestId('schedule-person-done'));
  expect(within(screen.getByTestId('schedule-person-a')).queryByText('1곳 고침')).toBeNull();
  expect(screen.queryByText('근무표를 저장했어요')).toBeNull();
});

it('저장 뒤 다시 받지 못해도 저장한 값을 원래 값으로 보고, 되돌리면 고친 곳으로 센다', async () => {
  await mount();
  restA(2);
  mockRows.mockRejectedValueOnce(new Error('offline'));
  await act(async () => { fireEvent.press(screen.getByTestId('schedule-save')); });
  await waitFor(() => expect(screen.getByTestId('schedule-refresh')).toBeTruthy());
  expect(within(screen.getByTestId('schedule-person-a')).queryByText('1곳 고침')).toBeNull();
  expect(within(screen.getByTestId('schedule-person-a')).getByText('9시간 30분')).toBeTruthy();
  fireEvent.press(screen.getByTestId('schedule-person-a'));
  fireEvent.press(screen.getByTestId('schedule-edit-day-2'));
  fireEvent.press(within(screen.getByTestId('schedule-edit-day-editor-2')).getByText('근무'));
  fireEvent.press(screen.getByTestId('schedule-person-done'));
  expect(within(screen.getByTestId('schedule-person-a')).getByText('1곳 고침')).toBeTruthy();
});

it('받아 둔 근무표를 새로 받지 못하면 그 사실을 알리고 다시 불러올 수 있다', async () => {
  await mount();
  mockRows.mockRejectedValueOnce(new Error('offline'));
  await act(async () => { await queryClient.refetchQueries(); });
  await waitFor(() => expect(screen.getByText('근무표를 새로 받지 못했어요')).toBeTruthy());
  expect(screen.getByTestId('schedule-person-a')).toBeTruthy();
});
