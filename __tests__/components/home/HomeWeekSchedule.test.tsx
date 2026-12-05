import { fireEvent, render, screen } from '@testing-library/react-native';
import { HomeWeekSchedule } from '../../../lib/components/home/schedule/HomeWeekSchedule';

let mockQuery: any;
let mockNow = { date: '2026-11-26', minutes: 14 * 60 + 20 }; // 목요일 14:20
let mockManage = false, mockMode = 'self';
let mockCrew: any;
const mockCrewCalls = jest.fn();
const mockPush = jest.fn();
jest.mock('../../../lib/contexts/AuthContext', () => ({ useAuth: () => ({
  store: { id: 'QA-store' }, user: { id: 'QA-user' }, canManageStore: mockManage, realRole: mockManage ? 'admin' : 'member', devPreviewMode: mockMode,
}) }));
jest.mock('../../../lib/hooks/useHomeWeekSchedule', () => ({ useHomeWeekSchedule: () => mockQuery }));
jest.mock('../../../lib/hooks/useManagerCrew', () => ({ useManagerCrew: (...args: any[]) => { mockCrewCalls(...args); return mockCrew; } }));
jest.mock('expo-router', () => ({ router: { push: (...args: any[]) => mockPush(...args) } }));
let mockExceptions: any;
jest.mock('../../../lib/hooks/useShiftCover', () => ({ useStoreDayExceptions: () => mockExceptions }));
jest.mock('../../../lib/components/work/store/StoreBoardViews', () => ({
  PersonDaySheet: ({ value }: any) => { const { Text } = require('react-native'); return value ? <Text>하루 기록 {value.person.name} {value.date}</Text> : null; },
}));
jest.mock('../../../lib/components/home/schedule/WeekRecordSheet', () => ({
  WeekRecordSheet: ({ visible }: any) => { const { Text } = require('react-native'); return visible ? <Text>한 주 기록 시트</Text> : null; },
}));
jest.mock('../../../lib/components/home/schedule/weekSchedule', () => ({
  ...jest.requireActual('../../../lib/components/home/schedule/weekSchedule'),
  kstNow: () => mockNow,
}));

// 근무표 응답(get_store_crew_schedule)에 이름·구분이 같이 온다. 직원 계정도 동료 근무를 받는다.
const PEOPLE: Record<string, { name: string; type: 'regular' | 'part_time' }> = { a: { name: '김하늘', type: 'part_time' }, b: { name: '박서준', type: 'regular' } };
const row = (employee_id: string, dow: number, start: string, end: string) => ({
  employee_id, employee_name: PEOPLE[employee_id]?.name ?? employee_id, employment_type: PEOPLE[employee_id]?.type ?? 'regular',
  day_of_week: dow, start_time: start, end_time: end,
});
// 출퇴근 기록(가상). KST 시각을 UTC로 적는다.
const punch = (employee_id: string, kind: 'clock_in' | 'clock_out', kst: string, work_date = kst.slice(0, 10)) => ({
  id: `${employee_id}-${kind}-${kst}`, employee_id, kind, work_date, event_order: kind === 'clock_in' ? 1 : 2,
  punched_at: new Date(Date.parse(`${kst}:00+09:00`)).toISOString(),
});
const person = (employeeId: string, day: number, start: string | null, end: string | null) => ({
  employeeId, name: PEOPLE[employeeId]?.name ?? employeeId, joinedAt: '2026-01-01', roleLabel: '정규직',
  schedules: start ? [{ day_of_week: day, is_working: true, start_time: start, end_time: end, updated_at: '2026-01-01T00:00:00Z' }] : [],
});
const crewWith = (people: any[], punches: any[], nowKst: string) => {
  const { groupRecords } = jest.requireActual('../../../lib/work/records');
  return { people, records: groupRecords(punches, Date.parse(`${nowKst}:00+09:00`)), tracks: true, loading: false, failed: false, retry: jest.fn(),
    employmentOf: new Map(people.map((item: any) => [item.employeeId, PEOPLE[item.employeeId]?.type ?? 'regular'])) };
};
beforeEach(() => {
  jest.clearAllMocks();
  mockExceptions = { exceptions: [], loading: false, error: null, refetch: jest.fn() };
  mockManage = false; mockMode = 'self';
  mockCrew = { people: [], records: new Map(), tracks: true, loading: false, failed: false, retry: jest.fn(), employmentOf: new Map() };
  mockNow = { date: '2026-11-26', minutes: 14 * 60 + 20 };
  mockQuery = { data: [row('b', 4, '10:00:00', '18:00:00'), row('a', 4, '15:00:00', '22:00:00'), row('a', 5, '09:00:00', '13:00:00')], isError: false, refetch: jest.fn() };
});

it('오늘을 고르고 직원/파트타이머 탭에 인원 수를 보인다', () => {
  render(<HomeWeekSchedule active refreshKey={0} />);
  expect(screen.getByLabelText('목요일, 오늘').props.accessibilityState.selected).toBe(true);
  expect(screen.getByRole('tab', { name: '직원 1명' })).toBeTruthy();
  expect(screen.getByLabelText('박서준, 직원, 10:00부터 18:00까지, 근무 중')).toBeTruthy();
  fireEvent.press(screen.getByRole('tab', { name: '파트타이머 1명' }));
  expect(screen.getByLabelText('김하늘, 파트타이머, 15:00부터 22:00까지')).toBeTruthy();
});
it('다른 날을 고르면 그날 근무로 바꾸고 없으면 없다고 보인다', () => {
  render(<HomeWeekSchedule active refreshKey={0} />);
  fireEvent.press(screen.getByLabelText('금요일'));
  expect(screen.getByText('이날은 직원 근무가 없어요')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('수요일'));
  expect(screen.getByText('이날은 직원 근무가 없어요')).toBeTruthy();
});
it('불러오는 중에는 탭·요일은 그대로 두고 근무 자리만 비워 둔다', () => {
  mockQuery = { data: undefined, isError: false, refetch: jest.fn() };
  render(<HomeWeekSchedule active refreshKey={0} />);
  expect(screen.getByLabelText('근무표를 불러오는 중이에요')).toBeTruthy();
  expect(screen.getByLabelText('목요일, 오늘')).toBeTruthy();
  expect(screen.queryByText(/근무가 없어요/)).toBeNull();
});
it('불러오기 실패는 근무 없음으로 보이지 않는다', () => {
  mockQuery = { data: undefined, isError: true, error: new Error('offline'), refetch: jest.fn() };
  render(<HomeWeekSchedule active refreshKey={0} />);
  expect(screen.queryByText(/근무가 없어요/)).toBeNull();
  fireEvent.press(screen.getByText('다시 시도'));
  expect(mockQuery.refetch).toHaveBeenCalled();
});

it('새벽에는 어제 시작한 익일 근무를 오늘 근무 중으로 보이고, 매일 같은 근무여도 인원은 한 번만 센다', () => {
  mockNow = { date: '2026-11-27', minutes: 60 }; // 금요일 01:00
  mockQuery = { data: [row('b', 4, '22:00:00', '02:00:00'), row('b', 5, '22:00:00', '02:00:00')], isError: false, refetch: jest.fn() };
  render(<HomeWeekSchedule active refreshKey={0} />);
  expect(screen.getByRole('tab', { name: '직원 1명' })).toBeTruthy();
  expect(screen.getByLabelText('박서준, 직원, 어제 22:00부터 오늘 02:00까지, 근무 중')).toBeTruthy();
  expect(screen.getByLabelText('박서준, 직원, 22:00부터 다음 날 02:00까지')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('목요일'));
  expect(screen.getByLabelText('박서준, 직원, 22:00부터 다음 날 02:00까지, 근무 중')).toBeTruthy();
});

it('새벽 2시가 지나면 어제 근무 줄은 오늘 칸에서 빠진다', () => {
  mockNow = { date: '2026-11-27', minutes: 120 }; // 금요일 02:00
  mockQuery = { data: [row('b', 4, '22:00:00', '02:00:00')], isError: false, refetch: jest.fn() };
  render(<HomeWeekSchedule active refreshKey={0} />);
  expect(screen.queryByLabelText(/어제 22:00/)).toBeNull();
  expect(screen.getByText('이날은 직원 근무가 없어요')).toBeTruthy();
});
it('더 볼 인원은 줄 수가 아니라 사람 수로 센다', () => {
  mockNow = { date: '2026-11-27', minutes: 60 }; // 금요일 01:00
  const crew = ['c1', 'c2', 'c3', 'c4', 'c5'].map(id => ({ id }));
  // c1~c5는 오늘 낮 근무, b는 어제·오늘 모두 22:00–02:00이라 두 줄(맨 앞 이어진 줄 + 맨 뒤 오늘 줄)
  mockQuery = { data: [row('b', 4, '22:00:00', '02:00:00'), row('b', 5, '22:00:00', '02:00:00'), ...crew.map((c, i) => row(c.id, 5, `1${i}:00:00`, `1${i + 5}:00:00`))], isError: false, refetch: jest.fn() };
  render(<HomeWeekSchedule active refreshKey={0} />);
  expect(screen.getByRole('tab', { name: '직원 6명' })).toBeTruthy();
  expect(screen.getByText('더 보기')).toBeTruthy(); // 가려진 줄은 이미 보이는 b의 오늘 줄뿐
});

it('시작 = 끝인 근무는 숨기지 않고 시간 확인 필요로 보이고 인원에 넣는다', () => {
  mockQuery = { data: [row('b', 4, '10:00:00', '18:00:00'), row('a', 4, '09:00:00', '09:00:00')], isError: false, refetch: jest.fn() };
  render(<HomeWeekSchedule active refreshKey={0} />);
  fireEvent.press(screen.getByRole('tab', { name: '파트타이머 1명' }));
  expect(screen.getByLabelText('김하늘, 파트타이머, 시간 확인 필요')).toBeTruthy();
});

it('직원·파트타이머는 출근 상태·줄 누르기·한 주 기록 없이 근무표만 본다(매장 기록을 받지 않는다)', () => {
  render(<HomeWeekSchedule active refreshKey={0} />);
  expect(mockCrewCalls).toHaveBeenCalledWith(false, expect.any(String), '2026-11-26', '2026-11-26', expect.any(Number), 0);
  expect(screen.queryByText('한 주 기록 보기')).toBeNull();
  expect(screen.queryByText('근무표 편집')).toBeNull();
  expect(screen.queryByRole('button', { name: /박서준/ })).toBeNull();
});

it('관리자 미리보기(직원 화면 보기) 중에는 직원이 보는 모습 그대로다', () => {
  mockManage = true; mockMode = 'regular';
  render(<HomeWeekSchedule active refreshKey={0} />);
  expect(mockCrewCalls).toHaveBeenCalledWith(false, expect.any(String), expect.any(String), expect.any(String), expect.any(Number), 0);
  expect(screen.queryByText('한 주 기록 보기')).toBeNull();
});

describe('사장·점장', () => {
  beforeEach(() => { mockManage = true; });

  it('근무표 시각이 지났어도 출근 기록이 없으면 막대 옆에 출근 전, 출근했으면 근무 중', () => {
    // 목 14:20 — 박서준 10~18시 근무표인데 기록 없음, 김하늘 15~22시 예정
    mockCrew = crewWith([person('b', 4, '10:00:00', '18:00:00'), person('a', 4, '15:00:00', '22:00:00')], [], '2026-11-26T14:20');
    render(<HomeWeekSchedule active refreshKey={0} />);
    expect(mockCrewCalls).toHaveBeenCalledWith(true, '2026-11-22', '2026-11-26', '2026-11-26', expect.any(Number), 0);
    expect(screen.getByText('출근 전')).toBeTruthy();
    expect(screen.getByRole('button', { name: '박서준, 직원, 10:00부터 18:00까지, 출근 전' })).toBeTruthy();
    mockCrew = crewWith([person('b', 4, '10:00:00', '18:00:00')], [punch('b', 'clock_in', '2026-11-26T09:58')], '2026-11-26T14:20');
    screen.rerender(<HomeWeekSchedule active refreshKey={1} />);
    expect(screen.getByRole('button', { name: '박서준, 직원, 10:00부터 18:00까지, 근무 중' })).toBeTruthy();
  });

  it('줄을 누르면 그 사람 하루 기록 시트를 연다', () => {
    mockCrew = crewWith([person('b', 4, '10:00:00', '18:00:00')], [punch('b', 'clock_in', '2026-11-26T09:58')], '2026-11-26T14:20');
    render(<HomeWeekSchedule active refreshKey={0} />);
    fireEvent.press(screen.getByRole('button', { name: /박서준, 직원/ }));
    expect(screen.getByText('하루 기록 박서준 2026-11-26')).toBeTruthy();
  });

  it('근무표 없이 출근한 사람은 초록 막대 줄로 더하고 인원에 넣는다', () => {
    mockCrew = crewWith([person('b', 4, '10:00:00', '18:00:00'), person('d', 4, null, null)],
      [punch('d', 'clock_in', '2026-11-26T12:04'), punch('d', 'clock_out', '2026-11-26T13:30')], '2026-11-26T14:20');
    render(<HomeWeekSchedule active refreshKey={0} />);
    expect(screen.getByRole('tab', { name: '직원 2명' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'd, 직원, 12:04부터 13:30까지, 퇴근' })).toBeTruthy();
  });

  it('근무표 시간 밖에 출근했어도 시간축을 넓혀 초록 막대를 보인다', () => {
    mockCrew = crewWith([person('b', 4, '10:00:00', '18:00:00'), person('d', 4, null, null)],
      [punch('d', 'clock_in', '2026-11-26T07:30'), punch('d', 'clock_out', '2026-11-26T09:45')], '2026-11-26T14:20');
    render(<HomeWeekSchedule active refreshKey={0} />);
    expect(screen.getByRole('button', { name: 'd, 직원, 07:30부터 09:45까지, 퇴근' })).toBeTruthy();
    // 눈금이 7시에서 시작한다(근무표만이면 10시)
    expect(screen.getByText('7', { includeHiddenElements: true })).toBeTruthy();
  });

  it('지난 요일은 근무함·빠짐·퇴근 없음으로 보인다', () => {
    mockQuery = { data: [row('b', 3, '10:00:00', '18:00:00'), row('a', 3, '10:00:00', '18:00:00'), row('c', 3, '10:00:00', '18:00:00')], isError: false, refetch: jest.fn() };
    mockCrew = crewWith([person('b', 3, '10:00:00', '18:00:00'), person('a', 3, '10:00:00', '18:00:00'), person('c', 3, '10:00:00', '18:00:00')], [
      punch('b', 'clock_in', '2026-11-25T10:00'), punch('b', 'clock_out', '2026-11-25T18:01'),
      punch('c', 'clock_in', '2026-11-25T10:00'),
    ], '2026-11-26T14:20');
    render(<HomeWeekSchedule active refreshKey={0} />);
    fireEvent.press(screen.getByLabelText('수요일'));
    expect(screen.getByRole('button', { name: /박서준, 직원, .*근무함$/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^c, 직원, .*퇴근 없음$/ })).toBeTruthy();
    fireEvent.press(screen.getByRole('tab', { name: '파트타이머 1명' }));
    expect(screen.getByRole('button', { name: /김하늘, 파트타이머, .*빠짐$/ })).toBeTruthy();
  });

  it('출근 상태를 못 불러오면 근무표는 그대로 두고 다시 불러오기를 보인다', () => {
    mockCrew = { ...crewWith([], [], '2026-11-26T14:20'), failed: true };
    render(<HomeWeekSchedule active refreshKey={0} />);
    expect(screen.getByText('출근 상태를 불러오지 못했어요')).toBeTruthy();
    expect(screen.getByLabelText('박서준, 직원, 10:00부터 18:00까지')).toBeTruthy();
    fireEvent.press(screen.getByText('다시 불러오기'));
    expect(mockCrew.retry).toHaveBeenCalled();
  });

  it('카드 아래에서 한 주 기록 시트와 근무표 편집을 연다', () => {
    mockCrew = crewWith([], [], '2026-11-26T14:20');
    render(<HomeWeekSchedule active refreshKey={0} />);
    fireEvent.press(screen.getByText('한 주 기록 보기'));
    expect(screen.getByText('한 주 기록 시트')).toBeTruthy();
    fireEvent.press(screen.getByText('근무표 편집'));
    expect(mockPush).toHaveBeenCalledWith('/schedule-edit');
  });
});

// ─── 대타(결원·대타 시안 M1) ───────────────────────────────
const cover = (employee_id: string, work_date: string, kind: 'cover_in' | 'cover_out', counterpart_name: string, start = '09:00:00', end = '13:00:00') => ({
  employee_id, employee_name: PEOPLE[employee_id]?.name ?? employee_id, work_date, kind, start_time: start, end_time: end, counterpart_name,
});

it('대타가 정해진 날: 맡은 사람 줄에 대타 · ○○ 님 대신, 쉬는 사람은 막대 대신 대타로 쉼(인원에서 뺀다)', () => {
  // 금요일 김하늘(파트) 09:00–13:00을 박서준이 맡음
  mockExceptions = { exceptions: [cover('a', '2026-11-27', 'cover_out', '박서준'), cover('b', '2026-11-27', 'cover_in', '김하늘')], loading: false, error: null, refetch: jest.fn() };
  render(<HomeWeekSchedule active refreshKey={0} />);
  fireEvent.press(screen.getByLabelText('금요일'));
  expect(screen.getByLabelText('박서준, 직원, 대타, 김하늘 님 대신, 09:00부터 13:00까지')).toBeTruthy();
  expect(screen.getByText('김하늘 님 대신')).toBeTruthy();
  fireEvent.press(screen.getByRole('tab', { name: '파트타이머 0명' }));
  expect(screen.getByLabelText('김하늘, 파트타이머, 대타로 쉼')).toBeTruthy();
});

it('예외가 없으면 지금 화면과 같다', () => {
  render(<HomeWeekSchedule active refreshKey={0} />);
  expect(screen.queryByText('대타로 쉼')).toBeNull();
  expect(screen.queryByText('대타')).toBeNull();
});

it('대타 표시를 못 받으면 근무표는 두고 다시 불러오기를 보인다(대타 없음으로 꾸미지 않는다)', () => {
  mockExceptions = { exceptions: null, loading: false, error: new Error('offline'), refetch: jest.fn() };
  render(<HomeWeekSchedule active refreshKey={0} />);
  expect(screen.getByText('대타 표시를 불러오지 못했어요')).toBeTruthy();
  fireEvent.press(screen.getByText('다시 불러오기'));
  expect(mockExceptions.refetch).toHaveBeenCalled();
});

it('사장·점장: 대타로 쉬는 사람은 빠짐 칩이 아니라 대타로 쉼만 보인다', () => {
  mockManage = true;
  mockNow = { date: '2026-11-28', minutes: 600 }; // 토요일, 금요일은 지난 날
  mockExceptions = { exceptions: [cover('a', '2026-11-27', 'cover_out', '박서준'), cover('b', '2026-11-27', 'cover_in', '김하늘')], loading: false, error: null, refetch: jest.fn() };
  mockCrew = crewWith([person('a', 5, '09:00:00', '13:00:00'), person('b', 5, null, null)], [], '2026-11-28T10:00');
  render(<HomeWeekSchedule active refreshKey={0} />);
  fireEvent.press(screen.getByLabelText('금요일'));
  expect(screen.getByLabelText(/^박서준, 직원, 대타, 김하늘 님 대신, 09:00부터 13:00까지, 빠짐$/)).toBeTruthy();
  fireEvent.press(screen.getByRole('tab', { name: '파트타이머 0명' }));
  expect(screen.getByLabelText('김하늘, 파트타이머, 대타로 쉼')).toBeTruthy();
  expect(screen.queryByText('빠짐')).toBeNull();
});

it('근무표가 있는 날 다른 시각 대타를 맡으면 본인 근무 줄과 대타 줄을 따로 보인다', () => {
  // 목요일 박서준 10:00–18:00 근무 + 김하늘 대신 18:00–22:00 대타
  mockExceptions = { exceptions: [cover('b', '2026-11-26', 'cover_in', '김하늘', '18:00:00', '22:00:00')], loading: false, error: null, refetch: jest.fn() };
  render(<HomeWeekSchedule active refreshKey={0} />);
  expect(screen.getByLabelText(/^박서준, 직원, 10:00부터 18:00까지/)).toBeTruthy();
  expect(screen.getByLabelText(/^박서준, 직원, 대타, 김하늘 님 대신, 18:00부터 22:00까지/)).toBeTruthy();
  expect(screen.getByRole('tab', { name: '직원 1명' })).toBeTruthy();
});

it('사장·점장: 대타 표시를 못 받은 동안 빠짐 칩은 확인 중으로 낮춘다', () => {
  mockManage = true;
  mockNow = { date: '2026-11-28', minutes: 600 };
  mockExceptions = { exceptions: null, loading: false, error: new Error('offline'), refetch: jest.fn() };
  mockCrew = crewWith([person('a', 5, '09:00:00', '13:00:00')], [], '2026-11-28T10:00');
  render(<HomeWeekSchedule active refreshKey={0} />);
  fireEvent.press(screen.getByLabelText('금요일'));
  fireEvent.press(screen.getByRole('tab', { name: '파트타이머 1명' }));
  expect(screen.getByLabelText(/^김하늘, 파트타이머, 09:00부터 13:00까지, 확인 중$/)).toBeTruthy();
  expect(screen.queryByText('빠짐')).toBeNull();
});
