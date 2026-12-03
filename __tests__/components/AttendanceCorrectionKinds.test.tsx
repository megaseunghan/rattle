import { fireEvent, render, waitFor } from '@testing-library/react-native';
import CorrectionScreen from '../../app/attendance/correction';

const mockSubmit = jest.fn();
const mockReset = jest.fn();
let mockParams: Record<string, string | undefined> = {};
let mockOutcome = '';
const start = { id: 'original-in', kind: 'clock_in', punched_at: '2026-11-18T09:00:00+09:00', work_date: '2026-11-18' };
const end = { id: 'original-out', kind: 'clock_out', punched_at: '2026-11-18T12:00:00+09:00', work_date: '2026-11-18' };
jest.mock('expo-router', () => ({ router: { back: jest.fn(), push: jest.fn(), replace: jest.fn() }, useLocalSearchParams: () => mockParams }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ store: { id: 'store' }, user: { id: 'user' }, devPreviewMode: 'self', storeRole: 'employee' }) }));
jest.mock('../../lib/hooks/useEmployees', () => ({ useEmployees: () => ({ employees: [{ id: 'employee', user_id: 'user', is_active: true }], loading: false }) }));
jest.mock('../../lib/hooks/useAttendanceToday', () => ({ useAttendanceToday: () => ({ start, end, loading: false, error: '', refetch: jest.fn() }) }));
jest.mock('../../lib/hooks/useAttendanceCorrectionTarget', () => ({ useAttendanceCorrectionTarget: () => ({ row: start, loading: false, error: '' }) }));
jest.mock('../../lib/hooks/useAttendanceCorrections', () => ({ useAttendanceCorrections: () => ({ submit: mockSubmit, outcome: mockOutcome, resetOutcome: mockReset }) }));
jest.mock('../../lib/hooks/useConfirmLeave', () => ({ useConfirmLeave: jest.fn() }));
jest.mock('../../lib/components/ui', () => ({ AppBar: ({ title }: { title: string }) => { const { Text } = require('react-native'); return <Text>{title}</Text>; } }));
jest.mock('../../lib/components/ClosingTimeWheel', () => ({ ClosingTimeWheel: ({ testID, onChange }: any) => {
  const { Pressable, Text } = require('react-native');
  return <Pressable testID={testID} onPress={() => onChange(testID.endsWith('hour') ? 10 : 30)}><Text>wheel</Text></Pressable>;
} }));

beforeEach(() => { mockParams = {}; mockOutcome = ''; mockSubmit.mockReset(); mockReset.mockReset(); });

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

it('출근을 퇴근으로 바꾸면 원래 시각을 그대로 보낸다', async () => {
  mockParams = { punchId: 'original-in' };
  const view = render(<CorrectionScreen />);
  fireEvent.press(view.getByTestId('correction-mode-kind'));
  expect(view.getByText('출근을 퇴근으로 바꾸기')).toBeTruthy();
  fireEvent.changeText(view.getByLabelText('사유'), '퇴근할 때 출근으로 찍혔어요');
  fireEvent.press(view.getByTestId('correction-submit'));
  await waitFor(() => expect(mockSubmit).toHaveBeenCalledWith(expect.objectContaining({
    p_action: 'change', p_target_punch_id: 'original-in', p_kind: 'clock_out', p_time: '2026-11-18T09:00:00+09:00',
  })));
});

it('잘못 찍은 기록은 지우기 요청을 보낸다', async () => {
  mockParams = { punchId: 'original-in' };
  const view = render(<CorrectionScreen />);
  fireEvent.press(view.getByTestId('correction-mode-void'));
  fireEvent.changeText(view.getByLabelText('사유'), '두 번 찍었어요');
  fireEvent.press(view.getByText('지우기 요청하기'));
  await waitFor(() => expect(mockSubmit).toHaveBeenCalledWith(expect.objectContaining({ p_action: 'void', p_target_punch_id: 'original-in', p_time: null })));
});

it('사유가 없으면 보내지 않는다', () => {
  mockParams = { punchId: 'original-in' };
  const view = render(<CorrectionScreen />);
  fireEvent.press(view.getByTestId('correction-wheel-hour'));
  fireEvent.press(view.getByTestId('correction-submit'));
  expect(mockSubmit).not.toHaveBeenCalled();
});

it('결과를 모르면 다시 보내기 대신 요청 기록 보기를 안내한다', () => {
  mockParams = { punchId: 'original-in' };
  mockOutcome = 'unknown';
  const view = render(<CorrectionScreen />);
  expect(view.getByText('요청이 들어갔는지 확인하지 못했어요')).toBeTruthy();
  expect(view.getByText('요청 기록 보기')).toBeTruthy();
  expect(view.queryByTestId('correction-submit')).toBeNull();
});
