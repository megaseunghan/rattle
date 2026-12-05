import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';
import { CorrectionSheet } from '../../lib/components/work/store/CorrectionSheet';
import { useCorrectionReviewV2 } from '../../lib/components/work/store/useCorrectionReviewV2';
import { changeLine, consentNoteError, grossChangeText } from '../../lib/components/work/store/payReductionText';
import { payReductionWaitingCards, waitingReductions } from '../../lib/components/work/store/correctionCards';
import type { AttendanceCorrectionWithHistory } from '../../types';
import type { PayReductionRequestV2 } from '../../lib/types/payrollAbsence';

jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../../lib/components/work/WorkSheet', () => ({ WorkSheet: ({ visible, title, children }: any) => {
  const { Text, View } = require('react-native');
  return visible ? <View testID="sheet"><Text>{title}</Text>{children}</View> : null;
} }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ store: { id: 's' }, user: { id: 'owner' }, permissionRevision: '1' }) }));
let mockCanWrite = true;
jest.mock('../../lib/hooks/useScopedWriteGuard', () => ({ useScopedWriteGuard: () => () => mockCanWrite }));
const mockV2Review = jest.fn();
jest.mock('../../lib/hooks/usePayReductions', () => ({ useAttendanceChangeV2: () => ({ saving: false, review: (...args: unknown[]) => mockV2Review(...args), record: jest.fn() }) }));
const mockV1Review = jest.fn();
const mockV1Reset = jest.fn();
let mockV1State = { id: '', outcome: '' };
jest.mock('../../lib/hooks/useStoreWork', () => ({ useCorrectionReview: () => ({ ...mockV1State, review: (...args: unknown[]) => mockV1Review(...args), reset: mockV1Reset }) }));

const change = (status: 'applied' | 'confirm_required' | 'confirm_sent', extra: Record<string, unknown> = {}) => ({
  status: 'success', data: { status, applied_punch_id: null, confirmation_id: status === 'confirm_sent' ? 'c1' : null,
    before_minutes: 300, after_minutes: 240, before_gross: 51_600, after_gross: 41_280, ...extra },
});
const refresh = jest.fn(async () => undefined);

beforeEach(() => {
  jest.clearAllMocks();
  mockCanWrite = true;
  mockV1State = { id: '', outcome: '' };
  mockV1Review.mockResolvedValue(undefined);
});

describe('정정 승인 세 갈래(O9)', () => {
  test('applied: 지금과 같이 승인 결과만 남긴다', async () => {
    mockV2Review.mockResolvedValue(change('applied'));
    const { result } = renderHook(() => useCorrectionReviewV2(refresh));
    await act(async () => { await result.current.review('r1', true, ''); });
    expect(mockV2Review).toHaveBeenCalledWith({ p_request_id: 'r1', p_approve: true, p_note: null, p_send_confirm: false });
    expect(result.current).toMatchObject({ id: 'r1', outcome: 'approved', preview: null });
    expect(mockV1Review).not.toHaveBeenCalled();
  });
  test('confirm_required → 전·후를 받아 두고, 확인 요청 보내기는 p_send_confirm=true로 다시 부른다', async () => {
    mockV2Review.mockResolvedValueOnce(change('confirm_required')).mockResolvedValueOnce(change('confirm_sent'));
    const { result } = renderHook(() => useCorrectionReviewV2(refresh));
    await act(async () => { await result.current.review('r1', true, ''); });
    expect(result.current.outcome).toBe('confirm_required');
    expect(result.current.preview).toEqual({ before_minutes: 300, after_minutes: 240, before_gross: 51_600, after_gross: 41_280 });
    await act(async () => { await result.current.sendConfirm('r1'); });
    expect(mockV2Review).toHaveBeenLastCalledWith({ p_request_id: 'r1', p_approve: true, p_note: null, p_send_confirm: true });
    expect(result.current.outcome).toBe('confirm_sent');
  });
  test('확인 요청 보내기는 처음 승인할 때 적은 메모를 그대로 넘긴다', async () => {
    mockV2Review.mockResolvedValueOnce(change('confirm_required')).mockResolvedValueOnce(change('confirm_sent'));
    const { result } = renderHook(() => useCorrectionReviewV2(refresh));
    await act(async () => { await result.current.review('r1', true, ' 퇴근 시각 확인함 '); });
    await act(async () => { await result.current.sendConfirm('r1'); });
    expect(mockV2Review).toHaveBeenLastCalledWith({ p_request_id: 'r1', p_approve: true, p_note: '퇴근 시각 확인함', p_send_confirm: true });
  });
  test('서버가 확인 필요 오류로만 알려 와도(전·후 없음) confirm_required로 둔다', async () => {
    mockV2Review.mockResolvedValue({ status: 'server_rejected', error: { code: 'PAY_REDUCTION_CONFIRM_REQUIRED', category: 'conflict' } });
    const { result } = renderHook(() => useCorrectionReviewV2(refresh));
    await act(async () => { await result.current.review('r1', true, ''); });
    expect(result.current).toMatchObject({ outcome: 'confirm_required', preview: null });
  });
  test('not_ready(서버에 v2 없음) → 예전 v1 흐름으로 그대로 처리하고 v1 결과를 보인다', async () => {
    mockV2Review.mockResolvedValue({ status: 'not_ready' });
    const { result, rerender } = renderHook(() => useCorrectionReviewV2(refresh));
    await act(async () => { await result.current.review('r1', false, ' 근무표와 달라요 '); });
    expect(mockV1Review).toHaveBeenCalledWith('r1', false, ' 근무표와 달라요 ');
    mockV1State = { id: 'r1', outcome: 'rejected' };
    rerender({});
    expect(result.current).toMatchObject({ id: 'r1', outcome: 'rejected' });
  });
  test('거절·결과 모름은 다시 쓰지 않고 목록만 다시 받는다', async () => {
    mockV2Review.mockResolvedValue({ status: 'server_rejected', error: { code: 'ATTENDANCE_OWNER_REQUIRED', category: 'forbidden' } });
    const { result } = renderHook(() => useCorrectionReviewV2(refresh));
    await act(async () => { await result.current.review('r1', true, ''); });
    expect(result.current.outcome).toBe('forbidden');
    expect(refresh).toHaveBeenCalled();
    expect(mockV2Review).toHaveBeenCalledTimes(1);
  });
  test('미리보기 등으로 쓸 수 없으면 보내지 않는다', async () => {
    mockCanWrite = false;
    const { result } = renderHook(() => useCorrectionReviewV2(refresh));
    await act(async () => { await result.current.review('r1', true, ''); });
    expect(mockV2Review).not.toHaveBeenCalled();
  });
});

describe('감액 정정 문구', () => {
  test('금액·분을 모르면 그 줄을 만들지 않는다', () => {
    const known = { before_minutes: 300, after_minutes: 240, before_gross: 51_600, after_gross: 41_280 };
    expect(changeLine('2026-12-03', known)).toBe('12월 3일(목) 근무 5시간 → 고친 뒤 4시간');
    expect(grossChangeText(known)).toBe('급여 −10,320원');
    expect(grossChangeText({ ...known, after_gross: null })).toBeNull();
    expect(changeLine('2026-12-03', { ...known, before_minutes: null })).toBe('12월 3일(목)');
  });
  test('동의 메모는 1~1000자', () => {
    expect(consentNoteError('  ')).toBe('어떻게 동의를 받았는지 적어 주세요.');
    expect(consentNoteError('직접 설명함')).toBeNull();
    expect(consentNoteError('가'.repeat(1001))).toBe('메모는 1000자까지 적을 수 있어요.');
  });
});

const correction = {
  id: 'r1', store_id: 's', employee_id: 'e1', action: 'change', kind: 'clock_out', requested_time: '2026-12-03T07:00:00Z', reason: '퇴근 시각이 달라요',
  created_at: '2026-12-04T01:00:00Z', employee: { name: '이도윤' }, original_snapshot: { kind: 'clock_out', work_date: '2026-12-03', punched_at: '2026-12-03T08:00:00Z' },
} as unknown as AttendanceCorrectionWithHistory;
const waitingRow = {
  id: 'w1', employee_id: 'e2', employee_name: '한지우', work_date: '2026-11-20', before_minutes: 480, after_minutes: 420,
  before_gross: null, after_gross: null, reason: null, status: 'pending', requested_at: '2026-12-01T00:00:00Z', is_mine: false,
} as PayReductionRequestV2;
const sheetProps = (overrides: Partial<React.ComponentProps<typeof CorrectionSheet>> = {}) => ({
  visible: true, rows: [correction], managerEmployeeId: null, isOwner: true,
  outcome: { id: '', outcome: '' as const, preview: null }, onReview: jest.fn(), onSendConfirm: jest.fn(), onDismissConfirm: jest.fn(), onClose: jest.fn(), ...overrides,
});

test('confirm_required면 시트를 닫지 않고 확인 요청 화면을 보이고, 보내면 확인 요청을 보냈어요로 끝난다', () => {
  const props = sheetProps({ outcome: { id: 'r1', outcome: 'confirm_required', preview: { before_minutes: 300, after_minutes: 240, before_gross: 51_600, after_gross: 41_280 } } });
  const view = render(<CorrectionSheet {...props} />);
  expect(screen.getByText('이도윤 님이 확인하면 반영돼요')).toBeTruthy();
  expect(screen.getByText('12월 3일(목) 근무 5시간 → 고친 뒤 4시간')).toBeTruthy();
  expect(screen.getByText('급여 −10,320원')).toBeTruthy();
  expect(screen.getByText('확인 전까지 그 달 급여는 그대로예요.')).toBeTruthy();
  fireEvent.press(screen.getByText('확인 요청 보내기'));
  expect(props.onSendConfirm).toHaveBeenCalledWith('r1');
  view.rerender(<CorrectionSheet {...props} rows={[]} outcome={{ id: 'r1', outcome: 'confirm_sent', preview: null }} />);
  expect(screen.getByText('확인 요청을 보냈어요')).toBeTruthy();
  expect(screen.queryByText('확인 요청 보내기')).toBeNull();
  fireEvent.press(screen.getByText('닫기'));
  expect(props.onDismissConfirm).toHaveBeenCalled();
  expect(screen.getByText('출퇴근 정정 요청 0건')).toBeTruthy();
});

test('금액을 모르면 확인 요청 화면에서 금액 줄을 감춘다', () => {
  render(<CorrectionSheet {...sheetProps({ outcome: { id: 'r1', outcome: 'confirm_required', preview: { before_minutes: 300, after_minutes: 240, before_gross: null, after_gross: null } } })} />);
  expect(screen.queryByText(/^급여/)).toBeNull();
  expect(screen.queryByText(/0원/)).toBeNull();
});

test('직원 확인을 기다리는 정정에 관리자가 직접 받은 동의를 사유와 함께 기록한다', async () => {
  const onConsent = jest.fn(async () => ({ refreshRequired: false, status: 'admin_recorded' as const }));
  render(<CorrectionSheet {...sheetProps({ rows: [], waiting: { rows: [waitingRow], failed: false, saving: false, onRetry: jest.fn(), onConsent } })} />);
  expect(screen.getByText('직원 확인을 기다려요 1건')).toBeTruthy();
  expect(screen.queryByText(/^급여/)).toBeNull();
  fireEvent.press(screen.getByText('직원에게 직접 동의를 받았어요'));
  expect(screen.getByRole('button', { name: '기록하기' })).toBeDisabled();
  fireEvent.changeText(screen.getByLabelText('동의 받은 방법'), '12월 5일 매장에서 직접 설명하고 동의받음');
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: '기록하기' })); });
  expect(onConsent).toHaveBeenCalledWith('w1', '12월 5일 매장에서 직접 설명하고 동의받음');
  expect(screen.getByText('동의를 받았다고 적고 급여에 반영했어요.')).toBeTruthy();
});

test('동의 기록 실패는 서비스 문구로 그 줄에 보인다', async () => {
  const { UserFacingError } = jest.requireActual('../../lib/utils/error');
  const onConsent = jest.fn(async () => { throw new UserFacingError('이 정정은 처리할 수 없어요. 화면을 새로고침한 뒤 다시 확인해 주세요.'); });
  render(<CorrectionSheet {...sheetProps({ rows: [], waiting: { rows: [waitingRow], failed: false, saving: false, onRetry: jest.fn(), onConsent } })} />);
  fireEvent.press(screen.getByText('직원에게 직접 동의를 받았어요'));
  fireEvent.changeText(screen.getByLabelText('동의 받은 방법'), '직접 설명함');
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: '기록하기' })); });
  expect(screen.getByText('이 정정은 처리할 수 없어요. 화면을 새로고침한 뒤 다시 확인해 주세요.')).toBeTruthy();
});

test('대기 목록: 사장은 모두, 점장은 본인 것을 빼고, 카드는 있을 때만 만든다', () => {
  const mine = { ...waitingRow, id: 'w2', is_mine: true };
  const done = { ...waitingRow, id: 'w3', status: 'confirmed' as const };
  expect(waitingReductions([waitingRow, mine, done], true).map(row => row.id)).toEqual(['w1', 'w2']);
  expect(waitingReductions([waitingRow, mine, done], false).map(row => row.id)).toEqual(['w1']);
  expect(payReductionWaitingCards(0, jest.fn())).toEqual([]);
  expect(payReductionWaitingCards(2, jest.fn())[0].title).toBe('직원 확인을 기다리는 정정 2건');
});

test('전·후 미리보기를 받지 못해도 확인 요청 화면을 열고 보낼 수 있다(시간·금액 줄만 감춘다)', () => {
  const props = sheetProps({ outcome: { id: 'r1', outcome: 'confirm_required', preview: null } });
  render(<CorrectionSheet {...props} />);
  expect(screen.getByText('이도윤 님이 확인하면 반영돼요')).toBeTruthy();
  expect(screen.queryByText(/고친 뒤/)).toBeNull();
  expect(screen.queryByText(/^급여/)).toBeNull();
  fireEvent.press(screen.getByText('확인 요청 보내기'));
  expect(props.onSendConfirm).toHaveBeenCalledWith('r1');
});

test('동의를 기록했는데 그사이 기록이 바뀌어 취소됐으면 취소 문구를 보인다', async () => {
  const onConsent = jest.fn(async () => ({ refreshRequired: false, status: 'cancelled' as const }));
  const view = render(<CorrectionSheet {...sheetProps({ rows: [], waiting: { rows: [waitingRow], failed: false, saving: false, onRetry: jest.fn(), onConsent } })} />);
  fireEvent.press(screen.getByText('직원에게 직접 동의를 받았어요'));
  fireEvent.changeText(screen.getByLabelText('동의 받은 방법'), '직접 설명함');
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: '기록하기' })); });
  expect(screen.getByText('기록이 그사이에 바뀌어 정정이 취소됐어요. 목록을 다시 확인해 주세요.')).toBeTruthy();
  expect(screen.queryByText(/급여에 반영했어요/)).toBeNull();
  // 다시 받은 목록에서 그 건이 빠져도 취소 문구는 남는다
  view.rerender(<CorrectionSheet {...sheetProps({ rows: [], waiting: { rows: [], failed: false, saving: false, onRetry: jest.fn(), onConsent } })} />);
  expect(screen.getByText('기록이 그사이에 바뀌어 정정이 취소됐어요. 목록을 다시 확인해 주세요.')).toBeTruthy();
});

test('동의는 기록했지만 다시 받지 못하면 그 사실을 덧붙인다', async () => {
  const onConsent = jest.fn(async () => ({ refreshRequired: true, status: 'admin_recorded' as const }));
  render(<CorrectionSheet {...sheetProps({ rows: [], waiting: { rows: [waitingRow], failed: false, saving: false, onRetry: jest.fn(), onConsent } })} />);
  fireEvent.press(screen.getByText('직원에게 직접 동의를 받았어요'));
  fireEvent.changeText(screen.getByLabelText('동의 받은 방법'), '직접 설명함');
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: '기록하기' })); });
  expect(screen.getByText('동의를 받았다고 적고 급여에 반영했어요. 바뀐 내용을 불러오지 못했어요.')).toBeTruthy();
});
