jest.mock('../../lib/supabase', () => ({ supabase: { rpc: jest.fn(), from: jest.fn() } }));
import { supabase } from '../../lib/supabase';
import { getStoreCrewSchedule } from '../../lib/services/schedule';

const rpc = supabase.rpc as jest.Mock;
beforeEach(() => jest.clearAllMocks());

it('홈 근무표는 표를 직접 읽지 않고 동료 근무 함수로 받는다', async () => {
  const rows = [{ employee_id: 'e1', employee_name: '김하늘', employment_type: 'part_time', day_of_week: 2, start_time: '10:00:00', end_time: '19:00:00' }];
  rpc.mockResolvedValue({ data: rows, error: null });
  await expect(getStoreCrewSchedule('QA-store')).resolves.toEqual(rows);
  expect(rpc).toHaveBeenCalledWith('get_store_crew_schedule', { p_store_id: 'QA-store' });
  expect(supabase.from).not.toHaveBeenCalled();
});

it('빈 응답은 빈 목록, 거절은 오류로 넘긴다', async () => {
  rpc.mockResolvedValueOnce({ data: null, error: null });
  await expect(getStoreCrewSchedule('QA-store')).resolves.toEqual([]);
  rpc.mockResolvedValueOnce({ data: null, error: { message: 'STORE_ACCESS_DENIED' } });
  await expect(getStoreCrewSchedule('QA-store')).rejects.toThrow('STORE_ACCESS_DENIED');
});
