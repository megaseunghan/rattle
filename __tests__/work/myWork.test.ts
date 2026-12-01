import { groupRecords, recordKey, type PunchLike } from '../../lib/work/records';
import { monthGrid, monthCell, pendingDates, requestWorkDate, MISSING_TEXT, WORKING_TEXT } from '../../lib/work/monthCalendar';
import { plannedShiftFor, plannedText, type ScheduleLike } from '../../lib/work/schedule';
import { dayGross, durationText, estimatePartTime, estimateRegular } from '../../lib/work/payEstimate';
import { buildBoard, hoursDecimal, todayCrew, type Person } from '../../lib/work/storeBoard';
import { mondayOf, weekDates, longDateText, shiftMonth } from '../../lib/work/dates';

const kst = (date: string, time: string) => new Date(`${date}T${time}:00+09:00`).toISOString();
let seq = 0;
function punch(employee: string, kind: 'clock_in' | 'clock_out', workDate: string, at: string): PunchLike {
  seq += 1;
  return { id: `p${seq}`, employee_id: employee, kind, punched_at: at, work_date: workDate, event_order: seq };
}
const week = (days: number[], start: string, end: string, updated = '2026-10-01T00:00:00Z'): ScheduleLike[] =>
  days.map(day => ({ day_of_week: day, is_working: true, start_time: `${start}:00`, end_time: `${end}:00`, updated_at: updated }));

const NOW = Date.parse(kst('2026-11-26', '12:00'));
const TODAY = '2026-11-26'; // 목요일

describe('dates', () => {
  it('월요일부터 일요일까지 이번 주', () => {
    expect(mondayOf(TODAY)).toBe('2026-11-23');
    expect(weekDates('2026-11-23')).toEqual(['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29']);
    expect(longDateText(TODAY)).toBe('11월 26일 목요일');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
  });
});

describe('하루 기록 묶기', () => {
  it('출근·퇴근을 짝지어 일한 분을 더한다', () => {
    const records = groupRecords([
      punch('a', 'clock_in', '2026-11-25', kst('2026-11-25', '10:58')),
      punch('a', 'clock_out', '2026-11-25', kst('2026-11-25', '17:02')),
    ], NOW);
    const day = records.get(recordKey('a', '2026-11-25'))!;
    expect(day.workedMinutes).toBe(364);
    expect(day.working).toBe(false);
    expect(day.overnight).toBe(false);
  });

  it('익일 근무(22:00–02:00)는 출근 날짜 칸에 남고 익일로 표시한다', () => {
    const records = groupRecords([
      punch('a', 'clock_in', '2026-11-24', kst('2026-11-24', '22:00')),
      punch('a', 'clock_out', '2026-11-24', kst('2026-11-25', '02:00')),
    ], NOW);
    const day = records.get(recordKey('a', '2026-11-24'))!;
    expect(day.workedMinutes).toBe(240);
    expect(day.overnight).toBe(true);
    expect(records.get(recordKey('a', '2026-11-25'))).toBeUndefined();
  });

  it('16시간 안의 퇴근 없는 출근은 근무 중, 지난 것은 아니다', () => {
    const records = groupRecords([
      punch('a', 'clock_in', TODAY, kst(TODAY, '10:58')),
      punch('a', 'clock_in', '2026-11-20', kst('2026-11-20', '10:58')),
    ], NOW);
    expect(records.get(recordKey('a', TODAY))!.working).toBe(true);
    expect(records.get(recordKey('a', '2026-11-20'))!.working).toBe(false);
    expect(records.get(recordKey('a', '2026-11-20'))!.workedMinutes).toBeNull();
  });
});

describe('근무표 날짜 맞추기', () => {
  const schedules = week([1, 3, 4], '11:00', '17:00', '2026-11-10T03:00:00Z');
  it('저장한 날 이후의 지난날과 앞으로 올 날에만 근무표를 놓는다', () => {
    expect(plannedShiftFor(schedules, '2026-11-05', { today: TODAY })).toBeNull(); // 저장 전 목요일
    expect(plannedShiftFor(schedules, '2026-11-12', { today: TODAY })).not.toBeNull();
    expect(plannedShiftFor(schedules, '2026-11-14', { today: TODAY })).toBeNull(); // 토요일
    expect(plannedShiftFor(schedules, '2026-11-30', { today: TODAY })?.minutes).toBe(360);
  });
  it('입사 전 날짜에는 놓지 않는다', () => {
    expect(plannedShiftFor(schedules, '2026-11-12', { today: TODAY, joinedAt: '2026-11-15' })).toBeNull();
  });
  it('익일 근무는 끝 시각 앞에 익일', () => {
    const night = plannedShiftFor(week([2], '22:00', '02:00'), '2026-11-24', { today: TODAY })!;
    expect(night.overnight).toBe(true);
    expect(night.minutes).toBe(240);
    expect(plannedText(night)).toBe('22:00–익일 02:00');
  });
});

describe('월 달력 칸', () => {
  const schedules = week([1, 3, 4], '11:00', '17:00');
  const records = groupRecords([
    punch('a', 'clock_in', '2026-11-25', kst('2026-11-25', '10:58')),
    punch('a', 'clock_out', '2026-11-25', kst('2026-11-25', '17:02')),
    punch('a', 'clock_out', '2026-11-18', kst('2026-11-18', '17:06')),
    punch('a', 'clock_in', TODAY, kst(TODAY, '10:58')),
  ], NOW);
  const base = { employeeId: 'a', records, schedules, context: { today: TODAY }, pending: new Set(['2026-11-25']) };

  it('기록 칸은 출근·퇴근 두 줄, 확인 대기 점', () => {
    const cell = monthCell('2026-11-25', base);
    expect(cell).toMatchObject({ kind: 'record', inText: '10:58', outText: '17:02', pending: true });
  });
  it('출근이 없으면 빠짐', () => {
    expect(monthCell('2026-11-18', base)).toMatchObject({ kind: 'record', inText: MISSING_TEXT, outText: '17:06' });
  });
  it('오늘 근무 중', () => {
    expect(monthCell(TODAY, base)).toMatchObject({ kind: 'record', outText: WORKING_TEXT, working: true, isToday: true });
  });
  it('근무표에 있는데 기록이 없는 지난날은 기록 없음, 남은 근무일은 근무표', () => {
    expect(monthCell('2026-11-23', base).kind).toBe('noRecord');
    expect(monthCell('2026-11-30', base)).toMatchObject({ kind: 'planned', planned: { start: '11:00', end: '17:00' } });
    expect(monthCell('2026-11-28', base).kind).toBe('empty');
  });
  it('익일 근무 기록은 퇴근에 익일 표시', () => {
    const night = groupRecords([
      punch('b', 'clock_in', '2026-11-24', kst('2026-11-24', '22:00')),
      punch('b', 'clock_out', '2026-11-24', kst('2026-11-25', '02:00')),
    ], NOW);
    expect(monthCell('2026-11-24', { ...base, employeeId: 'b', records: night })).toMatchObject({ outText: '02:00', overnight: true });
  });
  it('월요일 시작 주로 채운다', () => {
    const grid = monthGrid({ ...base, month: '2026-11' });
    expect(grid[0].slice(0, 6)).toEqual([null, null, null, null, null, null]); // 11/1은 일요일
    expect(grid[0][6]?.date).toBe('2026-11-01');
    expect(grid.flat().filter(Boolean)).toHaveLength(30);
  });
  it('확인 대기 날짜: 바꾸기는 원래 기록 날짜, 추가는 요청 시각 날짜', () => {
    const input = { employeeId: 'a', records: new Map(), schedules: undefined, context: { today: TODAY } };
    expect([...pendingDates([
      { status: 'pending', action: 'change', requested_time: kst('2026-11-22', '01:00'), original_snapshot: { work_date: '2026-11-21' } },
      { status: 'pending', action: 'add', kind: 'clock_in', requested_time: kst('2026-11-24', '16:58'), original_snapshot: null },
      { status: 'approved', action: 'add', requested_time: kst('2026-11-02', '16:58'), original_snapshot: null },
    ], input)].sort()).toEqual(['2026-11-21', '2026-11-24']);
  });
  it('익일 퇴근 추가 요청은 전날 근무일에 붙는다', () => {
    const open = groupRecords([punch('a', 'clock_in', '2026-11-24', kst('2026-11-24', '22:00'))], NOW);
    const add = { status: 'pending', action: 'add', kind: 'clock_out', requested_time: kst('2026-11-25', '02:00'), original_snapshot: null };
    // 전날 출근이 열려 있으면 전날
    expect(requestWorkDate(add, { employeeId: 'a', records: open, schedules: undefined, context: { today: TODAY } })).toBe('2026-11-24');
    // 기록이 없어도 전날 근무표가 자정을 넘기면 전날
    const night = week([2], '22:00', '02:00'); // 화요일 22:00–익일 02:00
    expect(requestWorkDate(add, { employeeId: 'a', records: new Map(), schedules: night, context: { today: TODAY } })).toBe('2026-11-24');
    // 그날 출근 뒤의 퇴근 추가는 그날
    const sameDay = groupRecords([punch('a', 'clock_in', '2026-11-25', kst('2026-11-25', '01:00'))], NOW);
    expect(requestWorkDate(add, { employeeId: 'a', records: sameDay, schedules: night, context: { today: TODAY } })).toBe('2026-11-25');
  });
});

describe('오늘 근무 현황 · 퇴근 누락', () => {
  it('출근만 있고 16시간이 지나면 출근 전이 아니라 퇴근 기록 없음', () => {
    const people: Person[] = [{ employeeId: 'a', name: '가', joinedAt: null, roleLabel: '정규직', schedules: week([4], '00:00', '08:00') }];
    const late = Date.parse(kst('2026-11-26', '17:00'));
    const records = groupRecords([punch('a', 'clock_in', '2026-11-26', kst('2026-11-26', '00:30'))], late);
    expect(todayCrew(people, '2026-11-26', 17 * 60, records)[0].status).toBe('noOut');
  });
  it('이번 주 칸도 퇴근이 빠졌으면 근무함이 아니고 주 합계에서 뺀다', () => {
    const people: Person[] = [{ employeeId: 'a', name: '가', joinedAt: null, roleLabel: '정규직', schedules: week([1], '09:00', '18:00') }];
    const records = groupRecords([punch('a', 'clock_in', '2026-11-23', kst('2026-11-23', '09:00'))], NOW);
    const [row] = buildBoard(people, weekDates('2026-11-23'), TODAY, records);
    expect(row.cells[0].state).toBe('noOut');
    expect(row.totalMinutes).toBe(0);
  });
});

describe('출퇴근 기록을 쓰지 않는 매장', () => {
  const people: Person[] = [{ employeeId: 'a', name: '가', joinedAt: null, roleLabel: '정규직', schedules: week([1, 2, 3, 4, 5], '09:00', '18:00') }];
  const none = new Map();
  it('지난 근무표는 빠짐이 아니라 지난 근무표로 보이고 주 합계에 넣는다', () => {
    const [row] = buildBoard(people, weekDates('2026-11-23'), TODAY, none, false);
    expect(row.cells.slice(0, 3).map(cell => cell.state)).toEqual(['past', 'past', 'past']);
    expect(row.totalMinutes).toBe(540 * 5);
    // 기록을 쓰는 매장은 그대로 빠짐
    expect(buildBoard(people, weekDates('2026-11-23'), TODAY, none)[0].cells[0].state).toBe('missed');
  });
  it('달력은 기록 없음 대신 지난 근무표', () => {
    const input = { employeeId: 'a', records: none, schedules: people[0].schedules, context: { today: TODAY }, pending: new Set<string>() };
    expect(monthCell('2026-11-24', { ...input, tracksAttendance: false }).kind).toBe('pastPlanned');
    expect(monthCell('2026-11-24', input).kind).toBe('noRecord');
  });
  it('오늘 현황은 출근 전 대신 근무 시간·근무 끝', () => {
    expect(todayCrew(people, TODAY, 12 * 60, none, false)[0].status).toBe('onShift');
    expect(todayCrew(people, TODAY, 19 * 60, none, false)[0].status).toBe('shiftOver');
    expect(todayCrew(people, TODAY, 8 * 60, none, false)[0].status).toBe('planned');
    expect(todayCrew(people, TODAY, 12 * 60, none)[0].status).toBe('notYet');
  });
});

describe('급여 예상', () => {
  it('하루 세전은 원 단위 반올림', () => {
    expect(dayGross(364, 12_500)).toBe(75_833);
  });
  it('파트타이머: 오늘까지 일별 세전 합 + 남은 근무표 × 현재 시급', () => {
    const estimate = estimatePartTime({
      month: '2026-11',
      dailyRows: [
        { work_date: '2026-11-25', worked_minutes: 364, gross: 75_833, status: 'approved' },
        { work_date: '2026-11-23', worked_minutes: 368, gross: 76_667, status: 'pending' },
        { work_date: '2026-11-19', worked_minutes: 370, gross: 77_083, status: 'rejected' },
      ],
      schedules: week([1, 3, 4], '11:00', '17:00'),
      context: { today: TODAY },
      hourlyWage: 12_500,
    });
    expect(estimate.toDateGross).toBe(152_500);
    expect(estimate.toDateMinutes).toBe(732);
    // 남은 근무: 26(목, 오늘 일별 기록 없음), 30(월) → 6시간 × 2 × 12,500
    expect(estimate.monthEndGross).toBe(152_500 + 150_000);
  });
  it('시급을 모르면 월말 예상은 null(0원으로 만들지 않는다)', () => {
    const estimate = estimatePartTime({ month: '2026-11', dailyRows: [], schedules: week([1], '11:00', '17:00'), context: { today: TODAY }, hourlyWage: null });
    expect(estimate.monthEndGross).toBeNull();
  });
  it('익일 근무 남은 날도 길이를 바르게', () => {
    const estimate = estimatePartTime({ month: '2026-11', dailyRows: [], schedules: week([5], '22:00', '02:00'), context: { today: TODAY }, hourlyWage: 10_000 });
    expect(estimate.monthEndGross).toBe(40_000); // 11/27 금요일 하루
  });
  it('정규직: 말일 기준 날수로 나눈 오늘까지', () => {
    expect(estimateRegular({ month: '2026-11', today: TODAY, monthlyGross: 3_000_000 })).toEqual({ kind: 'regular', totalDays: 30, elapsedDays: 26, monthEndGross: 3_000_000, toDateGross: 2_600_000 });
  });
  it('정규직: 이번 달 입사면 입사일부터 일할', () => {
    // 11/15 입사 → 오늘(26일)까지 12일, 월말까지 16일
    expect(estimateRegular({ month: '2026-11', today: TODAY, monthlyGross: 3_000_000, joinedAt: '2026-11-15', wageSince: '2026-11-15' }))
      .toMatchObject({ elapsedDays: 12, toDateGross: 1_200_000, monthEndGross: 1_600_000 });
  });
  it('정규직: 이번 달 중간에 급여가 바뀌었으면 예상하지 않는다(null)', () => {
    expect(estimateRegular({ month: '2026-11', today: TODAY, monthlyGross: 3_000_000, joinedAt: '2026-01-02', wageSince: '2026-11-10' })).toBeNull();
    // 지난달 이전에 바뀐 급여는 그대로 계산
    expect(estimateRegular({ month: '2026-11', today: TODAY, monthlyGross: 3_000_000, joinedAt: '2026-01-02', wageSince: '2026-10-01' })?.monthEndGross).toBe(3_000_000);
  });
  it('시간 표기', () => {
    expect(durationText(4404)).toBe('73시간 24분');
    expect(durationText(2730)).toBe('45시간 30분');
    expect(durationText(2700)).toBe('45시간');
    expect(durationText(45)).toBe('45분');
  });
});

describe('사장·점장 근무표', () => {
  it('칸 숫자는 시간 소수 한 자리', () => {
    expect(hoursDecimal(540)).toBe('9');
    expect(hoursDecimal(570)).toBe('9.5');
    expect(hoursDecimal(465)).toBe('7.8');
    expect(hoursDecimal(240)).toBe('4');
  });

  const people: Person[] = [
    { employeeId: 'kim', name: '김도윤', joinedAt: null, roleLabel: '점장', schedules: week([1, 2, 3, 4, 5], '09:00', '18:00') },
    { employeeId: 'seo', name: '서지호', joinedAt: null, roleLabel: '파트타이머', schedules: week([2, 4, 6, 0], '17:00', '22:00') },
    { employeeId: 'kang', name: '강하린', joinedAt: null, roleLabel: '파트타이머', schedules: week([1, 6], '10:00', '14:00') },
    { employeeId: 'night', name: '나야간', joinedAt: null, roleLabel: '파트타이머', schedules: week([3], '22:00', '02:00') },
  ];
  const records = groupRecords([
    punch('kim', 'clock_in', '2026-11-23', kst('2026-11-23', '08:58')),
    punch('kim', 'clock_out', '2026-11-23', kst('2026-11-23', '18:02')),
    punch('kim', 'clock_in', TODAY, kst(TODAY, '08:58')),
    punch('night', 'clock_in', '2026-11-25', kst('2026-11-25', '22:01')),
  ], NOW);

  it('오늘 근무자 먼저, 칸 상태(근무함·근무 중·예정·빠짐)와 정확한 주 합계', () => {
    const board = buildBoard(people, weekDates('2026-11-23'), TODAY, records);
    expect(board.map(row => row.person.employeeId)).toEqual(['kim', 'seo', 'kang', 'night']);
    const kim = board[0];
    expect(kim.cells.map(cell => cell.state)).toEqual(['done', 'missed', 'missed', 'working', 'planned', 'off', 'off']);
    expect(kim.totalMinutes).toBe(540 * 3); // 빠진 이틀은 빼고
    const seo = board[1];
    expect(seo.cells[1].state).toBe('missed');
    expect(seo.cells[3].state).toBe('planned');
  });

  it('오늘 탭: 근무 중·예정·출근 전, 어제 시작한 익일 근무는 이어서 근무 중', () => {
    const rows = todayCrew(people, TODAY, 60, records); // 01:00
    expect(rows.map(row => [row.person.employeeId, row.status, row.carry])).toEqual([
      ['night', 'working', true],
      ['kim', 'working', false],
      ['seo', 'planned', false],
    ]);
    const later = todayCrew(people, TODAY, 18 * 60, records).find(row => row.person.employeeId === 'seo');
    expect(later?.status).toBe('notYet');
  });
});
