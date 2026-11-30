import { useContext } from 'react';
import { Text } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { SectionShell } from '../../lib/components/section/SectionShell';
import { TabPagerContext } from '../../lib/contexts/TabPagerContext';

const mockBack = jest.fn(), mockReplace = jest.fn(), mockPush = jest.fn();
let mockCanGoBack = true, mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  router: { back: () => mockBack(), replace: (...a: any[]) => mockReplace(...a), push: (...a: any[]) => mockPush(...a), canGoBack: () => mockCanGoBack, dismissTo: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../../lib/components/GlassBackdrop', () => ({ GlassBackdrop: () => null }));
jest.mock('../../lib/hooks/useNotifications', () => ({ useNotifications: () => ({ unreadCount: 0 }) }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ store: { id: 's', name: '래틀' } }) }));

function Month() {
  const scope = useContext(TabPagerContext);
  return <Text onPress={() => scope?.setSelectedMonth('2026-08')}>{`달 ${scope?.selectedMonth}`}</Text>;
}

beforeEach(() => { jest.clearAllMocks(); mockCanGoBack = true; mockParams = {}; });

it('경로식 상단 바와 뒤로를 두고 하단 탭은 없다', () => {
  render(<SectionShell title="매출"><Month /></SectionShell>);
  expect(screen.getByLabelText('래틀, 매출')).toBeTruthy();
  expect(screen.queryByRole('tab')).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: '뒤로가기' }));
  expect(mockBack).toHaveBeenCalledTimes(1);
});

it('돌아갈 화면이 없으면 하단 탭으로 보낸다', () => {
  mockCanGoBack = false;
  render(<SectionShell title="재고"><Month /></SectionShell>);
  fireEvent.press(screen.getByRole('button', { name: '뒤로가기' }));
  expect(mockReplace).toHaveBeenCalledWith('/(tabs)');
});

it('요청한 달로 열고 그 화면 안에서만 달을 바꾼다', () => {
  mockParams = { month: '2026-09' };
  render(<SectionShell title="인건비"><Month /></SectionShell>);
  expect(screen.getByText('달 2026-09')).toBeTruthy();
  fireEvent.press(screen.getByText('달 2026-09'));
  expect(screen.getByText('달 2026-08')).toBeTruthy();
});

it('잘못된 달 값은 무시하고 이번 달로 연다', () => {
  mockParams = { month: '2026-13' };
  render(<SectionShell title="매입"><Month /></SectionShell>);
  expect(screen.queryByText('달 2026-13')).toBeNull();
});
