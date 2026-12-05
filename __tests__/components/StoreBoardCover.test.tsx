import { render, screen } from '@testing-library/react-native';
import { PersonDayBody, WeekBoard } from '../../lib/components/work/store/StoreBoardViews';
import { buildBoard, type Person } from '../../lib/work/storeBoard';
import { indexDayExceptions, type DayExceptionLike } from '../../lib/work/schedule';

jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../../lib/components/work/WorkSheet', () => ({ WorkSheet: () => null }));

// 가상 자료. 오늘 = 2027-01-12(화). 토요일 1월 16일 김하늘 근무를 이도윤이 맡음
const TODAY = '2027-01-12';
const DATES = ['2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15', '2027-01-16', '2027-01-17'];
const sat = [{ day_of_week: 6, is_working: true, start_time: '11:00:00', end_time: '17:00:00', updated_at: '2026-10-01T00:00:00Z' }];
const people: Person[] = [
  { employeeId: 'a', name: '김하늘', joinedAt: '2026-01-01', roleLabel: '파트타이머', schedules: sat },
  { employeeId: 'b', name: '이도윤', joinedAt: '2026-01-01', roleLabel: '파트타이머', schedules: [] },
];
const rows: DayExceptionLike[] = [
  { employee_id: 'a', employee_name: '김하늘', work_date: '2027-01-16', kind: 'cover_out', start_time: '11:00:00', end_time: '17:00:00', counterpart_name: '이도윤' },
  { employee_id: 'b', employee_name: '이도윤', work_date: '2027-01-16', kind: 'cover_in', start_time: '11:00:00', end_time: '17:00:00', counterpart_name: '김하늘' },
];

it('한 주 기록: 쉬는 사람 칸은 대타로 쉼(빠짐 아님), 맡은 사람 칸은 시간 + 대타', () => {
  const board = buildBoard(people, DATES, TODAY, new Map(), true, indexDayExceptions(rows));
  render(<WeekBoard dates={DATES} today={TODAY} rows={board} onSelect={jest.fn()} />);
  expect(screen.getByLabelText('김하늘 1월 16일(토) 대타로 쉼')).toBeTruthy();
  expect(screen.getByLabelText('이도윤 1월 16일(토) 대타 예정 6시간')).toBeTruthy();
  expect(screen.queryByText('빠짐')).toBeNull();
});

it('예외가 없으면 한 주 기록이 지금과 같다', () => {
  const plain = buildBoard(people, DATES, TODAY, new Map(), true);
  expect(buildBoard(people, DATES, TODAY, new Map(), true, indexDayExceptions([]))).toStrictEqual(plain);
});

it('하루 기록 시트: 대타 줄에 이름만 보이고 금액은 없다', () => {
  const day = { person: people[1], date: '2027-01-16', planned: { start: '11:00', end: '17:00', overnight: false, minutes: 360 }, record: null, minutes: 360,
    cover: { side: 'in' as const, counterpart: '김하늘' } };
  render(<PersonDayBody value={day} today={TODAY} />);
  expect(screen.getByText('김하늘 님 대신')).toBeTruthy();
  expect(screen.queryByText(/원/)).toBeNull();
});

it('급여 마감 때 답한 쉰 날은 빠짐 대신 그 종류를 보인다', () => {
  const index = indexDayExceptions([{ employee_id: 'a', employee_name: '김하늘', work_date: '2027-01-09', kind: 'absence_unexcused', start_time: '11:00:00', end_time: '17:00:00', counterpart_name: null }]);
  const dates = ['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08', '2027-01-09', '2027-01-10'];
  render(<WeekBoard dates={dates} today={TODAY} rows={buildBoard(people, dates, TODAY, new Map(), true, index)} onSelect={jest.fn()} />);
  expect(screen.getByLabelText('김하늘 1월 9일(토) 무단결근')).toBeTruthy();
});

it('예외를 못 받은 동안 기록 없는 지난 근무는 빠짐 대신 확인 중이다', () => {
  const dates = ['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08', '2027-01-09', '2027-01-10'];
  render(<WeekBoard dates={dates} today={TODAY} rows={buildBoard(people, dates, TODAY, new Map(), true)} onSelect={jest.fn()} uncertain />);
  expect(screen.getByLabelText('김하늘 1월 9일(토) 확인 중')).toBeTruthy();
  expect(screen.queryByText('빠짐')).toBeNull();
});

it('내 근무가 있는 날 다른 시각 대타를 맡으면 칸에 +대타, 하루 기록에 대타 근무 시각을 따로 보인다(금액 없음)', () => {
  const extra = indexDayExceptions([{ employee_id: 'a', employee_name: '김하늘', work_date: '2027-01-16', kind: 'cover_in', start_time: '18:00:00', end_time: '22:00:00', counterpart_name: '정하은' }]);
  const board = buildBoard(people, DATES, TODAY, new Map(), true, extra);
  render(<WeekBoard dates={DATES} today={TODAY} rows={board} onSelect={jest.fn()} />);
  expect(screen.getByText('+대타')).toBeTruthy();
  expect(screen.getByLabelText('김하늘 1월 16일(토) 예정, 대타 근무 18:00–22:00 더함 10시간')).toBeTruthy();
  const cell = board[0].cells[5];
  render(<PersonDayBody value={{ person: people[0], date: cell.date, planned: cell.planned, record: null, minutes: cell.minutes, cover: cell.cover, coverShift: cell.coverShift }} today={TODAY} />);
  expect(screen.getByText('18:00–22:00 · 정하은 님 대신')).toBeTruthy();
  expect(screen.queryByText(/원/)).toBeNull();
});
