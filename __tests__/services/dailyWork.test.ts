import { UserFacingError } from '../../lib/utils/error';
import { dailyWorkSnapshot, dailyWorkTotals, parseDailyMinutes, saveDailyWork, applyDailyPayroll } from '../../lib/services/dailyWork';
import { DailyWorkRecord, Employee } from '../../types';
const mockRpc = jest.fn();
const mockCalculate = jest.fn();
const mockInvalidate = jest.fn();
jest.mock('../../lib/supabase', () => ({ supabase: { rpc: (...args: unknown[]) => mockRpc(...args) } }));
jest.mock('../../lib/services/payroll', () => ({ calculatePayroll: (...args: unknown[]) => mockCalculate(...args) }));
jest.mock('../../lib/services/cacheInvalidation', () => ({ invalidateCachedStore: (...args: unknown[]) => mockInvalidate(...args) }));
const mockPaidAbsence = jest.fn(), mockEstimates = jest.fn();
jest.mock('../../lib/services/payrollClose', () => ({
  getPaidAbsenceTotal: (...args: unknown[]) => mockPaidAbsence(...args),
  getWeeklyRestEstimates: (...args: unknown[]) => mockEstimates(...args),
}));
const row = (date: string, gross: number, status: DailyWorkRecord['status'] = 'approved') => ({ id: date, revision: 1, work_date: date, worked_minutes: 1, applied_hourly_wage: 10000, gross, status, store_id: 's', employee_id: 'e', note: '실근무', submitted_by: 'u', reviewed_by: null, review_note: null, updated_at: '' } as DailyWorkRecord);
beforeEach(() => { jest.clearAllMocks(); mockInvalidate.mockResolvedValue(undefined); mockPaidAbsence.mockResolvedValue(0); mockEstimates.mockResolvedValue([]); });
test('minutes accepts explicit zero and bounds without silently fixing input', () => {
  expect(parseDailyMinutes('0')).toBe(0); expect(parseDailyMinutes('1440')).toBe(1440);
  for (const value of ['', '-1', '1.5', '1,440', '1441']) expect(() => parseDailyMinutes(value)).toThrow();
});
test('monthly sums stored per-day rounded amounts instead of averaging rates', () => {
  const rows = [row('2026-10-02', 167), row('2026-10-01', 167), row('2026-10-03', 200, 'pending')];
  expect(dailyWorkTotals(rows)).toEqual({ minutes: 2, gross: 334, pending: 1 });
  expect(dailyWorkSnapshot(rows).map(x => x.work_date)).toEqual(['2026-10-01','2026-10-02','2026-10-03']);
  expect(rows[0].work_date).toBe('2026-10-02');
});
test('day save sends revision and server resolves rate; conflict is actionable', async () => {
  mockRpc.mockResolvedValue({ data: null, error: { message: 'DAILY_WORK_CHANGED' } });
  await expect(saveDailyWork('e','2026-10-02','480','휴게 제외',2)).rejects.toThrow('다른 곳');
  expect(mockRpc).toHaveBeenCalledWith('save_daily_work', { p_employee_id: 'e', p_work_date: '2026-10-02', p_minutes: 480, p_note: '휴게 제외', p_revision: 2 });
});
test('monthly apply passes exact stored sum, never treats successful write as failed cache refresh', async () => {
  const employee = { id: 'e', store_id: 's', employment_type: 'part_time' } as Employee;
  mockCalculate.mockResolvedValue({ gross: 334, net_pay: 334 });
  mockRpc.mockResolvedValue({ data: { id: 'pay', gross: 334 }, error: null });
  mockInvalidate.mockRejectedValue(new Error('cache'));
  const saved = await applyDailyPayroll(employee,'2026-10',[row('2026-10-01',167),row('2026-10-02',167)]);
  expect(mockCalculate).toHaveBeenCalledWith(employee,{ minutes: 0, hourlyWage: 1 },'2026-10',334);
  expect(saved.cacheRefreshFailed).toBe(true);
  expect(mockRpc.mock.calls[0][1].p_revision).toBe(null);
});
test('pending day blocks apply before tax and database calls', async () => {
  await expect(applyDailyPayroll({ id:'e',store_id:'s' } as Employee,'2026-10',[row('2026-10-01',100,'pending')])).rejects.toThrow('모든 날짜');
  expect(mockCalculate).not.toHaveBeenCalled(); expect(mockRpc).not.toHaveBeenCalled();
});

describe('유급 결근·확인한 주휴(20261206130000 apply_daily_payroll 세전 = 일별 합계 + 유급 결근 + 유지하는 주휴)', () => {
  const employee = { id: 'e', store_id: 's', employment_type: 'part_time' } as Employee;
  const rows = [row('2027-01-04', 167), row('2027-01-05', 167)];
  const previous = { id: 'pay', employee_id: 'e', store_id: 's', year_month: '2027-01', revision: 4, gross: 334 } as any;
  beforeEach(() => {
    mockCalculate.mockImplementation(async (_e: unknown, _w: unknown, _m: unknown, gross: number) => ({ gross, net_pay: gross }));
    mockRpc.mockResolvedValue({ data: { id: 'pay', gross: 0 }, error: null });
  });

  test('둘 다 없는 달은 예전과 똑같은 요청이 나간다', async () => {
    await applyDailyPayroll(employee, '2027-01', rows, previous);
    expect(mockPaidAbsence).toHaveBeenCalledWith('s', 'e', '2027-01');
    expect(mockCalculate).toHaveBeenCalledWith(employee, { minutes: 0, hourlyWage: 1 }, '2027-01', 334);
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockRpc).toHaveBeenCalledWith('apply_daily_payroll', { p_employee_id: 'e', p_year_month: '2027-01', p_snapshot: expect.any(Array), p_calculated: { gross: 334, net_pay: 334 }, p_revision: 4 });
  });

  test('유급 결근이 있으면 그 금액을 세전에 더해 공제를 계산한다', async () => {
    mockPaidAbsence.mockResolvedValue(64000);
    await applyDailyPayroll(employee, '2027-01', rows, previous);
    expect(mockCalculate).toHaveBeenCalledWith(employee, { minutes: 0, hourlyWage: 1 }, '2027-01', 334 + 64000);
    expect(mockRpc.mock.calls[0][1].p_calculated.gross).toBe(64334);
  });

  test('확인해 둔 주휴는 세전에 넣어 보내 유지한다', async () => {
    mockPaidAbsence.mockResolvedValue(64000);
    mockRpc.mockResolvedValueOnce({ data: { id: 'pay', gross: 94334, weekly_rest_pay: 30000 }, error: null });
    const saved = await applyDailyPayroll(employee, '2027-01', rows, { ...previous, weekly_rest_pay: 30000 });
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockRpc.mock.calls[0][1].p_calculated.gross).toBe(334 + 64000 + 30000);
    expect(saved.weeklyRestReleased).toBeUndefined();
  });

  test('주휴가 다시 확인 필요(stale)라 유지할 수 없으면 주휴를 뺀 세전으로 한 번만 다시 보내고 풀렸다고 알린다', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'DAILY_PAYROLL_TOTAL_MISMATCH' } });
    mockEstimates.mockResolvedValue([{ employee_id: 'e', stale: true }]);
    const saved = await applyDailyPayroll(employee, '2027-01', rows, { ...previous, weekly_rest_pay: 30000 });
    expect(mockRpc).toHaveBeenCalledTimes(2);
    expect(mockRpc.mock.calls[1][1].p_calculated.gross).toBe(334);
    expect(mockRpc.mock.calls[1][1].p_revision).toBe(4);
    expect(mockEstimates).toHaveBeenCalledWith('s', '2027-01');
    expect(saved.weeklyRestReleased).toBe(true);
  });

  test('불일치 원인이 주휴가 아니면(stale 아님, 유급 결근 금액이 바뀜 등) 주휴를 풀지 않고 다시 불러오라고 안내한다', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'DAILY_PAYROLL_TOTAL_MISMATCH' } });
    mockEstimates.mockResolvedValue([{ employee_id: 'e', stale: false }]);
    await expect(applyDailyPayroll(employee, '2027-01', rows, { ...previous, weekly_rest_pay: 30000 })).rejects.toThrow('다시 불러온 뒤');
    expect(mockRpc).toHaveBeenCalledTimes(1);
  });

  test('이번 달 주휴 예상이 아예 없어졌으면(예상 줄 없음) 유지할 수 없어 주휴를 빼고 다시 보낸다', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'DAILY_PAYROLL_TOTAL_MISMATCH' } });
    mockEstimates.mockResolvedValue([]);
    const saved = await applyDailyPayroll(employee, '2027-01', rows, { ...previous, weekly_rest_pay: 30000 });
    expect(mockRpc).toHaveBeenCalledTimes(2);
    expect(saved.weeklyRestReleased).toBe(true);
  });

  test('주휴를 넣어 보냈는데 저장된 명세에 주휴가 없으면(서버가 풀었음) 풀렸다고 알린다', async () => {
    mockRpc.mockResolvedValueOnce({ data: { id: 'pay', gross: 334, weekly_rest_pay: null }, error: null });
    const saved = await applyDailyPayroll(employee, '2027-01', rows, { ...previous, weekly_rest_pay: 30000 });
    expect(saved.weeklyRestReleased).toBe(true);
  });

  test('주휴가 없는데 합계가 어긋나면 다시 보내지 않고 다시 불러오라고 안내한다', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'DAILY_PAYROLL_TOTAL_MISMATCH' } });
    await expect(applyDailyPayroll(employee, '2027-01', rows, previous)).rejects.toThrow('다시 불러온 뒤');
    expect(mockRpc).toHaveBeenCalledTimes(1);
  });

  test('유급 결근 금액을 모르면(시급 없음) 계산 전에 멈춘다', async () => {
    mockPaidAbsence.mockResolvedValue(null);
    await expect(applyDailyPayroll(employee, '2027-01', rows, previous)).rejects.toThrow('시급');
    expect(mockCalculate).not.toHaveBeenCalled(); expect(mockRpc).not.toHaveBeenCalled();
  });
});

describe('검증 뒤 보완 2: 주휴 유지 판단', () => {
  const employee = { id: 'e', store_id: 's', employment_type: 'part_time' } as Employee;
  const rows = [row('2027-01-04', 167)];
  const previous = { id: 'pay', employee_id: 'e', store_id: 's', year_month: '2027-01', revision: 4, gross: 167 } as any;
  beforeEach(() => { mockCalculate.mockImplementation(async (_e: unknown, _w: unknown, _m: unknown, gross: number) => ({ gross, net_pay: gross })); });

  test('주휴 예상을 불러오지 못하면 합계 불일치 문구로 뭉개지 않고 그 오류를 그대로 던진다', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'DAILY_PAYROLL_TOTAL_MISMATCH' } });
    const denied = new UserFacingError('이 매장의 급여 마감을 볼 수 없어요.');
    mockEstimates.mockRejectedValueOnce(denied);
    await expect(applyDailyPayroll(employee, '2027-01', rows, { ...previous, weekly_rest_pay: 30000 })).rejects.toBe(denied);
    expect(mockRpc).toHaveBeenCalledTimes(1);
  });

  test('0원으로 확인해 둔 주휴도 서버가 풀면 풀렸다고 알린다', async () => {
    mockRpc.mockResolvedValueOnce({ data: { id: 'pay', gross: 167, weekly_rest_pay: null }, error: null });
    const saved = await applyDailyPayroll(employee, '2027-01', rows, { ...previous, weekly_rest_pay: 0 });
    expect(saved.weeklyRestReleased).toBe(true);
  });

  test('주휴를 확인한 적 없으면 풀렸다고 하지 않는다', async () => {
    mockRpc.mockResolvedValueOnce({ data: { id: 'pay', gross: 167, weekly_rest_pay: null }, error: null });
    const saved = await applyDailyPayroll(employee, '2027-01', rows, { ...previous, weekly_rest_pay: null });
    expect(saved.weeklyRestReleased).toBeUndefined();
  });

  test('정산을 마친 달이라 줄어드는 반영이면 직원 확인 문구', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'PAYROLL_SETTLED_REDUCTION' } });
    await expect(applyDailyPayroll(employee, '2027-01', rows, previous)).rejects.toThrow('정산을 마친 달이라 주휴수당을 뺄 수 없어요. 다시 불러온 뒤 넣어 주세요.');
  });
});
