import { buildGapSections, changeOptions, deductedNote, deductPreview, friendlyReason, hasDailySlip, hhmm, needsDeductAsk, reapplyFailedText, settleBlockOf,
  splitStoreClosed, storeClosedSummary, type AnsweredPerson } from '../../lib/components/payroll-close/closeGapModel';
import { UserFacingError } from '../../lib/utils/error';
import { averageText, fiveOrMoreItems } from '../../lib/components/payroll-close/CloseNotices';
import type { CloseGapRow } from '../../lib/payroll/close';
import type { Employee, Payroll } from '../../types';

const emp = (id: string, type: 'regular' | 'part_time', extra: Partial<Employee> = {}) =>
  ({ id, name: id, employment_type: type, base_salary: 2_600_000, is_probation: false, ...extra }) as Employee;
const ans = (employee: Employee, extra: Partial<AnsweredPerson> = {}): AnsweredPerson => ({ id: 'x', employee_id: employee.id, work_date: '2027-01-09',
  kind: 'absence_approved', is_paid: false, deduct_pay: false, deduct_amount: null, start_time: null, end_time: null, employee, ...extra });

test('정규직 무단결근·무급 결근만 하루치를 묻는다', () => {
  expect(needsDeductAsk(emp('r', 'regular'), 'absence_unexcused', false)).toBe(true);
  expect(needsDeductAsk(emp('r', 'regular'), 'absence_approved', false)).toBe(true);
  expect(needsDeductAsk(emp('r', 'regular'), 'absence_approved', true)).toBe(false);
  expect(needsDeductAsk(emp('p', 'part_time'), 'absence_unexcused', false)).toBe(false);
  expect(needsDeductAsk(emp('r', 'regular'), null, null)).toBe(false);
});

test('하루치 미리보기는 그 달 달력 일수로 나누고 기본급을 모르면 null', () => {
  expect(deductPreview(emp('r', 'regular'), '2027-01-20')).toBe(83_871);
  expect(deductPreview(emp('r', 'regular', { base_salary: null as unknown as number }), '2027-01-20')).toBeNull();
});

test('바꾸기 선택지: 유급↔무급, 무단결근, 답 지우기', () => {
  expect(changeOptions(ans(emp('p', 'part_time'))).map(o => o.label)).toEqual(['유급으로 바꾸기', '무단결근으로 바꾸기', '답 지우기']);
  const regular = changeOptions(ans(emp('r', 'regular'), { is_paid: true }));
  expect(regular.map(o => [o.label, o.askDeduct])).toEqual([['무급으로 바꾸기', true], ['무단결근으로 바꾸기', true], ['답 지우기', false]]);
  expect(changeOptions(ans(emp('r', 'regular'), { kind: 'store_closed', is_paid: true })).map(o => o.label)).toEqual(['승인한 결근', '무단결근', '답 지우기']);
  const approvedFromUnexcused = changeOptions(ans(emp('r', 'regular'), { kind: 'absence_unexcused' })).find(o => o.label === '승인한 결근으로 바꾸기');
  expect(approvedFromUnexcused?.choice).toEqual({ kind: 'absence_approved', isPaid: true });
});

test('매장이 쉰 날 문구와 각자 고르기 펼치기', () => {
  expect(storeClosedSummary([emp('a', 'part_time'), emp('b', 'part_time'), emp('c', 'regular')])).toBe('파트타이머 2명은 지급 없음 · 정규직 1명은 월급 그대로');
  expect(storeClosedSummary([emp('c', 'regular')])).toBe('정규직 1명은 월급 그대로');
  const rows: CloseGapRow[] = [{ kind: 'store_closed_day', work_date: '2027-01-27', employees: [emp('a', 'part_time'), emp('c', 'regular')] }];
  const split = splitStoreClosed(rows, new Set(['2027-01-27']), [{ employee_id: 'a', work_date: '2027-01-27', start_time: '11:00:00', end_time: '17:00:00' }]);
  expect(split.map(r => [r.kind, 'employee' in r ? r.employee.id : null, r.kind === 'rest_day' ? r.start_time : null]))
    .toEqual([['rest_day', 'a', '11:00:00'], ['rest_day', 'c', null]]);
  expect(splitStoreClosed(rows, new Set(), [])).toEqual(rows);
});

test('매장이 쉰 날로 답한 사람들은 날짜 하나로 묶고, 펼친 날은 사람별로', () => {
  const answered = [ans(emp('a', 'part_time'), { kind: 'store_closed', work_date: '2027-01-13' }), ans(emp('c', 'regular'), { kind: 'store_closed', work_date: '2027-01-13' })];
  expect(buildGapSections([], answered, new Set()).rest.map(i => i.type)).toEqual(['answered_closed']);
  expect(buildGapSections([], answered, new Set(['2027-01-13'])).rest.map(i => i.type)).toEqual(['answered', 'answered']);
});

test('정규직 공제한 날 줄은 금액을 모르면 금액 없이', () => {
  expect(deductedNote([ans(emp('r', 'regular'), { kind: 'absence_unexcused', deduct_pay: true, deduct_amount: 83_871 })])).toBe('무단결근 1일 · 83,871원 뺌');
  expect(deductedNote([ans(emp('r', 'regular'), { deduct_pay: true, deduct_amount: null })])).toBe('결근 1일 하루치 뺌');
  expect(deductedNote([ans(emp('r', 'regular'))])).toBeNull();
});

test('5인 이상 안내는 0건인 줄을 빼고, 평균은 한 자리까지', () => {
  expect(fiveOrMoreItems({ holiday_scheduled: { count: 0, names: [] }, over_promised_weeks: { count: 1, items: [{ name: '가', week_start: '2027-01-11', week_end: '2027-01-17' }] },
    long_or_night_days: { count: 0 } })).toEqual([{ key: 'over', text: '약속한 주 근무시간보다 더 일한 주 1번', sub: '가 1/11~1/17 · 가산수당' }]);
  expect(averageText(5.43)).toBe('5.4');
  expect(averageText(14)).toBe('14');
});

test('일별 근무로 만든 그 달 명세가 있을 때만 다시 넣는다', () => {
  const slip = (extra: Partial<Payroll>) => ({ employee_id: 'p', year_month: '2027-01', daily_work_snapshot: [], ...extra }) as Payroll;
  expect(hasDailySlip([slip({})], { id: 'p' }, '2027-01')).toBe(true);
  expect(hasDailySlip([slip({ daily_work_snapshot: null })], { id: 'p' }, '2027-01')).toBe(false);
  expect(hasDailySlip([slip({ year_month: '2026-12' })], { id: 'p' }, '2027-01')).toBe(false);
  expect(hasDailySlip([], { id: 'p' }, '2027-01')).toBe(false);
});

test('다시 넣기 실패 문구는 보여도 되는 이유만 붙인다', () => {
  expect(reapplyFailedText(null)).toBe('쉰 날은 저장했어요. 급여에 다시 넣지 못했어요.');
  expect(reapplyFailedText('시급이 없어요.')).toBe('쉰 날은 저장했어요. 급여에 다시 넣지 못했어요. 시급이 없어요.');
  expect(friendlyReason(new UserFacingError('시급이 없어요.'))).toBe('시급이 없어요.');
  expect(friendlyReason(new Error('DAILY_PAYROLL_CHANGED'))).toBeNull();
});

test('정산 거절: 정산 막기 문구는 1단계, 쉰 날 답이 바뀐 명세는 1단계, 주휴 다시 확인은 2단계, 나머지는 null', () => {
  expect(settleBlockOf(new Error('x'), '퇴근 기록이 없는 날이 있어요.')).toEqual({ text: '퇴근 기록이 없는 날이 있어요.', step: 1, back: '빠진 것 다시 보기' });
  expect(settleBlockOf(new Error('DAILY_WORK_REVIEW_REQUIRED'), null)).toEqual({ text: '쉰 날 답이 바뀐 명세가 있어요. 다시 넣은 뒤 정산해 주세요.', step: 1, back: '빠진 것 다시 보기' });
  expect(settleBlockOf({ message: 'WEEKLY_REST_CHANGED' }, null)).toEqual({ text: '주휴수당을 다시 확인해야 하는 명세가 있어요.', step: 2, back: '주휴수당 다시 보기' });
  expect(settleBlockOf(new Error('PAYROLL_REVISION_CONFLICT'), null)).toBeNull();
  expect(settleBlockOf(null, null)).toBeNull();
});

test('근무표 시각은 시트 기본값 HH:MM으로', () => {
  expect(hhmm('11:00:00')).toBe('11:00');
  expect(hhmm(null)).toBeNull();
});
