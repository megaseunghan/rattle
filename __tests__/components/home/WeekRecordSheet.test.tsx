import { fireEvent, render, screen } from '@testing-library/react-native';
import { WeekRecordSheet, WEEKS_AHEAD, WEEKS_BACK } from '../../../lib/components/home/schedule/WeekRecordSheet';

const mockCrewCalls = jest.fn();
jest.mock('../../../lib/hooks/useManagerCrew', () => ({
  useManagerCrew: (...args: any[]) => { mockCrewCalls(...args); return { people: [], records: new Map(), tracks: true, loading: false, failed: false, retry: jest.fn(), employmentOf: new Map() }; },
}));
jest.mock('../../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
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
  WeekBoard: ({ onSelect }: any) => <Pressable accessibilityRole="button" accessibilityLabel="칸"
    onPress={() => onSelect({ person: { name: '가상직원' } }, { date: '2026-11-25', planned: null, record: null, minutes: null })} />,
  };
});

beforeEach(() => jest.clearAllMocks());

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
