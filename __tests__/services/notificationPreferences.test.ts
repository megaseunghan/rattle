jest.mock('../../lib/supabase', () => ({ supabase: { from: jest.fn() } }));
import { supabase } from '../../lib/supabase';
import {
  filterByPreferences, getMyNotifications, getNotificationPreferences, notifyIfEnabled, preferenceKeyOf, setNotificationPreference,
  PREFERENCES_UPDATE_MESSAGE,
} from '../../lib/services/notifications';
import type { AppNotification } from '../../types';

const responses: Record<string, any[]> = {};
const chains: any[] = [];
const row = (id: string, category: AppNotification['category'], type = 'x') => ({ id, store_id: 's', category, type, is_read: false, message: id, notification_dismissals: [] });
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
});

it('꺼 둔 종류만 목록에서 뺀다', () => {
  const items = [row('a', 'stock'), row('b', 'attendance'), row('c', 'members'), row('d', 'sales')] as unknown as AppNotification[];
  expect(filterByPreferences(items, { stock_low: false, attendance: true, member_requests: false }).map(n => n.id)).toEqual(['b', 'd']);
});

it('내 설정만 읽고, 저장한 적 없는 항목은 켜짐으로 본다', async () => {
  responses.notification_user_settings = [{ data: [{ setting_key: 'attendance', enabled: false }, { setting_key: 'old_key', enabled: false }], error: null }];
  expect(await getNotificationPreferences('s', 'u')).toEqual({ stock_low: true, attendance: false, member_requests: true });
  expect(chains[0].eq).toHaveBeenCalledWith('store_id', 's');
  expect(chains[0].eq).toHaveBeenCalledWith('user_id', 'u');
});

it('저장은 내 행 하나를 같은 키로 덮어쓴다', async () => {
  await setNotificationPreference('s', 'u', 'stock_low', false);
  expect(chains[0].upsert).toHaveBeenCalledWith(expect.objectContaining({ store_id: 's', user_id: 'u', setting_key: 'stock_low', enabled: false }),
    { onConflict: 'store_id,user_id,setting_key' });
});

it('목록은 내 설정으로 거르고, 설정 표가 아직 없는 서버면 모두 보여 준다', async () => {
  responses.notifications = [{ data: [row('a', 'stock'), row('b', 'attendance', 'attendance_device_changed')], error: null }];
  responses.notification_user_settings = [{ data: [{ setting_key: 'stock_low', enabled: false }], error: null }];
  expect((await getMyNotifications('s', 'u', true)).map(n => n.id)).toEqual(['b']);

  responses.notifications = [{ data: [row('a', 'stock')], error: null }];
  responses.notification_user_settings = [{ data: null, error: { code: 'PGRST205', message: "Could not find the table 'public.notification_user_settings'" } }];
  expect((await getMyNotifications('s', 'u', true)).map(n => n.id)).toEqual(['a']);
  responses.notification_user_settings = [{ data: null, error: { code: '42P01', message: 'relation "notification_user_settings" does not exist' } }];
  await expect(getNotificationPreferences('s', 'u')).rejects.toThrow(PREFERENCES_UPDATE_MESSAGE);
});

it('권한·연결 오류는 호환으로 넘기지 않고 목록 조회를 실패시킨다', async () => {
  responses.notifications = [{ data: [row('a', 'stock')], error: null }];
  responses.notification_user_settings = [{ data: null, error: { code: '42501', message: 'permission denied for table notification_user_settings' } }];
  await expect(getMyNotifications('s', 'u', true)).rejects.toThrow('permission denied');
});

it('품절 임박 알림은 매장 설정을 읽지 않고 바로 만든다(받을지는 사람마다 거름)', async () => {
  await notifyIfEnabled({ storeId: 's', settingKey: 'stock_low', category: 'stock', type: 'low_stock', title: '품절 임박', message: 'm', dedupeKey: 'k' });
  expect((supabase.from as jest.Mock).mock.calls.map(([table]) => table)).toEqual(['notifications']);
  expect(chains[0].upsert).toHaveBeenCalledWith(expect.objectContaining({ store_id: 's', dedupe_key: 'k' }), { onConflict: 'store_id,dedupe_key', ignoreDuplicates: true });
});
