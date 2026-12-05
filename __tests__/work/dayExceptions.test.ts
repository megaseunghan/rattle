import { groupRecords, type PunchLike } from '../../lib/work/records';
import { monthGrid, monthCell } from '../../lib/work/monthCalendar';
import { applyDayExceptions, indexDayExceptions, shiftTimeText, type DayExceptionLike, type ScheduleLike } from '../../lib/work/schedule';
import { boardCell, buildBoard, todayCrew, type Person } from '../../lib/work/storeBoard';
import { crewRowKey, managerDay, withCoverRows } from '../../lib/components/home/schedule/crewStatus';
import { crewForDay } from '../../lib/components/home/schedule/weekSchedule';

// 가상 자료. 오늘 = 2027-01-12(화). 근무 요일: 화(2)·목(4)·토(6) 11:00–17:00
const TODAY = '2027-01-12';
const NOW = Date.parse('2027-01-12T09:00:00+09:00');
const week: ScheduleLike[] = [2, 4, 6].map(day => ({ day_of_week: day, is_working: true, start_time: '11:00:00', end_time: '17:00:00', updated_at: '2026-10-01T00:00:00Z' }));
const context = { today: TODAY, joinedAt: '2026-01-01' };
const ex = (employee_id: string, work_date: string, kind: DayExceptionLike['kind'], counterpart_name: string | null = null, start = '11:00:00', end = '17:00:00'): DayExceptionLike => ({
  employee_id, employee_name: employee_id === 'a' ? '김하늘' : employee_id === 'b' ? '이도윤' : employee_id, work_date, kind, start_time: start, end_time: end, counterpart_name,
});
let seq = 0;
const punch = (employee: string, kind: 'clock_in' | 'clock_out', date: string, time: string): PunchLike => {
  seq += 1;
  return { id: `p${seq}`, employee_id: employee, kind, punched_at: new Date(`${date}T${time}:00+09:00`).toISOString(), work_date: date, event_order: seq };
};
const monthInput = (exceptions?: ReturnType<typeof indexDayExceptions>, records = new Map()) =>
  ({ month: '2027-01', employeeId: 'a', records, schedules: week, context, pending: new Set<string>(), ...(exceptions ? { exceptions } : {}) });

describe('근무표 예외 얹기', () => {
  it('예외가 없으면 근무표 그대로다', () => {
    const base = { start: '11:00', end: '17:00', overnight: false, minutes: 360 };
    expect(applyDayExceptions(base, undefined)).toEqual({ planned: base, cover: null, absence: null, extra: null });
    expect(applyDayExceptions(base, [])).toEqual({ planned: base, cover: null, absence: null, extra: null });
  });

  it('대타로 쉼은 근무를 없애고, 대타 근무는 근무표가 없어도 예외 시각으로 근무를 더한다', () => {
    const base = { start: '11:00', end: '17:00', overnight: false, minutes: 360 };
    expect(applyDayExceptions(base, [ex('a', '2027-01-16', 'cover_out', '이도윤')])).toEqual({ planned: null, cover: { side: 'out', counterpart: '이도윤' }, absence: null, extra: null });
    expect(applyDayExceptions(null, [ex('b', '2027-01-16', 'cover_in', '김하늘')]).planned).toEqual({ start: '11:00', end: '17:00', overnight: false, minutes: 360 });
  });

  it('결근·매장이 쉰 날은 근무표를 두고 표시만 붙인다', () => {
    const base = { start: '11:00', end: '17:00', overnight: false, minutes: 360 };
    expect(applyDayExceptions(base, [ex('a', '2027-01-05', 'store_closed')])).toEqual({ planned: base, cover: null, absence: 'store_closed', extra: null });
  });

  it('내 근무가 있는 날 맡은 대타는 내 근무를 덮지 않고 따로 더한다', () => {
    const base = { start: '11:00', end: '17:00', overnight: false, minutes: 360 };
    const shift = applyDayExceptions(base, [ex('a', '2027-01-16', 'cover_in', '이도윤', '18:00:00', '22:00:00')]);
    expect(shift).toEqual({ planned: base, cover: { side: 'in', counterpart: '이도윤' }, absence: null,
      extra: { start: '18:00', end: '22:00', overnight: false, minutes: 240 } });
    // 내 근무를 대타로 내놓고 다른 대타를 맡았으면 대타 근무만 남는다
    const swapped = applyDayExceptions(base, [ex('a', '2027-01-16', 'cover_out', '정하은'), ex('a', '2027-01-16', 'cover_in', '이도윤', '18:00:00', '22:00:00')]);
    expect(swapped).toMatchObject({ planned: { start: '18:00', end: '22:00' }, extra: null, cover: { side: 'in' } });
  });

  it('시각 글자: 익일 근무는 익일을 붙이고, 시각을 모르면 빈 글자', () => {
    expect(shiftTimeText('22:00:00', '02:00:00')).toBe('22:00–익일 02:00');
    expect(shiftTimeText(null, '02:00:00')).toBe('');
  });
});

describe('내 근무 달력에 예외 반영', () => {
  it('예외가 없으면 예전과 완전히 같은 칸이다', () => {
    const before = monthGrid(monthInput());
    expect(monthGrid(monthInput(indexDayExceptions([])))).toStrictEqual(before);
    // 다른 사람의 예외는 내 달력을 바꾸지 않는다
    expect(monthGrid(monthInput(indexDayExceptions([ex('b', '2027-01-16', 'cover_in', '김하늘')])))).toStrictEqual(before);
  });

  it('대타로 쉰 날은 빠짐·기록 없음이 아니라 대타로 쉼이다(지난 날도)', () => {
    const index = indexDayExceptions([ex('a', '2027-01-16', 'cover_out', '이도윤'), ex('a', '2027-01-07', 'cover_out', '이도윤')]);
    const future = monthCell('2027-01-16', monthInput(index));
    expect(future).toMatchObject({ kind: 'dayOff', offText: '대타로 쉼', planned: null, cover: { side: 'out', counterpart: '이도윤' } });
    expect(monthCell('2027-01-07', monthInput(index))).toMatchObject({ kind: 'dayOff', offText: '대타로 쉼' });
    expect(monthCell('2027-01-09', monthInput(index)).kind).toBe('noRecord');
  });

  it('대타로 맡은 날은 근무표가 없어도 대타 근무 칸이 생긴다', () => {
    const index = indexDayExceptions([ex('a', '2027-01-15', 'cover_in', '정하은', '12:00:00', '18:00:00')]);
    const cell = monthCell('2027-01-15', monthInput(index));
    expect(cell).toMatchObject({ kind: 'planned', planned: { start: '12:00', end: '18:00' }, cover: { side: 'in', counterpart: '정하은' } });
  });

  it('내 근무가 있는 날 맡은 대타는 내 근무 칸에 대타 근무로 따로 붙는다', () => {
    const index = indexDayExceptions([ex('a', '2027-01-16', 'cover_in', '정하은', '18:00:00', '22:00:00')]);
    const cell = monthCell('2027-01-16', monthInput(index));
    expect(cell).toMatchObject({ kind: 'planned', planned: { start: '11:00', end: '17:00' }, coverShift: { start: '18:00', end: '22:00' }, cover: { side: 'in', counterpart: '정하은' } });
  });

  it('예외를 못 받았으면 기록 없는 지난 근무는 기록 없음 대신 확인 중이고, 다른 칸은 그대로다', () => {
    const plain = monthGrid(monthInput());
    const unsure = monthGrid({ ...monthInput(), exceptionsUnavailable: true });
    expect(monthCell('2027-01-09', { ...monthInput(), exceptionsUnavailable: true }).kind).toBe('checking');
    expect(unsure.flat().filter(cell => cell?.kind === 'noRecord')).toHaveLength(0);
    plain.flat().forEach((cell, index) => {
      if (cell?.kind !== 'noRecord') expect(unsure.flat()[index]).toStrictEqual(cell);
    });
  });

  it('승인한 결근·무단결근·매장이 쉰 날은 표시만 바꾼다', () => {
    const index = indexDayExceptions([ex('a', '2027-01-05', 'absence_approved'), ex('a', '2027-01-07', 'absence_unexcused'), ex('a', '2027-01-09', 'store_closed')]);
    expect(monthCell('2027-01-05', monthInput(index))).toMatchObject({ kind: 'dayOff', offText: '쉰 날', absence: 'absence_approved' });
    expect(monthCell('2027-01-07', monthInput(index))).toMatchObject({ kind: 'dayOff', offText: '무단결근' });
    expect(monthCell('2027-01-09', monthInput(index))).toMatchObject({ kind: 'dayOff', offText: '매장 쉰 날', planned: { start: '11:00' } });
  });

  it('대타로 쉰 날에 실제로 출퇴근했으면 기록이 먼저다', () => {
    const records = groupRecords([punch('a', 'clock_in', '2027-01-09', '10:58'), punch('a', 'clock_out', '2027-01-09', '17:02')], NOW);
    const cell = monthCell('2027-01-09', monthInput(indexDayExceptions([ex('a', '2027-01-09', 'cover_out', '이도윤')]), records));
    expect(cell.kind).toBe('record');
  });
});

const person = (employeeId: string, name: string): Person => ({ employeeId, name, joinedAt: '2026-01-01', roleLabel: '파트타이머', schedules: week });

describe('근무 보드·오늘 근무자에 대타 반영', () => {
  it('대타로 쉰 사람은 빠짐이 아니고 주 합계에도 넣지 않는다', () => {
    const index = indexDayExceptions([ex('a', '2027-01-07', 'cover_out', '이도윤')]);
    expect(boardCell(person('a', '김하늘'), '2027-01-07', TODAY, new Map(), true, index)).toMatchObject({ state: 'coverOff', minutes: null, cover: { side: 'out' } });
    expect(boardCell(person('a', '김하늘'), '2027-01-07', TODAY, new Map(), true).state).toBe('missed');
    const [row] = buildBoard([person('a', '김하늘')], ['2027-01-07'], TODAY, new Map(), true, index);
    expect(row.totalMinutes).toBe(0);
  });

  it('대타 근무는 근무표처럼 예정으로 보이고 예외가 없으면 칸이 예전과 같다', () => {
    const off = { ...person('b', '이도윤'), schedules: [] };
    const index = indexDayExceptions([ex('b', '2027-01-16', 'cover_in', '김하늘')]);
    expect(boardCell(off, '2027-01-16', TODAY, new Map(), true, index)).toMatchObject({ state: 'planned', minutes: 360, cover: { side: 'in', counterpart: '김하늘' } });
    expect(boardCell(person('a', '김하늘'), '2027-01-14', TODAY, new Map(), true, indexDayExceptions([])))
      .toStrictEqual(boardCell(person('a', '김하늘'), '2027-01-14', TODAY, new Map(), true));
  });

  it('내 근무가 있는 날 맡은 대타 근무는 따로 붙고 시간도 더한다', () => {
    const index = indexDayExceptions([ex('a', '2027-01-16', 'cover_in', '이도윤', '18:00:00', '22:00:00')]);
    expect(boardCell(person('a', '김하늘'), '2027-01-16', TODAY, new Map(), true, index))
      .toMatchObject({ state: 'planned', minutes: 600, planned: { start: '11:00' }, coverShift: { start: '18:00', end: '22:00' } });
  });

  it('오늘 대타로 쉬는 사람은 출근 전이 아니라 대타로 쉼, 대타 근무자는 예정', () => {
    const index = indexDayExceptions([ex('a', TODAY, 'cover_out', '이도윤'), ex('b', TODAY, 'cover_in', '김하늘')]);
    const rows = todayCrew([person('a', '김하늘'), { ...person('b', '이도윤'), schedules: [] }], TODAY, 13 * 60, new Map(), true, index);
    expect(rows.find(row => row.person.employeeId === 'a')).toMatchObject({ status: 'coverOff', planned: null });
    expect(rows.find(row => row.person.employeeId === 'b')).toMatchObject({ status: 'notYet', cover: { side: 'in' } });
  });
});

describe('홈 근무표 대타 줄', () => {
  const crewRows = [
    { employee_id: 'a', employee_name: '김하늘', employment_type: 'part_time' as const, day_of_week: 6, start_time: '11:00:00', end_time: '17:00:00' },
    { employee_id: 'c', employee_name: '정하은', employment_type: 'part_time' as const, day_of_week: 6, start_time: '11:00:00', end_time: '17:00:00' },
  ];
  const typeOf = (id: string) => (id === 'a' || id === 'c' ? 'part' as const : null);

  it('예외가 없으면 줄이 그대로다', () => {
    const crew = crewForDay(crewRows as any, 6);
    expect(withCoverRows(crew, [], '2027-01-16', typeOf)).toEqual(crew);
  });

  it('쉬는 사람은 대타로 쉼, 맡은 사람은 근무표에 없어도 대타 줄로 더하고 쉬는 사람 구분을 따른다', () => {
    const crew = crewForDay(crewRows as any, 6);
    const rows = withCoverRows(crew, [ex('a', '2027-01-16', 'cover_out', '이도윤'), ex('b', '2027-01-16', 'cover_in', '김하늘')], '2027-01-16', typeOf);
    expect(rows.find(row => row.employeeId === 'a')).toMatchObject({ coverOff: true, cover: { side: 'out', counterpart: '이도윤' } });
    expect(rows.find(row => row.employeeId === 'b')).toMatchObject({ name: '이도윤', type: 'part', label: '11:00–17:00', cover: { side: 'in', counterpart: '김하늘' } });
    expect(rows.find(row => row.employeeId === 'c')?.cover).toBeUndefined();
  });

  it('근무표가 있는 사람이 다른 시각 대타를 맡으면 대타 줄을 따로 더하고 키가 겹치지 않는다', () => {
    const crew = crewForDay(crewRows as any, 6);
    const rows = withCoverRows(crew, [ex('c', '2027-01-16', 'cover_in', '김하늘', '18:00:00', '22:00:00'), ex('a', '2027-01-16', 'cover_out', '정하은', '18:00:00', '22:00:00')], '2027-01-16', typeOf);
    const mine = rows.filter(row => row.employeeId === 'c');
    expect(mine).toHaveLength(2);
    expect(mine.find(row => !row.coverExtra)).toMatchObject({ label: '11:00–17:00' });
    expect(mine.find(row => row.coverExtra)).toMatchObject({ label: '18:00–22:00', cover: { side: 'in', counterpart: '김하늘' } });
    expect(new Set(rows.map(crewRowKey)).size).toBe(rows.length);
  });

  it('대타 근무자 구분을 못 찾으면 이름·시각이 짝으로 맞는 쉬는 사람의 구분을 쓴다', () => {
    const staffType = (id: string) => (id === 'a' ? 'staff' as const : null);
    const paired = withCoverRows([], [ex('a', '2027-01-16', 'cover_out', '이도윤'), ex('b', '2027-01-16', 'cover_in', '김하늘')], '2027-01-16', staffType);
    expect(paired.find(row => row.employeeId === 'b')?.type).toBe('staff');
    // 이름만 같고 시각이 다르면 짝이 아니다(기본 파트타이머)
    const other = withCoverRows([], [ex('a', '2027-01-16', 'cover_out', '이도윤', '09:00:00', '13:00:00'), ex('b', '2027-01-16', 'cover_in', '김하늘')], '2027-01-16', staffType);
    expect(other.find(row => row.employeeId === 'b')?.type).toBe('part');
  });

  it('관리자 상태: 대타로 쉬는 사람은 빠짐이 아니라 대타로 쉼, 대타 근무자는 근무표처럼 판정한다', () => {
    const people = [person('a', '김하늘'), { ...person('b', '이도윤'), schedules: [] }];
    const exceptions = [ex('a', '2027-01-09', 'cover_out', '이도윤'), ex('b', '2027-01-09', 'cover_in', '김하늘')];
    const crew = withCoverRows(crewForDay(crewRows as any, 6), exceptions, '2027-01-09', typeOf);
    const day = managerDay({ people, crew, date: '2027-01-09', kind: 'past', today: TODAY, nowMinutes: 600, records: new Map(), tracks: true,
      typeOf: () => 'part', exceptions: indexDayExceptions(exceptions) });
    expect(day.status.get(crewRowKey({ employeeId: 'a' }))).toMatchObject({ text: '대타로 쉼', day: { cover: { side: 'out' } } });
    expect(day.status.get(crewRowKey({ employeeId: 'b' }))).toMatchObject({ text: '빠짐', day: { cover: { side: 'in' } } });
  });
});
