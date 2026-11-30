import { fireEvent, render, screen } from '@testing-library/react-native';
import { StoreAppBar } from '../../lib/components/StoreAppBar';
import { Colors } from '../../constants/colors';

jest.mock('expo-blur', () => ({ BlurView: (props: any) => require('react').createElement(require('react-native').View, { ...props, testID: 'toolbar-blur' }) }));

it('홈은 로고·매장명을 하나로 읽고 ≡ 메뉴 버튼이 없다(2026-11-30)', () => {
  const onNotifications = jest.fn();
  render(<StoreAppBar name="매장 이름" unreadCount={3} onNotifications={onNotifications} />);
  expect(screen.getByLabelText('Rattle, 매장 이름')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '더보기' })).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: '알림, 읽지 않은 알림 3개' }));
  expect(onNotifications).toHaveBeenCalledTimes(1);
});

it('화면 이름이 있으면 경로식 매장 이름 › 화면 이름으로 읽는다', () => {
  render(<StoreAppBar name="래틀" title="매출" unreadCount={0} onNotifications={jest.fn()} />);
  expect(screen.getByLabelText('래틀, 매출')).toBeTruthy();
  expect(screen.getByText('래틀')).toBeTruthy();
  expect(screen.getByText('매출')).toBeTruthy();
  expect(screen.queryByLabelText(/^Rattle, /)).toBeNull();
});

it('바로가기 화면은 왼쪽 뒤로, 더보기는 매장 이름을 눌러 매장을 바꾼다', () => {
  const onBack = jest.fn(), onStorePress = jest.fn();
  const view = render(<StoreAppBar name="래틀" title="재고" unreadCount={0} onBack={onBack} onNotifications={jest.fn()} />);
  fireEvent.press(screen.getByRole('button', { name: '뒤로가기' }));
  expect(onBack).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: '뒤로가기' })).toHaveStyle({ width: 44, height: 44 });
  view.rerender(<StoreAppBar name="래틀" unreadCount={0} onStorePress={onStorePress} onNotifications={jest.fn()} />);
  fireEvent.press(screen.getByRole('button', { name: '래틀, 매장 바꾸기' }));
  expect(onStorePress).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: '뒤로가기' })).toBeNull();
});

it('긴 매장명은 표시만 말줄임하고 전체 접근성 이름과 알림 갱신을 유지한다', () => {
  const name = '매장 이름이 긴 경우의 표시 예시';
  const view = render(<StoreAppBar name={name} unreadCount={1} onNotifications={jest.fn()} />);
  expect(screen.getByText(name).props.numberOfLines).toBe(1);
  expect(screen.getByLabelText(`Rattle, ${name}`)).toBeTruthy();
  view.rerender(<StoreAppBar name={name} unreadCount={0} onNotifications={jest.fn()} />);
  expect(screen.queryByLabelText('알림, 읽지 않은 알림 1개')).toBeNull();
  expect(screen.getByRole('button', { name: '알림' })).toBeTruthy();
});

it('키보드 포커스 테두리만 바꾸고 포커스만으로 실행하지 않는다', () => {
  const onBack = jest.fn();
  render(<StoreAppBar name="매장" title="매입" unreadCount={0} onBack={onBack} onNotifications={jest.fn()} />);
  fireEvent(screen.getByRole('button', { name: '뒤로가기' }), 'focus');
  expect(screen.getByRole('button', { name: '뒤로가기' })).toHaveStyle({ borderColor: Colors.action });
  expect(onBack).not.toHaveBeenCalled();
  fireEvent(screen.getByRole('button', { name: '뒤로가기' }), 'blur');
  expect(screen.getByRole('button', { name: '뒤로가기' })).toHaveStyle({ borderColor: 'transparent' });
});

it('글래스 블러 없이 바탕과 같은 회색의 평평한 56pt 줄이다(2026-11-28 S04 확정 시안)', () => {
  const view = render(<StoreAppBar name="매장" unreadCount={0} onNotifications={jest.fn()} />);
  expect(screen.queryByTestId('toolbar-blur')).toBeNull();
  expect(view.toJSON()).toHaveStyle({ height: 56, backgroundColor: Colors.homeCanvas });
  expect(screen.queryByText('|')).toBeNull();
});
