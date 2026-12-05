import {
  getPaidAbsenceTotal, isWeeklyRestChanged,
  answerRestDay, answerStoreClosedDay, confirmAllWeeklyRest, confirmWeeklyRest, EMPTY_CLOSE_GAPS, getDeductedDates, getHeadcountReference,
  getPayrollCloseGaps, getPayrollCloseNotices, getWeeklyRestEstimates, PAYROLL_CLOSE_ERROR_MESSAGES, settleBlockMessage, settleBlockCode,
  WEEKLY_REST_REDUCTION_MESSAGE,
} from '../../lib/services/payrollClose';
import { NOT_READY_MESSAGE } from '../../lib/services/absenceRpc';

const mockRpc = jest.fn();
const mockFrom = jest.fn();
const mockCalculate = jest.fn();
jest.mock('../../lib/supabase', () => ({ supabase: {
  rpc: (...args: unknown[]) => mockRpc(...args),
  from: (...args: unknown[]) => mockFrom(...args),
} }));
jest.mock('../../lib/services/payroll', () => ({ calculatePayroll: (...args: unknown[]) => mockCalculate(...args) }));

const missing = { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
const employee = { id: 'e', store_id: 's', employment_type: 'part_time', non_taxable: 0 } as never;
const payroll = (patch = {}) => ({ id: 'p', store_id: 's', employee_id: 'e', year_month: '2027-01', gross: 500000, revision: 3, weekly_rest_pay: null, ...patch }) as never;
const calculated = { calculation_version: 'v', gross: 0, net_pay: 0 };

beforeEach(() => {
  mockRpc.mockReset().mockResolvedValue({ data: null, error: null });
  mockFrom.mockReset();
  mockCalculate.mockReset().mockResolvedValue(calculated);
});

describe('마감 빠진 것', () => {
  test('인자 이름을 맞추고, 빠진 배열은 빈 배열로 채운다', async () => {
    mockRpc.mockResolvedValueOnce({ data: { open_punches: [{ employee_id: 'e', work_date: '2027-01-03', clock_in_at: 't', punch_id: 'p' }] }, error: null });
    const gaps = await getPayrollCloseGaps('s', '2027-01');
    expect(mockRpc).toHaveBeenCalledWith('get_payroll_close_gaps', { p_store_id: 's', p_year_month: '2027-01' });
    expect(gaps.open_punches).toHaveLength(1);
    expect(gaps.rest_days).toEqual([]);
    expect(gaps.answered).toEqual([]);
    expect(gaps.needs_reapply).toEqual([]);
  });

  test('다시 넣어야 하는 명세(needs_reapply)를 그대로 받는다', async () => {
    const needs = [{ employee_id: 'e', payroll_id: 'p', kind: 'daily' }, { employee_id: 'r', payroll_id: 'q', kind: 'regular' }];
    mockRpc.mockResolvedValueOnce({ data: { needs_reapply: needs }, error: null });
    expect((await getPayrollCloseGaps('s', '2027-01')).needs_reapply).toEqual(needs);
  });

  test('서버 적용 전이면 빠진 것 없음, 권한 거절은 그대로 오류', async () => {
    mockRpc.mockResolvedValueOnce(missing);
    expect(await getPayrollCloseGaps('s', '2027-01')).toEqual(EMPTY_CLOSE_GAPS);
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'PAYROLL_CLOSE_FORBIDDEN' } });
    await expect(getPayrollCloseGaps('s', '2027-01')).rejects.toThrow(PAYROLL_CLOSE_ERROR_MESSAGES.PAYROLL_CLOSE_FORBIDDEN);
  });

  test('대상 월 형식이 틀리면 서버에 묻지 않는다', async () => {
    await expect(getPayrollCloseGaps('s', '2027-1')).rejects.toThrow('대상 월');
    expect(mockRpc).not.toHaveBeenCalled();
  });
});

describe('쉰 날 답', () => {
  test('답하기·답 지우기·매장이 쉰 날', async () => {
    const answer = { id: 'x', kind: 'absence_unexcused', is_paid: null, deduct_pay: true, deduct_amount: '96774' };
    mockRpc.mockResolvedValueOnce({ data: answer, error: null });
    expect(await answerRestDay({ employeeId: 'e', workDate: '2027-01-05', kind: 'absence_unexcused', deduct: true }))
      .toEqual({ ...answer, deduct_amount: 96774 });
    expect(mockRpc).toHaveBeenLastCalledWith('answer_rest_day',
      { p_employee_id: 'e', p_work_date: '2027-01-05', p_kind: 'absence_unexcused', p_is_paid: null, p_deduct: true });
    await answerRestDay({ employeeId: 'e', workDate: '2027-01-05', kind: null });
    expect(mockRpc).toHaveBeenLastCalledWith('answer_rest_day',
      { p_employee_id: 'e', p_work_date: '2027-01-05', p_kind: null, p_is_paid: null, p_deduct: false });
    mockRpc.mockResolvedValueOnce({ data: 5, error: null });
    expect(await answerStoreClosedDay('s', '2027-01-27')).toBe(5);
    expect(mockRpc).toHaveBeenLastCalledWith('answer_store_closed_day', { p_store_id: 's', p_work_date: '2027-01-27' });
  });

  test.each([
    ['REST_DAY_NOT_CANDIDATE'], ['REST_DAY_FORBIDDEN'], ['PAYROLL_SETTLED_REDUCTION'],
  ])('%s는 사용자 문구로', async code => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'P0001', message: code } });
    await expect(answerRestDay({ employeeId: 'e', workDate: '2027-01-05', kind: 'absence_approved', isPaid: false }))
      .rejects.toThrow(PAYROLL_CLOSE_ERROR_MESSAGES[code]);
  });

  test('서버 적용 전 저장은 "아직 쓸 수 없어요"', async () => {
    mockRpc.mockResolvedValueOnce(missing);
    await expect(answerStoreClosedDay('s', '2027-01-27')).rejects.toThrow(NOT_READY_MESSAGE);
  });
});

describe('주휴', () => {
  test('예상 조회: 숫자 칸을 숫자로, 서버 적용 전이면 빈 목록', async () => {
    mockRpc.mockResolvedValueOnce({ data: [{ employee_id: 'e', payroll_id: 'p', total: '40000', confirmed: false, confirmed_amount: null, edited: false,
      weeks: [{ week_start: '2027-01-04', week_end: '2027-01-10', promised_minutes: 1200, basis: 'schedule', reason: 'ok', hourly_wage: '10320', amount: '41280' }] }], error: null });
    const [row] = await getWeeklyRestEstimates('s', '2027-01');
    expect(mockRpc).toHaveBeenCalledWith('get_weekly_rest_estimates', { p_store_id: 's', p_year_month: '2027-01' });
    expect(row.total).toBe(40000);
    expect(row.confirmed_amount).toBeNull();
    expect(row.weeks[0].amount).toBe(41280);
    expect(row.weeks[0].hourly_wage).toBe(10320);
    mockRpc.mockResolvedValueOnce(missing);
    expect(await getWeeklyRestEstimates('s', '2027-01')).toEqual([]);
  });

  test('확인: 기존 주휴를 뺀 세전 + 새 금액으로 공제를 다시 계산해 함께 보낸다', async () => {
    mockRpc.mockResolvedValueOnce({ data: { id: 'p', weekly_rest_pay: 40000 }, error: null });
    await confirmWeeklyRest({ employee, payroll: payroll({ gross: 530000, weekly_rest_pay: 30000 }), amount: 40000, edited: false });
    expect(mockCalculate).toHaveBeenCalledWith(employee, { minutes: 0, hourlyWage: 1 }, '2027-01', 540000);
    expect(mockRpc).toHaveBeenCalledWith('confirm_weekly_rest',
      { p_payroll_id: 'p', p_revision: 3, p_amount: 40000, p_edited: false, p_calculated: calculated });
  });

  test('확인 풀기(NULL)는 주휴를 뺀 세전으로 다시 계산한다', async () => {
    await confirmWeeklyRest({ employee, payroll: payroll({ gross: 530000, weekly_rest_pay: 30000 }), amount: null, edited: false });
    expect(mockCalculate).toHaveBeenCalledWith(employee, { minutes: 0, hourlyWage: 1 }, '2027-01', 500000);
    expect(mockRpc.mock.calls[0][1].p_amount).toBeNull();
  });

  test('금액이 0원 이상 정수가 아니거나 다른 직원 명세면 보내지 않는다', async () => {
    await expect(confirmWeeklyRest({ employee, payroll: payroll(), amount: -1, edited: true })).rejects.toThrow('금액');
    await expect(confirmWeeklyRest({ employee, payroll: payroll({ employee_id: 'other' }), amount: 1, edited: false })).rejects.toThrow('직원');
    expect(mockRpc).not.toHaveBeenCalled();
  });

  test('확인 거절 코드는 문구로', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'P0001', message: 'WEEKLY_REST_CHANGED' } });
    await expect(confirmWeeklyRest({ employee, payroll: payroll(), amount: 1000, edited: false })).rejects.toThrow(PAYROLL_CLOSE_ERROR_MESSAGES.WEEKLY_REST_CHANGED);
  });

  test("'모두 더하기'는 차례로 확인하고 성공·실패·결과 모름을 나눈다", async () => {
    const other = { ...(employee as object), id: 'e2' } as never;
    const third = { ...(employee as object), id: 'e3' } as never;
    mockRpc
      .mockResolvedValueOnce({ data: { id: 'p' }, error: null })
      .mockResolvedValueOnce({ data: null, error: { code: 'P0001', message: 'WEEKLY_REST_CHANGED' } })
      .mockRejectedValueOnce(new TypeError('Network request failed'));
    const result = await confirmAllWeeklyRest([
      { employee, payroll: payroll(), amount: 1000 },
      { employee: other, payroll: payroll({ id: 'p2', employee_id: 'e2' }), amount: 2000 },
      { employee: third, payroll: payroll({ id: 'p3', employee_id: 'e3' }), amount: 3000 },
    ]);
    expect(result).toEqual({ succeeded: ['e'], failed: [{ employeeId: 'e2', message: PAYROLL_CLOSE_ERROR_MESSAGES.WEEKLY_REST_CHANGED, code: 'WEEKLY_REST_CHANGED' }], unknown: ['e3'] });
    expect(mockRpc.mock.calls.map(call => call[1].p_payroll_id)).toEqual(['p', 'p2', 'p3']);
  });
});

describe('안내·상시 근로자', () => {
  test('서버 적용 전이면 안내 없음·참고값 없음', async () => {
    mockRpc.mockResolvedValueOnce(missing).mockResolvedValueOnce(missing);
    expect(await getPayrollCloseNotices('s', '2027-01')).toEqual({ five_or_more: null, headcount: null });
    expect(await getHeadcountReference('s')).toEqual({ store_avg: null, owner_total_avg: null, owner_store_count: null });
  });

  test('인자 이름과 결과 모양', async () => {
    const notices = { five_or_more: null, headcount: { setting: 'under_five', store_avg: 5.4, owner_total_avg: null, owner_store_count: null } };
    mockRpc.mockResolvedValueOnce({ data: notices, error: null });
    expect(await getPayrollCloseNotices('s', '2027-01')).toEqual(notices);
    expect(mockRpc).toHaveBeenLastCalledWith('get_payroll_close_notices', { p_store_id: 's', p_year_month: '2027-01' });
    mockRpc.mockResolvedValueOnce({ data: { store_avg: '4.5', owner_total_avg: 9, owner_store_count: 2 }, error: null });
    expect(await getHeadcountReference('s')).toEqual({ store_avg: 4.5, owner_total_avg: 9, owner_store_count: 2 });
    expect(mockRpc).toHaveBeenLastCalledWith('get_headcount_reference', { p_store_id: 's' });
  });
});

describe('공제 날짜', () => {
  function chain(result: { data: unknown; error: unknown }) {
    const builder: Record<string, jest.Mock> = {};
    for (const name of ['select', 'eq', 'is', 'gte', 'lte', 'order']) builder[name] = jest.fn(() => builder);
    (builder as unknown as { then: unknown }).then = (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve);
    mockFrom.mockReturnValue(builder);
    return builder;
  }

  test('그 달 살아 있는 공제 답의 날짜만 읽는다', async () => {
    const builder = chain({ data: [{ work_date: '2027-01-05' }, { work_date: '2027-01-12' }], error: null });
    expect(await getDeductedDates('e', '2027-01')).toEqual(['2027-01-05', '2027-01-12']);
    expect(mockFrom).toHaveBeenCalledWith('schedule_day_exceptions');
    expect(builder.eq).toHaveBeenCalledWith('employee_id', 'e');
    expect(builder.eq).toHaveBeenCalledWith('deduct_pay', true);
    expect(builder.is).toHaveBeenCalledWith('revoked_at', null);
    expect(builder.gte).toHaveBeenCalledWith('work_date', '2027-01-01');
    expect(builder.lte).toHaveBeenCalledWith('work_date', '2027-01-31');
  });

  test('표가 아직 없는 서버면 공제 없음, 권한 오류는 그대로', async () => {
    chain({ data: null, error: { code: 'PGRST205', message: "Could not find the table 'public.schedule_day_exceptions'" } });
    expect(await getDeductedDates('e', '2027-01')).toEqual([]);
    chain({ data: null, error: { code: '42501', message: 'permission denied' } });
    await expect(getDeductedDates('e', '2027-01')).rejects.toThrow();
  });
});

test('정산 막기 코드를 문구로(모르는 오류는 null)', () => {
  expect(settleBlockMessage(new Error('PAYROLL_SETTLE_REST_DAY_PENDING'))).toBe('쉰 날을 먼저 확인해 주세요.');
  expect(settleBlockMessage({ message: 'PAYROLL_SETTLE_OPEN_PUNCH' })).toBe(PAYROLL_CLOSE_ERROR_MESSAGES.PAYROLL_SETTLE_OPEN_PUNCH);
  expect(settleBlockMessage(new Error('boom'))).toBeNull();
  expect(settleBlockMessage(null)).toBeNull();
});

test('모든 문구는 해요체이고 서버 코드를 드러내지 않는다', () => {
  for (const message of Object.values(PAYROLL_CLOSE_ERROR_MESSAGES)) {
    expect(message).toMatch(/요\.$/);
    expect(message).not.toMatch(/[A-Z_]{4,}/);
  }
});

test('서버가 더 보내는 stale·paid_amount를 살려 둔다(다시 확인 필요와 아직 안 더함 구분, 유급 결근 금액)', async () => {
  mockRpc.mockResolvedValueOnce({ data: [{ employee_id: 'e', payroll_id: 'p', total: '30000', confirmed: false, confirmed_amount: '20000', edited: false, stale: true, weeks: [] }], error: null });
  const [estimate] = await getWeeklyRestEstimates('s', '2027-01');
  expect(estimate.stale).toBe(true);
  expect(estimate.confirmed_amount).toBe(20000);
  mockRpc.mockResolvedValueOnce({ data: { answered: [{ id: 'a', employee_id: 'e', work_date: '2027-01-05', kind: 'absence_approved', is_paid: true, deduct_pay: false, deduct_amount: null, paid_amount: '64000', start_time: null, end_time: null }] }, error: null });
  const gaps = await getPayrollCloseGaps('s', '2027-01');
  expect(gaps.answered[0].paid_amount).toBe(64000);
  expect(gaps.open_punches).toEqual([]);
});

test('유급 결근 합계: 그 직원의 유급 승인 결근만 더하고, 금액 모르는 줄이 있으면 null, 서버 적용 전이면 0', async () => {
  const answered = [
    { id: 'a', employee_id: 'e', work_date: '2027-01-05', kind: 'absence_approved', is_paid: true, deduct_pay: false, deduct_amount: null, paid_amount: 64000 },
    { id: 'b', employee_id: 'e', work_date: '2027-01-06', kind: 'absence_approved', is_paid: false, deduct_pay: false, deduct_amount: null, paid_amount: null },
    { id: 'c', employee_id: 'x', work_date: '2027-01-06', kind: 'absence_approved', is_paid: true, deduct_pay: false, deduct_amount: null, paid_amount: 9 },
    { id: 'd', employee_id: 'e', work_date: '2027-01-07', kind: 'absence_unexcused', is_paid: null, deduct_pay: true, deduct_amount: 50000, paid_amount: null },
  ];
  mockRpc.mockResolvedValueOnce(missing).mockResolvedValueOnce({ data: { answered }, error: null });
  expect(await getPaidAbsenceTotal('s', 'e', '2027-01')).toBe(64000);
  expect(mockRpc).toHaveBeenCalledWith('get_paid_absence_total', { p_employee_id: 'e', p_year_month: '2027-01' });
  expect(mockRpc).toHaveBeenLastCalledWith('get_payroll_close_gaps', { p_store_id: 's', p_year_month: '2027-01' });
  mockRpc.mockResolvedValueOnce(missing).mockResolvedValueOnce({ data: { answered: [{ ...answered[0], paid_amount: null }] }, error: null });
  expect(await getPaidAbsenceTotal('s', 'e', '2027-01')).toBeNull();
  mockRpc.mockResolvedValueOnce(missing).mockResolvedValueOnce(missing);
  expect(await getPaidAbsenceTotal('s', 'e', '2027-01')).toBe(0);
  mockRpc.mockResolvedValueOnce(missing).mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'PAYROLL_CLOSE_FORBIDDEN' } });
  await expect(getPaidAbsenceTotal('s', 'e', '2027-01')).rejects.toThrow('사장님이나 점장님');
});

test('주휴 확인이 WEEKLY_REST_CHANGED로 거절되면 급여에 다시 넣으라고 안내하고, 화면이 그 경우를 구분할 수 있다', async () => {
  expect(PAYROLL_CLOSE_ERROR_MESSAGES.WEEKLY_REST_CHANGED).toBe('다시 불러온 뒤 다시 확인해 주세요. 근무가 바뀌었으면 급여에 다시 넣어야 해요.');
  const changed = await confirmWeeklyRestFailure();
  expect(isWeeklyRestChanged(changed)).toBe(true);
  expect(isWeeklyRestChanged(new Error('x'))).toBe(false);
});
async function confirmWeeklyRestFailure(): Promise<unknown> {
  mockRpc.mockResolvedValueOnce({ data: null, error: { code: '55000', message: 'WEEKLY_REST_CHANGED' } });
  return confirmWeeklyRest({ employee, payroll: payroll(), amount: 100, edited: false }).catch((error: unknown) => error);
}

describe('검증 뒤 보완 2', () => {
  test('유급 결근 합계: 사람별 서버 함수를 먼저 쓰고 매장 전체 조회는 하지 않는다', async () => {
    mockRpc.mockResolvedValueOnce({ data: '64000', error: null });
    expect(await getPaidAbsenceTotal('s', 'e', '2027-01')).toBe(64000);
    expect(mockRpc).toHaveBeenCalledTimes(1);
  });

  test('유급 결근 합계: 시급을 모르면(DAILY_WORK_RATE_REQUIRED) null, 그 밖의 오류는 그대로', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'P0001', message: 'DAILY_WORK_RATE_REQUIRED' } });
    expect(await getPaidAbsenceTotal('s', 'e', '2027-01')).toBeNull();
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'PAYROLL_CLOSE_FORBIDDEN' } });
    await expect(getPaidAbsenceTotal('s', 'e', '2027-01')).rejects.toThrow(PAYROLL_CLOSE_ERROR_MESSAGES.PAYROLL_CLOSE_FORBIDDEN);
    expect(mockRpc).toHaveBeenCalledTimes(2);
  });

  test('주휴 확인이 정산 마친 달 감액으로 거절되면 주휴수당 문구', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: '55000', message: 'PAYROLL_SETTLED_REDUCTION' } });
    await expect(confirmWeeklyRest({ employee, payroll: payroll(), amount: null, edited: false })).rejects.toThrow(WEEKLY_REST_REDUCTION_MESSAGE);
    expect(WEEKLY_REST_REDUCTION_MESSAGE).toBe('정산을 마친 달이라 주휴수당을 줄일 수 없어요.');
  });

  test('settleBlockCode: 정산 거절 고정 코드를 구분해 돌려준다', () => {
    for (const code of ['PAYROLL_SETTLE_OPEN_PUNCH', 'PAYROLL_SETTLE_REST_DAY_PENDING', 'DAILY_WORK_REVIEW_REQUIRED', 'WEEKLY_REST_CHANGED',
      'REGULAR_SNAPSHOT_DEDUCTION_MISMATCH', 'REGULAR_SNAPSHOT_EMPLOYMENT_END_MISMATCH']) {
      expect(settleBlockCode(new Error(code))).toBe(code);
    }
    expect(settleBlockCode(new Error('REGULAR_SNAPSHOT_EMPLOYMENT_END_MISMATCH'))).toBe('REGULAR_SNAPSHOT_EMPLOYMENT_END_MISMATCH');
    expect(settleBlockCode(new Error('boom'))).toBeNull();
    expect(settleBlockCode(null)).toBeNull();
  });
});

test('유급 결근 합계: DAILY_WORK_FORBIDDEN(점장 본인·파트타이머 아님·직원 없음)은 모두 맞는 문구로 안내한다', async () => {
  mockRpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'DAILY_WORK_FORBIDDEN' } });
  await expect(getPaidAbsenceTotal('s', 'e', '2027-01')).rejects.toThrow('이 직원의 급여는 여기서 바꿀 수 없어요. 사장님에게 확인해 주세요.');
});

test('쉰 날 답이 정산 마친 달 감액으로 거절되면 직원 확인 길을 말하지 않는다', async () => {
  mockRpc.mockResolvedValueOnce({ data: null, error: { code: '55000', message: 'PAYROLL_SETTLED_REDUCTION' } });
  await expect(answerRestDay({ employeeId: 'e', workDate: '2027-01-05', kind: 'absence_unexcused', isPaid: null }))
    .rejects.toThrow('정산을 마친 달이라 급여가 줄어드는 쪽으로는 바꿀 수 없어요.');
});
