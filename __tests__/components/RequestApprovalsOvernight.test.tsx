import { render, screen } from '@testing-library/react-native';
import RequestApprovalsScreen from '../../app/mypage/requests';

jest.mock('expo-router', () => ({ router: { back: jest.fn(), push: jest.fn() }, useFocusEffect: (effect: () => void) => { require('react').useEffect(effect, [effect]); } }));
jest.mock('../../lib/hooks/useRequestApprovals', () => ({
  useRequestApprovals: () => ({
    scheduleRequests: [{ id: 'r', employee_name: '이도윤', days: [
      { day_of_week: 5, is_working: true, start_time: '22:00:00', end_time: '02:00:00' },
      { day_of_week: 6, is_working: true, start_time: '10:00:00', end_time: '19:00:00' },
      { day_of_week: 0, is_working: false, start_time: null, end_time: null },
    ] }],
    loading: false, refreshing: false, ready: true, error: null, actionError: null, reviewingId: null, totalPending: 1,
    refetch: jest.fn().mockResolvedValue(undefined), reviewSchedule: jest.fn(),
  }),
}));

it('스케줄 변경 요청 목록에서 자정을 넘는 근무에 익일을 붙인다', () => {
  render(<RequestApprovalsScreen />);
  expect(screen.getByText('금요일 · 22:00 – 익일 02:00')).toBeTruthy();
  expect(screen.getByText('토요일 · 10:00 – 19:00')).toBeTruthy();
  expect(screen.getByText('일요일 · 휴무')).toBeTruthy();
});
