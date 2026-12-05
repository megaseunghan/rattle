import {
  closeGapKey, closeGapSummary, currentStep, mergeCloseGaps, restDayDefaultPaid, serverCloseGapRows, splitCloseRows,
  type CloseGapRow, type CloseRow,
} from '../../lib/payroll/close';
import type { Employee, Payroll, PayrollCloseGaps } from '../../types';

const emp = (id: string, type: 'regular' | 'part_time', extra: Partial<Employee> = {}) =>
  ({ id, name: `가상${id}`, employment_type: type, is_active: true, weekly_minutes: 2400, income_type: 'employee', ...extra }) as Employee;
const pay = (employeeId: string, extra: Partial<Payroll> = {}) => ({
  id: `p-${employeeId}`, store_id: 's', employee_id: employeeId, year_month: '2027-01', gross: 1_000_000, taxable_base: 1_000_000,
  national_pension: 0, health_insurance: 0, long_term_care: 0, employment_insurance: 0, income_tax: 0,
  local_income_tax: 0, withholding_tax: 0, net_pay: 1_000_000, is_settled: false, settled_at: null, created_at: '', worked_minutes: 600, ...extra,
}) as Payroll;
const EMPTY: PayrollCloseGaps = { open_punches: [], rest_days: [], store_closed_candidates: [], answered: [] };

describe('splitCloseRows: 퇴사자 명세', () => {
  it('그 달 1일 이후 마지막 근무일이 있는 퇴사자는 명세가 없으면 빠진 것이다', () => {
    const employees = [
      emp('r', 'regular', { is_active: false, resigned_on: '2027-01-10' }),
      emp('t', 'part_time', { is_active: false, resigned_on: '2027-01-01' }),
    ];
    const { gaps } = splitCloseRows(employees, [], '2027-01');
    expect(gaps.map(g => [g.employee.id, g.kind])).toEqual([['r', 'regular_slip'], ['t', 'part_minutes']]);
  });

  it('그 달 전에 그만둔 사람과 마지막 근무일이 없는 예전 퇴사자는 빠진 것이 아니다', () => {
    const employees = [
      emp('old', 'regular', { is_active: false, resigned_on: '2026-12-31' }),
      emp('legacy', 'regular', { is_active: false }),
    ];
    expect(splitCloseRows(employees, [], '2027-01').gaps).toHaveLength(0);
  });

  it('그 달에 일한 퇴사 파트타이머의 근무 분이 비어 있으면 빠진 것이다', () => {
    const { gaps, rows } = splitCloseRows([emp('t', 'part_time', { is_active: false, resigned_on: '2027-01-20' })],
      [pay('t', { worked_minutes: null })], '2027-01');
    expect(gaps.map(g => g.kind)).toEqual(['part_minutes']);
    expect(rows).toHaveLength(0);
  });

  it('명세가 있는 퇴사자는 작성 행이다', () => {
    const { rows, gaps } = splitCloseRows([emp('r', 'regular', { is_active: false, resigned_on: '2027-01-10' })], [pay('r')], '2027-01');
    expect(rows.map(r => r.employee.id)).toEqual(['r']);
    expect(gaps).toHaveLength(0);
  });
});

describe('serverCloseGapRows: 서버가 찾은 빠진 것을 줄로', () => {
  const part = emp('p', 'part_time');
  const part2 = emp('q', 'part_time');
  const regular = emp('r', 'regular');
  const employees = [part, part2, regular];

  it('퇴근 없는 날은 파트타이머만 줄로 만든다(정규직은 급여에 쓰지 않아 막지 않는다)', () => {
    const gaps: PayrollCloseGaps = { ...EMPTY, open_punches: [
      { employee_id: 'p', work_date: '2027-01-05', clock_in_at: '2027-01-05T02:00:00Z', punch_id: 'k1' },
      { employee_id: 'r', work_date: '2027-01-05', clock_in_at: '2027-01-05T00:00:00Z', punch_id: 'k2' },
    ] };
    const { rows } = serverCloseGapRows(gaps, employees);
    expect(rows).toEqual([{ kind: 'open_punch', employee: part, work_date: '2027-01-05', clock_in_at: '2027-01-05T02:00:00Z', punch_id: 'k1' }]);
  });

  it('쉰 날은 사람별 줄로, 답한 날은 빼고 만든다', () => {
    const gaps: PayrollCloseGaps = { ...EMPTY,
      rest_days: [
        { employee_id: 'p', work_date: '2027-01-07', start_time: '11:00:00', end_time: '17:00:00' },
        { employee_id: 'r', work_date: '2027-01-06', start_time: '09:00:00', end_time: '18:00:00' },
      ],
      answered: [{ id: 'a1', employee_id: 'p', work_date: '2027-01-07', kind: 'absence_approved', is_paid: false, deduct_pay: false,
        deduct_amount: null, start_time: '11:00:00', end_time: '17:00:00' }],
    };
    const { rows, answered } = serverCloseGapRows(gaps, employees);
    expect(rows).toEqual([{ kind: 'rest_day', employee: regular, work_date: '2027-01-06', start_time: '09:00:00', end_time: '18:00:00' }]);
    expect(answered.map(a => [a.employee.id, a.work_date, a.kind])).toEqual([['p', '2027-01-07', 'absence_approved']]);
  });

  it('매장이 쉰 날 후보는 한 줄로 묶고, 그날 그 사람들의 쉰 날 줄은 따로 만들지 않는다', () => {
    const gaps: PayrollCloseGaps = { ...EMPTY,
      rest_days: [
        { employee_id: 'p', work_date: '2027-01-01', start_time: '11:00:00', end_time: '17:00:00' },
        { employee_id: 'q', work_date: '2027-01-01', start_time: '11:00:00', end_time: '17:00:00' },
        { employee_id: 'q', work_date: '2027-01-08', start_time: '11:00:00', end_time: '17:00:00' },
      ],
      store_closed_candidates: [{ work_date: '2027-01-01', employee_ids: ['p', 'q'] }],
    };
    const { rows } = serverCloseGapRows(gaps, employees);
    expect(rows.map(r => [r.kind, 'work_date' in r ? r.work_date : null])).toEqual([['store_closed_day', '2027-01-01'], ['rest_day', '2027-01-08']]);
    expect(rows[0]).toEqual({ kind: 'store_closed_day', work_date: '2027-01-01', employees: [part, part2] });
  });

  it('퇴근 없는 날을 먼저, 그다음 날짜순으로 둔다', () => {
    const gaps: PayrollCloseGaps = { ...EMPTY,
      open_punches: [{ employee_id: 'q', work_date: '2027-01-09', clock_in_at: 'x', punch_id: 'k' }],
      rest_days: [{ employee_id: 'r', work_date: '2027-01-03', start_time: null, end_time: null }],
      store_closed_candidates: [{ work_date: '2027-01-02', employee_ids: ['p'] }],
    };
    expect(serverCloseGapRows(gaps, employees).rows.map(r => r.kind)).toEqual(['open_punch', 'store_closed_day', 'rest_day']);
  });

  it('직원 목록에 없는 사람은 숨기지 않고 따로 알린다', () => {
    const gaps: PayrollCloseGaps = { ...EMPTY,
      rest_days: [{ employee_id: 'ghost', work_date: '2027-01-03', start_time: null, end_time: null }],
      store_closed_candidates: [{ work_date: '2027-01-02', employee_ids: ['p', 'ghost2'] }],
    };
    const result = serverCloseGapRows(gaps, employees);
    expect(result.unknownEmployeeIds).toEqual(['ghost', 'ghost2']);
    expect(result.rows.map(r => r.kind)).toEqual(['store_closed_day']);
  });

  it('받은 자료를 바꾸지 않는다', () => {
    const gaps: PayrollCloseGaps = { ...EMPTY, rest_days: [{ employee_id: 'r', work_date: '2027-01-03', start_time: null, end_time: null }] };
    const copy = JSON.parse(JSON.stringify(gaps));
    serverCloseGapRows(gaps, employees);
    expect(gaps).toEqual(copy);
  });
});

describe('빠진 것 합치기·요약·단계', () => {
  const part = emp('p', 'part_time');
  const regular = emp('r', 'regular');
  const all: CloseGapRow[] = [
    { kind: 'regular_slip', employee: regular },
    { kind: 'open_punch', employee: part, work_date: '2027-01-05', clock_in_at: 'x', punch_id: 'k' },
    { kind: 'rest_day', employee: regular, work_date: '2027-01-06', start_time: null, end_time: null },
    { kind: 'rest_day', employee: part, work_date: '2027-01-07', start_time: null, end_time: null },
    { kind: 'store_closed_day', work_date: '2027-01-01', employees: [part, regular] },
  ];

  it('요약 건수: 종류별 건수와 정산을 막는 건수', () => {
    expect(closeGapSummary(all)).toEqual({ total: 5, slips: 1, openPunches: 1, restDays: 2, storeClosedDays: 1, settleBlocking: 4 });
    expect(closeGapSummary([])).toEqual({ total: 0, slips: 0, openPunches: 0, restDays: 0, storeClosedDays: 0, settleBlocking: 0 });
  });

  it('명세가 빠진 줄 다음에 서버 줄을 둔다', () => {
    const merged = mergeCloseGaps([{ kind: 'part_minutes', employee: part }], all.slice(1));
    expect(merged.map(g => g.kind)).toEqual(['part_minutes', 'open_punch', 'rest_day', 'rest_day', 'store_closed_day']);
  });

  it('줄마다 겹치지 않는 키를 준다(한 사람에게 여러 날이 있어도)', () => {
    const keys = all.map(closeGapKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(closeGapKey({ kind: 'regular_slip', employee: regular })).toBe('regular_slip:r');
  });

  it('서버가 찾은 빠진 것이 남아 있으면 1단계다', () => {
    const row: CloseRow = { employee: part, payroll: pay('p') };
    expect(currentStep([row], [all[1]], 3)).toBe(1);
    expect(currentStep([row], [all[4]], null)).toBe(1);
    expect(currentStep([row], [], null)).toBe(2);
  });

  it('승인한 결근의 기본값은 파트타이머 무급, 정규직 유급', () => {
    expect(restDayDefaultPaid('part_time')).toBe(false);
    expect(restDayDefaultPaid('regular')).toBe(true);
  });
});

describe('splitCloseRows: 재입사(다시 켜진 직원)', () => {
  it('is_active가 참이면 예전 퇴사일이 남아 있어도 이번 달 재직으로 보고 빠진 것에 잡는다', () => {
    const { gaps } = splitCloseRows([emp('back', 'regular', { is_active: true, resigned_on: '2026-06-30' })], [], '2027-01');
    expect(gaps.map(gap => gap.employee.id)).toEqual(['back']);
  });
});
