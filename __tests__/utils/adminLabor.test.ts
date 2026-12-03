import {
  buildLaborRows, laborTotals, openSubmissionCount, payrollCheckItems, projectedMonthEnd, remainingScheduledGross, revenueRatio,
} from '../../lib/payroll/adminLabor';
import type { CrewSchedule, Employee, Payroll, PayrollWorkSubmission } from '../../types';

const regular = { id: 'r', store_id: 's', name: '정규', employment_type: 'regular', base_salary: 3_000_000, non_taxable: 0, hourly_wage: null,
  is_active: true, joined_at: '2026-01-01', created_at: '2026-01-01T00:00:00Z' } as unknown as Employee;
const part = { id: 'p', store_id: 's', name: '파트', employment_type: 'part_time', base_salary: 0, non_taxable: 0, hourly_wage: 10_000,
  is_active: true, joined_at: '2026-01-01', created_at: '2026-01-01T00:00:00Z' } as unknown as Employee;
const partPayroll = { id: 'pp', store_id: 's', employee_id: 'p', year_month: '2026-11', gross: 200_000, net_pay: 200_000, is_settled: false,
  worked_minutes: 1200, applied_hourly_wage: 10_000,
  daily_work_snapshot: [{ work_date: '2026-11-27', worked_minutes: 600, applied_hourly_wage: 10_000 }, { work_date: '2026-11-28', worked_minutes: 600, applied_hourly_wage: 10_000 }],
} as unknown as Payroll;
const history = { r: [{ id: 'h', employee_id: 'r', store_id: 's', effective_date: '2026-01-01', base_salary: 3_000_000, hourly_wage: null, non_taxable: 0, memo: null, created_at: '2026-01-01T00:00:00Z' }] } as never;
// 2026-11-28 12:00 KST
const now = new Date('2026-11-28T03:00:00Z');
const base = { employees: [regular, part], allEmployees: [regular, part], monthPayrolls: [partPayroll], yearMonth: '2026-11', now, history };

describe('인건비 관리자 계산', () => {
  it('정규직은 오늘까지 일할, 파트타이머는 작성된 명세 금액이다', () => {
    const rows = buildLaborRows(base);
    expect(rows.find(row => row.employee.id === 'r')).toMatchObject({ isPart: false, accrued: 2_800_000, status: 'none' });
    expect(rows.find(row => row.employee.id === 'p')).toMatchObject({ isPart: true, accrued: 200_000, status: 'review' });
    expect(laborTotals(base)).toEqual({ regular: 2_800_000, part: 200_000, total: 3_000_000, regularCount: 1, partCount: 1 });
  });

  it('급여 이력을 모르면 정규직·전체 금액을 0원이 아니라 null로 둔다', () => {
    const totals = laborTotals({ ...base, history: null });
    expect(totals.regular).toBeNull();
    expect(totals.total).toBeNull();
    expect(buildLaborRows({ ...base, history: null }).find(row => row.employee.id === 'r')?.accrued).toBeNull();
  });

  it('명세가 없는 파트타이머는 금액을 모름(null)으로 두고 작성 전으로 보인다', () => {
    const rows = buildLaborRows({ ...base, monthPayrolls: [] });
    expect(rows.find(row => row.employee.id === 'p')).toMatchObject({ accrued: null, status: 'none' });
  });

  it('월말 예상: 정규직은 말일까지, 파트타이머는 기록 없는 남은 근무표 × 현재 시급을 더한다', () => {
    // 토(6)·일(0) 10:00–14:00 근무표. 11-28(토)은 이미 기록돼 있어 빼고 11-29(일)만 남는다.
    const crew = [6, 0].map(day => ({ employee_id: 'p', employee_name: '파트', employment_type: 'part_time', day_of_week: day, start_time: '10:00:00', end_time: '14:00:00' })) as CrewSchedule[];
    expect(remainingScheduledGross(part, partPayroll, crew, '2026-11', '2026-11-28')).toBe(40_000);
    expect(projectedMonthEnd({ ...base, crew, today: '2026-11-28' })).toBe(3_000_000 + 200_000 + 40_000);
  });

  it('근무표를 못 불러오면 월말 예상은 null, 지난 달은 한 달 금액, 다음 달은 내지 않는다', () => {
    expect(projectedMonthEnd({ ...base, crew: null, today: '2026-11-28' })).toBeNull();
    expect(projectedMonthEnd({ ...base, crew: [], today: '2026-12-02' })).toBe(laborTotals(base).total);
    expect(projectedMonthEnd({ ...base, yearMonth: '2026-12', crew: [], today: '2026-11-28' })).toBeNull();
  });

  it('시급을 모르는 파트타이머에게 남은 근무표가 있으면 월말 예상을 내지 않는다', () => {
    const crew = [{ employee_id: 'p', employee_name: '파트', employment_type: 'part_time', day_of_week: 0, start_time: '10:00:00', end_time: '14:00:00' }] as CrewSchedule[];
    expect(remainingScheduledGross({ ...part, hourly_wage: null } as Employee, partPayroll, crew, '2026-11', '2026-11-28')).toBeNull();
  });

  it('매출 대비 비율은 소수 첫째 자리, 매출이 없거나 0이면 null', () => {
    expect(revenueRatio(2_800_000, 38_420_000)).toBe(7.3);
    expect(revenueRatio(2_800_000, 0)).toBeNull();
    expect(revenueRatio(null, 1000)).toBeNull();
    expect(revenueRatio(1000, null)).toBeNull();
  });

  it('정산 전 확인할 것: 미작성(정규직 계산·파트 확인), 근무시간 미입력, 입사일 없음', () => {
    const noJoin = { ...regular, id: 'n', name: '입사일없음', joined_at: null } as unknown as Employee;
    const minutesMissing = { ...partPayroll, worked_minutes: null } as unknown as Payroll;
    const items = payrollCheckItems([regular, part, noJoin], [minutesMissing]);
    expect(items.map(item => item.key)).toEqual(['missing:r', 'missing:n', 'minutes:p', 'joined:n']);
    expect(items[0].kind).toBe('missingRegular');
  });

  it('처리할 근무시간 제출은 직원별 최신 제출이 확인 대기이거나 확인 후 미반영인 것만 센다', () => {
    const rows = [
      { id: 'a2', employee_id: 'a', status: 'pending' },
      { id: 'a1', employee_id: 'a', status: 'approved' },
      { id: 'b1', employee_id: 'p', status: 'approved' },
      { id: 'c1', employee_id: 'c', status: 'rejected' },
    ] as PayrollWorkSubmission[];
    expect(openSubmissionCount(rows, [{ ...partPayroll, work_submission_id: 'b1' }])).toBe(1);
    expect(openSubmissionCount(rows, [partPayroll])).toBe(2);
  });
});
