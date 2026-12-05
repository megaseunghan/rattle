import { fireEvent, render, screen } from '@testing-library/react-native';
import { WeekRecordSheet, WEEKS_AHEAD, WEEKS_BACK } from '../../../lib/components/home/schedule/WeekRecordSheet';

const mockCrewCalls = jest.fn();
jest.mock('../../../lib/hooks/useManagerCrew', () => ({
  useManagerCrew: (...args: any[]) => { mockCrewCalls(...args); return { people: [], records: new Map(), tracks: true, loading: false, failed: false, retry: jest.fn(), employmentOf: new Map() }; },
}));
jest.mock('../../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
let mockExceptions: any = { exceptions: [], loading: false, error: null, refetch: jest.fn() };
const mockExceptionCalls = jest.fn();
jest.mock('../../../lib/hooks/useShiftCover', () => ({
  useStoreDayExceptions: (...args: any[]) => { mockExceptionCalls(...args); return mockExceptions; },
}));
jest.mock('../../../lib/components/work/WorkSheet', () => {
  const { View, Pressable, Text } = require('react-native');
  return { WorkSheet: ({ visible, title, onBack, children }: any) => visible ? <View>
    <Text>{title}</Text>
    {onBack && <Pressable accessibilityRole="button" accessibilityLabel="뒤로" onPress={onBack} />}
    {children}
  </View> : null };
});
jest.mock('../../../lib/components/work/store/StoreBoardViews', () => {
  const { Pressable } = require('react-native');
  return {
  personDayTitle: (value: any) => `${value.person.name} 하루`,
  PersonDayBody: () => null,
  WeekBoard: ({ onSelect, uncertain }: any) => <Pressable accessibilityRole="button" accessibilityLabel="칸" testID={uncertain ? 'board-uncertain' : 'board'}
    onPress={() => onSelect({ person: { name: '가상직원' } }, { date: '2026-11-25', planned: null, record: null, minutes: null })} />,
  };
});

beforeEach(() => { jest.clearAllMocks(); mockExceptions = { exceptions: [], loading: false, error: null, refetch: jest.fn() }; });

it('그 주 대타·쉰 날 예외는 열려 있을 때만 받고, 못 받아도 표는 그리며 한 줄로 알리고 빠짐을 확인 중으로 둔다', () => {
  const view = render(<WeekRecordSheet visible={false} today="2026-11-26" nowMs={0} onClose={jest.fn()} />);
  expect(mockExceptionCalls).toHaveBeenLastCalledWith('2026-11-23', '2026-11-29', false);
  mockExceptions = { exceptions: null, loading: false, error: new Error('x'), refetch: jest.fn() };
  view.rerender(<WeekRecordSheet visible today="2026-11-26" nowMs={0} onClose={jest.fn()} />);
  expect(mockExceptionCalls).toHaveBeenLastCalledWith('2026-11-23', '2026-11-29', true);
  expect(screen.queryByText('근무 기록을 불러오지 못했어요')).toBeNull();
  expect(screen.getByText('대타·쉰 날 표시를 불러오지 못했어요')).toBeTruthy();
  expect(screen.getByTestId('board-uncertain')).toBeTruthy();
  fireEvent.press(screen.getByText('다시 불러오기'));
  expect(mockExceptions.refetch).toHaveBeenCalled();
});

it('예외를 받으면 표를 평소대로 그린다', () => {
  render(<WeekRecordSheet visible today="2026-11-26" nowMs={0} onClose={jest.fn()} />);
  expect(screen.getByTestId('board')).toBeTruthy();
  expect(screen.queryByText('대타·쉰 날 표시를 불러오지 못했어요')).toBeNull();
});

it('닫혀 있으면 기록을 받지 않고, 열면 이번 주부터 보인다', () => {
  const view = render(<WeekRecordSheet visible={false} today="2026-11-26" nowMs={0} onClose={jest.fn()} />);
  expect(mockCrewCalls).toHaveBeenLastCalledWith(false, '2026-11-23', '2026-11-29', '2026-11-26', 0);
  view.rerender(<WeekRecordSheet visible today="2026-11-26" nowMs={0} onClose={jest.fn()} />);
  expect(mockCrewCalls).toHaveBeenLastCalledWith(true, '2026-11-23', '2026-11-29', '2026-11-26', 0);
  expect(screen.getByText('한 주 기록')).toBeTruthy();
});

it(`지난 ${WEEKS_BACK}주·다음 ${WEEKS_AHEAD}주까지만 옮긴다`, () => {
  render(<WeekRecordSheet visible today="2026-11-26" nowMs={0} onClose={jest.fn()} />);
  for (let i = 0; i < WEEKS_AHEAD + 2; i += 1) fireEvent.press(screen.getByRole('button', { name: '다음 주' }));
  expect(mockCrewCalls).toHaveBeenLastCalledWith(true, '2026-12-21', '2026-12-27', '2026-11-26', 0);
  expect(screen.getByRole('button', { name: '다음 주' }).props.accessibilityState?.disabled).toBe(true);
});

it('칸을 누르면 같은 시트 안에서 하루 기록을 보이고 뒤로 돌아온다', () => {
  render(<WeekRecordSheet visible today="2026-11-26" nowMs={0} onClose={jest.fn()} />);
  fireEvent.press(screen.getByRole('button', { name: '칸' }));
  expect(screen.getByText('가상직원 하루')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: '뒤로' }));
  expect(screen.getByText('한 주 기록')).toBeTruthy();
});
