import {
  acceptShiftCover, cancelShiftCover, getMyShiftCoverState, getStoreDayExceptions, requestShiftCover, SHIFT_COVER_ERROR_MESSAGES,
} from '../../lib/services/shiftCover';
import { NOT_READY_MESSAGE } from '../../lib/services/absenceRpc';

const mockRpc = jest.fn();
jest.mock('../../lib/supabase', () => ({ supabase: { rpc: (...args: unknown[]) => mockRpc(...args) } }));
const missing = { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };

beforeEach(() => { mockRpc.mockReset().mockResolvedValue({ data: null, error: null }); });

test('날짜별 예외: 이름·인자를 맞추고, 서버 적용 전이면 빈 목록', async () => {
  const rows = [{ employee_id: 'e', employee_name: '김', work_date: '2027-01-02', kind: 'cover_out', start_time: '09:00:00', end_time: '13:00:00', counterpart_name: '이' }];
  mockRpc.mockResolvedValueOnce({ data: rows, error: null });
  expect(await getStoreDayExceptions('s', '2027-01-01', '2027-01-31')).toEqual(rows);
  expect(mockRpc).toHaveBeenCalledWith('get_store_day_exceptions', { p_store_id: 's', p_from: '2027-01-01', p_to: '2027-01-31' });
  mockRpc.mockResolvedValueOnce(missing);
  expect(await getStoreDayExceptions('s', '2027-01-01', '2027-01-31')).toEqual([]);
});

test('날짜별 예외: 62일을 넘는 범위는 서버에 묻지 않고 막는다', async () => {
  await expect(getStoreDayExceptions('s', '2027-01-01', '2027-03-05')).rejects.toThrow('날짜 범위');
  await expect(getStoreDayExceptions('s', '2027-01-05', '2027-01-01')).rejects.toThrow('날짜 범위');
  expect(mockRpc).not.toHaveBeenCalled();
});

test('날짜별 예외: 권한 거절은 빈 목록으로 바꾸지 않는다', async () => {
  mockRpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'STORE_ACCESS_DENIED' } });
  await expect(getStoreDayExceptions('s', '2027-01-01', '2027-01-02')).rejects.toThrow(SHIFT_COVER_ERROR_MESSAGES.STORE_ACCESS_DENIED);
});

test('내 대타 상태: 빠진 배열은 빈 배열로 채우고, 서버 적용 전이면 대타 없음', async () => {
  mockRpc.mockResolvedValueOnce({ data: { mine: [{ id: 'r' }] }, error: null });
  expect(await getMyShiftCoverState('s')).toEqual({ mine: [{ id: 'r' }], open_for_me: [] });
  expect(mockRpc).toHaveBeenCalledWith('get_my_shift_cover_state', { p_store_id: 's' });
  mockRpc.mockResolvedValueOnce(missing);
  expect(await getMyShiftCoverState('s')).toEqual({ mine: [], open_for_me: [] });
});

test('신청·수락·취소는 계약대로 부르고 결과를 돌려준다', async () => {
  mockRpc.mockResolvedValueOnce({ data: 'req-1', error: null });
  expect(await requestShiftCover('s', '2027-01-03')).toBe('req-1');
  expect(mockRpc).toHaveBeenLastCalledWith('request_shift_cover', { p_store_id: 's', p_work_date: '2027-01-03' });
  const accepted = { request_id: 'req-1', work_date: '2027-01-03', start_time: '09:00:00', end_time: '13:00:00', requester_name: '김' };
  mockRpc.mockResolvedValueOnce({ data: accepted, error: null });
  expect(await acceptShiftCover('req-1')).toEqual(accepted);
  expect(mockRpc).toHaveBeenLastCalledWith('accept_shift_cover', { p_request_id: 'req-1' });
  await cancelShiftCover('req-1');
  expect(mockRpc).toHaveBeenLastCalledWith('cancel_shift_cover', { p_request_id: 'req-1' });
});

test.each([
  ['SHIFT_COVER_CLOSED', '이미 다른 분이 수락했거나 취소된 요청이에요.'],
  ['SHIFT_COVER_OVERLAP', SHIFT_COVER_ERROR_MESSAGES.SHIFT_COVER_OVERLAP],
  ['SHIFT_COVER_TYPE_MISMATCH', SHIFT_COVER_ERROR_MESSAGES.SHIFT_COVER_TYPE_MISMATCH],
  ['SHIFT_COVER_PAST', SHIFT_COVER_ERROR_MESSAGES.SHIFT_COVER_PAST],
])('수락 거절 %s는 사용자 문구로 바뀐다', async (code, message) => {
  mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'P0001', message: code } });
  await expect(acceptShiftCover('r')).rejects.toThrow(message);
});

test('저장 함수는 서버 적용 전이면 "아직 쓸 수 없어요"로 실패한다', async () => {
  mockRpc.mockResolvedValueOnce(missing);
  await expect(requestShiftCover('s', '2027-01-03')).rejects.toThrow(NOT_READY_MESSAGE);
});

test('모든 문구는 해요체이고 서버 코드를 드러내지 않는다', () => {
  for (const message of Object.values(SHIFT_COVER_ERROR_MESSAGES)) {
    expect(message).toMatch(/요\.$/);
    expect(message).not.toMatch(/[A-Z_]{4,}/);
  }
});
