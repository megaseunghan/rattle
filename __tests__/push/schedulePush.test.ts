import { requestSchedulePush } from '../../lib/push/schedulePush';

const mockInvoke = jest.fn();
jest.mock('../../lib/supabase', () => ({ supabase: { functions: { invoke: (...args: unknown[]) => mockInvoke(...args) } } }));

let warn: jest.SpyInstance;
beforeEach(() => {
  mockInvoke.mockReset().mockResolvedValue({ data: { sent: 1, failed: 0 }, error: null });
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => { warn.mockRestore(); });

test('본문은 대타 요청 id 또는 급여 정정 id 하나뿐이다', async () => {
  await requestSchedulePush({ coverRequestId: 'r1' });
  expect(mockInvoke).toHaveBeenLastCalledWith('schedule-push', { body: { coverRequestId: 'r1' } });
  await requestSchedulePush({ payReductionId: 'c1' });
  expect(mockInvoke).toHaveBeenLastCalledWith('schedule-push', { body: { payReductionId: 'c1' } });
  expect(warn).not.toHaveBeenCalled();
});

test('실패해도 던지지 않고 코드만 기록한다(내용·id는 남기지 않는다)', async () => {
  mockInvoke.mockResolvedValueOnce({ data: null, error: { message: 'PUSH_FORBIDDEN', context: { status: 403 } } });
  await expect(requestSchedulePush({ coverRequestId: 'r1' })).resolves.toBeUndefined();
  mockInvoke.mockRejectedValueOnce(new Error('offline'));
  await expect(requestSchedulePush({ payReductionId: 'c1' })).resolves.toBeUndefined();
  expect(warn).toHaveBeenCalledTimes(2);
  expect(warn).toHaveBeenCalledWith('[SchedulePush] REQUEST_FAILED');
});
