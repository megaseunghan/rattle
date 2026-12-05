/**
 * 휴대폰 푸시 알림의 네이티브 접근을 모두 이 파일에 둔다(docs/intent/매장-게시판과-푸시.md).
 *
 * 푸시 모듈이 없는 설치본에도 이 JS가 업데이트로 내려간다(runtime이 같다). 그래서:
 * - `expo-notifications`를 파일 맨 위에서 불러오지 않는다. 쓸 때만 불러오고, 없으면 푸시 기능만 꺼진다('unavailable').
 * - 불러오기 전에 네이티브 모듈이 있는지 먼저 본다. Metro는 모듈을 처음 불러오다 난 오류를 호출한 쪽에 던지지 않고
 *   치명 오류로 보고하므로(`metro-runtime` require.js `guardedLoadModule`), require를 try로 감싸는 것만으로는 막지 못한다.
 * - 여기서 내보내는 함수는 밖으로 예외를 던지지 않는다.
 *
 * 권한은 자동으로 묻지 않는다. OS 창은 `requestPushPermission`을 부를 때만 뜬다.
 */
import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as SecureStore from 'expo-secure-store';
import { registerPushToken, unregisterPushToken, type PushPlatform } from '../services/pushTokens';
import type { ScheduleNotificationType } from '../../types';
import { isScheduleNotificationType } from '../services/notifications';

type NotificationsModule = typeof import('expo-notifications');
type NativePermissions = Awaited<ReturnType<NotificationsModule['getPermissionsAsync']>>;
type NotificationResponse = Parameters<Parameters<NotificationsModule['addNotificationResponseReceivedListener']>[0]>[0];

export type PushPermission = 'granted' | 'denied' | 'undetermined' | 'unavailable';
export interface BoardPushData { type: 'board'; storeId: string; postId: string | null; commentId: string | null }
/** 서버(`supabase/functions/schedule-push/handler.ts`)가 보내는 대타·급여 정정 알림 data. kind는 알림 종류(ScheduleNotificationType). */
export interface SchedulePushData {
  type: 'schedule'; kind: ScheduleNotificationType; storeId: string; coverRequestId: string | null; payReductionId: string | null;
}
/** 눌렀을 때 넘기는 알림 data(게시판·근무). */
export type PushTapData = BoardPushData | SchedulePushData;

/** 서버(`supabase/functions/board-push/handler.ts`의 BOARD_PUSH_CHANNEL)가 보내는 Android 채널 ID와 같아야 한다. */
export const BOARD_PUSH_CHANNEL = 'board';
/** Android 시스템 설정의 알림 종류 목록에 보이는 이름이다. */
export const BOARD_PUSH_CHANNEL_NAME = '게시판';
/** 서버(`supabase/functions/schedule-push/handler.ts`의 SCHEDULE_PUSH_CHANNEL)가 보내는 Android 채널 ID와 같아야 한다. */
export const SCHEDULE_PUSH_CHANNEL = 'schedule';
export const SCHEDULE_PUSH_CHANNEL_NAME = '근무';
/**
 * `expo-notifications`(와 그것이 쓰는 `expo-application`)가 불러올 때 바로 찾는 네이티브 모듈 중 대표 이름.
 * 하나라도 없으면 푸시 모듈이 없는 설치본으로 보고 JS를 불러오지 않는다.
 */
export const PUSH_NATIVE_MODULES = {
  common: ['ExpoNotificationPermissionsModule', 'ExpoNotificationsEmitter', 'ExpoNotificationsHandlerModule',
    'ExpoPushTokenManager', 'NotificationsServerRegistrationModule', 'ExpoApplication'],
  android: ['ExpoNotificationChannelManager'],
} as const;

const TOKEN_KEY = 'push.device.token';
const EXPO_PUSH_TOKEN = /^Expo(nent)?PushToken\[[A-Za-z0-9_:-]{1,180}\]$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 로그아웃이 토큰 해제를 기다리는 최대 시간. 통신이 멈춰도 로그아웃은 진행한다. */
const RELEASE_TIMEOUT_MS = 4_000;

function pushPlatform(): PushPlatform | null {
  return Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : null;
}

let loaded: NotificationsModule | null | undefined;
function loadNotifications(): NotificationsModule | null {
  if (loaded !== undefined) return loaded;
  loaded = null;
  try {
    if (!pushPlatform()) return null;
    const names: readonly string[] = Platform.OS === 'android'
      ? [...PUSH_NATIVE_MODULES.common, ...PUSH_NATIVE_MODULES.android] : PUSH_NATIVE_MODULES.common;
    if (!names.every(name => requireOptionalNativeModule(name) != null)) return null;
    const module = require('expo-notifications') as NotificationsModule | undefined;
    // 불러오다 실패하면 Metro가 undefined를 돌려줄 수 있다.
    if (module && typeof module.getPermissionsAsync === 'function') loaded = module;
  } catch { loaded = null; }
  return loaded;
}

function toPermission(notifications: NotificationsModule, permissions: NativePermissions): PushPermission {
  const status: string = permissions.status;
  if (status === 'granted') return 'granted';
  // iOS '조용히 받기'·앱 클립 상태는 알림이 실제로 오므로 허용으로 본다(우리는 이 상태를 요청하지 않는다).
  const iosStatus = permissions.ios?.status;
  if (iosStatus !== undefined && (iosStatus === notifications.IosAuthorizationStatus?.PROVISIONAL
    || iosStatus === notifications.IosAuthorizationStatus?.EPHEMERAL)) return 'granted';
  // Android 13+는 한 번도 묻지 않았어도 알림이 꺼져 있다는 이유로 'denied'를 준다(NotificationPermissionsModule.kt).
  // OS 창을 아직 띄울 수 있으면(canAskAgain) 정해지지 않은 상태로 본다.
  if (status === 'denied') return Platform.OS === 'android' && permissions.canAskAgain ? 'undetermined' : 'denied';
  return 'undetermined';
}

let channelReady: Promise<void> | null = null;
/** Android는 채널이 있어야 알림이 보이고 토큰도 받는다. 앱 대상 SDK가 33 이상이라 채널을 만들어도 권한 창은 뜨지 않는다. */
function ensureChannel(notifications: NotificationsModule): Promise<void> {
  if (Platform.OS !== 'android') return Promise.resolve();
  if (!channelReady) {
    const pending = Promise.resolve()
      .then(() => notifications.setNotificationChannelAsync(BOARD_PUSH_CHANNEL, {
        name: BOARD_PUSH_CHANNEL_NAME, importance: notifications.AndroidImportance.HIGH,
      }))
      .then(() => notifications.setNotificationChannelAsync(SCHEDULE_PUSH_CHANNEL, {
        name: SCHEDULE_PUSH_CHANNEL_NAME, importance: notifications.AndroidImportance.HIGH,
      }))
      .then(() => undefined, () => { if (channelReady === pending) channelReady = null; });
    channelReady = pending;
  }
  return channelReady;
}

/** OS 창을 띄우지 않는다. */
export async function getPushPermission(): Promise<PushPermission> {
  try {
    const notifications = loadNotifications();
    if (!notifications) return 'unavailable';
    return toPermission(notifications, await notifications.getPermissionsAsync());
  } catch { return 'unavailable'; }
}

/** 아직 정해지지 않았을 때만 OS 창을 띄운다. 이미 정해졌으면 그 값을 돌려준다. */
export async function requestPushPermission(): Promise<PushPermission> {
  try {
    const notifications = loadNotifications();
    if (!notifications) return 'unavailable';
    const current = toPermission(notifications, await notifications.getPermissionsAsync());
    if (current !== 'undetermined') return current;
    await ensureChannel(notifications);
    return toPermission(notifications, await notifications.requestPermissionsAsync());
  } catch { return 'unavailable'; }
}

function readProjectId(): string | null {
  const fromConfig: unknown = Constants.expoConfig?.extra?.eas?.projectId;
  const id: unknown = typeof fromConfig === 'string' && fromConfig ? fromConfig : Constants.easConfig?.projectId;
  return typeof id === 'string' && id ? id : null;
}

// 등록과 해제는 한 줄로 세워, 등록 요청이 가는 도중 로그아웃해도 해제가 그 뒤에 실행되게 한다.
let tail: Promise<void> = Promise.resolve();
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = tail.then(task);
  tail = run.then(() => undefined, () => undefined);
  return run;
}
/** 로그아웃할 때마다 올린다. 그 전에 시작한 등록은 서버에 보내지 않는다. */
let generation = 0;

let syncing: { startedAt: number; result: Promise<boolean> } | null = null;

/** 허용 상태이고 토큰을 받을 수 있으면 서버에 등록하고 기기에 기억한다. 등록했으면 true. 던지지 않는다. */
export function syncPushToken(): Promise<boolean> {
  // 로그인 직후와 '알림 받기'처럼 겹쳐 부르면 진행 중인 등록 하나를 같이 쓴다(로그아웃 전에 시작한 것은 쓰지 않는다).
  if (syncing?.startedAt === generation) return syncing.result;
  const current = { startedAt: generation, result: registerCurrentToken(generation) };
  syncing = current;
  void current.result.then(() => { if (syncing === current) syncing = null; });
  return current.result;
}

async function registerCurrentToken(startedAt: number): Promise<boolean> {
  try {
    const notifications = loadNotifications();
    const platform = pushPlatform();
    // 시뮬레이터·에뮬레이터는 토큰을 받지 못한다.
    if (!notifications || !platform || !Device.isDevice) return false;
    const projectId = readProjectId();
    if (!projectId) return false;
    if (toPermission(notifications, await notifications.getPermissionsAsync()) !== 'granted') return false;
    await ensureChannel(notifications);
    const token = (await notifications.getExpoPushTokenAsync({ projectId })).data;
    if (typeof token !== 'string' || !EXPO_PUSH_TOKEN.test(token)) return false;
    return await enqueue(async () => {
      if (startedAt !== generation) return false;
      // 먼저 기억해야 등록 직후 앱이 꺼져도 로그아웃 때 서버에서 지울 수 있다.
      await SecureStore.setItemAsync(TOKEN_KEY, token);
      await registerPushToken(token, platform);
      return true;
    });
  } catch { return false; }
}

/** 기억해 둔 토큰을 서버에서 해제하고 잊는다. 던지지 않는다. */
export async function releasePushToken(): Promise<void> {
  generation += 1;
  const mine = generation;
  const released = enqueue(async () => {
    const token = await SecureStore.getItemAsync(TOKEN_KEY);
    if (!token) return;
    try { await unregisterPushToken(token); }
    catch {
      // 서버에서 지우지 못했다(오프라인이거나, 기다리다 로그아웃이 먼저 끝나 세션이 없다). 그대로 두면 로그아웃한 기기에
      // 이전 계정의 알림이 계속 온다. 기기 쪽 토큰을 못 쓰게 만들어, 다음 발송 때 서버가 받지 못하는 토큰으로 치우게 한다.
      // 그사이 다시 로그인해 등록을 시작했으면 건드리지 않는다: 방금 다시 받은 기기 토큰을 못 쓰게 만들면 새 계정이 알림을 못 받는다
      // (그 등록이 서버의 토큰 주인을 새 계정으로 바꾼다).
      const reRegistering = syncing?.startedAt === mine;
      if (!reRegistering) {
        try { await loadNotifications()?.unregisterForNotificationsAsync(); } catch { /* 다음 로그인 때 토큰 주인이 바뀐다. */ }
      }
    }
    await SecureStore.deleteItemAsync(TOKEN_KEY);
  }).catch(() => { /* 기기 저장소를 읽지 못하면 해제할 토큰을 알 수 없다. */ });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>(resolve => { timer = setTimeout(resolve, RELEASE_TIMEOUT_MS); });
  await Promise.race([released, timeout]);
  clearTimeout(timer);
}

let configured = false;
/** 앱이 켜져 있을 때 온 알림을 배너로 보여 주게 하고, Android 채널 'board'·'schedule'을 만든다. 여러 번 불러도 한 번만. 던지지 않는다. */
export function configurePushHandling(): void {
  if (configured) return;
  try {
    const notifications = loadNotifications();
    if (!notifications) return;
    configured = true;
    notifications.setNotificationHandler({
      // Android는 소리를 끄면 배너도 뜨지 않는다(Notifications.types NotificationBehavior 설명).
      handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
    });
    void ensureChannel(notifications);
  } catch { /* 푸시 기능만 꺼진다. */ }
}

function isNullableId(value: unknown): value is string | null | undefined {
  return value === null || value === undefined || (typeof value === 'string' && UUID.test(value));
}

/** 서버가 보낸 게시판 푸시 모양(`{ type: 'board', storeId, postId, commentId }`)만 통과시킨다. */
export function parseBoardPushData(data: unknown): BoardPushData | null {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null;
  const { type, storeId, postId, commentId } = data as Record<string, unknown>;
  if (type !== 'board' || typeof storeId !== 'string' || !UUID.test(storeId)) return null;
  if (!isNullableId(postId) || !isNullableId(commentId)) return null;
  return { type: 'board', storeId, postId: postId ?? null, commentId: commentId ?? null };
}

/** 서버가 보낸 근무 푸시 모양(`{ type: 'schedule', kind, storeId, coverRequestId, payReductionId }`)만 통과시킨다. */
export function parseSchedulePushData(data: unknown): SchedulePushData | null {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null;
  const { type, kind, storeId, coverRequestId, payReductionId } = data as Record<string, unknown>;
  if (type !== 'schedule' || !isScheduleNotificationType(kind)) return null;
  if (typeof storeId !== 'string' || !UUID.test(storeId) || !isNullableId(coverRequestId) || !isNullableId(payReductionId)) return null;
  return { type: 'schedule', kind, storeId,
    coverRequestId: coverRequestId ?? null, payReductionId: payReductionId ?? null };
}

/** 눌린 알림 data를 게시판·근무 모양 중 하나로. 둘 다 아니면 null. */
export function parsePushTapData(data: unknown): PushTapData | null {
  return parseBoardPushData(data) ?? parseSchedulePushData(data);
}

const LAST_TAP_KEY = 'push.tap.last';
/** 앱을 켠 알림은 '마지막으로 누른 알림'과 이벤트 양쪽으로 올 수 있어, 같은 알림은 한 번만 넘긴다. */
let lastTappedId: string | null = null;

/** 알림을 눌렀을 때(앱이 꺼져 있다가 눌러 켠 경우 포함). 해제 함수를 돌려준다. data가 게시판·근무 모양이 아니면 부르지 않는다. */
export function subscribePushTaps(onTap: (data: PushTapData) => void): () => void {
  let active = true;
  let remove: (() => void) | null = null;
  try {
    const notifications = loadNotifications();
    if (!notifications) return () => {};
    const deliver = (response: NotificationResponse | null) => {
      try {
        if (!active || !response || response.actionIdentifier !== notifications.DEFAULT_ACTION_IDENTIFIER) return;
        const request = response.notification.request;
        if (request.identifier === lastTappedId) return;
        const data = parsePushTapData(request.content.data);
        if (!data) return;
        lastTappedId = request.identifier;
        void SecureStore.setItemAsync(LAST_TAP_KEY, request.identifier).catch(() => { /* 기억하지 못해도 이동은 한다. */ });
        onTap(data);
      } catch { /* 모양이 다른 알림은 넘기지 않는다. */ }
    };
    const subscription = notifications.addNotificationResponseReceivedListener(deliver);
    remove = () => subscription.remove();
    // 앱이 꺼져 있다가 알림으로 켜진 경우. 네이티브는 '마지막으로 누른 알림'을 메모리에만 두지만, Android는 최근 앱 목록에서
    // 다시 켤 때 예전 알림을 다시 넘길 수 있어, 이미 처리한 알림은 기기에 적어 두고 건너뛴다.
    const launched = notifications.getLastNotificationResponse();
    if (launched) {
      void SecureStore.getItemAsync(LAST_TAP_KEY).catch(() => null)
        .then(seen => { if (seen !== launched.notification.request.identifier) deliver(launched); })
        .catch(() => { /* 모양이 다른 알림은 넘기지 않는다. */ });
    }
  } catch { /* 푸시 기능만 꺼진다. */ }
  return () => {
    active = false;
    try { remove?.(); } catch { /* 이미 해제됐다. */ }
  };
}
