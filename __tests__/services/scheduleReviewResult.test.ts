jest.mock('../../lib/supabase',()=>({supabase:{from:jest.fn()}}));
jest.mock('../../lib/services/cacheInvalidation',()=>({invalidateCachedStore:jest.fn()}));
import { supabase } from '../../lib/supabase';
import { invalidateCachedStore } from '../../lib/services/cacheInvalidation';
import { submitScheduleRequest } from '../../lib/services/schedule';
import { UserFacingError } from '../../lib/utils/error';
const chain:any={};
// 근무 변경 요청 제출(submitScheduleRequest)의 서버 거절 안내. 예전 비원자 승인 함수는 2026-12-04에 지웠다.
beforeEach(()=>{jest.clearAllMocks(); chain.select=jest.fn().mockReturnValue(chain);(supabase.from as jest.Mock).mockReturnValue(chain);(invalidateCachedStore as jest.Mock).mockResolvedValue(undefined);});
describe('서버가 시작 = 끝 근무 요청을 거절할 때', () => {
  const rejected = { code: '23514', message: 'new row for relation "employee_schedules" violates check constraint "employee_schedules_start_end_differ_check"' };
  it('변경 요청 제출은 종료 시간을 바꿔 다시 요청하라고 안내한다', async () => {
    chain.insert = jest.fn().mockReturnValue(chain);
    chain.single = jest.fn().mockResolvedValue({ data: null, error: { ...rejected, message: 'violates check constraint "schedule_requests_start_end_differ_check"' } });
    await expect(submitScheduleRequest('s', 'e', [])).rejects.toThrow('시작과 종료 시간이 같은 요일이 있어요. 종료 시간을 바꿔 다시 요청해주세요.');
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
