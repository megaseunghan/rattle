/** 탭 밖 화면(매장 목록·POS 연결 등)에서 하단 탭 홈으로 갈 때 쓰는 이동 규칙. */

const TABS_HOME = { pathname: '/(tabs)', params: { targetTab: 'home', homeScope: 'store' } } as const;

export interface TabsNavigator {
  canGoBack?: () => boolean;
  dismissTo: (href: never) => void;
  replace: (href: never) => void;
}

/**
 * 아래에 탭 셸이 있으면 그 셸로 돌아가 홈을 연다(셸이 두 겹 쌓이지 않게). 돌아갈 화면이 없으면 탭을 바꿔 넣는다.
 * dismissTo는 스택에 탭 셸이 없으면 지금 화면을 탭 셸로 바꾸므로 그 경우에도 안전하다.
 */
export function goToTabsHome(nav: TabsNavigator): void {
  if (nav.canGoBack?.()) nav.dismissTo(TABS_HOME as never);
  else nav.replace('/(tabs)' as never);
}

export interface StoreListResetNavigator {
  canDismiss?: () => boolean;
  dismissAll: () => void;
  replace: (href: never) => void;
}

/**
 * 매장을 지운 뒤처럼 매장 목록으로 강제로 보낼 때: 스택을 비운 뒤 바꿔 넣어 뒤로 버튼·가장자리 밀기·Android 뒤로 키로
 * 지운 매장의 탭 화면에 돌아가지 못하게 한다(forced=1이면 매장 목록이 뒤로 버튼을 숨긴다).
 */
export function resetToStoreList(nav: StoreListResetNavigator): void {
  if (nav.canDismiss?.()) nav.dismissAll();
  nav.replace({ pathname: '/(auth)/select-store', params: { forced: '1' } } as never);
}
