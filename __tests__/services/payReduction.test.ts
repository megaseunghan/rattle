import {
  getPayReductionRequests, PAY_REDUCTION_ERROR_MESSAGES, PAY_REDUCTION_OUTCOME_MESSAGES, payReductionErrorMessage, recordPayReductionConsent, respondPayReduction,
} from '../../lib/services/payReduction';
import { NOT_READY_MESSAGE } from '../../lib/services/absenceRpc';

const mockRpc = jest.fn();
jest.mock('../../lib/supabase', () => ({ supabase: { rpc: (...args: unknown[]) => mockRpc(...args) } }));

beforeEach(() => { mockRpc.mockReset().mockResolvedValue({ data: null, error: null }); });

const row = { id: 'c', employee_id: 'e', employee_name: '김', work_date: '2027-01-04', before_minutes: 300, after_minutes: 240,
  before_gross: 50000, after_gross: 40000, reason: '퇴근 시각 정정', status: 'pending', requested_at: '2027-02-02T01:00:00Z', is_mine: true };

test('정정 확인 목록: 숫자 칸을 숫자로, 서버 적용 전이면 빈 목록', async () => {
  mockRpc.mockResolvedValueOnce({ data: [{ ...row, before_gross: '50000' }], error: null });
  expect(await getPayReductionRequests('s')).toEqual([row]);
  expect(mockRpc).toHaveBeenCalledWith('get_pay_reduction_requests', { p_store_id: 's' });
  mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'x' } });
  expect(await getPayReductionRequests('s')).toEqual([]);
});

test('동의·거절과 관리자 기록은 계약 인자로 부르고 상태를 돌려준다', async () => {
  mockRpc.mockResolvedValueOnce({ data: { status: 'confirmed' }, error: null });
  expect(await respondPayReduction('c', true)).toEqual({ status: 'confirmed' });
  expect(mockRpc).toHaveBeenLastCalledWith('respond_pay_reduction', { p_id: 'c', p_agree: true });
  mockRpc.mockResolvedValueOnce({ data: { status: 'admin_recorded' }, error: null });
  expect(await recordPayReductionConsent('c', '  전화로 동의 받음 ')).toEqual({ status: 'admin_recorded' });
  expect(mockRpc).toHaveBeenLastCalledWith('record_pay_reduction_consent', { p_id: 'c', p_note: '전화로 동의 받음' });
});

test('관리자 기록은 메모가 없으면 서버에 보내지 않는다', async () => {
  await expect(recordPayReductionConsent('c', '   ')).rejects.toThrow(PAY_REDUCTION_ERROR_MESSAGES.PAY_REDUCTION_NOTE_REQUIRED);
  await expect(recordPayReductionConsent('c', '가'.repeat(1001))).rejects.toThrow('1000자까지');
  expect(mockRpc).not.toHaveBeenCalled();
});

test('이미 처리된 정정·서버 적용 전 안내', async () => {
  mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'P0001', message: 'PAY_REDUCTION_CLOSED' } });
  await expect(respondPayReduction('c', false)).rejects.toThrow(PAY_REDUCTION_ERROR_MESSAGES.PAY_REDUCTION_CLOSED);
  mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'x' } });
  await expect(respondPayReduction('c', true)).rejects.toThrow(NOT_READY_MESSAGE);
});

test('예전 출퇴근 함수의 감액 확인 필요 코드를 문구로 바꾼다(모르는 오류는 null)', () => {
  expect(payReductionErrorMessage({ message: 'PAY_REDUCTION_CONFIRM_REQUIRED' })).toBe('정산을 마친 달이라 급여가 줄어드는 변경은 직원 확인이 필요해요.');
  expect(payReductionErrorMessage({ message: 'ATTENDANCE_INPUT_INVALID' })).toBeNull();
  // 예전 출퇴근 함수 결과(AttendanceFailure.error)는 원문 없이 code만 남는다.
  expect(payReductionErrorMessage({ code: 'PAY_REDUCTION_CONFIRM_REQUIRED', category: 'confirm' })).toBe('정산을 마친 달이라 급여가 줄어드는 변경은 직원 확인이 필요해요.');
  expect(payReductionErrorMessage({ code: 'ATTENDANCE_SERVER_REJECTED', category: 'server' })).toBeNull();
});

test('모든 문구는 해요체이고 서버 코드를 드러내지 않는다', () => {
  for (const message of Object.values(PAY_REDUCTION_ERROR_MESSAGES)) {
    expect(message).toMatch(/요\.$/);
    expect(message).not.toMatch(/[A-Z_]{4,}/);
  }
});

test('분·금액이 비어 있는 줄은 0이 아니라 null로 둔다', async () => {
  mockRpc.mockResolvedValueOnce({ data: [{ id: 'c', employee_id: 'e', employee_name: '김', work_date: '2027-01-05', before_minutes: 300, after_minutes: null, before_gross: '50000', after_gross: null, reason: null, status: 'pending', requested_at: 't', is_mine: true }], error: null });
  const [row] = await getPayReductionRequests('s');
  expect(row.before_gross).toBe(50000);
  expect(row.after_gross).toBeNull();
  expect(row.after_minutes).toBeNull();
});

test('처리 결과마다 안내 문구가 있다(cancelled = 그사이 기록이 바뀌어 정정이 취소됨)', () => {
  expect(PAY_REDUCTION_OUTCOME_MESSAGES.cancelled).toContain('기록이 그사이에 바뀌어');
  for (const status of ['confirmed', 'declined', 'admin_recorded', 'cancelled'] as const) expect(PAY_REDUCTION_OUTCOME_MESSAGES[status]).toBeTruthy();
});
