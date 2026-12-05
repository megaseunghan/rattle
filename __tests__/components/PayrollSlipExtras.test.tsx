import { render, screen } from '@testing-library/react-native';
import { PayrollSlip } from '../../lib/components/payroll/PayrollSlip';
import type { Employee, Payroll } from '../../types';
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: Object.assign(() => null, { glyphMap: {} }) }));

const employee = { id: 'e', name: '가상 파트', employment_type: 'part_time', weekly_rest_included: false, base_salary: 0 } as Employee;
const base = {
  id: 'p', store_id: 's', employee_id: 'e', year_month: '2026-11', gross: 1_000_000, taxable_base: 1_000_000, national_pension: 0, health_insurance: 0,
  long_term_care: 0, employment_insurance: 0, income_tax: 0, local_income_tax: 0, withholding_tax: 0, net_pay: 1_000_000, is_settled: false, revision: 1, worked_minutes: 600,
} as Payroll;
const slip = (payroll: Payroll) => <PayrollSlip employee={employee} yearMonth="2026-11" payroll={payroll} isCalculating={false} onCalculate={jest.fn()}
  canCalculate canEditDeductions={false} isSavingDeductions={false} onSaveDeductions={jest.fn()} />;

test('금액이 없으면 새 줄 없이 예전처럼 세전 한 줄이다', () => {
  render(slip(base));
  expect(screen.queryByText('주휴수당')).toBeNull();
  expect(screen.queryByText('세전 합계')).toBeNull();
});
test('더한 주휴수당이 있으면 기본 금액·주휴·세전 합계를 나눠 보이고 예상 주휴는 감춘다', () => {
  render(slip({ ...base, gross: 1_100_000, net_pay: 1_100_000, weekly_rest_pay: 100_000,
    daily_work_snapshot: [{ work_date: '2026-11-02', worked_minutes: 600, applied_hourly_wage: 10_320 }] } as unknown as Payroll));
  expect(screen.getByText('주휴수당')).toBeTruthy();
  expect(screen.getByText('+100,000원')).toBeTruthy();
  expect(screen.getByText('세전 합계')).toBeTruthy();
  expect(screen.getByText('1,000,000원')).toBeTruthy();
  expect(screen.queryByText('예상 주휴수당 · 따로 지급')).toBeNull();
});
test('유급 결근도 금액이 있을 때만 줄로 보인다', () => {
  render(slip({ ...base, gross: 1_050_000, net_pay: 1_050_000, paid_absence_pay: 50_000 } as Payroll));
  expect(screen.getByText('유급 결근')).toBeTruthy();
  expect(screen.getByText('+50,000원')).toBeTruthy();
  expect(screen.queryByText('주휴수당')).toBeNull();
});
