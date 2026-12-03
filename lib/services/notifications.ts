import { supabase } from '../supabase';
import { AppNotification, NotificationCategory } from '../../types';
import { UserFacingError } from '../utils/error';

/** 사람마다 켜고 끄는 알림(질문함 #32, 권한 표 ④). 실제로 오는 알림만 둔다. 행이 없으면 켜짐. */
export type NotificationPreferenceKey = 'stock_low' | 'attendance' | 'member_requests';
export type NotificationPreferences = Record<NotificationPreferenceKey, boolean>;

export interface NotificationPreferenceDef {
  key: NotificationPreferenceKey;
  group: '재고' | '근무' | '매장 참여';
  label: string;
  description: string;
  /** 사장·점장만 받는 알림(근태 소식·매장 참여 요청은 서버가 관리자에게만 보여 준다). */
  managersOnly: boolean;
}

export const NOTIFICATION_PREFERENCE_DEFS: readonly NotificationPreferenceDef[] = [
  { key: 'stock_low', group: '재고', label: '품절 임박', description: '안전 수량 아래로 떨어지면 알려 줘요', managersOnly: false },
  { key: 'attendance', group: '근무', label: '출퇴근 확인', description: '퇴근 기록이 빠졌거나, 인건비 기록에 실패했거나, 직원이 출퇴근 휴대폰을 바꿨을 때', managersOnly: true },
  { key: 'member_requests', group: '매장 참여', label: '매장 참여 요청', description: '새 직원이 참여 코드로 신청했을 때', managersOnly: true },
];

const PREFERENCE_KEYS = new Set<string>(NOTIFICATION_PREFERENCE_DEFS.map(def => def.key));

/** 알림이 어느 설정을 따르는지. 매출·손익처럼 설정이 없는 종류는 null(항상 보인다). */
export function preferenceKeyOf(notification: Pick<AppNotification, 'category'>): NotificationPreferenceKey | null {
  if (notification.category === 'stock') return 'stock_low';
  if (notification.category === 'attendance') return 'attendance';
  if (notification.category === 'members') return 'member_requests';
  return null;
}

/** 근태 알림은 서버가 만드는 종류만 보여 준다(기기 바뀜은 2026-12-03 권한 표: 사장·점장에게 알림). */
const SHOWN_ATTENDANCE_TYPES = new Set(['attendance_missing_checkout', 'attendance_labor_failed', 'attendance_device_changed']);

type NotificationError = { code?: string; message?: string; details?: string; hint?: string };
const DISMISSAL_UPDATE_MESSAGE = '알림 삭제를 위한 서버 업데이트가 필요해요.';

function missingDismissals(error: NotificationError): boolean {
  const description = [error.message, error.details, error.hint].filter(Boolean).join(' ');
  if (!description.includes('notification_dismissals')) return false;
  return error.code === '42P01' || error.code === 'PGRST205'
    || (error.code === 'PGRST200' && description.includes('notifications'));
}

export async function getNotifications(storeId: string, category?: NotificationCategory, allowFinancial = true): Promise<AppNotification[]> {
  const load = (includeDismissals: boolean) => {
    let query = supabase.from('notifications')
      .select(includeDismissals ? '*, notification_dismissals(notification_id)' : '*')
      .eq('store_id', storeId).order('created_at', { ascending: false });
    if (!allowFinancial) query = query.neq('category', 'sales').neq('category', 'profit');
    if (category) query = query.eq('category', category);
    return query;
  };
  let result = await load(true);
  // An older server keeps its readable list until the additive migration is applied.
  // Permission and transport failures must never use this compatibility path.
  if (result.error && missingDismissals(result.error)) result = await load(false);
  if (result.error) throw new Error(result.error.message);
  const rows = (result.data ?? []) as unknown as (AppNotification & { notification_dismissals?: { notification_id: string }[] })[];
  return rows.filter(row => !row.notification_dismissals?.length
    && (row.category !== 'attendance' || SHOWN_ATTENDANCE_TYPES.has(row.type))).map(({ notification_dismissals: _dismissals, ...notification }) => notification);
}

/** Permanently hides an event for the authenticated user; the shared event is preserved. */
export async function dismissNotification(storeId: string, userId: string, notificationId: string): Promise<void> {
  if (!storeId || !userId || !notificationId) throw new Error('삭제할 알림과 매장 정보를 확인해 주세요.');
  const { data: identity, error: identityError } = await supabase.auth.getUser();
  if (identityError) throw new Error(identityError.message);
  if (identity.user?.id !== userId) throw new Error('계정이 변경됐어요. 알림을 다시 확인해 주세요.');
  const { error } = await supabase.from('notification_dismissals').upsert({
    store_id: storeId, user_id: userId, notification_id: notificationId,
  }, { onConflict: 'user_id,notification_id', ignoreDuplicates: true });
  if (error) throw new Error(missingDismissals(error) ? DISMISSAL_UPDATE_MESSAGE : error.message);
  // Confirm both a new insert and an idempotent duplicate before removing cached UI.
  const confirmed = await supabase.from('notification_dismissals').select('notification_id')
    .eq('store_id', storeId).eq('user_id', userId).eq('notification_id', notificationId).maybeSingle();
  if (confirmed.error) throw new Error(confirmed.error.message);
  if (!confirmed.data) throw new Error('알림 삭제 결과를 확인하지 못했어요. 목록을 다시 확인해 주세요.');
}

export async function markNotificationRead(id: string): Promise<void> {
  const { error } = await supabase.from('notifications').update({ is_read: true }).eq('id', id);
  if (error) throw new Error(error.message);
}

export async function markAllNotificationsRead(storeId: string): Promise<void> {
  const { error } = await supabase.from('notifications').update({ is_read: true }).eq('store_id', storeId).eq('is_read', false);
  if (error) throw new Error(error.message);
}

function defaultPreferences(): NotificationPreferences {
  return { stock_low: true, attendance: true, member_requests: true };
}

/** 20261204130000 적용 전 서버에는 사람별 설정 표가 없다. 표가 없을 때만 해당하며 권한·연결 오류는 그대로 올린다. */
function missingPreferences(error: NotificationError): boolean {
  const description = [error.message, error.details, error.hint].filter(Boolean).join(' ');
  return description.includes('notification_user_settings') && (error.code === '42P01' || error.code === 'PGRST205');
}
export const PREFERENCES_UPDATE_MESSAGE = '알림 설정은 아직 준비 중이에요. 잠시 뒤에 다시 열어 주세요.';

/** 내 알림 설정. 저장한 적 없는 항목은 켜짐으로 본다. */
export async function getNotificationPreferences(storeId: string, userId: string): Promise<NotificationPreferences> {
  const { data, error } = await supabase.from('notification_user_settings').select('setting_key, enabled')
    .eq('store_id', storeId).eq('user_id', userId);
  if (error) throw missingPreferences(error) ? new UserFacingError(PREFERENCES_UPDATE_MESSAGE) : new Error(error.message);
  const preferences = defaultPreferences();
  for (const row of (data ?? []) as { setting_key: string; enabled: boolean }[]) {
    if (PREFERENCE_KEYS.has(row.setting_key)) preferences[row.setting_key as NotificationPreferenceKey] = row.enabled;
  }
  return preferences;
}

/** 내 알림 하나를 켜고 끈다. 같은 값을 다시 보내도 결과가 같다(다시 시도 안전). */
export async function setNotificationPreference(storeId: string, userId: string, key: NotificationPreferenceKey, enabled: boolean): Promise<void> {
  if (!storeId || !userId || !PREFERENCE_KEYS.has(key)) throw new UserFacingError('알림 설정을 다시 열어 주세요.');
  const { error } = await supabase.from('notification_user_settings').upsert(
    { store_id: storeId, user_id: userId, setting_key: key, enabled, updated_at: new Date().toISOString() },
    { onConflict: 'store_id,user_id,setting_key' },
  );
  if (error) throw missingPreferences(error) ? new UserFacingError(PREFERENCES_UPDATE_MESSAGE) : new Error(error.message);
}

/** 내가 꺼 둔 알림을 뺀 목록. 목록과 안 읽은 수가 같은 결과를 쓴다. */
export function filterByPreferences(notifications: AppNotification[], preferences: NotificationPreferences): AppNotification[] {
  return notifications.filter(notification => {
    const key = preferenceKeyOf(notification);
    return key === null || preferences[key];
  });
}

/** 알림 화면·탭 배지가 읽는 목록. 사람별 설정 표가 아직 없는 서버면 모두 켜짐으로 보여 준다(그 밖의 오류는 그대로 실패). */
export async function getMyNotifications(storeId: string, userId: string, allowFinancial: boolean): Promise<AppNotification[]> {
  const [notifications, preferences] = await Promise.all([
    getNotifications(storeId, undefined, allowFinancial),
    getNotificationPreferences(storeId, userId).catch((error: unknown) => {
      if (error instanceof UserFacingError && error.message === PREFERENCES_UPDATE_MESSAGE) return defaultPreferences();
      throw error;
    }),
  ]);
  return filterByPreferences(notifications, preferences);
}

/**
 * dedupe_key 기준으로 중복 없이 알림을 만든다. 이미 있으면 조용히 무시한다.
 * 받을지 말지는 사람마다 다르므로(2026-12-03, 질문함 #32) 매장 설정으로 막지 않고, 각자 목록에서 settingKey로 거른다.
 */
export async function notifyIfEnabled(input: {
  storeId: string;
  settingKey: NotificationPreferenceKey;
  category: NotificationCategory;
  type: string;
  title: string;
  message: string;
  dedupeKey: string;
}): Promise<void> {
  await supabase.from('notifications').upsert(
    {
      store_id: input.storeId,
      category: input.category,
      type: input.type,
      title: input.title,
      message: input.message,
      dedupe_key: input.dedupeKey,
    },
    { onConflict: 'store_id,dedupe_key', ignoreDuplicates: true },
  );
}
