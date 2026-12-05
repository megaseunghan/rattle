const mockSingle = jest.fn();
const mockUpdate = jest.fn();
const mockSelect = jest.fn();
jest.mock('../../lib/supabase', () => ({
  supabase: { from: () => ({ update: (patch: unknown) => { mockUpdate(patch); return { eq: () => ({ select: (columns?: string) => {
    // updateEmployee는 .select().single(), deactivateEmployee는 .select('id')로 끝난다.
    if (columns === 'id') return mockSelect(patch);
    return { single: mockSingle };
  } }) }; } }) },
}));
jest.mock('../../lib/services/cacheInvalidation', () => ({ invalidateCachedStore: jest.fn() }));
import { deactivateEmployee, EmployeeColumnMissingError, updateEmployee } from '../../lib/services/employees';

beforeEach(() => { mockUpdate.mockClear(); mockSelect.mockReset(); });

it('수습 마지막 날 범위 거절은 안내 문구로 바꾼다', async () => {
  mockSingle.mockResolvedValueOnce({ data: null, error: { message: 'PROBATION_END_OUT_OF_RANGE' } });
  await expect(updateEmployee('e', { probation_ends_on: '2027-01-01' } as never)).rejects.toThrow('수습 마지막 날은 입사일부터 3개월 안에서 골라 주세요.');
});
it('잘못된 계좌번호 거절도 안내 문구로 바꾼다', async () => {
  mockSingle.mockResolvedValueOnce({ data: null, error: { message: 'ACCOUNT_NUMBER_INVALID' } });
  await expect(updateEmployee('e', { account_number: '12' } as never)).rejects.toThrow('계좌번호를 숫자 6~30자리로 입력해 주세요.');
});
it('주 근무시간 0분 거절도 안내 문구로 바꾼다', async () => {
  mockSingle.mockResolvedValueOnce({ data: null, error: { message: 'new row for relation "employees" violates check constraint "employees_weekly_minutes_positive_check"' } });
  await expect(updateEmployee('e', { weekly_minutes: 0 } as never)).rejects.toThrow('주 근무시간을 10분 이상으로 골라 주세요.');
});
it('서버에 아직 없는 마지막 근무일 칸(PGRST204)만 칸 없음 오류로 구분한다', async () => {
  mockSingle.mockResolvedValueOnce({ data: null, error: { code: 'PGRST204', message: "Could not find the 'resigned_on' column of 'employees' in the schema cache" } });
  const error = await updateEmployee('e', { resigned_on: '2026-12-05' } as never).catch(e => e);
  expect(error).toBeInstanceOf(EmployeeColumnMissingError);
  expect(error.column).toBe('resigned_on');
});
it('다른 칸이 없다는 오류나 다른 코드는 칸 없음으로 보지 않는다', async () => {
  mockSingle.mockResolvedValueOnce({ data: null, error: { code: 'PGRST204', message: "Could not find the 'other' column" } });
  await expect(updateEmployee('e', {} as never)).rejects.not.toBeInstanceOf(EmployeeColumnMissingError);
  mockSingle.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'resigned_on permission denied' } });
  await expect(updateEmployee('e', {} as never)).rejects.not.toBeInstanceOf(EmployeeColumnMissingError);
});
it('마지막 근무일이 입사일보다 앞서면 안내 문구로 바꾼다', async () => {
  mockSingle.mockResolvedValueOnce({ data: null, error: { code: '23514', message: 'violates check constraint "employees_resigned_on_after_join"' } });
  await expect(updateEmployee('e', { resigned_on: '2020-01-01' } as never)).rejects.toThrow('마지막 근무일은 입사일과 같거나 그 뒤로 골라 주세요.');
});

describe('퇴사 처리(직원에서 빼기)', () => {
  test('마지막 근무일과 비활성을 한 번의 UPDATE로 저장한다', async () => {
    mockSelect.mockResolvedValueOnce({ data: [{ id: 'e' }], error: null });
    await expect(deactivateEmployee('e', '2026-12-05')).resolves.toEqual({ resignedOnSaved: true });
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    expect(mockUpdate).toHaveBeenCalledWith({ is_active: false, resigned_on: '2026-12-05' });
  });
  test('날짜 없이 부르면 예전처럼 비활성만 저장한다', async () => {
    mockSelect.mockResolvedValueOnce({ data: [{ id: 'e' }], error: null });
    await expect(deactivateEmployee('e')).resolves.toEqual({ resignedOnSaved: false });
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    expect(mockUpdate).toHaveBeenCalledWith({ is_active: false });
  });
  test('서버에 마지막 근무일 칸이 없을 때만 날짜 없이 한 번 더 저장한다', async () => {
    mockSelect
      .mockResolvedValueOnce({ data: null, error: { code: 'PGRST204', message: "Could not find the 'resigned_on' column of 'employees' in the schema cache" } })
      .mockResolvedValueOnce({ data: [{ id: 'e' }], error: null });
    await expect(deactivateEmployee('e', '2026-12-05')).resolves.toEqual({ resignedOnSaved: false });
    expect(mockUpdate.mock.calls).toEqual([[{ is_active: false, resigned_on: '2026-12-05' }], [{ is_active: false }]]);
  });
  test('다른 거절은 다시 저장하지 않고 안내 문구로 알린다(직원은 그대로 활성)', async () => {
    mockSelect.mockResolvedValueOnce({ data: null, error: { code: '23514', message: 'violates check constraint "employees_resigned_on_after_join"' } });
    await expect(deactivateEmployee('e', '2020-01-01')).rejects.toThrow('마지막 근무일은 입사일과 같거나 그 뒤로 골라 주세요.');
    expect(mockUpdate).toHaveBeenCalledTimes(1);
  });
  test('바뀐 줄이 없으면 권한·대상 안내', async () => {
    mockSelect.mockResolvedValueOnce({ data: [], error: null });
    await expect(deactivateEmployee('e', '2026-12-05')).rejects.toThrow('삭제 권한이 없거나 직원을 찾을 수 없습니다.');
  });
});
