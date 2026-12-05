jest.mock('expo-file-system', () => ({ File: jest.fn(), Paths: {} }));
import { buildPayrollCsv, exportRowCount, type PayrollExportSources } from '../../lib/services/payrollExport';
import { hasPayslipExtras, payslipBaseAmount, payslipExtras } from '../../lib/components/payroll/payslipExtras';
import type { Payroll } from '../../types';

const base = {
  employee_id: 'e', year_month: '2026-11', gross: 1_000_000, taxable_base: 1_000_000, national_pension: 0, health_insurance: 0, long_term_care: 0,
  employment_insurance: 0, income_tax: 0, local_income_tax: 0, withholding_tax: 0, net_pay: 1_000_000, is_settled: false, calculation_version: 'v',
} as Payroll;
const sources = (payrolls: Payroll[]): PayrollExportSources => ({
  employees: [{ id: 'e', name: '김직원', employment_type: 'part_time', income_type: 'employee', joined_at: '2026-01-01', is_active: true }],
  payrolls, dailyWork: [], laborers: [], laborEntries: [], laborPayments: [],
});
/** 30일 달, 하루 100,000원 × 30일 중 이틀 공제 */
const regularSnapshot = {
  version: 2 as const, year_month: '2026-11', employment_start: '2026-01-01', employment_end: null,
  days: Array.from({ length: 30 }, (_, i) => ({ date: `2026-11-${String(i + 1).padStart(2, '0')}`, base_salary: 3_000_000, non_taxable: 0, factor: 1,
    ...(i < 2 ? { deducted: true as const } : {}) })),
};

test('금액이 없으면 새 줄이 없고 CSV는 예전과 같다', () => {
  const old = buildPayrollCsv(sources([base]));
  expect(hasPayslipExtras(payslipExtras(base))).toBe(false);
  expect(hasPayslipExtras(payslipExtras({ ...base, weekly_rest_pay: 0, paid_absence_pay: 0 }))).toBe(false);
  expect(buildPayrollCsv(sources([{ ...base, weekly_rest_pay: null, paid_absence_pay: 0 }]))).toBe(old);
  expect(old.split('\r\n').filter(Boolean)).toHaveLength(2);
  expect(exportRowCount(sources([base]))).toBe(1);
});

test('주휴수당·유급 결근은 금액이 있을 때만 월 급여에 포함된 줄로 더한다', () => {
  const payroll = { ...base, gross: 1_150_000, weekly_rest_pay: 100_000, paid_absence_pay: 50_000 } as Payroll;
  const extras = payslipExtras(payroll);
  expect(extras).toEqual({ weeklyRest: 100_000, paidAbsence: 50_000, absenceDeduction: null });
  expect(payslipBaseAmount(1_150_000, extras)).toBe(1_000_000);
  const lines = buildPayrollCsv(sources([payroll])).split('\r\n').filter(Boolean);
  expect(lines).toHaveLength(4);
  expect(lines[2]).toBe('주휴수당,김직원,파트타임,근로자,2026-11,,,,100000,,,,,,,,,,월 급여에 포함,v');
  expect(lines[3]).toBe('유급 결근,김직원,파트타임,근로자,2026-11,,,,50000,,,,,,,,,,월 급여에 포함,v');
  expect(exportRowCount(sources([payroll]))).toBe(3);
});

test('정규직 결근 공제는 공제한 날의 하루치 합을 음수로 넣는다', () => {
  const payroll = { ...base, gross: 2_800_000, regular_wage_snapshot: regularSnapshot } as Payroll;
  const extras = payslipExtras(payroll);
  expect(extras.absenceDeduction).toBe(200_000);
  expect(payslipBaseAmount(2_800_000, extras)).toBe(3_000_000);
  const lines = buildPayrollCsv(sources([payroll])).split('\r\n').filter(Boolean);
  expect(lines[2]).toBe("결근 공제,김직원,파트타임,근로자,2026-11,,,,-200000,,,,,,,,,,월 급여에 포함,v");
});

test('공제한 날이 없는 1판 스냅샷은 공제 줄을 만들지 않는다', () => {
  const payroll = { ...base, regular_wage_snapshot: { ...regularSnapshot, version: 1 as const, days: regularSnapshot.days.map(({ deducted: _d, ...day }) => day) } } as Payroll;
  expect(payslipExtras(payroll).absenceDeduction).toBeNull();
});

