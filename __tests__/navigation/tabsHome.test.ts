import { goToTabsHome, resetToStoreList } from '../../lib/navigation/tabsHome';

function nav(canGoBack: boolean, canDismiss = canGoBack) {
  return { canGoBack: () => canGoBack, canDismiss: () => canDismiss, dismissTo: jest.fn(), dismissAll: jest.fn(), replace: jest.fn() };
}

it('아래에 화면이 있으면 탭 셸로 돌아가 홈을 연다(셸이 쌓이지 않음)', () => {
  const n = nav(true);
  goToTabsHome(n);
  expect(n.dismissTo).toHaveBeenCalledWith({ pathname: '/(tabs)', params: { targetTab: 'home', homeScope: 'store' } });
  expect(n.replace).not.toHaveBeenCalled();
});

it('돌아갈 화면이 없으면 탭을 바꿔 넣는다', () => {
  const n = nav(false);
  goToTabsHome(n);
  expect(n.replace).toHaveBeenCalledWith('/(tabs)');
  expect(n.dismissTo).not.toHaveBeenCalled();
});

it('매장 목록으로 강제로 보낼 때는 스택을 비운 뒤 forced로 바꿔 넣는다', () => {
  const n = nav(true);
  resetToStoreList(n);
  expect(n.dismissAll).toHaveBeenCalledTimes(1);
  expect(n.dismissAll.mock.invocationCallOrder[0]).toBeLessThan(n.replace.mock.invocationCallOrder[0]);
  expect(n.replace).toHaveBeenCalledWith({ pathname: '/(auth)/select-store', params: { forced: '1' } });
});

it('비울 스택이 없으면 바꿔 넣기만 한다', () => {
  const n = nav(false);
  resetToStoreList(n);
  expect(n.dismissAll).not.toHaveBeenCalled();
  expect(n.replace).toHaveBeenCalledTimes(1);
});
