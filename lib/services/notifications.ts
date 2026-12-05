import { supabase } from '../supabase';
import { AppNotification, NotificationCategory, ScheduleNotificationType } from '../../types';
import { UserFacingError } from '../utils/error';

/** 사람마다 켜고 끄는 알림(질문함 #32, 권한 표 ④). 실제로 오는 알림만 둔다. 행이 없으면 켜짐. */
export type NotificationPreferenceKey = 'stock_low' | 'attendance' | 'member_requests' | 'board_notice' | 'board_suggest' | 'board_change' | 'board_comment' | 'shift_cover';
export type NotificationPreferences = Record<NotificationPreferenceKey, boolean>;

export interface NotificationPreferenceDef {
  key: NotificationPreferenceKey;
  group: '게시판' | '재고' | '근무' | '매장 참여';
  label: string;
  description: string;
  /** 사장·점장만 받는 알림(근태 소식·매장 참여 요청은 서버가 관리자에게만 보여 준다). */
  managersOnly: boolean;
}

export const NOTIFICATION_PREFERENCE_DEFS: readonly NotificationPreferenceDef[] = [
  // 게시판(2026-12-05): 꺼 두면 앱 알림과 휴대폰 알림을 둘 다 받지 않는다(서버가 알림을 만들 때 뺀다).
  { key: 'board_notice', group: '게시판', label: '공지', description: '새 공지가 올라오면 알려 줘요', managersOnly: false },
  { key: 'board_suggest', group: '게시판', label: '건의', description: '직원이 건의를 올리면 알려 줘요', managersOnly: true },
  { key: 'board_change', group: '게시판', label: '매장 변경', description: '매장에서 바뀐 것이 올라오면 알려 줘요', managersOnly: false },
  { key: 'board_comment', group: '게시판', label: '댓글', description: '내 글에 댓글이, 내 댓글에 답글이 달리면 알려 줘요', managersOnly: false },
  { key: 'stock_low', group: '재고', label: '품절 임박', description: '안전 수량 아래로 떨어지면 알려 줘요', managersOnly: false },
  { key: 'attendance', group: '근무', label: '출퇴근 확인', description: '퇴근 기록이 빠졌거나, 인건비 기록에 실패했거나, 직원이 출퇴근 휴대폰을 등록하거나 바꾸려고 할 때', managersOnly: true },
  // 대타(20261206110000·150000): 꺼 두면 대타 휴대폰 알림만 받지 않는다. 앱 안 알림과 내 근무 카드는 그대로 보인다.
  { key: 'shift_cover', group: '근무', label: '대타', description: '동료가 대타를 구하거나 대타가 정해지면 휴대폰 알림을 보내요', managersOnly: false },
  { key: 'member_requests', group: '매장 참여', label: '매장 참여 요청', description: '새 직원이 참여 코드로 신청했을 때', managersOnly: true },
];

const PREFERENCE_KEYS = new Set<string>(NOTIFICATION_PREFERENCE_DEFS.map(def => def.key));

/** 알림이 어느 설정을 따르는지. 매출·손익처럼 설정이 없는 종류는 null(항상 보인다). */
export function preferenceKeyOf(notification: Pick<AppNotification, 'category'> & { type?: string }): NotificationPreferenceKey | null {
  if (notification.category === 'board') return BOARD_PREFERENCE_BY_TYPE[notification.type ?? ''] ?? null;
  if (notification.category === 'stock') return 'stock_low';
  if (notification.category === 'attendance') return 'attendance';
  if (notification.category === 'members') return 'member_requests';
  return null;
}

/** 게시판 알림 종류(type) → 설정. 댓글과 답글은 한 설정을 따른다. */
const BOARD_PREFERENCE_BY_TYPE: Readonly<Record<string, NotificationPreferenceKey>> = {
  board_notice: 'board_notice', board_suggest: 'board_suggest', board_change: 'board_change',
  board_comment: 'board_comment', board_reply: 'board_comment',
};

/**
 * 근무 알림(category 'schedule', 20261206110000·20261206140000): 서버가 만들고 받는 사람을 정한다(앱은 만들지 않는다).
 * 대타를 구해요·수락했어요·급여 정정을 확인해 주세요는 직원 본인에게, 대타가 정해졌어요·동의하지 않았어요는 사장·점장에게 온다.
 * 사람별 끄기 키 'shift_cover'(알림 설정의 '대타')는 서버가 휴대폰 알림에만 쓴다(앱 안 알림은 그대로 보인다). 그래서 preferenceKeyOf는 null이다.
 */
export const SCHEDULE_NOTIFICATION_TYPES: readonly ScheduleNotificationType[] = [
  'cover_requested', 'cover_accepted', 'cover_filled', 'pay_change_requested', 'pay_change_declined',
];
const STAFF_SCHEDULE_TYPES: ReadonlySet<string> = new Set<ScheduleNotificationType>(['cover_requested', 'cover_accepted', 'pay_change_requested']);

export function isScheduleNotificationType(type: unknown): type is ScheduleNotificationType {
  return typeof type === 'string' && (SCHEDULE_NOTIFICATION_TYPES as readonly string[]).includes(type);
}

/** 근무 알림을 눌렀을 때 갈 곳: 직원 본인 알림은 내 근무 탭('work'), 사장·점장 알림은 알림 화면('notifications'). */
export function scheduleNotificationDestination(type: ScheduleNotificationType): 'work' | 'notifications' {
  return STAFF_SCHEDULE_TYPES.has(type) ? 'work' : 'notifications';
}

/** 근태 알림은 서버가 만드는 종류만 보여 준다(기기 바뀜은 2026-12-03 권한 표: 사장·점장에게 알림). */
const SHOWN_ATTENDANCE_TYPES = ['attendance_missing_checkout', 'attendance_labor_failed', 'attendance_device_changed'] as const;
const SHOWN_ATTENDANCE_TYPE_SET = new Set<string>(SHOWN_ATTENDANCE_TYPES);

/**
 * 알림 목록 한 번에 받는 개수(아키텍처 A3·RN P8, 2026-12-04). 예전에는 매장 알림 전체를 받아 매분 다시 읽었다.
 * 화면 한 장에 보이는 소식은 수십 건이므로 최근 50건을 받고 나머지는 '더 보기'로 이어 받는다.
 */
export const NOTIFICATION_PAGE_SIZE = 50;

type NotificationError = { code?: string; message?: string; details?: string; hint?: string };
const DISMISSAL_UPDATE_MESSAGE = '알림 삭제를 위한 서버 업데이트가 필요해요.';

function missingDismissals(error: NotificationError): boolean {
  const description = [error.message, error.details, error.hint].filter(Boolean).join(' ');
  if (!description.includes('notification_dismissals')) return false;
  return error.code === '42P01' || error.code === 'PGRST205'
    || (error.code === 'PGRST200' && description.includes('notifications'));
}

/** 이 사람이 볼 알림의 범위. 목록·안 읽은 수가 같은 조건을 서버 필터로 건다. */
export interface NotificationAudience {
  allowFinancial: boolean;
  canManageStore: boolean;
  preferences: NotificationPreferences;
}

export interface NotificationPage {
  items: AppNotification[];
  hasMore: boolean;
  /** 다음 '더 보기'가 시작할 서버 순번. 본인이 지운 알림은 서버 목록에서도 빠지므로 지울 때마다 하나씩 줄인다. */
  nextOffset: number;
}

/** 종류(category) 통째로 켜고 끄는 설정. 게시판은 한 종류 안에서 type별로 나뉘므로 여기 없다(hiddenBoardTypes). */
const CATEGORY_BY_PREFERENCE: Partial<Record<NotificationPreferenceKey, NotificationCategory>> = {
  stock_low: 'stock', attendance: 'attendance', member_requests: 'members',
};

/** 내가 꺼 둔 게시판 알림 종류(type). 끄기 전에 온 알림도 목록에서 빠진다. */
function hiddenBoardTypes(audience: NotificationAudience): string[] {
  return Object.entries(BOARD_PREFERENCE_BY_TYPE).filter(([, key]) => !audience.preferences[key]).map(([type]) => type).sort();
}

/** 손익 권한이 있어야 보이는 종류. 'profit'은 서버 정책(financial_notification_gate)에만 남은 예전 종류다. */
const FINANCIAL_CATEGORIES = ['sales', 'profit'] as const;

/** 이 사람에게 보이지 않는 종류. 손익 권한·관리자 여부·내가 꺼 둔 알림. */
function hiddenCategories(audience: NotificationAudience): string[] {
  const hidden = new Set<string>();
  if (!audience.allowFinancial) FINANCIAL_CATEGORIES.forEach(category => hidden.add(category));
  if (!audience.canManageStore) hidden.add('members');
  for (const [key, category] of Object.entries(CATEGORY_BY_PREFERENCE) as [NotificationPreferenceKey, NotificationCategory][]) {
    if (!audience.preferences[key]) hidden.add(category);
  }
  return [...hidden].sort();
}

/** 서버 필터로 거르지만 같은 조건을 한 번 더 건다(목록에 다른 종류가 섞이지 않게). */
function isVisible(notification: Pick<AppNotification, 'category' | 'type'>, hidden: readonly string[], hiddenTypes: readonly string[] = []): boolean {
  if (hidden.includes(notification.category) || hiddenTypes.includes(notification.type)) return false;
  return notification.category !== 'attendance' || SHOWN_ATTENDANCE_TYPE_SET.has(notification.type);
}

// supabase-js 필터 빌더의 공통 부분만 쓴다(목록·개수 조회가 같은 조건을 건다).
interface AudienceFilterable<T> {
  not(column: string, operator: string, value: string): T;
  or(filters: string): T;
}
function filterAudience<T extends AudienceFilterable<T>>(query: T, hidden: readonly string[], hiddenTypes: readonly string[] = []): T {
  const byCategory = hidden.length ? query.not('category', 'in', `(${hidden.join(',')})`) : query;
  const scoped = hiddenTypes.length ? byCategory.not('type', 'in', `(${hiddenTypes.join(',')})`) : byCategory;
  return scoped.or(`category.neq.attendance,type.in.(${SHOWN_ATTENDANCE_TYPES.join(',')})`);
}

/**
 * 알림 목록 한 쪽(최근 순 50건). 본인이 지운 알림·숨긴 근태 종류·볼 수 없는 종류는 서버에서 뺀다.
 * offset은 이전 쪽의 nextOffset. 51건을 물어 다음 쪽이 있는지 본다.
 */
export async function getNotificationPage(storeId: string, audience: NotificationAudience, offset = 0): Promise<NotificationPage> {
  const hidden = hiddenCategories(audience);
  const hiddenTypes = hiddenBoardTypes(audience);
  const load = (includeDismissals: boolean) => {
    let query = filterAudience(supabase.from('notifications')
      .select(includeDismissals ? '*, notification_dismissals(notification_id)' : '*')
      .eq('store_id', storeId), hidden, hiddenTypes);
    // 본인 숨김 표식(RLS로 내 것만 보임)이 없는 알림만.
    if (includeDismissals) query = query.is('notification_dismissals', null);
    return query.order('created_at', { ascending: false }).order('id', { ascending: false })
      .range(offset, offset + NOTIFICATION_PAGE_SIZE);
  };
  let result = await load(true);
  // An older server keeps its readable list until the additive migration is applied.
  // Permission and transport failures must never use this compatibility path.
  if (result.error && missingDismissals(result.error)) result = await load(false);
  if (result.error) throw new Error(result.error.message);
  const rows = (result.data ?? []) as unknown as (AppNotification & { notification_dismissals?: { notification_id: string }[] })[];
  const page = rows.slice(0, NOTIFICATION_PAGE_SIZE);
  return {
    items: page.filter(row => !row.notification_dismissals?.length && isVisible(row, hidden, hiddenTypes))
      .map(({ notification_dismissals: _dismissals, ...notification }) => notification),
    hasMore: rows.length > NOTIFICATION_PAGE_SIZE,
    nextOffset: offset + page.length,
  };
}

/** 탭 배지의 안 읽은 알림 수. 행은 받지 않고 개수만 센다(목록과 같은 조건). */
export async function countUnreadNotifications(storeId: string, audience: NotificationAudience): Promise<number> {
  const query = filterAudience(supabase.from('notifications')
    .select('id, notification_dismissals(notification_id)', { count: 'exact', head: true })
    .eq('store_id', storeId).eq('is_read', false), hiddenCategories(audience), hiddenBoardTypes(audience));
  const { count, error } = await query.is('notification_dismissals', null);
  if (error) throw new Error(error.message || '알림 개수를 확인하지 못했어요.');
  // 개수를 받지 못한 응답을 '알림 없음(0)'으로 바꾸지 않는다.
  if (typeof count !== 'number') throw new Error('알림 개수를 확인하지 못했어요.');
  return count;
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
  return { stock_low: true, attendance: true, member_requests: true, board_notice: true, board_suggest: true, board_change: true, board_comment: true, shift_cover: true };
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

/** 설정 읽기 실패가 '설정 표가 아직 없는 서버'면 모두 켜짐으로 본다. 그 밖의 오류(권한·연결)는 그대로 던진다. */
export function preferencesOrDefault(error: unknown): NotificationPreferences {
  if (error instanceof UserFacingError && error.message === PREFERENCES_UPDATE_MESSAGE) return defaultPreferences();
  throw error;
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
