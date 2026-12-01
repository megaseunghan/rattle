import {
  applyOverrides, applyRequest, changedDays, changesApplied, mergeSavedRows, pruneOverrides, conflictingDays, defaultShift, dropDays, EMPTY_WEEK, headcount, invalidCount,
  lowestHeadcount, overridesFor, requestDiff, sameShift, setDay, shiftText, splitTime, toSaveChanges, toWeek, toWeekMap, weekMinutes, weekTotalText,
} from '../../lib/work/scheduleEdit';

const row = (employee_id: string, day_of_week: number, start: string | null, end: string | null, is_working = true) =>
  ({ employee_id, day_of_week, is_working, start_time: start, end_time: end });

describe('근무표 → 한 주', () => {
  it('근무하는 요일만 시간을 갖고, 쉬는 날·시간 없는 행은 쉬는 날로 본다', () => {
    const week = toWeek([row('a', 1, '09:00:00', '18:00:00'), row('a', 2, '09:00:00', '18:00:00', false), row('a', 3, null, '18:00:00')]);
    expect(week).toEqual([null, { start: '09:00', end: '18:00' }, null, null, null, null, null]);
  });
  it('직원마다 빈 주를 갖는다', () => {
    expect(toWeekMap(['a', 'b'], [row('a', 0, '10:00', '14:00')])).toEqual({ a: setDay(EMPTY_WEEK, 0, { start: '10:00', end: '14:00' }), b: EMPTY_WEEK });
  });
});

describe('한 주 합계', () => {
  it('익일 근무를 다음 날 끝으로 더하고 정확히 보인다', () => {
    const week = setDay(setDay(EMPTY_WEEK, 1, { start: '09:00', end: '18:30' }), 5, { start: '22:00', end: '02:00' });
    expect(weekMinutes(week)).toBe(570 + 240);
    expect(weekTotalText(week)).toBe('13시간 30분');
  });
  it('시작 = 끝 요일은 길이를 알 수 없어 빼고, 근무가 없으면 0시간', () => {
    expect(weekMinutes(setDay(EMPTY_WEEK, 1, { start: '09:00', end: '09:00' }))).toBe(0);
    expect(weekTotalText(EMPTY_WEEK)).toBe('0시간');
  });
});

describe('고친 곳', () => {
  const base = { a: setDay(EMPTY_WEEK, 1, { start: '09:00', end: '18:00' }), b: EMPTY_WEEK };
  it('원래와 다른 사람·요일만 월~일 순서로 모은다(점장 본인처럼 목록에서 뺀 사람은 세지 않는다)', () => {
    const draft = { a: setDay(setDay(base.a, 0, { start: '10:00', end: '12:00' }), 1, null), b: setDay(EMPTY_WEEK, 3, { start: '12:00', end: '18:00' }) };
    expect(changedDays(base, draft, ['a', 'b'])).toEqual([{ employeeId: 'a', day: 1 }, { employeeId: 'a', day: 0 }, { employeeId: 'b', day: 3 }]);
    expect(changedDays(base, draft, ['a'])).toHaveLength(2);
  });
  it('같은 시각을 다른 글자로 써도 같은 근무로 본다', () => {
    expect(sameShift({ start: '9:00', end: '18:00' }, { start: '09:00', end: '18:00' })).toBe(true);
    expect(sameShift(null, null)).toBe(true);
    expect(sameShift(null, { start: '09:00', end: '18:00' })).toBe(false);
  });
  it('시작 = 끝만 저장할 수 없는 곳으로 센다(익일은 허용)', () => {
    const draft = { a: setDay(setDay(base.a, 2, { start: '12:00', end: '12:00' }), 3, { start: '22:00', end: '02:00' }), b: EMPTY_WEEK };
    const changes = changedDays(base, draft, ['a', 'b']);
    expect(invalidCount(draft, changes)).toBe(1);
  });
  it('저장 입력은 쉬는 날 시각을 비우고 초를 붙인다', () => {
    const draft = { a: setDay(setDay(base.a, 1, null), 5, { start: '22:00', end: '02:00' }), b: EMPTY_WEEK };
    expect(toSaveChanges(draft, changedDays(base, draft, ['a']))).toEqual([
      { employee_id: 'a', day_of_week: 1, is_working: false, start_time: null, end_time: null },
      { employee_id: 'a', day_of_week: 5, is_working: true, start_time: '22:00:00', end_time: '02:00:00' },
    ]);
  });
});

describe('요일별 인원', () => {
  it('요일마다 일하는 사람 수와 가장 적은 수', () => {
    const map = { a: setDay(EMPTY_WEEK, 1, { start: '09:00', end: '18:00' }), b: setDay(setDay(EMPTY_WEEK, 1, { start: '09:00', end: '18:00' }), 2, { start: '09:00', end: '18:00' }) };
    const counts = headcount(map, ['a', 'b']);
    expect(counts).toEqual([0, 2, 1, 0, 0, 0, 0]);
    expect(lowestHeadcount(counts)).toBe(0);
    expect(lowestHeadcount([0, 0, 0, 0, 0, 0, 0])).toBeNull();
  });
});

describe('신청 비교', () => {
  const base = setDay(setDay(EMPTY_WEEK, 3, { start: '11:00', end: '17:00' }), 6, { start: '12:00', end: '18:00' });
  const days = [
    { day_of_week: 3, is_working: false, start_time: null, end_time: null },
    { day_of_week: 5, is_working: true, start_time: '11:00:00', end_time: '17:00:00' },
    { day_of_week: 6, is_working: true, start_time: '12:00:00', end_time: '18:00:00' },
    { day_of_week: 1, is_working: false, start_time: null, end_time: null },
  ];
  it('바뀌는 요일만 월~일 순서로(신청에 있어도 지금과 같은 요일은 뺀다)', () => {
    expect(requestDiff(base, days)).toEqual([
      { day: 3, before: { start: '11:00', end: '17:00' }, after: null },
      { day: 5, before: null, after: { start: '11:00', end: '17:00' } },
    ]);
    expect(weekTotalText(applyRequest(base, days))).toBe('12시간');
  });
  it('신청 요일을 고치고 있었으면 그 요일을 알려 주고, 승인 뒤 그 요일만 신청 값으로 맞춘다', () => {
    const draft = setDay(setDay(base, 3, { start: '10:00', end: '17:00' }), 2, { start: '09:00', end: '13:00' });
    expect(conflictingDays(base, draft, days)).toEqual([3]);
    const approvedBase = applyRequest(base, days);
    const kept = dropDays({ b: overridesFor(base, draft) }, 'b', days.map(day => day.day_of_week));
    const next = applyOverrides({ b: approvedBase }, kept).b;
    expect(next[3]).toBeNull();
    expect(next[2]).toEqual({ start: '09:00', end: '13:00' });
    expect(next[5]).toEqual({ start: '11:00', end: '17:00' });
  });
});

describe('표시', () => {
  it('익일 근무는 끝 앞에 익일, 쉬는 날은 글자로', () => {
    expect(shiftText({ start: '22:00', end: '02:00' })).toBe('22:00–익일 02:00');
    expect(shiftText({ start: '12:00', end: '18:00' })).toBe('12:00–18:00');
    expect(shiftText(null)).toBe('쉬는 날');
  });
  it('새로 근무로 바꿀 때는 다른 요일 시간을, 없으면 09:00–18:00', () => {
    expect(defaultShift(setDay(EMPTY_WEEK, 4, { start: '17:00', end: '22:00' }))).toEqual({ start: '17:00', end: '22:00' });
    expect(defaultShift(EMPTY_WEEK)).toEqual({ start: '09:00', end: '18:00' });
  });
});

describe('고친 값은 요일 단위', () => {
  it('손댄 요일만 남기고, 서버 근무표가 바뀌어도 손대지 않은 요일은 새 값을 본다', () => {
    const before = setDay(setDay(EMPTY_WEEK, 1, { start: '09:00', end: '18:00' }), 2, { start: '09:00', end: '18:00' });
    const overrides = { a: overridesFor(before, setDay(before, 1, null)) };
    expect(overrides.a).toEqual({ 1: null });
    const serverChanged = setDay(before, 2, { start: '13:00', end: '20:00' });
    const draft = applyOverrides({ a: serverChanged }, overrides).a;
    expect(draft[1]).toBeNull();
    expect(draft[2]).toEqual({ start: '13:00', end: '20:00' });
    expect(changedDays({ a: serverChanged }, { a: draft }, ['a'])).toEqual([{ employeeId: 'a', day: 1 }]);
  });
  it('원래 값으로 되돌린 요일은 고친 값에서 빠진다', () => {
    const before = setDay(EMPTY_WEEK, 1, { start: '09:00', end: '18:00' });
    expect(overridesFor(before, before)).toEqual({});
  });
});

it('끝 24:00은 휠에서 23:59로 보인다(00시로 바뀌지 않게)', () => {
  expect(splitTime('24:00')).toEqual({ hour: 23, minute: 59 });
  expect(splitTime('02:30')).toEqual({ hour: 2, minute: 30 });
});

describe('서버 값과 같아진 고친 요일 정리', () => {
  const base = { a: setDay(EMPTY_WEEK, 1, { start: '09:00', end: '18:00' }) };
  it('버릴 게 없으면 같은 객체를 돌려준다(상태 갱신 반복 방지)', () => {
    const overrides = { a: { 2: { start: '10:00', end: '14:00' } } };
    expect(pruneOverrides(base, overrides)).toBe(overrides);
  });
  it('서버 값과 같아진 요일만 버린다', () => {
    const overrides = { a: { 1: { start: '09:00', end: '18:00' }, 2: { start: '10:00', end: '14:00' } } };
    expect(pruneOverrides(base, overrides)).toEqual({ a: { 2: { start: '10:00', end: '14:00' } } });
  });
});

describe('보낸 저장 내용', () => {
  const sent = [
    { employee_id: 'a', day_of_week: 1, is_working: false, start_time: null, end_time: null },
    { employee_id: 'a', day_of_week: 5, is_working: true, start_time: '22:00:00', end_time: '02:00:00' },
  ];
  it('보낸 칸이 모두 서버 값과 같을 때만 반영된 것으로 본다', () => {
    expect(changesApplied({ a: setDay(EMPTY_WEEK, 5, { start: '22:00', end: '02:00' }) }, sent)).toBe(true);
    expect(changesApplied({ a: setDay(setDay(EMPTY_WEEK, 1, { start: '09:00', end: '18:00' }), 5, { start: '22:00', end: '02:00' }) }, sent)).toBe(false);
    expect(changesApplied({ a: EMPTY_WEEK }, [])).toBe(false);
  });
  it('받아 둔 행에 합치면 쉬는 날은 빠지고 근무는 새 값으로 바뀐다', () => {
    const rows = [row('a', 1, '09:00:00', '18:00:00'), row('b', 1, '09:00:00', '18:00:00')].map(r => ({ ...r, id: r.employee_id + r.day_of_week, store_id: 's', updated_at: 'x' }));
    const merged = mergeSavedRows(rows, sent, 's', 'now');
    expect(toWeekMap(['a', 'b'], merged)).toEqual({ a: setDay(EMPTY_WEEK, 5, { start: '22:00', end: '02:00' }), b: setDay(EMPTY_WEEK, 1, { start: '09:00', end: '18:00' }) });
  });
});
