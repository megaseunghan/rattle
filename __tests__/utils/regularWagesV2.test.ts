import {
  buildRegularWageSnapshot, regularDayDeduction, regularSnapshotDeductedDates, regularSnapshotGross, regularSnapshotNonTaxable,
  type RegularWageSnapshot,
} from '../../lib/utils/regularWages';
import type { Employee } from '../../types';

const employee = {
  id: 'e', store_id: 's', joined_at: '2026-01-01', created_at: '2026-01-01T00:00:00Z',
  base_salary: 3_100_000, non_taxable: 200_000, hourly_wage: null,
} as Employee;

describe('정규직 스냅샷 2판', () => {
  it('퇴사일과 공제 날짜가 없으면 1판 그대로이고 금액도 같다', () => {
    const snapshot = buildRegularWageSnapshot(employee, [], '2027-01');
    expect(snapshot.version).toBe(1);
    expect(snapshot).not.toHaveProperty('employment_end');
    expect(snapshot.days).toHaveLength(31);
    expect(snapshot.days.some(day => 'deducted' in day)).toBe(false);
    expect(regularSnapshotGross(snapshot)).toBe(3_100_000);
  });

  it('퇴사일이 다음 달 이후면 이번 달 스냅샷은 1판 그대로다', () => {
    const snapshot = buildRegularWageSnapshot({ ...employee, resigned_on: '2027-02-10' }, [], '2027-01');
    expect(snapshot.version).toBe(1);
    expect(regularSnapshotGross(snapshot)).toBe(3_100_000);
  });

  it('퇴사한 달은 마지막 근무일까지만 넣고 날짜로 나눈다', () => {
    const snapshot = buildRegularWageSnapshot({ ...employee, resigned_on: '2027-01-10' }, [], '2027-01');
    expect(snapshot.version).toBe(2);
    expect(snapshot.employment_end).toBe('2027-01-10');
    expect(snapshot.days.map(day => day.date).at(-1)).toBe('2027-01-10');
    expect(snapshot.days).toHaveLength(10);
    expect(regularSnapshotGross(snapshot)).toBe(1_000_000);
    expect(regularSnapshotNonTaxable(snapshot)).toBe(Math.round(200_000 * 10 / 31));
  });

  it('그 달 1일 전에 퇴사했으면 명세를 만들지 않는다(마감 빠진 것으로도 보지 않는 달, 서버도 다른 달 퇴사일을 거절한다)', () => {
    expect(() => buildRegularWageSnapshot({ ...employee, resigned_on: '2026-12-31' }, [], '2027-01')).toThrow('EMPLOYMENT_ENDED');
  });

  it('그 달 1일에 퇴사했으면 하루만 넣는다', () => {
    const snapshot = buildRegularWageSnapshot({ ...employee, resigned_on: '2027-01-01' }, [], '2027-01');
    expect(snapshot.version).toBe(2);
    expect(snapshot.employment_end).toBe('2027-01-01');
    expect(snapshot.days.map(day => day.date)).toEqual(['2027-01-01']);
  });

  it('공제하기로 한 날짜는 deducted로 표시하고 합계에서 뺀다', () => {
    const snapshot = buildRegularWageSnapshot(employee, [], '2027-01', 1, { deductedDates: ['2027-01-05', '2027-01-06'] });
    expect(snapshot.version).toBe(2);
    expect(snapshot.employment_end).toBeNull();
    expect(snapshot.days).toHaveLength(31);
    expect(snapshot.days.filter(day => day.deducted).map(day => day.date)).toEqual(['2027-01-05', '2027-01-06']);
    expect(regularSnapshotGross(snapshot)).toBe(2_900_000);
    expect(regularSnapshotDeductedDates(snapshot)).toEqual(['2027-01-05', '2027-01-06']);
  });

  it('공제한 날도 비과세 금액은 그대로 둔다(하루치 공제는 기본급만)', () => {
    const snapshot = buildRegularWageSnapshot(employee, [], '2027-01', 1, { deductedDates: ['2027-01-05'] });
    expect(regularSnapshotNonTaxable(snapshot)).toBe(200_000);
  });

  it('공제 날짜를 여러 번 받아도 한 번만 뺀다', () => {
    const snapshot = buildRegularWageSnapshot(employee, [], '2027-01', 1, { deductedDates: ['2027-01-05', '2027-01-05'] });
    expect(regularSnapshotGross(snapshot)).toBe(3_000_000);
  });

  it('수습 계수와 공제를 같이 적용한다', () => {
    const factor = (date: string) => (date <= '2027-01-15' ? 0.9 : 1);
    const snapshot = buildRegularWageSnapshot(employee, [], '2027-01', factor, { deductedDates: ['2027-01-10'] });
    // 1~15일 90%(15일 중 하루 공제 → 14일), 16~31일 100%(16일)
    expect(regularSnapshotGross(snapshot)).toBe(Math.round(100_000 * 0.9 * 14 + 100_000 * 16));
    expect(snapshot.days.find(day => day.date === '2027-01-10')).toMatchObject({ factor: 0.9, deducted: true });
  });

  it('퇴사일 뒤나 입사 전 날짜를 공제하려 하면 거절한다', () => {
    expect(() => buildRegularWageSnapshot({ ...employee, resigned_on: '2027-01-10' }, [], '2027-01', 1, { deductedDates: ['2027-01-20'] }))
      .toThrow('INVALID_DEDUCTED_DATE');
    expect(() => buildRegularWageSnapshot({ ...employee, joined_at: '2027-01-15' }, [], '2027-01', 1, { deductedDates: ['2027-01-03'] }))
      .toThrow('INVALID_DEDUCTED_DATE');
  });

  it('잘못된 퇴사일은 금액을 추정하지 않고 거절한다', () => {
    expect(() => buildRegularWageSnapshot({ ...employee, resigned_on: '2027-13-01' }, [], '2027-01')).toThrow('INVALID_WAGE_PERIOD');
  });

  it('받은 공제 날짜 목록을 바꾸지 않는다', () => {
    const dates = ['2027-01-06', '2027-01-05'];
    buildRegularWageSnapshot(employee, [], '2027-01', 1, { deductedDates: dates });
    expect(dates).toEqual(['2027-01-06', '2027-01-05']);
  });
});

describe('1판 스냅샷 호환', () => {
  it('저장된 1판 스냅샷을 그대로 읽는다', () => {
    const legacy: RegularWageSnapshot = {
      version: 1, year_month: '2026-11', employment_start: '2026-01-01',
      days: Array.from({ length: 30 }, (_, i) => ({ date: `2026-11-${String(i + 1).padStart(2, '0')}`, base_salary: 3_000_000, non_taxable: 0, factor: 1 })),
    };
    expect(regularSnapshotGross(legacy)).toBe(3_000_000);
    expect(regularSnapshotGross(legacy, '2026-11-10')).toBe(1_000_000);
    expect(regularSnapshotDeductedDates(legacy)).toEqual([]);
  });
});

describe('하루치 공제액', () => {
  it('그날 기본급 × 수습 계수 ÷ 그 달 일수, 원 단위 반올림', () => {
    expect(regularDayDeduction({ baseSalary: 2_600_000, factor: 1, yearMonth: '2027-01' })).toBe(83_871);
    expect(regularDayDeduction({ baseSalary: 2_600_000, factor: 0.9, yearMonth: '2027-02' })).toBe(Math.round(2_600_000 * 0.9 / 28));
    expect(regularDayDeduction({ baseSalary: 3_000_000, factor: 1, yearMonth: '2028-02' })).toBe(Math.round(3_000_000 / 29));
  });

  it.each([
    { baseSalary: -1, factor: 1, yearMonth: '2027-01' },
    { baseSalary: NaN, factor: 1, yearMonth: '2027-01' },
    { baseSalary: 1_000_000, factor: -0.1, yearMonth: '2027-01' },
    { baseSalary: 1_000_000, factor: 1, yearMonth: '2027-1' },
  ])('잘못된 값($baseSalary, $factor, $yearMonth)은 0원으로 바꾸지 않고 거절한다', input => {
    expect(() => regularDayDeduction(input)).toThrow();
  });
});

describe('재입사(다시 켜진 직원)', () => {
  it('is_active가 참이면 예전 퇴사일을 무시하고 한 달 전체로 1판 명세를 만든다', () => {
    const snapshot = buildRegularWageSnapshot({ ...employee, is_active: true, resigned_on: '2026-06-30' }, [], '2027-01');
    expect(snapshot.version).toBe(1);
    expect(snapshot.days).toHaveLength(31);
    expect(regularSnapshotGross(snapshot)).toBe(3_100_000);
  });
  it('is_active가 거짓이면 퇴사일을 그대로 본다', () => {
    expect(() => buildRegularWageSnapshot({ ...employee, is_active: false, resigned_on: '2026-06-30' }, [], '2027-01')).toThrow('EMPLOYMENT_ENDED');
  });
});
