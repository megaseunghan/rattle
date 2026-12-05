import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState, Linking } from 'react-native';
import { usePushPermission } from '../../lib/push/usePushPermission';
import { usePushPrompt } from '../../lib/push/usePushPrompt';
import { usePushSetup } from '../../lib/push/usePushSetup';

const mockConfigure = jest.fn(), mockSync = jest.fn(), mockGet = jest.fn(), mockRequest = jest.fn();
const mockUnsubscribe = jest.fn();
let mockOnTap: ((data: unknown) => void) | null = null;
const mockShouldShow = jest.fn(), mockDismiss = jest.fn();
const mockPush = jest.fn(), mockNavigate = jest.fn(), mockSwitchStore = jest.fn();
let mockSegments: string[] = ['(tabs)'];
let mockAuth: Record<string, unknown> = {};
jest.mock('../../lib/push/pushNotifications', () => ({
  configurePushHandling: () => mockConfigure(),
  subscribePushTaps: (onTap: (data: unknown) => void) => { mockOnTap = onTap; return mockUnsubscribe; },
  syncPushToken: () => mockSync(),
  getPushPermission: () => mockGet(),
  requestPushPermission: () => mockRequest(),
}));
jest.mock('../../lib/push/pushPrompt', () => ({
  shouldShowPushPrompt: (userId: string) => mockShouldShow(userId),
  dismissPushPrompt: (userId: string) => mockDismiss(userId),
}));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush, navigate: mockNavigate }), useSegments: () => mockSegments }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => mockAuth }));

const STORE_A = { id: 'store-a' }, STORE_B = { id: 'store-b' };
const signedIn = (extra: Record<string, unknown> = {}) => ({
  user: { id: 'user-1' }, store: STORE_A, stores: [STORE_A, STORE_B], storesLoaded: true, loading: false, switchStore: mockSwitchStore, ...extra,
});
const tap = (storeId: string, postId: string | null = 'post-1') => ({ type: 'board', storeId, postId, commentId: null });
/** 앞선 테스트의 호출 기록이 남지 않게 비운 감시자를 돌려준다. */
const spyOpenSettings = () => { const spy = jest.spyOn(Linking, 'openSettings'); spy.mockClear(); return spy; };

beforeEach(() => {
  mockOnTap = null; mockSegments = ['(tabs)']; mockAuth = signedIn();
  for (const mock of [mockConfigure, mockUnsubscribe, mockPush, mockNavigate]) mock.mockReset();
  mockSync.mockReset().mockResolvedValue(true);
  mockGet.mockReset().mockResolvedValue('undetermined');
  mockRequest.mockReset().mockResolvedValue('granted');
  mockShouldShow.mockReset().mockResolvedValue(true);
  mockDismiss.mockReset().mockResolvedValue(undefined);
  mockSwitchStore.mockReset().mockResolvedValue(undefined);
});
afterEach(() => { jest.restoreAllMocks(); });

describe('usePushSetup', () => {
  it('알림 표시를 준비하고, 로그인돼 있으면 권한 창 없이 토큰만 맞춘다', () => {
    const { unmount } = renderHook(() => usePushSetup());
    expect(mockConfigure).toHaveBeenCalledTimes(1);
    expect(mockSync).toHaveBeenCalledTimes(1);
    expect(mockRequest).not.toHaveBeenCalled();
    unmount();
    expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
  });

  it('로그인하지 않았으면 토큰을 등록하지 않고, 로그인하면 등록한다', () => {
    mockAuth = { user: null, store: null, stores: [], storesLoaded: false, loading: false, switchStore: mockSwitchStore };
    const { rerender } = renderHook(() => usePushSetup());
    expect(mockSync).not.toHaveBeenCalled();
    mockAuth = signedIn();
    rerender({});
    expect(mockSync).toHaveBeenCalledTimes(1);
  });

  it('지금 매장의 알림을 누르면 매장을 바꾸지 않고 글로 이동한다', async () => {
    renderHook(() => usePushSetup());
    act(() => mockOnTap?.(tap('store-a')));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith({ pathname: '/board/[id]', params: { id: 'post-1' } }));
    expect(mockSwitchStore).not.toHaveBeenCalled();
  });

  it('다른 매장의 알림을 누르면 그 매장으로 바꾼 뒤에 글로 이동한다', async () => {
    const order: string[] = [];
    mockSwitchStore.mockImplementation(async () => { order.push('switch'); });
    mockPush.mockImplementation(() => { order.push('push'); });
    renderHook(() => usePushSetup());
    act(() => mockOnTap?.(tap('store-b')));
    await waitFor(() => expect(order).toEqual(['switch', 'push']));
    expect(mockSwitchStore).toHaveBeenCalledWith('store-b');
  });

  it('직원 근무 알림(대타·급여 정정 확인)은 내 근무 탭으로, 사장·점장 근무 알림은 알림 화면으로 간다', async () => {
    const schedule = (kind: string, storeId = 'store-a') => ({ type: 'schedule', kind, storeId, coverRequestId: null, payReductionId: null });
    renderHook(() => usePushSetup());
    act(() => mockOnTap?.(schedule('cover_requested')));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/(tabs)', params: { targetTab: 'work', homeScope: 'store' } }));
    act(() => mockOnTap?.(schedule('cover_filled', 'store-b')));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/notifications'));
    expect(mockSwitchStore).toHaveBeenCalledWith('store-b');
  });

  it('내 매장 목록에 없는 매장의 알림은 무시한다', async () => {
    renderHook(() => usePushSetup());
    await act(async () => { mockOnTap?.(tap('store-x')); });
    expect(mockSwitchStore).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('매장을 바꾸지 못하면 이동하지 않고 던지지도 않는다', async () => {
    mockSwitchStore.mockRejectedValue(new Error('선택할 수 없는 매장입니다.'));
    renderHook(() => usePushSetup());
    await act(async () => { mockOnTap?.(tap('store-b')); });
    expect(mockSwitchStore).toHaveBeenCalledTimes(1);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('글이 없는 알림은 매장만 바꾼다', async () => {
    renderHook(() => usePushSetup());
    await act(async () => { mockOnTap?.(tap('store-b', null)); });
    expect(mockSwitchStore).toHaveBeenCalledWith('store-b');
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('매장이 준비되기 전에 눌린 알림은 들고 있다가 준비되면 한 번만 처리한다', async () => {
    mockAuth = signedIn({ store: null, stores: [], storesLoaded: false, loading: true });
    const { rerender } = renderHook(() => usePushSetup());
    await act(async () => { mockOnTap?.(tap('store-a')); });
    expect(mockPush).not.toHaveBeenCalled();
    mockAuth = signedIn();
    rerender({});
    await waitFor(() => expect(mockPush).toHaveBeenCalledTimes(1));
    rerender({});
    expect(mockPush).toHaveBeenCalledTimes(1);
  });

  it('로그인 화면에서 홈으로 바뀌는 중에는 기다렸다가 이동한다', async () => {
    mockSegments = ['(auth)', 'login'];
    const { rerender } = renderHook(() => usePushSetup());
    await act(async () => { mockOnTap?.(tap('store-a')); });
    expect(mockPush).not.toHaveBeenCalled();
    mockSegments = ['(tabs)'];
    rerender({});
    await waitFor(() => expect(mockPush).toHaveBeenCalledTimes(1));
  });
});

describe('usePushPrompt', () => {
  it('보여 줄 조건이면 카드를 보이고, 로그인하지 않았으면 보이지 않는다', async () => {
    const { result, rerender } = renderHook(() => usePushPrompt());
    await waitFor(() => expect(result.current.visible).toBe(true));
    expect(mockShouldShow).toHaveBeenCalledWith('user-1');
    mockAuth = { user: null };
    rerender({});
    expect(result.current.visible).toBe(false);
  });

  it("'알림 받기'는 OS 창을 띄우고 허용되면 토큰을 등록한 뒤 카드를 닫는다", async () => {
    const { result } = renderHook(() => usePushPrompt());
    await waitFor(() => expect(result.current.visible).toBe(true));
    let permission: string | undefined;
    await act(async () => { permission = await result.current.accept(); });
    expect(permission).toBe('granted');
    expect(mockRequest).toHaveBeenCalledTimes(1);
    expect(mockSync).toHaveBeenCalledTimes(1);
    expect(mockDismiss).not.toHaveBeenCalled();
    expect(result.current.visible).toBe(false);
  });

  it('허용하지 않으면 토큰을 등록하지 않고, 카드는 닫힌 채 다시 뜨지 않는다', async () => {
    mockRequest.mockResolvedValue('undetermined');
    const { result } = renderHook(() => usePushPrompt());
    await waitFor(() => expect(result.current.visible).toBe(true));
    await act(async () => { await result.current.accept(); });
    expect(mockSync).not.toHaveBeenCalled();
    expect(mockDismiss).toHaveBeenCalledWith('user-1');
    expect(result.current.visible).toBe(false);
  });

  it("'나중에'는 OS 창 없이 카드를 닫고 이 계정에 기억한다", async () => {
    const { result } = renderHook(() => usePushPrompt());
    await waitFor(() => expect(result.current.visible).toBe(true));
    await act(async () => { await result.current.later(); });
    expect(mockDismiss).toHaveBeenCalledWith('user-1');
    expect(mockRequest).not.toHaveBeenCalled();
    expect(result.current.visible).toBe(false);
  });
});

describe('usePushPermission', () => {
  it('처음에는 모르는 상태였다가 읽은 값을 보여 준다', async () => {
    mockGet.mockResolvedValue('denied');
    const { result } = renderHook(() => usePushPermission());
    expect(result.current.permission).toBeNull();
    await waitFor(() => expect(result.current.permission).toBe('denied'));
    expect(mockRequest).not.toHaveBeenCalled();
  });

  it('정해지지 않았으면 OS 창을 띄우고, 허용되면 토큰을 등록한다', async () => {
    const { result } = renderHook(() => usePushPermission());
    await waitFor(() => expect(result.current.permission).toBe('undetermined'));
    await act(async () => { await result.current.enable(); });
    expect(mockRequest).toHaveBeenCalledTimes(1);
    expect(result.current.permission).toBe('granted');
    expect(mockSync).toHaveBeenCalledTimes(1);
  });

  it('거절 상태면 OS 설정 앱을 열고, 돌아와서 허용이면 토큰을 등록한다', async () => {
    mockGet.mockResolvedValue('denied');
    const openSettings = spyOpenSettings().mockResolvedValue(undefined);
    let onAppState: ((state: string) => void) | undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_type: string, handler: (state: string) => void) => {
      onAppState = handler;
      return { remove: jest.fn() };
    }) as unknown as typeof AppState.addEventListener);
    const { result } = renderHook(() => usePushPermission());
    await waitFor(() => expect(result.current.permission).toBe('denied'));
    await act(async () => { await result.current.enable(); });
    expect(openSettings).toHaveBeenCalledTimes(1);
    expect(mockRequest).not.toHaveBeenCalled();
    expect(mockSync).not.toHaveBeenCalled();
    mockGet.mockResolvedValue('granted');
    await act(async () => { onAppState?.('background'); onAppState?.('active'); });
    await waitFor(() => expect(result.current.permission).toBe('granted'));
    expect(mockSync).toHaveBeenCalledTimes(1);
  });

  it('설정 앱을 열지 못해도 던지지 않는다', async () => {
    mockGet.mockResolvedValue('denied');
    spyOpenSettings().mockRejectedValue(new Error('cannot open'));
    const { result } = renderHook(() => usePushPermission());
    await waitFor(() => expect(result.current.permission).toBe('denied'));
    await act(async () => { await expect(result.current.enable()).resolves.toBeUndefined(); });
  });

  it('푸시를 쓸 수 없는 설치본에서는 아무 창도 띄우지 않는다', async () => {
    mockGet.mockResolvedValue('unavailable');
    const openSettings = spyOpenSettings().mockResolvedValue(undefined);
    const { result } = renderHook(() => usePushPermission());
    await waitFor(() => expect(result.current.permission).toBe('unavailable'));
    await act(async () => { await result.current.enable(); });
    expect(mockRequest).not.toHaveBeenCalled();
    expect(openSettings).not.toHaveBeenCalled();
    expect(mockSync).not.toHaveBeenCalled();
  });
});
