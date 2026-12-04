import { groupRecords } from '../../lib/work/records';
import { crewRowKey, managerDay } from '../../lib/components/home/schedule/crewStatus';
import { carryoverForToday, crewForDay } from '../../lib/components/home/schedule/weekSchedule';

const punch = (employee_id: string, kind: 'clock_in' | 'clock_out', kst: string, work_date = kst.slice(0, 10)) => ({
  id: `${employee_id}-${kind}-${kst}`, employee_id, kind, work_date, event_order: kind === 'clock_in' ? 1 : 2,
  punched_at: new Date(Date.parse(`${kst}:00+09:00`)).toISOString(),
});
const person = { employeeId: 'b', name: '가상직원', joinedAt: '2026-01-01', roleLabel: '정규직',
  schedules: [4, 5].map(day => ({ day_of_week: day, is_working: true, start_time: '22:00:00', end_time: '02:00:00', updated_at: '2026-01-01T00:00:00Z' })) };
const crewRows = [4, 5].map(day => ({ employee_id: 'b', employee_name: '가상직원', employment_type: 'regular' as const, day_of_week: day, start_time: '22:00:00', end_time: '02:00:00' }));

function today(nowKst: string, punches: any[]) {
  const nowMs = Date.parse(`${nowKst}:00+09:00`);
  const crew = [...carryoverForToday(crewRows as any, 5, 60), ...crewForDay(crewRows as any, 5)];
  return { crew, day: managerDay({ people: [person], crew, date: '2026-11-27', kind: 'today', today: '2026-11-27', nowMinutes: 60,
    records: groupRecords(punches, nowMs), tracks: true, typeOf: () => 'staff' }) };
}

it('어제 시작한 익일 근무 줄은 지금 근무 중이면 근무 중, 아직 끝나지 않았는데 출근하지 않았으면 출근 전으로 보인다', () => {
  const working = today('2026-11-27T01:00', [punch('b', 'clock_in', '2026-11-26T21:58')]);
  expect(working.day.status.get(crewRowKey({ employeeId: 'b', carry: true }))?.text).toBe('근무 중');
  const missed = today('2026-11-27T01:00', []);
  expect(missed.day.status.get(crewRowKey({ employeeId: 'b', carry: true }))).toMatchObject({ text: '출근 전', bar: 'late' });
  // 오늘 밤 근무는 아직 시작 전
  expect(missed.day.status.get(crewRowKey({ employeeId: 'b' }))?.text).toBe('예정');
});

it('출퇴근 기록을 쓰지 않는 매장의 지난 근무는 칩 없이 둔다(빠짐으로 몰지 않는다)', () => {
  const crew = crewForDay(crewRows as any, 4);
  const day = managerDay({ people: [person], crew, date: '2026-11-26', kind: 'past', today: '2026-11-28', nowMinutes: 600,
    records: new Map(), tracks: false, typeOf: () => 'staff' });
  expect(day.status.get('b')).toMatchObject({ text: null, bar: 'done' });
});

it('앞날은 칩 없이 예정 막대로 두지만 누르면 근무표를 볼 수 있다', () => {
  const crew = crewForDay(crewRows as any, 5);
  const day = managerDay({ people: [person], crew, date: '2026-11-27', kind: 'future', today: '2026-11-25', nowMinutes: 600,
    records: new Map(), tracks: true, typeOf: () => 'staff' });
  expect(day.status.get('b')).toMatchObject({ text: null, bar: 'plan', day: { date: '2026-11-27' } });
  expect(day.extras).toEqual([]);
});

it('어제 익일 근무에 자정 넘어 늦게 출근하면 어제 줄 근무 중으로 보이고 따로 초록 줄을 만들지 않는다', () => {
  // 서버는 00:10 출근을 오늘 날짜로 묶는다
  const late = today('2026-11-27T01:00', [punch('b', 'clock_in', '2026-11-27T00:10')]);
  expect(late.day.status.get(crewRowKey({ employeeId: 'b', carry: true }))?.text).toBe('근무 중');
  expect(late.day.status.get(crewRowKey({ employeeId: 'b' }))?.text).toBe('예정');
  expect(late.day.extras).toEqual([]);
});

it('출퇴근 기록을 쓰지 않는 매장에서 아직 끝나지 않은 어제 익일 근무는 근무 시간으로 보인다', () => {
  const nowMs = Date.parse('2026-11-27T01:00:00+09:00');
  const crew = [...carryoverForToday(crewRows as any, 5, 60), ...crewForDay(crewRows as any, 5)];
  const day = managerDay({ people: [person], crew, date: '2026-11-27', kind: 'today', today: '2026-11-27', nowMinutes: 60,
    records: groupRecords([], nowMs), tracks: false, typeOf: () => 'staff' });
  expect(day.status.get(crewRowKey({ employeeId: 'b', carry: true }))).toMatchObject({ text: '근무 시간', bar: 'on' });
});
