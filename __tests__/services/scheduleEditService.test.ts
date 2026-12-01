jest.mock('../../lib/supabase', () => ({ supabase: { rpc: jest.fn(), from: jest.fn() } }));
jest.mock('../../lib/services/cacheInvalidation', () => ({ invalidateCachedStore: jest.fn() }));
import { supabase } from '../../lib/supabase';
import { invalidateCachedStore } from '../../lib/services/cacheInvalidation';
import { classifyScheduleWriteError, getPendingScheduleRequests, reviewScheduleRequestAtomic, saveStoreSchedules } from '../../lib/services/schedule';

const rpc = supabase.rpc as jest.Mock;
beforeEach(() => { jest.clearAllMocks(); (invalidateCachedStore as jest.Mock).mockResolvedValue(undefined); });

describe('서버 오류 분류', () => {
  it('고정 코드만 읽고 원문은 버린다', () => {
    expect(classifyScheduleWriteError({ code: '42501', message: 'SCHEDULE_OWNER_REQUIRED' })).toEqual({ status: 'rejected', code: 'SCHEDULE_OWNER_REQUIRED' });
    expect(classifyScheduleWriteError({ code: 'P0001', message: 'SCHEDULE_EMPLOYEE_NOT_FOUND' })).toEqual({ status: 'rejected', code: 'SCHEDULE_EMPLOYEE_NOT_FOUND' });
  });
  it('함수가 아직 없으면 준비 안 됨, 다른 DB 거절은 서버 거절', () => {
    expect(classifyScheduleWriteError({ code: 'PGRST202', message: 'Could not find the function' })).toEqual({ status: 'rejected', code: 'SCHEDULE_NOT_READY' });
    expect(classifyScheduleWriteError({ code: '42501', message: 'permission denied' })).toEqual({ status: 'rejected', code: 'SCHEDULE_SERVER_REJECTED' });
  });
  it('응답 코드가 없거나 연결·시간 초과면 반영 여부를 모른다', () => {
    expect(classifyScheduleWriteError({ message: 'Network request failed' })).toEqual({ status: 'unknown' });
    expect(classifyScheduleWriteError({ code: '57014', message: 'canceling statement' })).toEqual({ status: 'unknown' });
    expect(classifyScheduleWriteError({ code: '08006', message: 'connection failure' })).toEqual({ status: 'unknown' });
  });
});

describe('근무표 일괄 저장', () => {
  const changes = [{ employee_id: 'e', day_of_week: 1, is_working: true, start_time: '09:00:00', end_time: '18:00:00' }];
  it('한 번의 RPC로 보내고 성공하면 근무표·알림 캐시를 비운다', async () => {
    rpc.mockResolvedValue({ data: 1, error: null });
    await expect(saveStoreSchedules('s', changes)).resolves.toEqual({ status: 'success' });
    expect(rpc).toHaveBeenCalledWith('save_store_schedules', { p_store_id: 's', p_changes: changes });
    expect(invalidateCachedStore).toHaveBeenCalledWith('s', ['schedule', 'notifications']);
  });
  it('서버가 거절하면 아무것도 바뀌지 않았으므로 캐시를 그대로 둔다', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'SCHEDULE_ADMIN_REQUIRED' } });
    await expect(saveStoreSchedules('s', changes)).resolves.toEqual({ status: 'rejected', code: 'SCHEDULE_ADMIN_REQUIRED' });
    expect(invalidateCachedStore).not.toHaveBeenCalled();
  });
  it('요청이 끊기면 결과를 모르는 것으로 보고 다시 받게 한다', async () => {
    rpc.mockRejectedValue(new Error('offline'));
    await expect(saveStoreSchedules('s', changes)).resolves.toEqual({ status: 'unknown' });
    expect(invalidateCachedStore).toHaveBeenCalledWith('s', ['schedule', 'notifications']);
  });
});

describe('신청 승인·반려', () => {
  it('승인은 사유 없이, 반려는 다듬은 사유와 함께 한 번에 보낸다', async () => {
    rpc.mockResolvedValue({ data: { status: 'approved' }, error: null });
    await reviewScheduleRequestAtomic({ id: 'r', store_id: 's' }, true, '무시');
    expect(rpc).toHaveBeenLastCalledWith('review_schedule_request', { p_request_id: 'r', p_approve: true, p_note: null });
    await reviewScheduleRequestAtomic({ id: 'r', store_id: 's' }, false, '  사람이 모자라요 ');
    expect(rpc).toHaveBeenLastCalledWith('review_schedule_request', { p_request_id: 'r', p_approve: false, p_note: '사람이 모자라요' });
  });
  it('점장 본인 신청 거절 코드를 돌려준다', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'SCHEDULE_OWNER_REQUIRED' } });
    await expect(reviewScheduleRequestAtomic({ id: 'r', store_id: 's' }, true, '')).resolves.toEqual({ status: 'rejected', code: 'SCHEDULE_OWNER_REQUIRED' });
  });
});

it('처리 전 신청은 같은 매장 소속 직원의 것만 받는다(매장이 엇갈린 예전 행 제외)', async () => {
  const chain: any = {};
  for (const name of ['select', 'eq', 'order']) chain[name] = jest.fn(() => chain);
  chain.order = jest.fn().mockResolvedValue({ data: [{ id: 'r', employees: { name: '윤채원', store_id: 's' } }], error: null });
  (supabase.from as jest.Mock).mockReturnValue(chain);
  const rows = await getPendingScheduleRequests('s');
  expect(chain.select).toHaveBeenCalledWith('*, employees!inner(name, store_id)');
  expect(chain.eq).toHaveBeenCalledWith('employees.store_id', 's');
  expect(rows[0].employee_name).toBe('윤채원');
});
