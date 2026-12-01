jest.mock('../../lib/supabase',()=>({supabase:{from:jest.fn(),auth:{getUser:jest.fn()}}}));
jest.mock('../../lib/services/cacheInvalidation',()=>({invalidateCachedStore:jest.fn()}));
import { supabase } from '../../lib/supabase';
import { invalidateCachedStore } from '../../lib/services/cacheInvalidation';
import { reviewScheduleRequest, submitScheduleRequest } from '../../lib/services/schedule';
import { UserFacingError } from '../../lib/utils/error';
import { ScheduleRequest } from '../../types';
const request={id:'r',store_id:'s',employee_id:'e',days:[]} as unknown as ScheduleRequest;
const chain:any={};
beforeEach(()=>{jest.clearAllMocks(); for(const key of ['update','eq','select']) chain[key]=jest.fn().mockReturnValue(chain);chain.maybeSingle=jest.fn().mockResolvedValue({data:{id:'r'},error:null});chain.upsert=jest.fn().mockResolvedValue({error:null});(supabase.from as jest.Mock).mockReturnValue(chain);(supabase.auth.getUser as jest.Mock).mockResolvedValue({data:{user:{id:'admin'}}});(invalidateCachedStore as jest.Mock).mockResolvedValue(undefined);});
it('요청 상태 변경이 0건이면 승인 성공으로 처리하지 않는다',async()=>{
 chain.maybeSingle.mockResolvedValue({data:null,error:null});await expect(reviewScheduleRequest(request,false)).rejects.toThrow('요청 처리 결과');expect(invalidateCachedStore).not.toHaveBeenCalled();
});
it('처리한 요청 행을 확인한 뒤 캐시를 갱신한다',async()=>{
 await reviewScheduleRequest(request,false);expect(chain.select).toHaveBeenCalledWith('id');expect(invalidateCachedStore).toHaveBeenCalledWith('s',['schedule','notifications']);
});
it('스케줄 반영 뒤 요청 상태 변경이 실패하면 오류를 유지하며 이미 반영된 캐시를 갱신한다',async()=>{
 chain.maybeSingle.mockResolvedValue({data:null,error:{message:'status failed'}});await expect(reviewScheduleRequest(request,true)).rejects.toThrow('status failed');expect(chain.upsert).toHaveBeenCalled();expect(invalidateCachedStore).toHaveBeenCalledWith('s',['schedule','notifications']);
});

describe('서버가 시작 = 끝 근무를 거절할 때', () => {
  const rejected = { code: '23514', message: 'new row for relation "employee_schedules" violates check constraint "employee_schedules_start_end_differ_check"' };
  it('승인은 반영하지 않고 거절 후 다시 요청받으라고 안내한다', async () => {
    chain.upsert.mockResolvedValue({ error: rejected });
    const error = await reviewScheduleRequest(request, true).catch(e => e);
    expect(error).toBeInstanceOf(UserFacingError);
    expect(error.message).toBe('시작과 종료 시간이 같은 요일이 있어 승인할 수 없어요. 거절한 뒤 다시 요청받아 주세요.');
    expect(chain.update).not.toHaveBeenCalled(); expect(invalidateCachedStore).not.toHaveBeenCalled();
  });
  it('변경 요청 제출은 종료 시간을 바꿔 다시 요청하라고 안내한다', async () => {
    chain.insert = jest.fn().mockReturnValue(chain);
    chain.single = jest.fn().mockResolvedValue({ data: null, error: { ...rejected, message: 'violates check constraint "schedule_requests_start_end_differ_check"' } });
    await expect(submitScheduleRequest('s', 'e', [])).rejects.toThrow('시작과 종료 시간이 같은 요일이 있어요. 종료 시간을 바꿔 다시 요청해주세요.');
  });
  it('다른 서버 오류 원문은 사용자 안내로 바꾸지 않는다', async () => {
    chain.upsert.mockResolvedValue({ error: { code: '42501', message: 'permission denied' } });
    const error = await reviewScheduleRequest(request, true).catch(e => e);
    expect(error).not.toBeInstanceOf(UserFacingError);
  });
});

it('같은 직원의 대기 신청이 이미 있으면(고유 제약 위반) 대기 중이라고 안내한다', async () => {
  chain.insert = jest.fn().mockReturnValue(chain);
  chain.single = jest.fn().mockResolvedValue({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "schedule_requests_one_pending"' } });
  const error = await submitScheduleRequest('s', 'e', []).catch(e => e);
  expect(error).toBeInstanceOf(UserFacingError);
  expect(error.message).toBe('이미 승인 대기 중인 요청이 있어요. 처리된 뒤 다시 보내주세요.');
  expect(invalidateCachedStore).not.toHaveBeenCalled();
});
it('다른 고유 제약 위반은 대기 중 안내로 바꾸지 않는다', async () => {
  chain.insert = jest.fn().mockReturnValue(chain);
  chain.single = jest.fn().mockResolvedValue({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "schedule_requests_pkey"' } });
  const error = await submitScheduleRequest('s', 'e', []).catch(e => e);
  expect(error).not.toBeInstanceOf(UserFacingError);
});
