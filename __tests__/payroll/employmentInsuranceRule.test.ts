import {
  employeeInsurance, employeeInsuranceFor, employmentInsuranceApplies, insuranceRatesFor, missingStandardMessage,
  PayrollStandardMissingError, RATE_TABLES, type EmploymentInsuranceRule, type RateTables,
} from '../../lib/payroll';

const WEEKLY: EmploymentInsuranceRule = { kind: 'weekly_minutes', min: 900 };
/** 시험용 기준 금액(실제 값이 아니다. 공포된 값은 rates.ts에만 넣는다) */
const MONTHLY: EmploymentInsuranceRule = { kind: 'monthly_pay', min: 500_000 };

describe('요율표의 고용보험 적용 규칙', () => {
  it('2026 판은 주 15시간(900분) 기준이다', () => {
    expect(RATE_TABLES.insurance.find(r => r.version === '2026-v2')?.employmentRule).toEqual(WEEKLY);
    expect(insuranceRatesFor('2026-11').rates.employmentRule).toEqual(WEEKLY);
  });

  it('2027 판은 공포 전이라 규칙이 비어 있다', () => {
    expect(RATE_TABLES.insurance.find(r => r.from === '2027-01-01')?.employmentRule).toBeNull();
  });

  it('규칙이 비어 있으면 다른 요율이 있어도 계산을 멈춘다', () => {
    const tables: RateTables = {
      ...RATE_TABLES,
      insurance: [{ version: 'T-2027', from: '2027-01-01', to: '2027-12-31', pensionEmployee: 0.05, healthEmployee: 0.036,
        longTermCareOfHealth: 0.13, employmentEmployee: 0.01, employmentRule: null, sources: [] }],
    };
    expect(() => insuranceRatesFor('2027-01', tables)).toThrow(PayrollStandardMissingError);
    try { insuranceRatesFor('2027-01', tables); } catch (error) {
      expect((error as PayrollStandardMissingError).item).toBe('employment_insurance_rule');
      expect(missingStandardMessage(error as PayrollStandardMissingError)).toBe('2027년 고용보험 적용 기준을 아직 확인하지 못해 계산할 수 없어요. 앱을 업데이트한 뒤 다시 시도해 주세요.');
    }
  });
});

describe('employmentInsuranceApplies: 주 15시간 기준(2026)', () => {
  const ctx = { yearMonth: '2026-11', monthlyPay: 300_000 };
  it('정규직과 주 15시간 이상 파트타이머는 적용, 미만은 제외', () => {
    expect(employmentInsuranceApplies(WEEKLY, { employment_type: 'regular' }, ctx)).toBe(true);
    expect(employmentInsuranceApplies(WEEKLY, { employment_type: 'part_time', weekly_minutes: 900 }, ctx)).toBe(true);
    expect(employmentInsuranceApplies(WEEKLY, { employment_type: 'part_time', weekly_minutes: 899 }, ctx)).toBe(false);
  });
  it('3.3% 프리랜서는 제외, 주 근무시간이 비면 판단하지 않는다(null)', () => {
    expect(employmentInsuranceApplies(WEEKLY, { employment_type: 'part_time', income_type: 'freelancer', weekly_minutes: 2400 }, ctx)).toBe(false);
    expect(employmentInsuranceApplies(WEEKLY, { employment_type: 'part_time', weekly_minutes: null }, ctx)).toBeNull();
  });
});

describe('employmentInsuranceApplies: 월 보수 기준(2027 구조)', () => {
  const part = { employment_type: 'part_time' as const, weekly_minutes: 600, joined_at: '2027-02-10' };

  it('그 달 보수가 기준 이상이면 적용(경계 포함)', () => {
    expect(employmentInsuranceApplies(MONTHLY, part, { yearMonth: '2027-02', monthlyPay: 500_000, coveredLastMonth: false })).toBe(true);
    expect(employmentInsuranceApplies(MONTHLY, part, { yearMonth: '2027-02', monthlyPay: 499_999, coveredLastMonth: false })).toBe(false);
  });

  it('입사 3개월이 지난 달부터는 기준 미만이어도 적용', () => {
    // 2027-02-10 입사 → 3개월의 마지막 날 2027-05-09
    expect(employmentInsuranceApplies(MONTHLY, part, { yearMonth: '2027-04', monthlyPay: 100_000, coveredLastMonth: false })).toBe(false);
    expect(employmentInsuranceApplies(MONTHLY, part, { yearMonth: '2027-05', monthlyPay: 100_000, coveredLastMonth: false })).toBe(true);
  });

  it('직전 달에 적용됐으면 기준 아래로 내려가도 유지', () => {
    expect(employmentInsuranceApplies(MONTHLY, part, { yearMonth: '2027-03', monthlyPay: 100_000, coveredLastMonth: true })).toBe(true);
  });

  it('2027-01-01 전 입사자 중 옛 기준(주 15시간)으로 적용되던 사람은 유지', () => {
    const before = { employment_type: 'part_time' as const, weekly_minutes: 900, joined_at: '2026-12-20' };
    expect(employmentInsuranceApplies(MONTHLY, before, { yearMonth: '2027-01', monthlyPay: 100_000, coveredLastMonth: false })).toBe(true);
    const beforeShort = { ...before, weekly_minutes: 600 };
    expect(employmentInsuranceApplies(MONTHLY, beforeShort, { yearMonth: '2027-01', monthlyPay: 100_000, coveredLastMonth: false })).toBe(false);
  });

  it('직전 달 적용 여부를 모르면 기준 미만인 사람을 추정하지 않는다(null)', () => {
    expect(employmentInsuranceApplies(MONTHLY, part, { yearMonth: '2027-03', monthlyPay: 100_000 })).toBeNull();
    // 기준 이상이면 몰라도 적용
    expect(employmentInsuranceApplies(MONTHLY, part, { yearMonth: '2027-03', monthlyPay: 600_000 })).toBe(true);
  });

  it('3.3% 프리랜서는 제외', () => {
    expect(employmentInsuranceApplies(MONTHLY, { ...part, income_type: 'freelancer' }, { yearMonth: '2027-03', monthlyPay: 900_000, coveredLastMonth: true })).toBe(false);
  });
});

describe('employeeInsuranceFor: 고용보험만 떼어 판정', () => {
  const { rates, pensionBounds } = insuranceRatesFor('2026-10');

  it('4대보험 대상 + 고용보험 적용이면 지금 계산과 한 원도 다르지 않다', () => {
    expect(employeeInsuranceFor('insured', true, 2_800_000, rates, pensionBounds)).toEqual(employeeInsurance(2_800_000, rates, pensionBounds));
  });

  it('4대보험 대상인데 고용보험 제외면 고용보험만 0원', () => {
    expect(employeeInsuranceFor('insured', false, 2_800_000, rates, pensionBounds))
      .toEqual({ ...employeeInsurance(2_800_000, rates, pensionBounds), employment_insurance: 0 });
  });

  it('건강·연금 대상이 아니어도 고용보험이 적용되면 고용보험만 뗀다', () => {
    expect(employeeInsuranceFor('uninsured_employee', true, 600_000, rates, pensionBounds))
      .toEqual({ national_pension: 0, health_insurance: 0, long_term_care: 0, employment_insurance: 5_400 });
  });

  it('둘 다 아니면 모두 0원', () => {
    expect(employeeInsuranceFor('uninsured_employee', false, 600_000, rates, pensionBounds))
      .toEqual({ national_pension: 0, health_insurance: 0, long_term_care: 0, employment_insurance: 0 });
  });
});
