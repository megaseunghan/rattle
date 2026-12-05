import {
  WEEKLY_REST_BASIS_LABELS, WEEKLY_REST_REASON_LABELS, weekRangeLabel, weeklyRestReasonLabel, weeklyRestToConfirm, weeklyRestTotals,
  weeklyRestView,
} from '../../lib/payroll/weeklyRest';
import type { WeeklyRestEstimate, WeeklyRestWeek } from '../../types';

const week = (extra: Partial<WeeklyRestWeek> = {}): WeeklyRestWeek => ({
  week_start: '2027-01-04', week_end: '2027-01-10', promised_minutes: 990, basis: 'schedule', reason: 'ok', hourly_wage: 10_700, amount: 35_310, ...extra,
});
const estimate = (extra: Partial<WeeklyRestEstimate> = {}): WeeklyRestEstimate => ({
  employee_id: 'p', payroll_id: 'pay-p', total: 35_310, confirmed: false, confirmed_amount: null, edited: false, weeks: [week()], ...extra,
});

describe('주 표기', () => {
  it('월/일~월/일, 앞자리 0 없이', () => {
    expect(weekRangeLabel('2026-12-28', '2027-01-03')).toBe('12/28~1/3');
    expect(weekRangeLabel('2027-01-04', '2027-01-10')).toBe('1/4~1/10');
  });
});

describe('이유 문구 표', () => {
  it('모든 이유에 문구가 있고 ok는 문구가 없다', () => {
    expect(WEEKLY_REST_REASON_LABELS.ok).toBeNull();
    expect(WEEKLY_REST_REASON_LABELS.under_15h).toBe('주 15시간 미만');
    expect(WEEKLY_REST_REASON_LABELS.unexcused_absence).toBe('무단결근');
    expect(WEEKLY_REST_REASON_LABELS.no_work).toBe('일한 날 없음 · 따로 확인해 주세요');
    expect(WEEKLY_REST_REASON_LABELS.left_before_week_end).toBe('주 중간에 그만둠 · 따로 확인해 주세요');
    expect(WEEKLY_REST_REASON_LABELS.included_in_wage).toBe('시급에 포함');
    expect(WEEKLY_REST_BASIS_LABELS).toEqual({ schedule: '근무표 기준', contract: '계약 시간 기준', actual: '실제 근무 기준' });
  });

  it('무단결근은 그 주 안의 날짜 수를 붙인다(주 밖 날짜는 세지 않는다)', () => {
    const w = week({ reason: 'unexcused_absence', amount: 0 });
    expect(weeklyRestReasonLabel(w, ['2027-01-05', '2027-01-07', '2027-01-12'])).toBe('2일 무단결근');
    expect(weeklyRestReasonLabel(w)).toBe('무단결근');
    expect(weeklyRestReasonLabel(w, ['2027-01-12'])).toBe('무단결근');
  });
});

describe('weeklyRestView: 화면용으로 바꾸기', () => {
  it('주마다 표기·약속 시간·기준·이유·금액·따로 확인 여부를 만든다', () => {
    const view = weeklyRestView(estimate({
      total: 35_310,
      weeks: [week({ week_start: '2026-12-28', week_end: '2027-01-03' }), week({ reason: 'no_work', amount: 0 }),
        week({ week_start: '2027-01-11', week_end: '2027-01-17', reason: 'unexcused_absence', amount: 0 })],
    }), ['2027-01-12']);
    expect(view.weeks.map(w => [w.key, w.weekLabel, w.promisedLabel, w.basisLabel, w.reasonLabel, w.amount, w.needsCheck])).toEqual([
      ['2026-12-28', '12/28~1/3', '주 16시간 30분', '근무표 기준', null, 35_310, false],
      ['2027-01-04', '1/4~1/10', '주 16시간 30분', '근무표 기준', '일한 날 없음 · 따로 확인해 주세요', 0, true],
      ['2027-01-11', '1/11~1/17', '주 16시간 30분', '근무표 기준', '1일 무단결근', 0, false],
    ]);
    expect(view).toMatchObject({ employeeId: 'p', payrollId: 'pay-p', total: 35_310, confirmed: false, confirmedAmount: null, edited: false, needsCheckCount: 1 });
  });

  it('받은 자료를 바꾸지 않는다', () => {
    const input = estimate();
    const copy = JSON.parse(JSON.stringify(input));
    weeklyRestView(input);
    expect(input).toEqual(copy);
  });
});

describe('합계와 더할 대상', () => {
  const list = [
    estimate({ employee_id: 'a', payroll_id: 'pa', total: 30_000 }),
    estimate({ employee_id: 'b', payroll_id: 'pb', total: 20_000, confirmed: true, confirmed_amount: 22_000, edited: true }),
    estimate({ employee_id: 'c', payroll_id: null, total: 10_000, weeks: [week({ reason: 'left_before_week_end', amount: 0 })] }),
  ];

  it('예상 합계, 더한 합계, 남은 사람, 명세 없는 사람, 따로 확인할 주를 센다', () => {
    expect(weeklyRestTotals(list)).toEqual({ estimated: 60_000, confirmed: 22_000, toConfirmCount: 1, withoutPayslipCount: 1, needsCheckWeeks: 1 });
    expect(weeklyRestTotals([])).toEqual({ estimated: 0, confirmed: 0, toConfirmCount: 0, withoutPayslipCount: 0, needsCheckWeeks: 0 });
  });

  it('더했다는데 금액이 비어 있으면 더한 합계를 0원으로 만들지 않는다(null)', () => {
    expect(weeklyRestTotals([estimate({ confirmed: true, confirmed_amount: null })]).confirmed).toBeNull();
  });

  it("'모두 더하기' 대상은 명세가 있고 아직 더하지 않은 사람", () => {
    expect(weeklyRestToConfirm(list).map(e => e.employee_id)).toEqual(['a']);
  });
});
