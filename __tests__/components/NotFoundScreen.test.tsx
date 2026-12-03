import { fireEvent, render, screen } from '@testing-library/react-native';
import NotFoundScreen from '../../app/+not-found';

const mockReplace = jest.fn(), mockBack = jest.fn();
let mockCanBack = false;
let mockAuth = { user: null as object | null, store: null as object | null, loading: false };
jest.mock('expo-router', () => ({ router: { replace: (...args: unknown[]) => mockReplace(...args), back: () => mockBack(), canGoBack: () => mockCanBack } }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => mockAuth }));
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));

beforeEach(() => { mockReplace.mockClear(); mockBack.mockClear(); mockCanBack = false; mockAuth = { user: null, store: null, loading: false }; });
it.each([
  [null, null, '/(auth)/login'],
  [{ id: 'user' }, null, '/(auth)/select-store'],
  [{ id: 'user' }, { id: 'store' }, '/(tabs)'],
])('인증과 매장 상태에 맞는 복구 경로를 제공한다', (user, store, route) => {
  mockAuth = { user, store, loading: false };
  render(<NotFoundScreen />);
  expect(screen.getByText('화면을 찾을 수 없어요')).toBeTruthy();
  fireEvent.press(screen.getByText('홈으로 가기'));
  expect(mockReplace).toHaveBeenCalledWith(route);
});
it('세션을 확인하기 전에는 복구 경로를 결정하지 않는다', () => {
  mockAuth.loading = true;
  render(<NotFoundScreen />);
  fireEvent.press(screen.getByText('홈으로 가기'));
  expect(mockReplace).not.toHaveBeenCalled();
});
it('뒤로 갈 곳이 있을 때만 뒤로 버튼을 보인다', () => {
  render(<NotFoundScreen />);
  expect(screen.queryByLabelText('뒤로가기')).toBeNull();
  mockCanBack = true;
  render(<NotFoundScreen />);
  fireEvent.press(screen.getByLabelText('뒤로가기'));
  expect(mockBack).toHaveBeenCalledTimes(1);
});
