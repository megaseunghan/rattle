/**
 * 푸시 네이티브 접근(lib/push/pushNotifications.ts) 계약 검사.
 * 실제 네이티브 모듈·Expo 푸시 서버·Supabase는 쓰지 않는다. 실기기 수신은 이 테스트가 보증하지 않는다.
 */
let mockOS = 'ios';
let mockNativePresent = true;
let mockRequireMode: 'ok' | 'throws' | 'undefined' = 'ok';
let mockRequireCount = 0;
let mockIsDevice = true;
let mockExpoConfig: unknown = null;
let mockEasConfig: unknown = null;
let mockStoreFails = false;
const mockStored = new Map<string, string>();
const mockRegister = jest.fn();
const mockUnregister = jest.fn();
const mockRemoveListener = jest.fn();
const mockNotifications = {
  IosAuthorizationStatus: { NOT_DETERMINED: 0, DENIED: 1, AUTHORIZED: 2, PROVISIONAL: 3, EPHEMERAL: 4 },
  AndroidImportance: { DEFAULT: 5, HIGH: 6 },
  DEFAULT_ACTION_IDENTIFIER: 'expo.modules.notifications.actions.DEFAULT',
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  getExpoPushTokenAsync: jest.fn(),
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: jest.fn(),
  addNotificationResponseReceivedListener: jest.fn(),
  getLastNotificationResponse: jest.fn(),
  unregisterForNotificationsAsync: jest.fn(),
};

// jest-expo가 모듈을 다시 불러올 때 찾는 값(TurboModuleRegistry)까지만 채운다.
jest.mock('react-native', () => ({ Platform: { get OS() { return mockOS; } }, NativeModules: {}, TurboModuleRegistry: { get: () => null } }));
jest.mock('expo', () => ({ requireOptionalNativeModule: () => (mockNativePresent ? {} : null) }));
jest.mock('expo-notifications', () => {
  mockRequireCount += 1;
  if (mockRequireMode === 'throws') throw new Error("Cannot find native module 'ExpoNotificationsEmitter'");
  return mockRequireMode === 'undefined' ? undefined : mockNotifications;
});
jest.mock('expo-device', () => ({ get isDevice() { return mockIsDevice; } }));
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { get expoConfig() { return mockExpoConfig; }, get easConfig() { return mockEasConfig; } },
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => { if (mockStoreFails) throw new Error('keychain'); return mockStored.get(key) ?? null; },
  setItemAsync: async (key: string, value: string) => { if (mockStoreFails) throw new Error('keychain'); mockStored.set(key, value); },
  deleteItemAsync: async (key: string) => { if (mockStoreFails) throw new Error('keychain'); mockStored.delete(key); },
}));
jest.mock('../../lib/services/pushTokens', () => ({
  registerPushToken: (...args: unknown[]) => mockRegister(...args),
  unregisterPushToken: (...args: unknown[]) => mockUnregister(...args),
}));

type PushModule = typeof import('../../lib/push/pushNotifications');
const loadPush = (): PushModule => require('../../lib/push/pushNotifications');
const TOKEN = 'ExponentPushToken[abc_DEF-123]';
const TOKEN_KEY = 'push.device.token';
const STORE_ID = '11111111-1111-4111-8111-111111111111';
const POST_ID = '22222222-2222-4222-8222-222222222222';
const COMMENT_ID = '33333333-3333-4333-8333-333333333333';
const permissions = (status: 'granted' | 'denied' | 'undetermined', extra: Record<string, unknown> = {}) =>
  ({ status, granted: status === 'granted', canAskAgain: status === 'undetermined', expires: 'never', ...extra });
const flush = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };
const tapOf = (identifier: string, data: unknown, actionIdentifier = mockNotifications.DEFAULT_ACTION_IDENTIFIER) =>
  ({ actionIdentifier, notification: { request: { identifier, content: { data } } } });
const boardData = { type: 'board', storeId: STORE_ID, postId: POST_ID, commentId: null };

beforeEach(() => {
  jest.resetModules();
  mockOS = 'ios'; mockNativePresent = true; mockRequireMode = 'ok'; mockRequireCount = 0; mockIsDevice = true;
  mockExpoConfig = { extra: { eas: { projectId: 'project-1' } } }; mockEasConfig = null; mockStoreFails = false;
  mockStored.clear();
  mockRegister.mockReset().mockResolvedValue(undefined);
  mockUnregister.mockReset().mockResolvedValue(undefined);
  mockRemoveListener.mockReset();
  mockNotifications.getPermissionsAsync.mockReset().mockResolvedValue(permissions('granted'));
  mockNotifications.requestPermissionsAsync.mockReset().mockResolvedValue(permissions('granted'));
  mockNotifications.getExpoPushTokenAsync.mockReset().mockResolvedValue({ type: 'expo', data: TOKEN });
  mockNotifications.setNotificationHandler.mockReset();
  mockNotifications.setNotificationChannelAsync.mockReset().mockResolvedValue(null);
  mockNotifications.addNotificationResponseReceivedListener.mockReset().mockReturnValue({ remove: mockRemoveListener });
  mockNotifications.getLastNotificationResponse.mockReset().mockReturnValue(null);
  mockNotifications.unregisterForNotificationsAsync.mockReset().mockResolvedValue(undefined);
});
afterEach(() => { jest.useRealTimers(); });

describe('푸시 모듈이 없는 설치본', () => {
  async function expectPushOff(push: PushModule) {
    expect(await push.getPushPermission()).toBe('unavailable');
    expect(await push.requestPushPermission()).toBe('unavailable');
    expect(await push.syncPushToken()).toBe(false);
    expect(() => push.configurePushHandling()).not.toThrow();
    const onTap = jest.fn();
    let unsubscribe: () => void = () => {};
    expect(() => { unsubscribe = push.subscribePushTaps(onTap); }).not.toThrow();
    expect(() => unsubscribe()).not.toThrow();
    await expect(push.releasePushToken()).resolves.toBeUndefined();
    expect(onTap).not.toHaveBeenCalled();
    expect(mockRegister).not.toHaveBeenCalled();
  }

  it('네이티브 모듈이 없으면 expo-notifications를 불러오지 않고 푸시만 꺼진다', async () => {
    mockNativePresent = false;
    await expectPushOff(loadPush());
    expect(mockRequireCount).toBe(0);
  });

  it('expo-notifications를 불러오다 던져도 밖으로 새지 않고 푸시만 꺼진다', async () => {
    mockRequireMode = 'throws';
    await expectPushOff(loadPush());
    expect(mockRequireCount).toBe(1);
  });

  it('불러온 값이 비어 있어도(Metro가 오류를 삼킨 경우) 푸시만 꺼진다', async () => {
    mockRequireMode = 'undefined';
    await expectPushOff(loadPush());
  });

  it('웹에서는 푸시를 쓰지 않는다', async () => {
    mockOS = 'web';
    await expectPushOff(loadPush());
    expect(mockRequireCount).toBe(0);
  });

  it('네이티브 호출이 던지면 그 호출만 꺼진 것으로 본다', async () => {
    mockNotifications.getPermissionsAsync.mockRejectedValue(new Error('unavailable'));
    mockNotifications.setNotificationHandler.mockImplementation(() => { throw new Error('unavailable'); });
    mockNotifications.addNotificationResponseReceivedListener.mockImplementation(() => { throw new Error('unavailable'); });
    const push = loadPush();
    expect(await push.getPushPermission()).toBe('unavailable');
    expect(await push.requestPushPermission()).toBe('unavailable');
    expect(await push.syncPushToken()).toBe(false);
    expect(() => push.configurePushHandling()).not.toThrow();
    expect(() => push.subscribePushTaps(jest.fn())()).not.toThrow();
  });
});

describe('권한', () => {
  it('상태를 읽을 때는 OS 창을 띄우지 않는다', async () => {
    mockNotifications.getPermissionsAsync.mockResolvedValue(permissions('undetermined'));
    const push = loadPush();
    expect(await push.getPushPermission()).toBe('undetermined');
    expect(await push.syncPushToken()).toBe(false);
    push.configurePushHandling();
    expect(mockNotifications.requestPermissionsAsync).not.toHaveBeenCalled();
  });

  it('iOS 조용히 받기 상태는 허용으로, 거절은 거절로 본다', async () => {
    const push = loadPush();
    mockNotifications.getPermissionsAsync.mockResolvedValue(permissions('undetermined', { ios: { status: 3 } }));
    expect(await push.getPushPermission()).toBe('granted');
    mockNotifications.getPermissionsAsync.mockResolvedValue(permissions('denied', { ios: { status: 1 } }));
    expect(await push.getPushPermission()).toBe('denied');
  });

  it('Android는 아직 물을 수 있는 거절을 정해지지 않은 상태로, 더 물을 수 없으면 거절로 본다', async () => {
    mockOS = 'android';
    const push = loadPush();
    mockNotifications.getPermissionsAsync.mockResolvedValue(permissions('denied', { canAskAgain: true }));
    expect(await push.getPushPermission()).toBe('undetermined');
    mockNotifications.getPermissionsAsync.mockResolvedValue(permissions('denied', { canAskAgain: false }));
    expect(await push.getPushPermission()).toBe('denied');
  });

  it('정해지지 않았을 때만 OS 창을 띄우고 그 결과를 돌려준다', async () => {
    mockNotifications.getPermissionsAsync.mockResolvedValue(permissions('undetermined'));
    mockNotifications.requestPermissionsAsync.mockResolvedValue(permissions('denied'));
    expect(await loadPush().requestPushPermission()).toBe('denied');
    expect(mockNotifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
  });

  it('이미 정해졌으면 OS 창 없이 그 값을 돌려준다', async () => {
    const push = loadPush();
    mockNotifications.getPermissionsAsync.mockResolvedValue(permissions('denied'));
    expect(await push.requestPushPermission()).toBe('denied');
    mockNotifications.getPermissionsAsync.mockResolvedValue(permissions('granted'));
    expect(await push.requestPushPermission()).toBe('granted');
    expect(mockNotifications.requestPermissionsAsync).not.toHaveBeenCalled();
  });
});

describe('토큰 등록', () => {
  it('허용 상태의 실기기는 토큰을 받아 서버에 한 번 등록하고 기기에 기억한다', async () => {
    expect(await loadPush().syncPushToken()).toBe(true);
    expect(mockNotifications.getExpoPushTokenAsync).toHaveBeenCalledWith({ projectId: 'project-1' });
    expect(mockRegister).toHaveBeenCalledTimes(1);
    expect(mockRegister).toHaveBeenCalledWith(TOKEN, 'ios');
    expect(mockStored.get(TOKEN_KEY)).toBe(TOKEN);
    expect(mockNotifications.requestPermissionsAsync).not.toHaveBeenCalled();
  });

  it('Android는 채널을 먼저 만들고 android로 등록한다', async () => {
    mockOS = 'android';
    const order: string[] = [];
    mockNotifications.setNotificationChannelAsync.mockImplementation(async () => { order.push('channel'); return null; });
    mockNotifications.getExpoPushTokenAsync.mockImplementation(async () => { order.push('token'); return { type: 'expo', data: TOKEN }; });
    expect(await loadPush().syncPushToken()).toBe(true);
    expect(order).toEqual(['channel', 'channel', 'token']);
    expect(mockNotifications.setNotificationChannelAsync).toHaveBeenCalledWith('board', expect.objectContaining({ importance: 6 }));
    expect(mockRegister).toHaveBeenCalledWith(TOKEN, 'android');
  });

  it('프로젝트 ID는 EAS 설정에서도 읽는다', async () => {
    mockExpoConfig = { extra: {} }; mockEasConfig = { projectId: 'project-2' };
    expect(await loadPush().syncPushToken()).toBe(true);
    expect(mockNotifications.getExpoPushTokenAsync).toHaveBeenCalledWith({ projectId: 'project-2' });
  });

  it.each<[string, () => void]>([
    ['시뮬레이터', () => { mockIsDevice = false; }],
    ['프로젝트 ID 없음', () => { mockExpoConfig = null; mockEasConfig = null; }],
    ['허용 전', () => { mockNotifications.getPermissionsAsync.mockResolvedValue(permissions('undetermined')); }],
    ['거절', () => { mockNotifications.getPermissionsAsync.mockResolvedValue(permissions('denied')); }],
    ['토큰 받기 실패', () => { mockNotifications.getExpoPushTokenAsync.mockRejectedValue(new Error('offline')); }],
    ['토큰 모양이 다름', () => { mockNotifications.getExpoPushTokenAsync.mockResolvedValue({ type: 'expo', data: 'not-a-token' }); }],
  ])('%s이면 등록하지 않고 던지지도 않는다', async (_name, arrange) => {
    arrange();
    await expect(loadPush().syncPushToken()).resolves.toBe(false);
    expect(mockRegister).not.toHaveBeenCalled();
    expect(mockStored.has(TOKEN_KEY)).toBe(false);
  });

  it('시뮬레이터에서는 토큰을 받으려 하지도 않는다', async () => {
    mockIsDevice = false;
    await loadPush().syncPushToken();
    expect(mockNotifications.getExpoPushTokenAsync).not.toHaveBeenCalled();
  });

  it('서버 등록이 실패하면 false이고, 기억해 둔 토큰은 로그아웃 때 지울 수 있게 남는다', async () => {
    mockRegister.mockRejectedValue(new Error('PUSH_AUTH_REQUIRED'));
    await expect(loadPush().syncPushToken()).resolves.toBe(false);
    expect(mockStored.get(TOKEN_KEY)).toBe(TOKEN);
  });

  it('기기에 기억하지 못하면 서버에도 등록하지 않는다', async () => {
    mockStoreFails = true;
    await expect(loadPush().syncPushToken()).resolves.toBe(false);
    expect(mockRegister).not.toHaveBeenCalled();
  });
});

describe('토큰 해제', () => {
  it('기억한 토큰으로 서버에서 해제하고 잊는다', async () => {
    mockStored.set(TOKEN_KEY, TOKEN);
    await loadPush().releasePushToken();
    expect(mockUnregister).toHaveBeenCalledTimes(1);
    expect(mockUnregister).toHaveBeenCalledWith(TOKEN);
    expect(mockStored.has(TOKEN_KEY)).toBe(false);
  });

  it('서버 해제가 실패하면 기기 토큰을 못 쓰게 만들고(이전 계정 알림이 계속 오지 않게) 기억을 지운다', async () => {
    mockStored.set(TOKEN_KEY, TOKEN);
    mockUnregister.mockRejectedValue(new Error('network'));
    await expect(loadPush().releasePushToken()).resolves.toBeUndefined();
    expect(mockNotifications.unregisterForNotificationsAsync).toHaveBeenCalledTimes(1);
    expect(mockStored.has(TOKEN_KEY)).toBe(false);
  });

  it('서버 해제에 성공하면 기기 토큰은 그대로 둔다. 기기 쪽 무효화가 실패해도 던지지 않는다', async () => {
    mockStored.set(TOKEN_KEY, TOKEN);
    mockUnregister.mockResolvedValue(undefined);
    await loadPush().releasePushToken();
    expect(mockNotifications.unregisterForNotificationsAsync).not.toHaveBeenCalled();

    mockStored.set(TOKEN_KEY, TOKEN);
    mockUnregister.mockRejectedValue(new Error('network'));
    mockNotifications.unregisterForNotificationsAsync.mockRejectedValue(new Error('native'));
    await expect(loadPush().releasePushToken()).resolves.toBeUndefined();
    expect(mockStored.has(TOKEN_KEY)).toBe(false);
  });

  it('해제가 끝나기 전에 다시 로그인해 등록을 시작했으면, 해제가 실패해도 기기 토큰을 건드리지 않는다', async () => {
    mockStored.set(TOKEN_KEY, TOKEN);
    let failUnregister: (error: Error) => void = () => {};
    mockUnregister.mockReturnValue(new Promise((_, reject) => { failUnregister = reject; }));
    mockRegister.mockResolvedValue(undefined);
    const push = loadPush();
    const released = push.releasePushToken();
    await Promise.resolve();
    const synced = push.syncPushToken();
    failUnregister(new Error('network'));
    await released;
    await expect(synced).resolves.toBe(true);
    expect(mockNotifications.unregisterForNotificationsAsync).not.toHaveBeenCalled();
    expect(mockRegister).toHaveBeenCalledWith(TOKEN, 'ios');
    expect(mockStored.get(TOKEN_KEY)).toBe(TOKEN);
  });

  it('기억한 토큰이 없으면 서버를 부르지 않는다', async () => {
    await loadPush().releasePushToken();
    expect(mockUnregister).not.toHaveBeenCalled();
  });

  it('기기 저장소를 읽지 못해도 던지지 않는다', async () => {
    mockStoreFails = true;
    await expect(loadPush().releasePushToken()).resolves.toBeUndefined();
    expect(mockUnregister).not.toHaveBeenCalled();
  });

  it('서버가 응답하지 않아도 4초 뒤에는 로그아웃이 이어진다', async () => {
    jest.useFakeTimers();
    mockStored.set(TOKEN_KEY, TOKEN);
    mockUnregister.mockReturnValue(new Promise(() => {}));
    let done = false;
    void loadPush().releasePushToken().then(() => { done = true; });
    await flush();
    expect(done).toBe(false);
    jest.advanceTimersByTime(4_000);
    await flush();
    expect(done).toBe(true);
  });

  it('토큰을 받는 도중 로그아웃하면 그 등록은 서버에 보내지 않는다', async () => {
    let resolveToken: (value: { type: 'expo'; data: string }) => void = () => {};
    mockNotifications.getExpoPushTokenAsync.mockReturnValue(new Promise(resolve => { resolveToken = resolve; }));
    const push = loadPush();
    const syncing = push.syncPushToken();
    await flush();
    await push.releasePushToken();
    resolveToken({ type: 'expo', data: TOKEN });
    expect(await syncing).toBe(false);
    expect(mockRegister).not.toHaveBeenCalled();
    expect(mockStored.has(TOKEN_KEY)).toBe(false);
  });

  it('서버 등록이 가는 도중 로그아웃하면 등록이 끝난 뒤에 해제한다', async () => {
    const order: string[] = [];
    let finishRegister: () => void = () => {};
    mockRegister.mockImplementation(() => new Promise<void>(resolve => { finishRegister = () => { order.push('registered'); resolve(); }; }));
    mockUnregister.mockImplementation(async () => { order.push('unregistered'); });
    const push = loadPush();
    const syncing = push.syncPushToken();
    await flush();
    const releasing = push.releasePushToken();
    await flush();
    expect(mockUnregister).not.toHaveBeenCalled();
    finishRegister();
    await Promise.all([syncing, releasing]);
    expect(order).toEqual(['registered', 'unregistered']);
    expect(mockStored.has(TOKEN_KEY)).toBe(false);
  });
});

describe('알림 표시 준비', () => {
  it('여러 번 불러도 한 번만 설정하고, 앱이 켜져 있을 때 배너로 보여 준다', async () => {
    const push = loadPush();
    push.configurePushHandling();
    push.configurePushHandling();
    expect(mockNotifications.setNotificationHandler).toHaveBeenCalledTimes(1);
    const handler = mockNotifications.setNotificationHandler.mock.calls[0][0];
    expect(await handler.handleNotification({})).toEqual({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false });
    expect(mockNotifications.setNotificationChannelAsync).not.toHaveBeenCalled();
  });

  it('Android는 서버가 보내는 채널 board·schedule을 만든다', async () => {
    mockOS = 'android';
    const push = loadPush();
    push.configurePushHandling();
    push.configurePushHandling();
    await flush();
    expect(mockNotifications.setNotificationChannelAsync).toHaveBeenCalledTimes(2);
    expect(mockNotifications.setNotificationChannelAsync).toHaveBeenCalledWith('board', { name: push.BOARD_PUSH_CHANNEL_NAME, importance: 6 });
    expect(mockNotifications.setNotificationChannelAsync).toHaveBeenCalledWith('schedule', { name: push.SCHEDULE_PUSH_CHANNEL_NAME, importance: 6 });
  });

  it('채널을 만들지 못해도 던지지 않고 다음에 다시 시도한다', async () => {
    mockOS = 'android';
    mockNotifications.setNotificationChannelAsync.mockRejectedValueOnce(new Error('channel'));
    const push = loadPush();
    expect(() => push.configurePushHandling()).not.toThrow();
    await flush();
    expect(await push.syncPushToken()).toBe(true);
    // 처음 board에서 실패(1번) → 다시 board·schedule(2번)
    expect(mockNotifications.setNotificationChannelAsync).toHaveBeenCalledTimes(3);
  });
});

describe('알림 누름', () => {
  const listener = () => mockNotifications.addNotificationResponseReceivedListener.mock.calls[0][0] as (response: unknown) => void;

  it('게시판 알림을 누르면 data를 넘기고, 해제하면 더 넘기지 않는다', () => {
    const onTap = jest.fn();
    const unsubscribe = loadPush().subscribePushTaps(onTap);
    listener()(tapOf('n1', boardData));
    expect(onTap).toHaveBeenCalledTimes(1);
    expect(onTap).toHaveBeenCalledWith(boardData);
    unsubscribe();
    expect(mockRemoveListener).toHaveBeenCalledTimes(1);
    listener()(tapOf('n2', boardData));
    expect(onTap).toHaveBeenCalledTimes(1);
  });

  it('근무(대타·급여 정정) 알림은 정해진 모양만 넘긴다', () => {
    const onTap = jest.fn();
    loadPush().subscribePushTaps(onTap);
    const scheduleData = { type: 'schedule', kind: 'cover_requested', storeId: STORE_ID, coverRequestId: STORE_ID, payReductionId: null };
    listener()(tapOf('s1', scheduleData));
    listener()(tapOf('s2', { ...scheduleData, kind: 'something_else' }));
    listener()(tapOf('s3', { ...scheduleData, storeId: 'not-a-uuid' }));
    expect(onTap).toHaveBeenCalledTimes(1);
    expect(onTap).toHaveBeenCalledWith(scheduleData);
  });

  it('게시판 모양이 아닌 알림과 버튼 동작은 넘기지 않는다', () => {
    const onTap = jest.fn();
    loadPush().subscribePushTaps(onTap);
    listener()(tapOf('n1', { type: 'attendance', storeId: STORE_ID }));
    listener()(tapOf('n2', undefined));
    listener()(tapOf('n3', boardData, 'reply'));
    listener()({});
    expect(onTap).not.toHaveBeenCalled();
  });

  it('앱을 켠 알림도 넘기고, 같은 알림이 이벤트로 또 와도 한 번만 넘긴다', async () => {
    mockNotifications.getLastNotificationResponse.mockReturnValue(tapOf('launch', boardData));
    const onTap = jest.fn();
    loadPush().subscribePushTaps(onTap);
    await flush();
    listener()(tapOf('launch', boardData));
    expect(onTap).toHaveBeenCalledTimes(1);
    expect(mockStored.get('push.tap.last')).toBe('launch');
  });

  it('지난번에 이미 처리한 알림으로 다시 켜지면 넘기지 않는다', async () => {
    mockStored.set('push.tap.last', 'launch');
    mockNotifications.getLastNotificationResponse.mockReturnValue(tapOf('launch', boardData));
    const onTap = jest.fn();
    loadPush().subscribePushTaps(onTap);
    await flush();
    expect(onTap).not.toHaveBeenCalled();
  });

  it('기기 저장소를 못 써도 누른 알림은 넘긴다', async () => {
    mockStoreFails = true;
    mockNotifications.getLastNotificationResponse.mockReturnValue(tapOf('launch', boardData));
    const onTap = jest.fn();
    loadPush().subscribePushTaps(onTap);
    await flush();
    listener()(tapOf('n2', { ...boardData, commentId: COMMENT_ID }));
    await flush();
    expect(onTap).toHaveBeenCalledTimes(2);
  });

  it('받는 쪽이 던져도 밖으로 새지 않는다', () => {
    loadPush().subscribePushTaps(() => { throw new Error('boom'); });
    expect(() => listener()(tapOf('n1', boardData))).not.toThrow();
  });
});

describe('parseBoardPushData', () => {
  it('서버가 보낸 모양을 그대로 읽는다', () => {
    const { parseBoardPushData } = loadPush();
    expect(parseBoardPushData({ type: 'board', storeId: STORE_ID, postId: POST_ID, commentId: COMMENT_ID, extra: 1 }))
      .toEqual({ type: 'board', storeId: STORE_ID, postId: POST_ID, commentId: COMMENT_ID });
    expect(parseBoardPushData({ type: 'board', storeId: STORE_ID })).toEqual({ type: 'board', storeId: STORE_ID, postId: null, commentId: null });
  });

  it.each<[string, unknown]>([
    ['없음', undefined], ['null', null], ['문자열', 'board'], ['배열', [boardData]], ['숫자', 1],
    ['다른 종류', { ...boardData, type: 'attendance' }],
    ['매장 없음', { type: 'board', postId: POST_ID }],
    ['매장 ID 모양이 다름', { ...boardData, storeId: '../settings' }],
    ['글 ID 모양이 다름', { ...boardData, postId: 'new' }],
    ['글 ID가 숫자', { ...boardData, postId: 7 }],
    ['댓글 ID 모양이 다름', { ...boardData, commentId: {} }],
  ])('이상한 data(%s)는 null이다', (_name, data) => {
    expect(loadPush().parseBoardPushData(data)).toBeNull();
  });
});
