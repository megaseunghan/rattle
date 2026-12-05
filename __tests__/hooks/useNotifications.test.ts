import { act, renderHook, waitFor } from '@testing-library/react-native';
import { notifyManager } from '@tanstack/react-query';
import { AppState } from 'react-native';
import { useNotificationList, useNotifications } from '../../lib/hooks/useNotifications';
import { clearQueryData } from '../../lib/query/client';
import { NOTIFICATION_POLL_INTERVAL_MS } from '../../lib/query/notificationPolling';
const mockPage = jest.fn(), mockCount = jest.fn(), mockPrefs = jest.fn(), mockRead = jest.fn(), mockAll = jest.fn(), mockDismiss = jest.fn();
let mockRole = 'admin';
let mockUser = { id: 'u' };
let mockPreview = 'self';
jest.mock('expo-router', () => ({ useFocusEffect: (callback: () => void | (() => void)) => {
  const React = require('react'); React.useEffect(callback, [callback]);
} }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ store: { id: 'a' }, user: mockUser, realRole: 'admin', canReadFinancials: true, currentRole: mockRole, canManageStore: mockRole === 'admin', memberRoles: {}, devPreviewMode: mockPreview }) }));
jest.mock('../../lib/services/notifications', () => ({
  dismissNotification: (...args: unknown[]) => mockDismiss(...args),
  getNotificationPage: (...args: unknown[]) => mockPage(...args),
  countUnreadNotifications: (...args: unknown[]) => mockCount(...args),
  getNotificationPreferences: (...args: unknown[]) => mockPrefs(...args),
  preferencesOrDefault: (error: unknown) => { throw error; },
  markNotificationRead: (...args: unknown[]) => mockRead(...args),
  markAllNotificationsRead: (...args: unknown[]) => mockAll(...args),
}));
const prefs = { stock_low: true, attendance: false, member_requests: true, board_notice: true, board_suggest: true, board_change: true, board_comment: true, shift_cover: true };
const notifications = [{ id: 'n1', category: 'stock', is_read: false }, { id: 'n2', category: 'members', is_read: false }];
const page = (items = notifications, hasMore = false, nextOffset = items.length) => ({ items, hasMore, nextOffset });
beforeAll(() => { notifyManager.setNotifyFunction(callback => { act(() => callback()); }); });
afterAll(() => { notifyManager.setNotifyFunction(callback => callback()); });
beforeEach(async () => {
  await act(async () => { await clearQueryData(); });
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active', writable: true });
  mockRole = 'admin'; mockUser = { id: 'u' }; mockPreview = 'self';
  mockPage.mockReset().mockResolvedValue(page()); mockCount.mockReset().mockResolvedValue(2); mockPrefs.mockReset().mockResolvedValue(prefs);
  mockDismiss.mockReset().mockResolvedValue(undefined); mockRead.mockReset().mockResolvedValue(undefined); mockAll.mockReset().mockResolvedValue(undefined);
});
afterEach(async () => { await act(async () => { await clearQueryData(); }); jest.restoreAllMocks(); });

it('배지는 개수만 세고, 두 화면이 한 조회·5분 타이머를 공유한다', async () => {
  const timer = jest.spyOn(globalThis, 'setInterval');
  const first = renderHook(() => useNotifications());
  const second = renderHook(() => useNotifications());
  await waitFor(() => expect(second.result.current.unreadCount).toBe(2));
  expect(mockCount).toHaveBeenCalledTimes(1); expect(mockPage).not.toHaveBeenCalled();
  expect(mockCount).toHaveBeenCalledWith('a', { allowFinancial: true, canManageStore: true, preferences: prefs });
  expect(timer.mock.calls.filter(call => call[1] === NOTIFICATION_POLL_INTERVAL_MS)).toHaveLength(1);
  expect(NOTIFICATION_POLL_INTERVAL_MS).toBe(5 * 60_000);
  expect(first.result.current.unreadCount).toBe(2);
  first.unmount(); second.unmount();
});
it('배지 조회 권한이 거부되면 0으로 숨기고, 수동 새로고침은 캐시를 건너뛴다', async () => {
  const { result } = renderHook(() => useNotifications());
  await waitFor(() => expect(result.current.unreadCount).toBe(2));
  await act(async () => { await result.current.refetch(); });
  expect(mockCount).toHaveBeenCalledTimes(2);
  mockCount.mockRejectedValue(Object.assign(new Error('permission denied'), { code: '42501' }));
  await act(async () => { await result.current.refetch(); });
  await waitFor(() => expect(result.current.unreadCount).toBe(0));
});
it('목록은 첫 쪽을 받고 더 보기로 이어 받는다(겹친 알림은 한 번만)', async () => {
  mockPage.mockResolvedValueOnce(page(notifications, true, 50)).mockResolvedValueOnce(page([notifications[1], { id: 'n3', category: 'stock', is_read: true }], false, 52));
  const { result } = renderHook(() => useNotificationList());
  await waitFor(() => expect(result.current.hasMore).toBe(true));
  expect(mockPage).toHaveBeenLastCalledWith('a', { allowFinancial: true, canManageStore: true, preferences: prefs });
  await act(async () => { await result.current.loadMore(); });
  expect(mockPage).toHaveBeenLastCalledWith('a', expect.any(Object), 50);
  expect(result.current.notifications.map(n => n.id)).toEqual(['n1', 'n2', 'n3']);
  expect(result.current.hasMore).toBe(false);
  // 설정은 한 번 받아 배지·목록·더 보기가 같이 쓴다.
  expect(mockPrefs).toHaveBeenCalledTimes(1);
});
it('더 보기 실패는 기존 목록을 두고 다시 시도 안내를 보인다', async () => {
  mockPage.mockResolvedValueOnce(page(notifications, true, 50)).mockRejectedValueOnce(new Error('offline'));
  const { result } = renderHook(() => useNotificationList());
  await waitFor(() => expect(result.current.hasMore).toBe(true));
  await act(async () => { await result.current.loadMore(); });
  expect(result.current.moreError).toBeTruthy(); expect(result.current.notifications).toHaveLength(2);
});
it('더 보기 응답 전에 첫 쪽을 다시 받았으면 늦은 응답을 붙이지 않는다', async () => {
  let resolveMore!: (value: unknown) => void;
  mockPage.mockResolvedValueOnce(page(notifications, true, 50)).mockImplementationOnce(() => new Promise(resolve => { resolveMore = resolve; }))
    .mockResolvedValueOnce(page([{ id: 'new', category: 'stock', is_read: false }, ...notifications], true, 50));
  const { result } = renderHook(() => useNotificationList());
  await waitFor(() => expect(result.current.hasMore).toBe(true));
  let more!: Promise<void>;
  act(() => { more = result.current.loadMore(); });
  await act(async () => { await result.current.refetch(); });
  await act(async () => { resolveMore(page([{ id: 'late', category: 'stock', is_read: true }], false, 51)); await more; });
  expect(result.current.notifications.map(n => n.id)).toEqual(['new', 'n1', 'n2']);
});
it('읽음은 목록과 배지에 바로 반영하고, 배지는 서버에서 한 번 다시 센다(목록은 다시 받지 않음)', async () => {
  mockCount.mockResolvedValueOnce(2).mockResolvedValue(1);
  const list = renderHook(() => useNotificationList());
  const badge = renderHook(() => useNotifications());
  await waitFor(() => expect(list.result.current.notifications).toHaveLength(2));
  await waitFor(() => expect(badge.result.current.unreadCount).toBe(2));
  await act(async () => { await list.result.current.markRead('n1'); });
  await waitFor(() => expect(badge.result.current.unreadCount).toBe(1));
  expect(list.result.current.notifications.find(n => n.id === 'n1')?.is_read).toBe(true);
  await act(async () => { await list.result.current.markRead('n1'); });
  expect(badge.result.current.unreadCount).toBe(1);
  await act(async () => { await list.result.current.markAllRead(); });
  await waitFor(() => expect(badge.result.current.unreadCount).toBe(0));
  expect(mockPage).toHaveBeenCalledTimes(1); expect(mockCount).toHaveBeenCalledTimes(2);
});
it('읽음 중에 끝난 배지 조회가 이미 반영했어도 두 번 빼지 않는다', async () => {
  const list = renderHook(() => useNotificationList());
  const badge = renderHook(() => useNotifications());
  await waitFor(() => expect(badge.result.current.unreadCount).toBe(2));
  // 서버 쓰기 직후 다른 화면의 배지 조회가 먼저 끝나 1이 캐시에 들어간 상황
  mockRead.mockImplementation(async () => { mockCount.mockResolvedValue(1); await badge.result.current.refetch(); });
  await act(async () => { await list.result.current.markRead('n1'); });
  await waitFor(() => expect(badge.result.current.unreadCount).toBe(1));
});
it('배지 조회가 실패해도 목록에 안 읽은 알림이 보이면 모두 읽음을 띄울 수 있다', async () => {
  mockCount.mockRejectedValue(new Error('network'));
  const { result } = renderHook(() => useNotificationList());
  await waitFor(() => expect(result.current.notifications).toHaveLength(2));
  expect(result.current.unreadCount).toBe(2);
});
it('직원 미리보기·계정 전환에는 이전 알림을 노출하지 않는다', async () => {
  const { result, rerender } = renderHook(() => useNotificationList());
  await waitFor(() => expect(result.current.notifications).toHaveLength(2));
  mockPage.mockImplementation(() => new Promise(() => {})); mockCount.mockImplementation(() => new Promise(() => {}));
  mockRole = 'member'; mockPreview = 'regular'; rerender({});
  expect(result.current.notifications).toEqual([]);
  mockUser = { id: 'other' }; rerender({});
  expect(result.current.notifications).toEqual([]); expect(result.current.unreadCount).toBe(0);
});
it('직원 목록에는 멤버 신청이 없고 서버에도 관리자 아님을 알린다', async () => {
  mockRole = 'member';
  const { result } = renderHook(() => useNotificationList());
  await waitFor(() => expect(result.current.notifications.map(n => n.id)).toEqual(['n1']));
  expect(mockPage).toHaveBeenLastCalledWith('a', expect.objectContaining({ canManageStore: false }));
  await act(async () => { await result.current.refetch(); });
  expect(mockPage).toHaveBeenCalledTimes(2);
});
it('갱신 권한이 거부되면 이전 캐시를 숨긴다', async () => {
  const { result } = renderHook(() => useNotificationList());
  await waitFor(() => expect(result.current.notifications).toHaveLength(2));
  mockPage.mockRejectedValue(new Error('permission denied'));
  await act(async () => { await result.current.refetch(); });
  await waitFor(() => expect(result.current.notifications).toEqual([]));
  expect(result.current.error).toBeTruthy();
});
it('본인 삭제 성공 후 목록에서 빼고, 안 읽은 알림이면 배지도 줄이고 다음 쪽 위치를 당긴다', async () => {
  mockCount.mockResolvedValueOnce(2).mockResolvedValue(1);
  mockPage.mockResolvedValueOnce(page(notifications, true, 50)).mockResolvedValueOnce(page([], false, 49));
  const one = renderHook(() => useNotificationList()), two = renderHook(() => useNotificationList());
  await waitFor(() => expect(two.result.current.notifications).toHaveLength(2));
  await waitFor(() => expect(two.result.current.unreadCount).toBe(2));
  await act(async () => { await one.result.current.dismiss('n1'); });
  expect(mockDismiss).toHaveBeenCalledWith('a', 'u', 'n1');
  await waitFor(() => expect(two.result.current.notifications.map(n => n.id)).toEqual(['n2']));
  expect(two.result.current.unreadCount).toBe(1);
  await act(async () => { await two.result.current.loadMore(); });
  expect(mockPage).toHaveBeenLastCalledWith('a', expect.any(Object), 49);
});
it('삭제 실패는 원본 목록을 보존하고 오류를 표시한다', async () => {
  mockDismiss.mockRejectedValueOnce(new Error('서버 연결 실패'));
  const view = renderHook(() => useNotificationList()); await waitFor(() => expect(view.result.current.notifications).toHaveLength(2));
  await act(async () => { await view.result.current.dismiss('n1'); });
  expect(view.result.current.notifications).toHaveLength(2); expect(view.result.current.error).toBeTruthy();
});
it('삭제 대기 중 계정이 바뀌면 늦은 응답이 새 계정 목록을 바꾸지 않는다', async () => {
  let done!: () => void; mockDismiss.mockImplementation(() => new Promise<void>(resolve => { done = resolve; }));
  const view = renderHook(() => useNotificationList()); await waitFor(() => expect(view.result.current.notifications).toHaveLength(2));
  let request!: Promise<boolean>; act(() => { request = view.result.current.dismiss('n1'); });
  mockUser = { id: 'other' }; view.rerender({}); await waitFor(() => expect(view.result.current.notifications).toHaveLength(2));
  await act(async () => { done(); await request; }); expect(view.result.current.notifications).toHaveLength(2);
});
it('같은 알림의 중복 삭제와 미리보기 삭제·읽음을 차단한다', async () => {
  let done!: () => void; mockDismiss.mockImplementation(() => new Promise<void>(resolve => { done = resolve; }));
  const view = renderHook(() => useNotificationList()); await waitFor(() => expect(view.result.current.notifications).toHaveLength(2));
  let request!: Promise<boolean>; act(() => { request = view.result.current.dismiss('n1'); });
  await act(async () => { await view.result.current.dismiss('n1'); }); expect(mockDismiss).toHaveBeenCalledTimes(1); await act(async () => { done(); await request; });
  mockPreview = 'regular'; view.rerender({}); await waitFor(() => expect(view.result.current.notifications).toHaveLength(2));
  await act(async () => { await view.result.current.dismiss('n2'); await view.result.current.markRead('n2'); await view.result.current.markAllRead(); });
  expect(mockDismiss).toHaveBeenCalledTimes(1); expect(mockRead).not.toHaveBeenCalled(); expect(mockAll).not.toHaveBeenCalled();
});
