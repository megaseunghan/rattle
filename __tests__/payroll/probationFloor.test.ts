import {
  canReduceProbationPay, isBelowProbationFloor, isBelowProbationMinimum, probationConditionUnanswered, probationMinimumWageFloor,
} from '../../lib/payroll';

describe('수습 비교 기준(계약 1년 이상 · 단순 업무 아님일 때만 90%)', () => {
  it.each([
    [true, false, 0.9],
    [true, true, 1],
    [false, false, 1],
    [false, true, 1],
    [null, false, 1],
    [true, null, 1],
    [null, null, 1],
    [undefined, undefined, 1],
  ])('계약 1년 이상=%s, 단순 업무=%s → 최저임금 비교 하한 %s', (contract1y, simpleLabor, floor) => {
    const employee = { probation_contract_1y: contract1y, probation_simple_labor: simpleLabor };
    expect(probationMinimumWageFloor(employee)).toBe(floor);
    expect(canReduceProbationPay(employee)).toBe(floor === 0.9);
  });

  it('조건에 맞지 않으면 최저임금 100%와 비교해 90%만 받는 수습도 안내 대상이다', () => {
    const notEligible = { probation_contract_1y: true, probation_simple_labor: true };
    const eligible = { probation_contract_1y: true, probation_simple_labor: false };
    expect(isBelowProbationMinimum({ hourlyWage: 10_700 * 0.9 }, 10_700, notEligible)).toBe(true);
    expect(isBelowProbationMinimum({ hourlyWage: 10_700 * 0.9 }, 10_700, eligible)).toBe(false);
    expect(isBelowProbationMinimum({ hourlyWage: 10_700 }, 10_700, notEligible)).toBe(false);
  });

  it('기존 호출(하한을 주지 않으면 90%)은 그대로다', () => {
    expect(isBelowProbationFloor({ hourlyWage: 10_320 * 0.9 }, 10_320)).toBe(false);
    expect(isBelowProbationFloor({ hourlyWage: 10_320 * 0.9 }, 10_320, 1)).toBe(true);
  });

  it('둘 중 하나라도 답하지 않았으면 미답이다', () => {
    expect(probationConditionUnanswered({ probation_contract_1y: null, probation_simple_labor: false })).toBe(true);
    expect(probationConditionUnanswered({})).toBe(true);
    expect(probationConditionUnanswered({ probation_contract_1y: false, probation_simple_labor: false })).toBe(false);
  });
});
