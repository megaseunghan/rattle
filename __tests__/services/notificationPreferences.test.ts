jest.mock('../../lib/supabase', () => ({ supabase: { from: jest.fn() } }));
import { supabase } from '../../lib/supabase';
import {
  getNotificationPreferences, notifyIfEnabled, preferenceKeyOf, preferencesOrDefault, setNotificationPreference,
  PREFERENCES_UPDATE_MESSAGE,
} from '../../lib/services/notifications';

const responses: Record<string, any[]> = {};
const chains: any[] = [];
beforeEach(() => {
  jest.clearAllMocks(); chains.length = 0;
  for (const key of Object.keys(responses)) delete responses[key];
  (supabase.from as jest.Mock).mockImplementation((table: string) => {
    const chain: any = { table };
    for (const method of ['select', 'eq', 'neq', 'order', 'upsert']) chain[method] = jest.fn().mockReturnValue(chain);
    chain.then = (resolve: any, reject: any) => Promise.resolve((responses[table] ?? []).shift() ?? { data: [], error: null }).then(resolve, reject);
    chains.push(chain); return chain;
  });
});

it('알림 종류마다 따르는 설정을 정한다(매출은 설정 없음)', () => {
  expect(preferenceKeyOf({ category: 'stock' })).toBe('stock_low');
  expect(preferenceKeyOf({ category: 'attendance' })).toBe('attendance');
  expect(preferenceKeyOf({ category: 'members' })).toBe('member_requests');
  expect(preferenceKeyOf({ category: 'sales' })).toBeNull();
  expect(preferenceKeyOf({ category: 'board', type: 'board_notice' })).toBe('board_notice');
  expect(preferenceKeyOf({ category: 'board', type: 'board_reply' })).toBe('board_comment');
  expect(preferenceKeyOf({ category: 'board', type: 'unknown' })).toBeNull();
});

it('내 설정만 읽고, 저장한 적 없는 항목은 켜짐으로 본다', async () => {
  responses.notification_user_settings = [{ data: [{ setting_key: 'attendance', enabled: false }, { setting_key: 'old_key', enabled: false }], error: null }];
  expect(await getNotificationPreferences('s', 'u')).toEqual({ stock_low: true, attendance: false, member_requests: true, board_notice: true, board_suggest: true, board_change: true, board_comment: true, shift_cover: true });
  expect(chains[0].eq).toHaveBeenCalledWith('store_id', 's');
  expect(chains[0].eq).toHaveBeenCalledWith('user_id', 'u');
});

it('저장은 내 행 하나를 같은 키로 덮어쓴다', async () => {
  await setNotificationPreference('s', 'u', 'stock_low', false);
  expect(chains[0].upsert).toHaveBeenCalledWith(expect.objectContaining({ store_id: 's', user_id: 'u', setting_key: 'stock_low', enabled: false }),
    { onConflict: 'store_id,user_id,setting_key' });
});

it('설정 표가 아직 없는 서버면 모두 켜짐으로 보고, 그 밖의 오류는 그대로 실패한다', async () => {
  responses.notification_user_settings = [{ data: null, error: { code: 'PGRST205', message: "Could not find the table 'public.notification_user_settings'" } }];
  expect(await getNotificationPreferences('s', 'u').catch(preferencesOrDefault)).toEqual({ stock_low: true, attendance: true, member_requests: true, board_notice: true, board_suggest: true, board_change: true, board_comment: true, shift_cover: true });
  responses.notification_user_settings = [{ data: null, error: { code: '42P01', message: 'relation "notification_user_settings" does not exist' } }];
  await expect(getNotificationPreferences('s', 'u')).rejects.toThrow(PREFERENCES_UPDATE_MESSAGE);
  responses.notification_user_settings = [{ data: null, error: { code: '42501', message: 'permission denied for table notification_user_settings' } }];
  await expect(getNotificationPreferences('s', 'u').catch(preferencesOrDefault)).rejects.toThrow('permission denied');
});

it('품절 임박 알림은 매장 설정을 읽지 않고 바로 만든다(받을지는 사람마다 거름)', async () => {
  await notifyIfEnabled({ storeId: 's', settingKey: 'stock_low', category: 'stock', type: 'low_stock', title: '품절 임박', message: 'm', dedupeKey: 'k' });
  expect((supabase.from as jest.Mock).mock.calls.map(([table]) => table)).toEqual(['notifications']);
  expect(chains[0].upsert).toHaveBeenCalledWith(expect.objectContaining({ store_id: 's', dedupe_key: 'k' }), { onConflict: 'store_id,dedupe_key', ignoreDuplicates: true });
});

it('대타 휴대폰 알림 끄기 항목이 근무 묶음에 있고, 직원도 고를 수 있어요', () => {
  const { NOTIFICATION_PREFERENCE_DEFS, preferenceKeyOf } = jest.requireActual('../../lib/services/notifications') as typeof import('../../lib/services/notifications');
  const def = NOTIFICATION_PREFERENCE_DEFS.find(item => item.key === 'shift_cover');
  expect(def).toMatchObject({ group: '근무', label: '대타', managersOnly: false });
  // 앱 안 근무 알림은 이 설정으로 숨기지 않는다(서버가 휴대폰 알림에만 쓴다).
  expect(preferenceKeyOf({ category: 'schedule', type: 'cover_requested' } as never)).toBeNull();
});
