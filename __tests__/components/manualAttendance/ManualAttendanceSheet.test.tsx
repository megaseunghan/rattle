import { Alert } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ManualAttendanceSheet, type ManualAttendanceSheetProps } from '../../../lib/components/work/manual-attendance/ManualAttendanceSheet';

let mockCanWrite = true;
jest.mock('../../../lib/hooks/useScopedWriteGuard', () => ({ useScopedWriteGuard: () => () => mockCanWrite }));
let mockAuth = { store: { id: 's' }, user: { id: 'owner' }, devPreviewMode: 'self', permissionRevision: '1' };
jest.mock('../../../lib/contexts/AuthContext', () => ({ useAuth: () => mockAuth }));
jest.mock('../../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../../../lib/components/work/WorkSheet', () => ({ WorkSheet: ({ visible, title, children, footer, dirty, onClose }: any) => {
  const { Pressable, Text, View } = require('react-native');
  const { confirmDiscard } = require('../../../lib/utils/confirmDiscard');
  return visible ? <View testID="sheet"><Text>{title}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel="시트 닫기" onPress={() => (dirty ? confirmDiscard(onClose) : onClose())} />
    {children}{footer}</View> : null;
} }));
jest.mock('../../../lib/components/ClosingTimeWheel', () => ({ ClosingTimeWheel: ({ testID, onChange }: any) => {
  const { View } = require('react-native');
  return <View testID={testID} onChange={onChange} />;
} }));
const mockRecord = jest.fn();
jest.mock('../../../lib/hooks/usePayReductions', () => ({ useAttendanceChangeV2: () => ({ saving: false, review: jest.fn(), record: (...args: unknown[]) => mockRecord(...args) }) }));
const mockV1 = jest.fn();
jest.mock('../../../lib/services/attendance', () => ({ recordManualAttendance: (...args: unknown[]) => mockV1(...args) }));

const NOW = Date.parse('2026-12-04T04:00:00Z'); // 12-04 13:00 KST
const ok = (status: 'applied' | 'confirm_required' | 'confirm_sent', extra: Record<string, unknown> = {}) => ({
  status: 'success', data: { status, applied_punch_id: status === 'applied' ? 'p' : null, confirmation_id: status === 'confirm_sent' ? 'c1' : null,
    work_date: '2026-12-03', before_minutes: 300, after_minutes: 240, before_gross: 51_600, after_gross: 41_280, ...extra },
});
const fail = (code: string) => ({ status: 'server_rejected', error: { code, category: 'permission' } });

function setup(patch: Partial<ManualAttendanceSheetProps> = {}) {
  const props: ManualAttendanceSheetProps = {
    visible: true, employee: { id: 'e1', name: '이도윤' }, workDate: '2026-12-03', mode: 'clock_out',
    clockInAt: '2026-12-03T02:02:00Z', scheduleStart: '11:00', scheduleEnd: '17:00', onClose: jest.fn(), onSaved: jest.fn(), ...patch,
  };
  render(<ManualAttendanceSheet {...props} />);
  return props;
}
const reason = (text = '퇴근을 안 찍었어요') => fireEvent.changeText(screen.getByLabelText('사유'), text);
const save = async () => { await act(async () => { fireEvent.press(screen.getByRole('button', { name: '저장하기' })); }); };

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  mockAuth = { store: { id: 's' }, user: { id: 'owner' }, devPreviewMode: 'self', permissionRevision: '1' };
  mockCanWrite = true;
});
afterEach(() => jest.restoreAllMocks());

test('clock_out: 출근은 읽기 전용, 근무표 끝을 기본값으로 퇴근만 저장하고 닫은 뒤 onSaved', async () => {
  mockRecord.mockResolvedValue(ok('applied'));
  const props = setup();
  expect(screen.getByText('이도윤 님 12월 3일(목) 퇴근 시각')).toBeTruthy();
  expect(screen.getByText('11:02')).toBeTruthy();
  expect(screen.getByText('17:00')).toBeTruthy();
  expect(screen.getByRole('button', { name: '저장하기' })).toBeDisabled(); // 사유 필수
  reason();
  await save();
  expect(mockRecord).toHaveBeenCalledTimes(1);
  expect(mockRecord).toHaveBeenCalledWith({ p_store_id: 's', p_employee_id: 'e1', p_kind: 'clock_out', p_at: '2026-12-03T08:00:00.000Z',
    p_reason: '퇴근을 안 찍었어요', p_send_confirm: false });
  expect(props.onClose).toHaveBeenCalledTimes(1);
  expect(props.onSaved).toHaveBeenCalledTimes(1);
});

test('day: 출근 → 퇴근 두 번 저장한다', async () => {
  mockRecord.mockResolvedValue(ok('applied'));
  const props = setup({ mode: 'day', clockInAt: null });
  expect(screen.getByText('이도윤 님 12월 3일(목) 근무 기록')).toBeTruthy();
  reason('근무표대로 일했어요');
  await save();
  expect(mockRecord.mock.calls.map(call => [call[0].p_kind, call[0].p_at])).toEqual([
    ['clock_in', '2026-12-03T02:00:00.000Z'], ['clock_out', '2026-12-03T08:00:00.000Z'],
  ]);
  expect(props.onSaved).toHaveBeenCalledTimes(1);
});

test('day: 출근만 되고 퇴근이 실패하면 알리고 퇴근만 넣는 상태로 바꾼다(되돌리지 않음)', async () => {
  mockRecord.mockResolvedValueOnce(ok('applied')).mockResolvedValueOnce(fail('ATTENDANCE_INPUT_INVALID')).mockResolvedValueOnce(ok('applied'));
  const props = setup({ mode: 'day', clockInAt: null });
  reason();
  await save();
  expect(screen.getByText('출근 시각은 넣었어요. 퇴근 시각을 다시 넣어 주세요.')).toBeTruthy();
  expect(screen.getByText('이도윤 님 12월 3일(목) 퇴근 시각')).toBeTruthy();
  expect(props.onSaved).not.toHaveBeenCalled();
  await save();
  expect(mockRecord).toHaveBeenCalledTimes(3);
  expect(mockRecord.mock.calls[2][0]).toMatchObject({ p_kind: 'clock_out', p_at: '2026-12-03T08:00:00.000Z' });
  expect(props.onSaved).toHaveBeenCalledTimes(1);
});

test('퇴근이 출근보다 이르면 다음 날 퇴근으로 넣는다', async () => {
  mockRecord.mockResolvedValue(ok('applied'));
  setup({ mode: 'day', clockInAt: null, scheduleStart: '20:00', scheduleEnd: '02:00' });
  expect(screen.getByText('다음 날 02:00')).toBeTruthy();
  reason();
  await save();
  expect(mockRecord.mock.calls[1][0].p_at).toBe('2026-12-03T17:00:00.000Z');
});

test('아직 오지 않은 시각이면 저장을 끄고 안내한다', () => {
  setup({ workDate: '2026-12-04', clockInAt: '2026-12-04T01:00:00Z', scheduleEnd: '18:00' });
  reason();
  expect(screen.getByText('아직 오지 않은 시각이에요. 지금보다 이른 시각을 골라 주세요.')).toBeTruthy();
  expect(screen.getByRole('button', { name: '저장하기' })).toBeDisabled();
});

test('근무표가 없으면 비워 두고, 퇴근 줄을 눌러 시각을 고른다', () => {
  setup({ scheduleEnd: null });
  reason();
  expect(screen.getByRole('button', { name: '저장하기' })).toBeDisabled();
  fireEvent.press(screen.getByRole('button', { name: /^퇴근/ }));
  fireEvent(screen.getByTestId('manual-wheel-hour'), 'onChange', 15);
  expect(screen.getByText('15:00')).toBeTruthy();
  expect(screen.getByRole('button', { name: '저장하기' })).not.toBeDisabled();
});

test('confirm_required → 확인 요청 화면 → 보내기는 p_send_confirm=true로 다시 부르고 onSaved', async () => {
  mockRecord.mockResolvedValueOnce(ok('confirm_required')).mockResolvedValueOnce(ok('confirm_sent'));
  const props = setup();
  reason();
  await save();
  expect(screen.getByText('이도윤 님이 확인하면 반영돼요')).toBeTruthy();
  expect(screen.getByText('급여 −10,320원')).toBeTruthy();
  expect(props.onSaved).not.toHaveBeenCalled();
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: '확인 요청 보내기' })); });
  expect(mockRecord.mock.calls[1][0]).toMatchObject({ p_kind: 'clock_out', p_send_confirm: true });
  expect(screen.getByText('확인 요청을 보냈어요')).toBeTruthy();
  expect(props.onSaved).toHaveBeenCalledTimes(1);
  fireEvent.press(screen.getByRole('button', { name: '닫기' }));
  expect(props.onClose).toHaveBeenCalled();
});

test('not_ready(서버에 v2 없음) → 예전 함수로 그대로 저장한다', async () => {
  mockRecord.mockResolvedValue({ status: 'not_ready' });
  mockV1.mockResolvedValue({ status: 'success', data: 'p1' });
  const props = setup({ mode: 'day', clockInAt: null });
  reason();
  await save();
  expect(mockRecord).toHaveBeenCalledTimes(1); // 둘째부터는 바로 예전 함수
  expect(mockV1.mock.calls.map(call => call[0])).toEqual([
    { p_store_id: 's', p_employee_id: 'e1', p_kind: 'clock_in', p_at: '2026-12-03T02:00:00.000Z', p_reason: '퇴근을 안 찍었어요' },
    { p_store_id: 's', p_employee_id: 'e1', p_kind: 'clock_out', p_at: '2026-12-03T08:00:00.000Z', p_reason: '퇴근을 안 찍었어요' },
  ]);
  expect(props.onSaved).toHaveBeenCalledTimes(1);
});

test('결과를 모르면 안내하고 다시 누르지 못하게 한다', async () => {
  mockRecord.mockResolvedValue({ status: 'unknown', error: { code: 'ATTENDANCE_TIMEOUT', category: 'transport' } });
  const props = setup();
  reason();
  await save();
  expect(screen.getByText('저장됐는지 확인하지 못했어요. 새로고침해서 확인해 주세요.')).toBeTruthy();
  expect(screen.getByRole('button', { name: '저장하기' })).toBeDisabled();
  await save();
  expect(mockRecord).toHaveBeenCalledTimes(1);
  fireEvent.press(screen.getByRole('button', { name: '닫기' }));
  expect(props.onClose).toHaveBeenCalled();
  expect(props.onSaved).toHaveBeenCalledTimes(1); // 저장됐을 수 있어 닫을 때 다시 받게 한다
});

test('점장 본인 기록은 서버 거절 문구를 그대로 보이고 시트를 유지한다', async () => {
  mockRecord.mockResolvedValue(fail('ATTENDANCE_OWNER_REQUIRED'));
  const props = setup();
  reason();
  await save();
  expect(screen.getByText('점장 본인 기록은 사장님이 넣어요. 사장님에게 요청해 주세요.')).toBeTruthy();
  expect(props.onClose).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: '저장하기' })).not.toBeDisabled();
});

test('저장 중 연타해도 한 번만 보낸다', async () => {
  let resolve!: (value: unknown) => void;
  mockRecord.mockReturnValue(new Promise(r => { resolve = r; }));
  setup();
  reason();
  fireEvent.press(screen.getByRole('button', { name: '저장하기' }));
  fireEvent.press(screen.getByRole('button', { name: /저장/ }));
  await act(async () => { resolve(ok('applied')); });
  expect(mockRecord).toHaveBeenCalledTimes(1);
});

test('역할 미리보기에서는 저장하지 않는다', async () => {
  mockAuth = { ...mockAuth, devPreviewMode: 'staff' };
  setup();
  reason();
  expect(screen.getByText('미리보기에서는 기록을 넣을 수 없어요.')).toBeTruthy();
  expect(screen.getByRole('button', { name: '저장하기' })).toBeDisabled();
  await save();
  expect(mockRecord).not.toHaveBeenCalled();
});

test('적은 내용이 있으면 닫을 때 버릴지 묻는다', () => {
  const props = setup();
  fireEvent.press(screen.getByLabelText('시트 닫기'));
  expect(props.onClose).toHaveBeenCalledTimes(1);
  reason();
  fireEvent.press(screen.getByLabelText('시트 닫기'));
  expect(Alert.alert).toHaveBeenCalledWith('적은 내용을 버릴까요?', expect.any(String), expect.any(Array));
  expect(props.onClose).toHaveBeenCalledTimes(1);
});

test('저장을 기다리는 사이 권한·매장 범위가 바뀌면 결과 모름으로 두고 닫을 수 있다', async () => {
  let resolve!: (value: unknown) => void;
  mockRecord.mockReturnValue(new Promise(r => { resolve = r; }));
  const props = setup();
  reason();
  fireEvent.press(screen.getByRole('button', { name: '저장하기' }));
  mockCanWrite = false;
  await act(async () => { resolve(ok('applied')); });
  expect(screen.getByText('저장됐는지 확인하지 못했어요. 새로고침해서 확인해 주세요.')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: '닫기' }));
  expect(props.onClose).toHaveBeenCalled();
  expect(props.onSaved).toHaveBeenCalledTimes(1);
});

test('day: 출근은 되고 퇴근이 확인 요청이 필요하면 확인 화면으로 넘어가고, 보내지 않고 닫아도 다시 받게 onSaved를 한 번 부른다', async () => {
  mockRecord.mockResolvedValueOnce(ok('applied')).mockResolvedValueOnce(ok('confirm_required'));
  const props = setup({ mode: 'day', clockInAt: null });
  reason();
  await save();
  expect(screen.getByText('이도윤 님이 확인하면 반영돼요')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: '닫기' }));
  expect(props.onClose).toHaveBeenCalledTimes(1);
  expect(props.onSaved).toHaveBeenCalledTimes(1);
});

test('확인 요청 보내기 결과를 모르면 그렇게 알리고 다시 보내지 않게 한다', async () => {
  mockRecord.mockResolvedValueOnce(ok('confirm_required')).mockResolvedValueOnce({ status: 'unknown', error: { code: 'ATTENDANCE_TIMEOUT', category: 'transport' } });
  setup();
  reason();
  await save();
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: '확인 요청 보내기' })); });
  expect(screen.getByText(/보냈는지 확인하지 못했어요/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: '확인 요청 보내기' })).toBeNull();
});
