import { fireEvent, render, screen } from '@testing-library/react-native';
import CorrectionsScreen from '../../app/attendance/corrections';

const mockCancel = jest.fn(), mockRefetch = jest.fn();
let mockState: any;
let mockMode = 'self';
jest.mock('expo-router', () => ({ router: { back: jest.fn() } }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user' }, devPreviewMode: mockMode, devPreviewEmployeeId: null }) }));
jest.mock('../../lib/hooks/useEmployees', () => ({ useEmployees: () => ({ employees: [{ id: 'employee', user_id: 'user', is_active: true }] }) }));
jest.mock('../../lib/hooks/useAttendanceCorrections', () => ({ useAttendanceCorrections: () => mockState }));
jest.mock('../../lib/components/ui', () => ({ AppBar: ({ title }: { title: string }) => { const { Text } = require('react-native'); return <Text>{title}</Text>; } }));

const kst = (date: string, time: string) => new Date(`${date}T${time}:00+09:00`).toISOString();
const row = (overrides: Record<string, unknown>) => ({
  id: 'r1', action: 'change', target_punch_id: 'p1', kind: 'clock_out', requested_time: kst('2026-12-01', '18:05'), reason: '마감 정리',
  status: 'pending', original_snapshot: { punch_id: 'p1', kind: 'clock_out', punched_at: kst('2026-12-01', '17:42'), work_date: '2026-12-01', source: 'qr' },
  created_at: kst('2026-12-01', '20:00'), review_note: null, ...overrides,
});
beforeEach(() => {
  mockCancel.mockReset(); mockRefetch.mockReset(); mockMode = 'self';
  mockState = { rows: [row({}), row({ id: 'r2', status: 'rejected', review_note: '근무표와 같아요' })], loading: false, error: '', outcome: '', refetch: mockRefetch, cancel: mockCancel };
});

it('확인 기다리는 요청과 지난 요청을 나누고 답변을 보인다', () => {
  render(<CorrectionsScreen />);
  expect(screen.getByText('출퇴근 정정 요청 내역')).toBeTruthy();
  expect(screen.getByText('확인 기다리는 요청')).toBeTruthy();
  expect(screen.getByText('1건')).toBeTruthy();
  expect(screen.getByText('지난 요청')).toBeTruthy();
  expect(screen.getByText('근무표와 같아요')).toBeTruthy();
  expect(screen.getAllByText('18:05')).toHaveLength(2);
  expect(screen.getAllByLabelText('원래 17:42')).toHaveLength(2);
});

it('요청 취소는 가운데 확인 창에서 한 번 더 묻는다', () => {
  render(<CorrectionsScreen />);
  fireEvent.press(screen.getByText('요청 취소'));
  expect(mockCancel).not.toHaveBeenCalled();
  expect(screen.getByText('12월 1일 퇴근 18:05 요청만 취소해요. 지금 출퇴근 기록은 그대로예요.')).toBeTruthy();
  fireEvent.press(screen.getByText('요청 취소하기'));
  expect(mockCancel).toHaveBeenCalledWith('r1');
});

it('미리보기에서는 요청 취소를 보이지 않는다', () => {
  mockMode = 'regular';
  render(<CorrectionsScreen />);
  expect(screen.queryByText('요청 취소')).toBeNull();
});

it('빈 목록·불러오기 실패를 따로 보인다', () => {
  mockState = { ...mockState, rows: [] };
  const view = render(<CorrectionsScreen />);
  expect(screen.getByText('아직 정정 요청한 기록이 없어요')).toBeTruthy();
  mockState = { ...mockState, error: '실패' };
  view.rerender(<CorrectionsScreen />);
  fireEvent.press(screen.getByText('다시 불러오기'));
  expect(mockRefetch).toHaveBeenCalled();
});
