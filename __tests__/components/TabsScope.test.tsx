jest.mock('../../lib/services/qaLogin', () => ({ isQaLoginEnabled: () => false }));
jest.mock('../../lib/hooks/useNotifications', () => ({ useNotifications: () => ({ unreadCount: 0 }) }));
import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import TabsLayout from '../../app/(tabs)/_layout';

jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }),
}));
jest.mock('../../lib/components/GlassCard', () => ({ GlassCard: ({ children }: any) => children }));
jest.mock('../../lib/components/GlassBackdrop', () => ({ GlassBackdrop: () => null }));
function renderTabs() {
  const view = render(<TabsLayout />);
  mockPager.setPageWithoutAnimation.mockClear();
  mockPager.setPage.mockClear();
  return view;
}

const mockSwitchStore = jest.fn();
const mockPush = jest.fn();
const mockSetParams = jest.fn();
const mockRouter = { push: mockPush, setParams: mockSetParams };
let mockPagerContext: unknown;
const mockRefetch = jest.fn();
const mockPager = { setPage: jest.fn(), setPageWithoutAnimation: jest.fn(), setScrollEnabled: jest.fn() };
let mockRouteParams: Record<string, string | undefined> = {};
const mockStores = [{ id: 'a', name: '가매장' }, { id: 'b', name: '나매장' }];
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'owner' }, store: mockStores[0], stores: mockStores, switchStore: mockSwitchStore, currentRole: 'admin', canManageStore: true, realRole: 'admin', storeRole: 'owner', canViewOwnerDashboard: true, canReadFinancials: true, devPreviewMode: 'self' }) }));
jest.mock('../../lib/hooks/useEmployees', () => ({ useEmployees: () => ({ employees: [], refetch: mockRefetch }) }));
jest.mock('expo-router', () => ({ useLocalSearchParams: () => mockRouteParams, useRouter: () => mockRouter }));
jest.mock('react-native-pager-view', () => {
  const React = require('react');
  const { View } = require('react-native');
  return React.forwardRef((props: any, ref: any) => {
    React.useImperativeHandle(ref, () => mockPager);
    return <View testID="pager" {...props} />;
  });
});
const mockOpenSection = jest.fn();
jest.mock('../../lib/navigation/sections', () => ({ ...jest.requireActual('../../lib/navigation/sections'), openSection: (...args: unknown[]) => mockOpenSection(...args) }));
jest.mock('../../lib/hooks/useScopedWriteGuard', () => ({ useScopedWriteGuard: () => () => true }));
jest.mock('../../lib/components/more/MoreTab', () => ({ MoreTab: ({ active }: any) => {
  const { Text } = require('react-native'); return <Text>{active ? '더보기 탭 보임' : '더보기 탭 숨김'}</Text>;
} }));
jest.mock('../../lib/components/work/MyWorkPanel', () => ({ MyWorkPanel: () => {
  const { Text } = require('react-native'); return <Text>내 근무 화면</Text>;
} }));
jest.mock('../../app/(tabs)/index', () => ({ HomeScreen: () => {
  mockPagerContext = require('../../lib/contexts/TabPagerContext').useTabPager();
  return null;
} }));
jest.mock('../../app/admin/index', () => ({ AdminDashboardScreen: () => {
  const React = require('react'); const { Text } = require('react-native');
  const { useTabPager } = require('../../lib/contexts/TabPagerContext');
  return React.createElement(Text, null, `전체 ${useTabPager().selectedMonth}`);
} }));

beforeEach(() => { jest.clearAllMocks(); mockRouteParams = { targetTab: 'home', homeScope: 'all' }; mockSetParams.mockImplementation(params => { mockRouteParams = { ...mockRouteParams, ...params }; }); mockSwitchStore.mockResolvedValue(undefined); });

it('하단 탭은 홈 | 내 근무 | 더보기 세 개다(2026-11-30)', () => {
  mockRouteParams = {};
  const view = renderTabs();
  expect(view.getAllByRole('tab').map(tab => tab.props.accessibilityLabel)).toEqual(['홈', '내 근무', '더보기']);
  for (const old of ['재고', '매입', '인건비', '매출']) expect(view.queryByRole('tab', { name: old })).toBeNull();
});
it('전체매장에서 다른 탭을 고른 뒤 취소하면 이전 매장으로 넘어가지 않는다', () => {
  const view = renderTabs();
  fireEvent.press(view.getByRole('tab', { name: '내 근무' }));
  expect(view.getByText('이 업무를 진행할 매장을 먼저 선택해 주세요.')).toBeTruthy();
  expect(mockPager.setPage).not.toHaveBeenCalled();
  fireEvent.press(view.getByLabelText('매장 선택 닫기'));
  expect(mockSwitchStore).not.toHaveBeenCalled();
  expect(view.getByTestId('pager').props.scrollEnabled).toBe(false);
});
it('매장 선택이 성공한 뒤에만 요청한 탭으로 이동한다', async () => {
  let resolve!: () => void;
  mockSwitchStore.mockImplementation(() => new Promise<void>(done => { resolve = done; }));
  const view = renderTabs();
  fireEvent.press(view.getByRole('tab', { name: '더보기' }));
  fireEvent.press(view.getByText('나매장'));
  expect(mockSwitchStore).toHaveBeenCalledWith('b');
  expect(mockPager.setPageWithoutAnimation).not.toHaveBeenCalled();
  await act(async () => resolve());
  expect(mockPager.setPageWithoutAnimation).toHaveBeenCalledWith(2);
  expect(view.getByTestId('pager').props.scrollEnabled).toBe(true);
});
it('전환 실패는 선택창에 남기고 탭을 옮기지 않는다', async () => {
  mockSwitchStore.mockRejectedValue(new Error('unavailable'));
  const view = renderTabs();
  fireEvent.press(view.getByRole('tab', { name: '내 근무' }));
  fireEvent.press(view.getByText('나매장'));
  await waitFor(() => expect(view.getByText('매장을 바꾸지 못했어요. 다시 선택해 주세요.')).toBeTruthy());
  expect(mockPager.setPageWithoutAnimation).not.toHaveBeenCalled();
  expect(view.getByTestId('pager').props.scrollEnabled).toBe(false);
});
it('전체매장에서 페이지 이벤트가 도착해도 매장 선택을 우회하지 않는다', () => {
  const view = renderTabs();
  fireEvent(view.getByTestId('pager'), 'pageSelected', { nativeEvent: { position: 2 } });
  expect(mockPager.setPageWithoutAnimation).toHaveBeenCalledWith(0);
  expect(view.getByText('이 업무를 진행할 매장을 먼저 선택해 주세요.')).toBeTruthy();
  expect(mockSwitchStore).not.toHaveBeenCalled();
});

it('급여조건 완료의 복귀 요청에서 전체 범위와 과거 월을 복원한다', () => {
  mockRouteParams = { targetTab: 'home', homeScope: 'all', month: '2025-12' };
  const view = renderTabs();
  expect(view.getByText('전체 2025-12')).toBeTruthy();
  expect(view.getByTestId('pager').props.scrollEnabled).toBe(false);
  expect(mockSetParams).toHaveBeenCalledWith({ targetTab: undefined, homeScope: undefined, month: undefined });
});

it('예전 탭 이름으로 돌아오면 그 바로가기 화면을 그 달로 연다', () => {
  mockRouteParams = { targetTab: 'payroll', homeScope: 'store', month: '2026-09' };
  renderTabs();
  expect(mockOpenSection).toHaveBeenCalledWith('payroll', '2026-09');
});
it('전체매장에서 바로가기 화면을 요청하면 매장을 고른 뒤에 연다', async () => {
  const view = renderTabs();
  act(() => { void (mockPagerContext as any).selectStoreScope('b', 'payroll'); });
  await waitFor(() => expect(mockOpenSection).toHaveBeenCalledWith('payroll'));
  expect(mockSwitchStore).toHaveBeenCalledWith('b');
  expect(view.getByTestId('pager').props.scrollEnabled).toBe(true);
});

it('탭을 누르는 즉시 선택하고 이전 탭 콜백이 새 선택을 되돌리지 않는다', () => {
  mockRouteParams = { targetTab: 'home', homeScope: 'store', month: '2026-09' };
  const view = renderTabs();
  fireEvent.press(view.getByRole('tab', { name: '내 근무' }));
  expect(view.getByRole('tab', { name: '내 근무' }).props.accessibilityState.selected).toBe(true);
  fireEvent.press(view.getByRole('tab', { name: '더보기' }));
  fireEvent(view.getByTestId('pager'), 'pageSelected', { nativeEvent: { position: 1 } });
  expect(view.getByRole('tab', { name: '더보기' }).props.accessibilityState.selected).toBe(true);
  fireEvent(view.getByTestId('pager'), 'pageSelected', { nativeEvent: { position: 2 } });
  fireEvent(view.getByTestId('pager'), 'pageSelected', { nativeEvent: { position: 1 } });
  expect(view.getByRole('tab', { name: '내 근무' }).props.accessibilityState.selected).toBe(true);
  expect(mockPager.setPage).not.toHaveBeenCalled();
});

it('하단 탭 위에 떠 있는 빠른 등록 버튼(FAB)을 두지 않는다', () => {
  const view = renderTabs();
  expect(view.queryByLabelText('빠른 등록 열기')).toBeNull();
  expect(view.queryByText('버튼 위치 초기화')).toBeNull();
});

it('첫 홈은 선택된 매장 업무 흐름이며 전체 매장 범위로 시작하지 않는다', () => {
  mockRouteParams = {};
  const view = renderTabs();
  expect(view.getByTestId('pager').props.scrollEnabled).toBe(true);
  fireEvent.press(view.getByRole('tab', { name: '내 근무' }));
  expect(view.queryByText('이 업무를 진행할 매장을 먼저 선택해 주세요.')).toBeNull();
  expect(view.getByText('내 근무 화면')).toBeTruthy();
});

it('상단 바는 하나이며 ≡ 서랍 없이 탭마다 홈 · 경로식 · 매장 바꾸기로 바뀐다', async () => {
  mockRouteParams = {};
  const view = renderTabs();
  expect(view.getByLabelText('Rattle, 가매장')).toBeTruthy();
  expect(view.queryByRole('button', { name: '더보기' })).toBeNull();
  expect(view.queryByTestId('drawer-swipe-edge')).toBeNull();
  fireEvent.press(view.getByRole('tab', { name: '내 근무' }));
  expect(view.getByLabelText('가매장, 내 근무')).toBeTruthy();
  fireEvent.press(view.getByRole('tab', { name: '더보기' }));
  expect(view.getByText('더보기 탭 보임')).toBeTruthy();
  fireEvent.press(view.getByLabelText('알림'));
  expect(mockPush).toHaveBeenCalledWith('/notifications');
  fireEvent.press(view.getByRole('button', { name: '가매장, 매장 바꾸기' }));
  expect(view.getByText('매장 추가·참여하기')).toBeTruthy();
  fireEvent.press(view.getByText('나매장'));
  await waitFor(() => expect(mockSwitchStore).toHaveBeenCalledWith('b'));
});

it('더보기 매장 시트의 전체 매장으로 대시보드를 열고 다시 매장을 고를 수 있다', async () => {
  mockRouteParams = {};
  const view = renderTabs();
  fireEvent.press(view.getByRole('tab', { name: '더보기' }));
  fireEvent.press(view.getByRole('button', { name: '가매장, 매장 바꾸기' }));
  fireEvent.press(view.getByText('전체 매장'));
  expect(view.getByTestId('pager').props.scrollEnabled).toBe(false);
  expect(view.getByText(/^전체 20/)).toBeTruthy();
  expect(view.getByLabelText('Rattle, 전체 매장')).toBeTruthy();
});

it('매장 시트를 열어도 업무 범위가 같으면 컨텍스트 참조를 유지한다', () => {
  mockRouteParams = {};
  const view = renderTabs();
  fireEvent.press(view.getByRole('tab', { name: '더보기' }));
  const previous = mockPagerContext;
  fireEvent.press(view.getByRole('button', { name: '가매장, 매장 바꾸기' }));
  expect(mockPagerContext).toBe(previous);
  fireEvent.press(view.getByLabelText('매장 선택 닫기'));
  fireEvent.press(view.getByRole('tab', { name: '홈' }));
  expect(mockPagerContext).not.toBe(previous);
});

it('그래프/알림 내부 제스처가 끝날 때까지 Pager 가로 전환을 잠그고 마지막 종료에서 복구한다', () => {
  mockRouteParams = {};
  const view = renderTabs();
  const context = mockPagerContext as { setPagerGestureActive?: (owner: string, active: boolean) => void; setAlertGestureActive?: (owner: string, active: boolean) => void };
  act(() => context.setPagerGestureActive?.('chart', true));
  expect(mockPager.setScrollEnabled).toHaveBeenLastCalledWith(false);
  expect(view.getByTestId('pager').props.scrollEnabled).toBe(false);
  act(() => context.setAlertGestureActive?.('alert', true));
  act(() => context.setPagerGestureActive?.('chart', false));
  expect(view.getByTestId('pager').props.scrollEnabled).toBe(false);
  act(() => context.setAlertGestureActive?.('alert', false));
  expect(view.getByTestId('pager').props.scrollEnabled).toBe(true);
});

it('다른 알림 정리로 진행 중 스와이프 잠금을 해제하지 않고 마지막 터치 종료에만 복원한다', () => {
  mockRouteParams = {};
  const view = renderTabs();
  const lock = (mockPagerContext as any).setAlertGestureActive;
  act(() => lock('row-a', true));
  expect(mockPager.setScrollEnabled).toHaveBeenLastCalledWith(false);
  act(() => lock('unmounted-row-b', false));
  expect(view.getByTestId('pager').props.scrollEnabled).toBe(false);
  act(() => lock('row-b', true));
  act(() => lock('row-a', false));
  expect(view.getByTestId('pager').props.scrollEnabled).toBe(false);
  act(() => lock('row-b', false));
  expect(mockPager.setScrollEnabled).toHaveBeenLastCalledWith(true);
  expect(view.getByTestId('pager').props.scrollEnabled).toBe(true);
});
it('실제 화면 전체 터치가 끝나면 동시배치에서 남은 모든 토큰을 해제한다', () => {
  mockRouteParams = {};
  const view = renderTabs(); const lock = (mockPagerContext as any).setAlertGestureActive;
  act(() => { lock('a', true); lock('b', true); });
  expect(view.getByTestId('pager').props.scrollEnabled).toBe(false);
  act(() => lock('b', false, true));
  expect(view.getByTestId('pager').props.scrollEnabled).toBe(true);
  expect(mockPager.setScrollEnabled).toHaveBeenLastCalledWith(true);
});
it('알림 밖에서 마지막 터치가 끝나거나 취소돼도 스와이프 잠금이 남지 않는다', () => {
  mockRouteParams = {};
  const view = renderTabs(); const lock = (mockPagerContext as any).setAlertGestureActive;
  const shell = view.getByTestId('tab-shell');
  for (const event of ['onTouchEnd', 'onTouchCancel']) {
    act(() => lock('alert-with-outside-touch', true));
    act(() => shell.props[event]({ nativeEvent: { touches: [{ identifier: 'outside' }] } }));
    expect(view.getByTestId('pager').props.scrollEnabled).toBe(false);
    act(() => shell.props[event]({ nativeEvent: { touches: [] } }));
    expect(view.getByTestId('pager').props.scrollEnabled).toBe(true);
  }
});
