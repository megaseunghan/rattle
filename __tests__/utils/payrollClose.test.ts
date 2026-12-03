import { closeDayDone, currentStep, uncalculatedRows, dailyLaborSummary, deductionsOf, editedKeys, failedToSettle, netTotal, periodLabel, splitCloseRows, stepProgress,
  visibleDeductionKeys, type CloseRow } from '../../lib/payroll/close';
import type { Employee, Payroll } from '../../types';

const emp = (id: string, type: 'regular' | 'part_time', extra: Partial<Employee> = {}) =>
  ({ id, name: `가상${id}`, employment_type: type, is_active: true, weekly_minutes: 2400, income_type: 'employee', ...extra }) as Employee;
const pay = (employeeId: string, extra: Partial<Payroll> = {}) => ({
  id: `p-${employeeId}`, store_id: 's', employee_id: employeeId, year_month: '2026-11', gross: 1_000_000, taxable_base: 1_000_000,
  national_pension: 45_000, health_insurance: 35_000, long_term_care: 4_000, employment_insurance: 9_000, income_tax: 10_000,
  local_income_tax: 1_000, withholding_tax: 0, net_pay: 896_000, is_settled: false, settled_at: null, created_at: '', ...extra,
}) as Payroll;
const ZERO = deductionsOf(pay('z', { national_pension: 0, health_insurance: 0, long_term_care: 0, employment_insurance: 0, income_tax: 0, local_income_tax: 0 }));

describe('splitCloseRows', () => {
  it('명세 없는 재직자와 근무 분이 빈 파트 명세를 빠진 것으로, 나머지를 작성 행으로 나눈다', () => {
    const employees = [emp('a', 'regular'), emp('b', 'part_time'), emp('c', 'part_time'), emp('d', 'part_time'), emp('x', 'regular', { is_active: false })];
    const payrolls = [pay('a'), pay('c', { worked_minutes: null }), pay('d', { worked_minutes: 0 }), pay('a', { id: 'other-month', year_month: '2026-10' })];
    const { rows, gaps } = splitCloseRows(employees, payrolls, '2026-11');
    expect(gaps.map(g => [g.employee.id, g.kind])).toEqual([['b', 'part_minutes'], ['c', 'part_minutes']]);
    // 0분은 입력 완료, 퇴사자는 명세가 없어도 빠진 것이 아니다.
    expect(rows.map(r => r.employee.id)).toEqual(['a', 'd']);
  });

  it('근무 분이 빈 퇴사 파트타이머 명세는 정산을 막지 않는다(기존 규칙과 같다)', () => {
    const { rows, gaps } = splitCloseRows([emp('y', 'part_time', { is_active: false })], [pay('y', { worked_minutes: null })], '2026-11');
    expect(gaps).toHaveLength(0);
    expect(rows.map(r => r.employee.id)).toEqual(['y']);
  });

  it('명세가 남은 퇴사자는 작성 행에 넣는다', () => {
    const { rows, gaps } = splitCloseRows([emp('x', 'regular', { is_active: false })], [pay('x')], '2026-11');
    expect(rows).toHaveLength(1);
    expect(gaps).toHaveLength(0);
  });
});

describe('currentStep', () => {
  const row = (settled: boolean): CloseRow => ({ employee: emp('a', 'regular'), payroll: pay('a', { is_settled: settled }) });
  it('빠진 것이 있으면 다른 선택과 상관없이 1단계', () => {
    expect(currentStep([row(true)], [{ employee: emp('b', 'regular'), kind: 'regular_slip' }], 3)).toBe(1);
  });
  it('모두 정산했으면 완료, 일부만 정산했으면 3단계, 아무도 안 했으면 2단계', () => {
    expect(currentStep([row(true), row(true)], [], null)).toBe('done');
    expect(currentStep([row(true), row(false)], [], null)).toBe(3);
    expect(currentStep([row(false)], [], null)).toBe(2);
    expect(currentStep([row(false)], [], 3)).toBe(3);
  });
  it('명세가 하나도 없으면 완료로 보지 않는다', () => {
    expect(currentStep([], [], null)).toBe(2);
  });
  it('진행 막대는 단계·살펴본 비율로 찬다', () => {
    expect(stepProgress(1, 0, 3)).toBe(0);
    expect(stepProgress(2, 0, 3)).toBeCloseTo(1 / 3);
    expect(stepProgress(2, 3, 3)).toBeLessThan(2 / 3);
    expect(stepProgress('done', 0, 3)).toBe(1);
  });
});

describe('공제 줄', () => {
  it('4대보험 대상은 여섯 칸, 3.3%는 한 칸, 저장값이 있는 칸은 늘 보인다', () => {
    const saved = deductionsOf(pay('a'));
    expect(visibleDeductionKeys('insured', saved, null)).toEqual(['national_pension', 'health_insurance', 'long_term_care', 'employment_insurance', 'income_tax', 'local_income_tax']);
    expect(visibleDeductionKeys('freelancer', ZERO, null)).toEqual(['withholding_tax']);
    expect(visibleDeductionKeys('uninsured_employee', { ...ZERO, employment_insurance: 3_000 }, null)).toEqual(['employment_insurance', 'income_tax', 'local_income_tax']);
  });
  it('주 근무시간이 없고 공제가 모두 0이면 줄이 없다(확인 필요로 보인다)', () => {
    expect(visibleDeductionKeys('needs_hours', ZERO, ZERO)).toEqual([]);
  });
  it('예상값과 다른 칸만 고친 칸으로 보고, 예상값을 모르면 아무것도 고친 칸이 아니다', () => {
    const saved = { ...deductionsOf(pay('a')), income_tax: 31_200 };
    expect(editedKeys(saved, deductionsOf(pay('a')))).toEqual(['income_tax']);
    expect(editedKeys(saved, null)).toEqual([]);
  });
});

it('정산 요청 뒤에도 정산 전인 사람만 못 바꾼 사람으로 본다', () => {
  const rows: CloseRow[] = [
    { employee: emp('a', 'regular'), payroll: pay('a', { is_settled: true }) },
    { employee: emp('b', 'regular'), payroll: pay('b', { is_settled: false }) },
    { employee: emp('c', 'regular'), payroll: pay('c', { is_settled: false }) },
  ];
  expect(failedToSettle(['p-a', 'p-b'], rows).map(r => r.employee.id)).toEqual(['b']);
});

it('합계·일용 요약·기간 표시', () => {
  expect(netTotal([{ employee: emp('a', 'regular'), payroll: pay('a') }, { employee: emp('b', 'regular'), payroll: pay('b', { net_pay: 4 }) }])).toBe(896_004);
  expect(dailyLaborSummary([])).toBeNull();
  expect(dailyLaborSummary([{ laborer_id: 'l1', work_date: '2026-11-01', gross: 100 }, { laborer_id: 'l1', work_date: '2026-11-02', gross: 100 },
    { laborer_id: 'l2', work_date: '2026-11-01', gross: 50 }])).toEqual({ people: 2, days: 3, gross: 250 });
  expect(periodLabel('2026-11')).toBe('11월 1일~30일');
  expect(periodLabel('2028-02')).toBe('2월 1일~29일');
});

describe('uncalculatedRows', () => {
  const zero = (id: string, extra: Partial<Employee> = {}, payExtra: Partial<Payroll> = {}): CloseRow =>
    ({ employee: emp(id, 'part_time', extra), payroll: pay(id, { national_pension: 0, health_insurance: 0, long_term_care: 0, employment_insurance: 0, income_tax: 0, local_income_tax: 0, ...payExtra }) });
  it('주 근무시간이 없으면 정하기, 정한 뒤 계산하면 공제가 있으면 다시 계산으로 본다', () => {
    const rows = [zero('a', { weekly_minutes: null }), zero('b'), zero('c'), { employee: emp('d', 'regular'), payroll: pay('d') }];
    const expected = (row: CloseRow) => (row.employee.id === 'b' ? deductionsOf(pay('b')) : row.employee.id === 'c' ? ZERO : null);
    expect(uncalculatedRows(rows, expected).map(r => [r.employee.id, r.reason])).toEqual([['a', 'hours'], ['b', 'recalc']]);
  });
  it('예상값을 아직 모르면(계산 중·실패) 경고에 남기고, 세전이 0원이면 넣지 않는다', () => {
    expect(uncalculatedRows([zero('b')], () => null).map(r => r.reason)).toEqual(['unknown']);
    expect(uncalculatedRows([zero('a', { weekly_minutes: null }, { gross: 0 })], () => null)).toEqual([]);
  });
});

it('마감일 알림 숨김: 점장은 본인 명세를 빼고, 사장은 매장 전체로 판정한다', () => {
  const rows = [{ employee_id: 'a', is_settled: true }, { employee_id: 'mgr', is_settled: false }];
  expect(closeDayDone(rows, 'mgr')).toBe(true);
  expect(closeDayDone(rows, null)).toBe(false);
  expect(closeDayDone([{ employee_id: 'mgr', is_settled: false }], 'mgr')).toBe(true);
  expect(closeDayDone([], 'mgr')).toBe(false);
});
