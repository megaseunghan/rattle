import { recordManualAttendanceV2, reviewAttendanceCorrectionV2 } from '../../lib/services/attendance';
import { ATTENDANCE_CHANGE_DOMAINS } from '../../lib/query/absenceKeys';

const mockRpc = jest.fn();
const mockInvalidate = jest.fn();
jest.mock('../../lib/supabase', () => ({ supabase: { rpc: (...args: unknown[]) => mockRpc(...args) } }));
jest.mock('../../lib/services/cacheInvalidation', () => ({ invalidateCachedStore: (...args: unknown[]) => mockInvalidate(...args) }));

const applied = { status: 'applied', applied_punch_id: 'p2', confirmation_id: null, before_minutes: 300, after_minutes: 240, before_gross: 50000, after_gross: 40000 };
const manual = { p_store_id: 's', p_employee_id: 'e', p_kind: 'clock_out' as const, p_at: '2027-01-05T09:00:00Z', p_reason: '급여 마감 때 넣음', p_send_confirm: false };

beforeEach(() => {
  mockRpc.mockReset().mockResolvedValue({ data: applied, error: null });
  mockInvalidate.mockReset().mockResolvedValue(undefined);
});

test('관리자 기록 v2: 기존 인자 + p_send_confirm, 결과 모양을 돌려주고 매장 캐시를 무효화한다', async () => {
  expect(await recordManualAttendanceV2(manual)).toEqual({ status: 'success', data: applied });
  expect(mockRpc).toHaveBeenCalledWith('record_manual_attendance_v2', manual);
  expect(mockInvalidate).toHaveBeenCalledWith('s', [...ATTENDANCE_CHANGE_DOMAINS]);
});

test('정정 승인 v2: confirm_required는 아무것도 바꾸지 않았으므로 무효화하지 않는다', async () => {
  const required = { ...applied, status: 'confirm_required', applied_punch_id: null };
  mockRpc.mockResolvedValueOnce({ data: required, error: null });
  const args = { p_request_id: 'r', p_approve: true, p_note: null, p_send_confirm: false };
  expect(await reviewAttendanceCorrectionV2(args)).toEqual({ status: 'success', data: required });
  expect(mockRpc).toHaveBeenCalledWith('review_attendance_correction_v2', args);
  expect(mockInvalidate).not.toHaveBeenCalled();
});

test('확인 요청을 보냈으면(confirm_sent) 감액 확인 목록을 위해 무효화한다', async () => {
  mockRpc.mockResolvedValueOnce({ data: { ...applied, status: 'confirm_sent', confirmation_id: 'c' }, error: null });
  await reviewAttendanceCorrectionV2({ p_request_id: 'r', p_approve: true, p_note: null, p_send_confirm: true });
  expect(mockInvalidate).toHaveBeenCalledWith(undefined, [...ATTENDANCE_CHANGE_DOMAINS]);
});

test('서버에 v2가 아직 없으면 not_ready(기존 함수는 그대로 쓸 수 있다)', async () => {
  mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
  expect(await recordManualAttendanceV2(manual)).toEqual({ status: 'not_ready' });
  expect(mockInvalidate).not.toHaveBeenCalled();
});

test('모양이 다른 응답은 결과 모름, 서버 거절은 기존 코드 분류', async () => {
  mockRpc.mockResolvedValueOnce({ data: { status: 'weird' }, error: null });
  expect((await recordManualAttendanceV2(manual)).status).toBe('unknown');
  mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'P0001', message: 'ATTENDANCE_OWNER_REQUIRED' } });
  expect(await recordManualAttendanceV2(manual)).toEqual({ status: 'server_rejected', error: { code: 'ATTENDANCE_OWNER_REQUIRED', category: 'permission' } });
});

test('저장 뒤 화면 갱신만 실패하면 refreshRequired', async () => {
  mockInvalidate.mockRejectedValueOnce(new Error('x'));
  expect(await recordManualAttendanceV2(manual)).toEqual({ status: 'success', data: applied, refreshRequired: true });
});

test('시간 초과·취소 때 요청을 끊을 수 있게 abortSignal을 넘기고, 그 경로에서도 PGRST202를 알아챈다', async () => {
  const mockAbort = jest.fn(() => Promise.resolve({ data: null, error: { code: 'PGRST202', message: 'missing' } }));
  mockRpc.mockReturnValueOnce({ then: jest.fn(), abortSignal: mockAbort });
  expect(await recordManualAttendanceV2(manual)).toEqual({ status: 'not_ready' });
  expect(mockAbort).toHaveBeenCalledWith(expect.any(AbortSignal));
});
