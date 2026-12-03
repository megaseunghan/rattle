import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import ScheduleSettingsScreen from '../../app/mypage/schedule';
import { useConfirmLeave } from '../../lib/hooks/useConfirmLeave';

const mockRefetch = jest.fn(), mockEmployeesRefetch = jest.fn(), mockSubmit = jest.fn();
let mockRouteDay: string | string[] | undefined;
let mockUser = 'u', mockStore = 's', mockPreview = 'self', mockEmployeeId: string | null = null, mockManage = false;
let mockLoading = false, mockSubmitting = false, mockSchedule: any[], mockPending: any = null, mockLastReviewed: any = null;
const employees = [{ id: 'e', name: '홍길동', user_id: 'u' }, { id: 'other', name: '다른 직원', user_id: 'other-user' }];
jest.mock('expo-router', () => ({ router: { back: jest.fn() }, useLocalSearchParams: () => ({ day: mockRouteDay }), useFocusEffect: (cb: () => void) => require('react').useEffect(cb, [cb]) }));
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../../lib/hooks/useConfirmLeave', () => ({ useConfirmLeave: jest.fn(() => jest.fn()) }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: mockUser }, store: { id: mockStore, name: '래틀' }, realRole: 'admin', canManageStore: mockManage, devPreviewMode: mockPreview, devPreviewEmployeeId: mockEmployeeId }) }));
jest.mock('../../lib/hooks/useEmployees', () => ({ useEmployees: () => ({ employees, loading: false, error: null, refetch: mockEmployeesRefetch }) }));
jest.mock('../../lib/hooks/useSchedule', () => ({ useSchedule: () => ({ schedule: mockSchedule, pendingRequest: mockPending, lastReviewed: mockLastReviewed, loading: mockLoading, submitting: mockSubmitting, refetch: mockRefetch, submit: mockSubmit }) }));
jest.mock('../../lib/components/ui', () => {
  const { Text, TouchableOpacity } = require('react-native');
  return { AppBar: ({ title }: any) => <Text>{title}</Text>, Button: ({ label, onPress, disabled, loading }: any) => <TouchableOpacity accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }} disabled={disabled || loading} onPress={onPress}><Text>{label}</Text></TouchableOpacity> };
});
const WED = /^수요일 10:00부터 19:00까지 근무/;
const SEND = '바꾸기 요청 보내기';
beforeEach(() => {
  jest.clearAllMocks(); mockRouteDay = undefined; mockUser = 'u'; mockStore = 's'; mockPreview = 'self'; mockEmployeeId = null; mockManage = false;
  mockLoading = false; mockSubmitting = false; mockPending = null; mockLastReviewed = null;
  mockSchedule = [{ day_of_week: 3, is_working: true, start_time: '10:00:00', end_time: '19:00:00' }, { day_of_week: 0, is_working: false, start_time: null, end_time: null }];
  mockRefetch.mockResolvedValue(undefined); mockEmployeesRefetch.mockResolvedValue(undefined); mockSubmit.mockResolvedValue(undefined);
});
afterEach(() => jest.restoreAllMocks());
async function mount() {
  const view = render(<ScheduleSettingsScreen />);
  await waitFor(() => expect(screen.getByLabelText(WED)).toBeTruthy());
  return view;
}
const row = (day: string) => screen.getByLabelText(new RegExp(`^${day}요일 `));
const open = (day = '수') => fireEvent.press(row(day));
/** 펼친 요일의 시작 시각(시)을 바꾼다. */
const setStartHour = (hour: string) => fireEvent.press(within(screen.getByTestId('schedule-edit-wheel-start-hour')).getByText(hour));
const setEndHour = (hour: string) => {
  fireEvent.press(screen.getByTestId('schedule-edit-field-end'));
  fireEvent.press(within(screen.getByTestId('schedule-edit-wheel-end-hour')).getByText(hour));
};
const lastLeaveWarn = () => (useConfirmLeave as jest.Mock).mock.calls.at(-1)?.[0];

it('요일 바로 아래 한 개만 펼치고 같은 요일을 다시 누르면 접는다', async () => {
  await mount(); open();
  expect(within(screen.getByTestId('schedule-day-3')).getByTestId('schedule-edit-day-editor-3')).toBeTruthy();
  open('목'); expect(screen.queryByTestId('schedule-edit-day-editor-3')).toBeNull();
  expect(screen.getByTestId('schedule-edit-day-editor-4')).toBeTruthy();
  open('목'); expect(screen.queryByTestId('schedule-edit-day-editor-4')).toBeNull();
});
it('정하지 않은 요일과 쉬는 날을 나눠 보인다', async () => {
  await mount();
  expect(screen.getByLabelText('월요일 정하지 않음')).toBeTruthy();
  expect(screen.getByLabelText('일요일 쉬는 날')).toBeTruthy();
  expect(screen.getByText('한 주 9시간')).toBeTruthy();
});
it('고친 요일은 원래 시간과 한 주 합계 변화를 보이고 보낼 때 24시간 값을 전달한다', async () => {
  await mount(); open(); setStartHour('00');
  expect(screen.getByLabelText(/^수요일 00:00부터 19:00까지 근무, 고친 요일, 원래 10:00–19:00/)).toBeTruthy();
  expect(screen.getByText('한 주 9시간 → 19시간')).toBeTruthy();
  open('금'); fireEvent.press(within(screen.getByTestId('schedule-edit-day-editor-5')).getByText('근무'));
  expect(mockSubmit).not.toHaveBeenCalled();
  expect(screen.getByText('사장님이 확인하면 근무표에 들어가요')).toBeTruthy();
  await act(async () => fireEvent.press(screen.getByLabelText(SEND)));
  expect(mockSubmit).toHaveBeenCalledTimes(1);
  const submitted = mockSubmit.mock.calls[0][0];
  expect(submitted).toHaveLength(7);
  expect(submitted.find((d: any) => d.day_of_week === 3)).toMatchObject({ start_time: '00:00:00', end_time: '19:00:00', is_working: true });
  // 다른 근무 요일 시간을 기본으로 넣는다.
  expect(submitted.find((d: any) => d.day_of_week === 5)).toMatchObject({ start_time: '00:00:00', end_time: '19:00:00', is_working: true });
  expect(submitted.find((d: any) => d.day_of_week === 4).is_working).toBe(false);
});
it('원래대로 되돌리면 보낼 것이 없어 요청 버튼을 숨긴다', async () => {
  await mount(); open(); setStartHour('11');
  expect(screen.getByLabelText(SEND)).toBeTruthy();
  setStartHour('10');
  expect(screen.queryByLabelText(SEND)).toBeNull();
});
it('고치는 중에만 나가기 확인을 켠다', async () => {
  await mount(); expect(lastLeaveWarn()).toBe(false);
  open(); setStartHour('11'); expect(lastLeaveWarn()).toBe(true);
});
it('미리보기에서는 고쳐도 실제로 보낼 수 없다', async () => {
  mockPreview = 'regular'; mockEmployeeId = 'e'; await mount(); open(); setStartHour('11');
  await act(async () => fireEvent.press(screen.getByLabelText('미리보기에서는 보낼 수 없어요')));
  expect(mockSubmit).not.toHaveBeenCalled();
});
it('최초 조회가 끝나기 전에는 근무 요일이나 요청 버튼을 보이지 않는다', async () => {
  let resolve!: () => void; mockRefetch.mockImplementation(() => new Promise<void>(yes => { resolve = yes; }));
  render(<ScheduleSettingsScreen />);
  expect(screen.getByLabelText('근무 요일 불러오는 중')).toBeTruthy();
  expect(screen.queryByLabelText(WED)).toBeNull();
  await act(async () => resolve());
  expect(screen.getByLabelText(WED)).toBeTruthy();
});
it('조회 실패를 보이고 다시 불러오면 복구한다', async () => {
  mockRefetch.mockRejectedValueOnce(new Error('조회 실패'));
  render(<ScheduleSettingsScreen />); await waitFor(() => expect(screen.getAllByText('근무 요일을 불러오지 못했어요').length).toBeGreaterThan(0));
  expect(screen.queryByLabelText(WED)).toBeNull();
  await act(async () => fireEvent.press(screen.getByLabelText('다시 불러오기')));
  expect(screen.getByLabelText(WED)).toBeTruthy();
});
it('매장이나 직원 미리보기가 바뀌면 펼친 요일과 고친 내용을 비운다', async () => {
  const view = await mount(); open(); setStartHour('11');
  mockStore = 'other-store'; view.rerender(<ScheduleSettingsScreen />);
  await waitFor(() => expect(screen.getByLabelText(WED)).toBeTruthy());
  expect(screen.queryByTestId('schedule-edit-day-editor-3')).toBeNull();
  expect(screen.queryByLabelText(SEND)).toBeNull();
  mockPreview = 'regular'; mockEmployeeId = 'other'; view.rerender(<ScheduleSettingsScreen />);
  await waitFor(() => expect(screen.getByLabelText(WED)).toBeTruthy());
  expect(screen.queryByTestId('schedule-edit-day-editor-3')).toBeNull();
});
it('새 근무표가 도착해도 고친 내용은 덮어쓰지 않는다', async () => {
  const view = await mount(); open(); setStartHour('11');
  mockSchedule = mockSchedule.map(day => ({ ...day, start_time: day.start_time && '08:00:00' })); view.rerender(<ScheduleSettingsScreen />);
  expect(screen.getByLabelText(/^수요일 11:00부터 19:00까지 근무/)).toBeTruthy();
});
it('요청 연타를 막고 실패하면 고친 내용을 남긴 채 그 자리에서 알린다', async () => {
  let reject!: (reason: Error) => void; mockSubmit.mockImplementation(() => new Promise((_yes, no) => { reject = no; }));
  await mount(); open(); setStartHour('11');
  fireEvent.press(screen.getByLabelText(SEND)); fireEvent.press(screen.getByLabelText(SEND));
  expect(mockSubmit).toHaveBeenCalledTimes(1);
  await act(async () => reject(new Error('제출 실패')));
  expect(screen.getByTestId('schedule-notice')).toHaveTextContent('요청하지 못했어요. 잠시 뒤 다시 보내 주세요.');
  expect(screen.getByLabelText(/^수요일 11:00부터/)).toBeTruthy();
});
it('계정에 연결된 직원이 없으면 근무 요일을 보이지 않는다', async () => {
  const view = await mount();
  mockUser = 'unlinked'; view.rerender(<ScheduleSettingsScreen />);
  expect(screen.getByText('연결된 직원 정보가 없어요')).toBeTruthy();
  expect(screen.queryByLabelText(WED)).toBeNull();
});
it('남은 근무는 확정 근무표로 계산하고 고친 내용은 세지 않는다', async () => {
  jest.useFakeTimers(); jest.setSystemTime(new Date('2026-11-11T09:59:00Z'));
  try {
    await mount();
    expect(screen.getByText('이번 주는 1일 더 근무해요')).toBeTruthy();
    open(); fireEvent.press(within(screen.getByTestId('schedule-edit-day-editor-3')).getByText('쉬는 날'));
    expect(screen.getByText('이번 주는 1일 더 근무해요')).toBeTruthy();
    act(() => jest.advanceTimersByTime(60000));
    expect(screen.getByText('이번 주 근무를 모두 마쳤어요')).toBeTruthy();
  } finally { jest.useRealTimers(); }
});
it('근무표가 없으면 근무를 마쳤다고 하지 않고 정하라고 안내한다', async () => {
  mockSchedule = [];
  render(<ScheduleSettingsScreen />);
  await waitFor(() => expect(screen.getByText('이번 주 근무 요일을 확인해 보세요')).toBeTruthy());
  expect(screen.queryByText('이번 주 근무를 모두 마쳤어요')).toBeNull();
  expect(screen.getByText('아직 정한 근무 요일이 없어요. 요일을 눌러 정해 주세요.')).toBeTruthy();
});
it('다른 화면에서 지정한 요일은 조회가 끝난 뒤 펼친다', async () => {
  mockRouteDay = '3'; await mount();
  expect(screen.getByTestId('schedule-edit-day-editor-3')).toBeTruthy();
  expect(screen.getByLabelText('시작 10:00')).toBeTruthy();
  open(); expect(screen.queryByTestId('schedule-edit-day-editor-3')).toBeNull();
});
it('잘못된 요일 값은 무시한다', async () => {
  mockRouteDay = '7'; await mount();
  expect(screen.queryByTestId('schedule-edit-day-editor-3')).toBeNull();
});
it('끝이 시작보다 이르면 다음 날로 보여 준다', async () => {
  await mount(); open(); setEndHour('02');
  expect(screen.getByLabelText('끝 다음 날 02:00')).toBeTruthy();
  expect(within(screen.getByTestId('schedule-day-3')).getByText('10:00–익일 02:00')).toBeTruthy();
});
it('시작과 끝이 같은 요일이 있으면 보내지 않는다', async () => {
  await mount(); open(); setEndHour('10');
  expect(screen.getAllByText(/시작과 끝이 같아요/).length).toBeGreaterThan(0);
  expect(screen.getByText('시작과 끝이 같은 요일을 먼저 고쳐 주세요')).toBeTruthy();
  await act(async () => fireEvent.press(screen.getByLabelText(SEND)));
  expect(mockSubmit).not.toHaveBeenCalled();
});
it('확인 기다리는 요청이 있으면 바뀌는 요일만 보이고 고치거나 새로 보낼 수 없다', async () => {
  mockPending = { id: 'pending', requested_at: new Date().toISOString(), days: [
    { day_of_week: 3, is_working: true, start_time: '12:00:00', end_time: '19:00:00' },
    { day_of_week: 4, is_working: false, start_time: null, end_time: null },
  ] };
  await mount();
  const card = screen.getByTestId('schedule-pending-card');
  expect(within(card).getByText('확인 기다리는 중')).toBeTruthy();
  expect(within(card).getByText('12:00–19:00')).toBeTruthy();
  expect(within(card).queryByText('목')).toBeNull();
  open();
  expect(screen.queryByTestId('schedule-edit-day-editor-3')).toBeNull();
  expect(screen.queryByLabelText(SEND)).toBeNull();
});
it('기다리는 요청이 있으면 지정한 요일로 들어와도 펼치지 않는다', async () => {
  mockPending = { id: 'pending' }; mockRouteDay = '3'; await mount();
  expect(screen.queryByTestId('schedule-edit-day-editor-3')).toBeNull();
});
it('근무표가 없고 기다리는 요청이 있으면 정하라는 안내를 보이지 않는다', async () => {
  mockSchedule = []; mockPending = { id: 'pending' };
  render(<ScheduleSettingsScreen />);
  await waitFor(() => expect(screen.getByText('확인 기다리는 중')).toBeTruthy());
  expect(screen.queryByText('아직 정한 근무 요일이 없어요. 요일을 눌러 정해 주세요.')).toBeNull();
});
it('보내면 고치던 상태를 풀어 같은 요청을 다시 보낼 수 없고, 확인 결과를 받으면 다시 고칠 수 있다', async () => {
  const view = await mount(); open(); setStartHour('11');
  mockSubmit.mockImplementation(async () => { mockPending = { id: 'new' }; });
  await act(async () => { fireEvent.press(screen.getByLabelText(SEND)); });
  expect(mockSubmit).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('schedule-notice')).toHaveTextContent('요청했어요. 사장님이 확인하면 근무표에 들어가요.');
  view.rerender(<ScheduleSettingsScreen />);
  expect(screen.getByText('확인 기다리는 중')).toBeTruthy();
  expect(screen.queryByLabelText(SEND)).toBeNull();
  open(); expect(screen.queryByTestId('schedule-edit-day-editor-3')).toBeNull();
  mockPending = null; view.rerender(<ScheduleSettingsScreen />);
  open(); expect(screen.getByTestId('schedule-edit-day-editor-3')).toBeTruthy();
});
it('점장 본인은 근무표 편집에서 바로 확인할 수 있다고 안내한다', async () => {
  mockManage = true; await mount(); open(); setStartHour('11');
  expect(screen.getByText('보낸 요청은 근무표 편집에서 바로 확인할 수 있어요')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByLabelText(SEND)); });
  expect(screen.getByTestId('schedule-notice')).toHaveTextContent(/근무표 편집에서 바로 확인할 수 있어요/);
});
it('반영되지 않은 지난 요청은 사장님 메모를 회색 안내로 보인다', async () => {
  mockLastReviewed = { id: 'r', status: 'rejected', review_note: '화요일은 사람이 많아요' };
  await mount();
  expect(within(screen.getByTestId('schedule-reject-note')).getByText(/화요일은 사람이 많아요/)).toBeTruthy();
});
it('앱이 앞으로 오면 고치는 중이 아닐 때만 확인 결과를 다시 받는다', async () => {
  const { AppState } = require('react-native');
  const listeners: ((s: string) => void)[] = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_e: any, cb: any) => { listeners.push(cb); return { remove: () => {} }; });
  await mount(); mockRefetch.mockClear();
  await act(async () => { listeners.forEach(cb => cb('active')); });
  expect(mockRefetch).toHaveBeenCalled();
  open(); setStartHour('11'); mockRefetch.mockClear();
  await act(async () => { listeners.forEach(cb => cb('active')); });
  expect(mockRefetch).not.toHaveBeenCalled();
});
it('화면에 처음 들어올 때 근무표를 한 번만 조회한다', async () => {
  await mount();
  await act(async () => {});
  expect(mockRefetch).toHaveBeenCalledTimes(1);
});
it('고치는 중에 다른 요청이 확인되면 고친 내용을 접고 확정 근무표로 돌아간다', async () => {
  const view = await mount(); open(); setStartHour('11');
  mockPending = { id: 'other' }; view.rerender(<ScheduleSettingsScreen />);
  expect(screen.getByText('확인 기다리는 중')).toBeTruthy();
  expect(screen.getByLabelText(WED)).toBeTruthy();
});
it('다른 요청 때문에 보내지 못하면 알리고 고친 내용을 접는다', async () => {
  const { UserFacingError } = require('../../lib/utils/error');
  const view = await mount(); open(); setStartHour('11');
  mockSubmit.mockImplementation(async () => { mockPending = { id: 'other' }; throw new UserFacingError('이미 승인 대기 중인 요청이 있어요. 처리된 뒤 다시 보내주세요.'); });
  await act(async () => { fireEvent.press(screen.getByLabelText(SEND)); });
  expect(screen.getByTestId('schedule-notice')).toHaveTextContent(/요청하지 못했어요\. 이미 승인 대기 중인 요청이 있어요/);
  view.rerender(<ScheduleSettingsScreen />);
  expect(screen.getByText('확인 기다리는 중')).toBeTruthy();
  expect(screen.getByLabelText(WED)).toBeTruthy();
});
it('근무표를 다시 받는 중에는 요청을 보내지 않는다', async () => {
  const view = await mount(); open(); setStartHour('11');
  mockLoading = true; view.rerender(<ScheduleSettingsScreen />);
  expect(screen.getByLabelText(SEND).props.accessibilityState.disabled).toBe(true);
  await act(async () => { fireEvent.press(screen.getByLabelText(SEND)); });
  expect(mockSubmit).not.toHaveBeenCalled();
});
