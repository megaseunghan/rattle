import { fireEvent, render, waitFor } from '@testing-library/react-native';
import CorrectionScreen from '../../app/attendance/correction';

const mockSubmit = jest.fn();
const mockReset = jest.fn();
let mockParams: Record<string, string | undefined> = {};
let mockOutcome = '';
let mockTargetRow: any = null;
let mockRows: any[] = [];
let mockRequestsLoading = false;
let mockRequestsError = '';
const mockRequestsRefetch = jest.fn();
const start = { id: 'original-in', kind: 'clock_in', punched_at: '2026-11-18T09:00:00+09:00', work_date: '2026-11-18' };
const end = { id: 'original-out', kind: 'clock_out', punched_at: '2026-11-18T12:00:00+09:00', work_date: '2026-11-18' };
jest.mock('expo-router', () => ({ router: { back: jest.fn(), push: jest.fn(), replace: jest.fn() }, useLocalSearchParams: () => mockParams }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ store: { id: 'store' }, user: { id: 'user' }, devPreviewMode: 'self', storeRole: 'employee' }) }));
jest.mock('../../lib/hooks/useEmployees', () => ({ useEmployees: () => ({ employees: [{ id: 'employee', user_id: 'user', is_active: true }], loading: false }) }));
jest.mock('../../lib/hooks/useAttendanceToday', () => ({ useAttendanceToday: () => ({ start, end, loading: false, error: '', refetch: jest.fn() }) }));
jest.mock('../../lib/hooks/useAttendanceCorrectionTarget', () => ({ useAttendanceCorrectionTarget: () => ({ row: mockTargetRow, loading: false, error: '' }) }));
jest.mock('../../lib/hooks/useAttendanceCorrections', () => ({ useAttendanceCorrections: () => ({ submit: mockSubmit, outcome: mockOutcome, resetOutcome: mockReset, rows: mockRows, loading: mockRequestsLoading, error: mockRequestsError, refetch: mockRequestsRefetch }) }));
jest.mock('../../lib/hooks/useConfirmLeave', () => ({ useConfirmLeave: jest.fn() }));
jest.mock('../../lib/components/ui', () => ({ AppBar: ({ title, onBack }: { title: string; onBack: () => void }) => {
  const { Pressable, Text, View } = require('react-native');
  return <View><Pressable accessibilityLabel="뒤로" onPress={onBack}><Text>‹</Text></Pressable><Text>{title}</Text></View>;
} }));
jest.mock('../../lib/components/ClosingTimeWheel', () => ({ ClosingTimeWheel: ({ testID, onChange }: any) => {
  const { Pressable, Text } = require('react-native');
  return <Pressable testID={testID} onPress={() => onChange(testID.endsWith('hour') ? 10 : 30)}><Text>wheel</Text></Pressable>;
} }));

beforeEach(() => { mockParams = {}; mockOutcome = ''; mockTargetRow = end; mockRows = []; mockRequestsLoading = false; mockRequestsError = ''; mockRequestsRefetch.mockReset(); mockSubmit.mockReset(); mockReset.mockReset(); });

it('값 없이 열면 오늘 출근·퇴근 줄에서 고른다', async () => {
  const view = render(<CorrectionScreen />);
  expect(view.getByText('출퇴근 기록 고치기')).toBeTruthy();
  fireEvent.press(view.getByLabelText('퇴근 수정 요청'));
  expect(view.getByText('퇴근 시각 고치기')).toBeTruthy();
  fireEvent.press(view.getByTestId('correction-wheel-hour'));
  fireEvent.changeText(view.getByLabelText('사유'), '마감 정리하느라 늦게 찍었어요');
  fireEvent.press(view.getByTestId('correction-submit'));
  await waitFor(() => expect(mockSubmit).toHaveBeenCalledWith(expect.objectContaining({
    p_action: 'change', p_target_punch_id: 'original-out', p_kind: 'clock_out', p_time: '2026-11-18T01:00:00.000Z',
  })));
});

it('퇴근 기록 알림은 바로 고치고, 퇴근을 출근으로 바꾸면 원래 시각을 그대로 보낸다', async () => {
  mockParams = { punchId: 'original-out' };
  const view = render(<CorrectionScreen />);
  fireEvent.press(view.getByTestId('correction-mode-kind'));
  expect(view.getByText('퇴근을 출근으로 바꾸기')).toBeTruthy();
  fireEvent.changeText(view.getByLabelText('사유'), '출근할 때 퇴근으로 찍혔어요');
  fireEvent.press(view.getByTestId('correction-submit'));
  await waitFor(() => expect(mockSubmit).toHaveBeenCalledWith(expect.objectContaining({
    p_action: 'change', p_target_punch_id: 'original-out', p_kind: 'clock_in', p_time: '2026-11-18T12:00:00+09:00',
  })));
});

it('퇴근 누락 알림(짝 없는 출근)은 그날 줄에서 빠진 퇴근을 추가한다', async () => {
  mockParams = { punchId: 'original-in' };
  mockTargetRow = start;
  const view = render(<CorrectionScreen />);
  expect(view.getByText('11월 18일 수요일')).toBeTruthy();
  fireEvent.press(view.getByLabelText('퇴근 추가 요청'));
  expect(view.getByText('퇴근 기록 추가 요청')).toBeTruthy();
  fireEvent.changeText(view.getByLabelText('사유'), '퇴근 QR을 못 찍었어요');
  fireEvent.press(view.getByTestId('correction-submit'));
  await waitFor(() => expect(mockSubmit).toHaveBeenCalledWith(expect.objectContaining({
    p_action: 'add', p_target_punch_id: null, p_kind: 'clock_out', p_time: '2026-11-18T08:00:00.000Z',
  })));
});

it('확인을 기다리는 요청이 있는 줄은 다시 고르지 못한다', () => {
  mockRows = [{ id: 'p', status: 'pending', action: 'change', target_punch_id: 'original-out', kind: 'clock_out', requested_time: '2026-11-18T12:30:00+09:00' }];
  const view = render(<CorrectionScreen />);
  expect(view.getByText('확인 대기')).toBeTruthy();
  expect(view.queryByLabelText('퇴근 수정 요청')).toBeNull();
  expect(view.getByLabelText('출근 수정 요청')).toBeTruthy();
});

it('뒤로 갔다 다시 골라도 적던 사유가 남는다', () => {
  const view = render(<CorrectionScreen />);
  fireEvent.press(view.getByLabelText('퇴근 수정 요청'));
  fireEvent.changeText(view.getByLabelText('사유'), '늦게 찍었어요');
  fireEvent.press(view.getByLabelText('뒤로'));
  fireEvent.press(view.getByLabelText('퇴근 수정 요청'));
  expect(view.getByLabelText('사유').props.value).toBe('늦게 찍었어요');
});

it('잘못 찍은 기록은 지우기 요청을 보낸다', async () => {
  mockParams = { punchId: 'original-out' };
  const view = render(<CorrectionScreen />);
  fireEvent.press(view.getByTestId('correction-mode-void'));
  fireEvent.changeText(view.getByLabelText('사유'), '두 번 찍었어요');
  fireEvent.press(view.getByText('지우기 요청하기'));
  await waitFor(() => expect(mockSubmit).toHaveBeenCalledWith(expect.objectContaining({ p_action: 'void', p_target_punch_id: 'original-out', p_time: null })));
});

it('사유가 없으면 보내지 않는다', () => {
  mockParams = { punchId: 'original-out' };
  const view = render(<CorrectionScreen />);
  fireEvent.press(view.getByTestId('correction-wheel-hour'));
  fireEvent.press(view.getByTestId('correction-submit'));
  expect(mockSubmit).not.toHaveBeenCalled();
});

it('결과를 모르면 다시 보내기 대신 요청 기록 보기를 안내한다', () => {
  mockParams = { punchId: 'original-out' };
  mockOutcome = 'unknown';
  const view = render(<CorrectionScreen />);
  expect(view.getByText('앞서 보낸 요청이 처리됐는지 확인하지 못했어요')).toBeTruthy();
  expect(view.getByText('요청 기록 보기')).toBeTruthy();
  expect(view.queryByTestId('correction-submit')).toBeNull();
});

it('고치는 기록에 확인 대기 요청이 늦게 보이면 보내기 대신 요청 기록 보기를 안내한다', () => {
  mockParams = { punchId: 'original-in' };
  mockTargetRow = start;
  const view = render(<CorrectionScreen />);
  fireEvent.press(view.getByLabelText('퇴근 추가 요청'));
  expect(view.getByTestId('correction-submit')).toBeTruthy();
  mockRows = [{ id: 'late', status: 'pending', action: 'add', target_punch_id: null, kind: 'clock_out', requested_time: '2026-11-18T17:00:00+09:00' }];
  view.rerender(<CorrectionScreen />);
  expect(view.getByText('확인을 기다리는 요청이 있어요')).toBeTruthy();
  expect(view.queryByTestId('correction-submit')).toBeNull();
});

it('요청 목록을 받기 전이거나 받지 못하면 줄을 고르지 못한다', () => {
  mockRequestsLoading = true;
  const view = render(<CorrectionScreen />);
  expect(view.queryByLabelText('퇴근 수정 요청')).toBeNull();
  mockRequestsLoading = false; mockRequestsError = '실패';
  view.rerender(<CorrectionScreen />);
  expect(view.queryByLabelText('퇴근 수정 요청')).toBeNull();
  fireEvent.press(view.getByText('다시 시도'));
  expect(mockRequestsRefetch).toHaveBeenCalled();
});

it('다음 날 오후의 퇴근 추가 요청은 이 근무일의 빠진 퇴근으로 보지 않는다', () => {
  mockParams = { punchId: 'original-in' };
  mockTargetRow = start;
  mockRows = [{ id: 'n', status: 'pending', action: 'add', target_punch_id: null, kind: 'clock_out', requested_time: '2026-11-19T18:00:00+09:00' }];
  const view = render(<CorrectionScreen />);
  expect(view.queryByText('확인 대기')).toBeNull();
  expect(view.getByLabelText('퇴근 추가 요청')).toBeTruthy();
  mockRows = [{ id: 'n', status: 'pending', action: 'add', target_punch_id: null, kind: 'clock_out', requested_time: '2026-11-19T01:30:00+09:00' }];
  view.rerender(<CorrectionScreen />);
  expect(view.getByText('확인 대기')).toBeTruthy();
});

it('예전 추가 링크도 요청 목록을 받지 못하면 고치기를 열지 않는다', () => {
  mockParams = { addAt: '2026-11-18T09:00:00+09:00', addKind: 'clock_in' };
  mockRequestsError = '실패';
  const view = render(<CorrectionScreen />);
  expect(view.queryByTestId('correction-submit')).toBeNull();
  fireEvent.press(view.getByText('다시 시도'));
  expect(mockRequestsRefetch).toHaveBeenCalled();
});
