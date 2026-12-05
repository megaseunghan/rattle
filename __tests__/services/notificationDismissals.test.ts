jest.mock('../../lib/supabase', () => ({ supabase: { from: jest.fn(), auth: { getUser: jest.fn() } } }));
import { supabase } from '../../lib/supabase';
import { countUnreadNotifications, dismissNotification, getNotificationPage, NOTIFICATION_PAGE_SIZE } from '../../lib/services/notifications';
const responses: any[] = [];
const chains: any[] = [];
const notice = { id: 'n1', store_id: 's', category: 'stock', type: 'low_stock', is_read: false, message: '재고 확인' };
const allOn = { stock_low: true, attendance: true, member_requests: true, board_notice: true, board_suggest: true, board_change: true, board_comment: true };
const owner = { allowFinancial: true, canManageStore: true, preferences: allOn };
beforeEach(() => {
 jest.clearAllMocks(); responses.length = 0; chains.length = 0;
 (supabase.auth.getUser as jest.Mock).mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
 (supabase.from as jest.Mock).mockImplementation((table: string) => {
  const chain: any = { table };
  for (const method of ['select', 'eq', 'neq', 'not', 'or', 'is', 'order', 'range', 'upsert']) chain[method] = jest.fn().mockReturnValue(chain);
  chain.maybeSingle = jest.fn(() => Promise.resolve(responses.shift()));
  chain.then = (resolve: any, reject: any) => Promise.resolve(responses.shift()).then(resolve, reject);
  chains.push(chain); return chain;
 });
});
it('최근 50건만 묻고, 본인이 지운 알림·숨긴 근태 종류는 서버에서 뺀다', async () => {
 responses.push({ data: [{ ...notice, notification_dismissals: [] }], error: null });
 expect(await getNotificationPage('s', owner)).toEqual({ items: [notice], hasMore: false, nextOffset: 1 });
 expect(chains[0].select).toHaveBeenCalledWith('*, notification_dismissals(notification_id)');
 expect(chains[0].eq).toHaveBeenCalledWith('store_id', 's');
 expect(chains[0].is).toHaveBeenCalledWith('notification_dismissals', null);
 expect(chains[0].or).toHaveBeenCalledWith('category.neq.attendance,type.in.(attendance_missing_checkout,attendance_labor_failed,attendance_device_changed)');
 expect(chains[0].not).not.toHaveBeenCalled();
 expect(chains[0].order).toHaveBeenNthCalledWith(1, 'created_at', { ascending: false });
 expect(chains[0].order).toHaveBeenNthCalledWith(2, 'id', { ascending: false });
 expect(chains[0].range).toHaveBeenCalledWith(0, NOTIFICATION_PAGE_SIZE);
});
it('51건이 오면 50건만 보이고 다음 쪽이 있다고 알린다. 다음 쪽은 nextOffset부터 묻는다', async () => {
 const rows = Array.from({ length: NOTIFICATION_PAGE_SIZE + 1 }, (_, i) => ({ ...notice, id: `n${i}`, notification_dismissals: [] }));
 responses.push({ data: rows, error: null });
 const page = await getNotificationPage('s', owner);
 expect(page.items).toHaveLength(NOTIFICATION_PAGE_SIZE); expect(page.hasMore).toBe(true); expect(page.nextOffset).toBe(50);
 responses.push({ data: [], error: null });
 expect(await getNotificationPage('s', owner, 50)).toEqual({ items: [], hasMore: false, nextOffset: 50 });
 expect(chains[1].range).toHaveBeenCalledWith(50, 100);
});
it('손익 권한·관리자 여부·내가 꺼 둔 알림은 서버 필터로 뺀다', async () => {
 responses.push({ data: [], error: null });
 await getNotificationPage('s', { allowFinancial: false, canManageStore: false, preferences: { ...allOn, stock_low: false } });
 expect(chains[0].not).toHaveBeenCalledWith('category', 'in', '(members,profit,sales,stock)');
});
it('꺼 둔 게시판 알림은 종류(type)로 빼고, 댓글 설정은 댓글과 답글을 함께 뺀다(목록·안 읽은 수 같은 조건)', async () => {
 const audience = { ...owner, preferences: { ...allOn, board_comment: false, board_suggest: false } };
 responses.push({ data: [
  { ...notice, id: 'b1', category: 'board', type: 'board_notice', notification_dismissals: [] },
  { ...notice, id: 'b2', category: 'board', type: 'board_reply', notification_dismissals: [] },
 ], error: null });
 const page = await getNotificationPage('s', audience);
 expect(chains[0].not).toHaveBeenCalledWith('type', 'in', '(board_comment,board_mention,board_reply,board_suggest)');
 expect(chains[0].not).not.toHaveBeenCalledWith('category', 'in', expect.anything());
 expect(page.items.map(n => n.id)).toEqual(['b1']);
 responses.push({ count: 1, error: null });
 await countUnreadNotifications('s', audience);
 expect(chains[1].not).toHaveBeenCalledWith('type', 'in', '(board_comment,board_mention,board_reply,board_suggest)');
});
it('서버가 걸러도 같은 조건을 한 번 더 건다(지운 표식·숨긴 근태 종류)', async () => {
 responses.push({ data: [{ ...notice, notification_dismissals: [{ notification_id: 'n1' }] }, { ...notice, id: 'old', category: 'attendance', type: 'late', notification_dismissals: [] }, { ...notice, id: 'n2', notification_dismissals: [] }], error: null });
 const page = await getNotificationPage('s', owner);
 expect(page.items.map(n => n.id)).toEqual(['n2']);
 expect(page.nextOffset).toBe(3);
});
it('정확히 새 관계가 없는 서버만 기존 목록으로 호환 조회한다', async () => {
 responses.push({ data: null, error: { code: 'PGRST200', message: "Could not find a relationship between 'notifications' and 'notification_dismissals'" } }, { data: [notice], error: null });
 expect((await getNotificationPage('s', owner)).items).toEqual([notice]);
 expect(chains[1].select).toHaveBeenCalledWith('*');
 expect(chains[1].is).not.toHaveBeenCalled();
});
it.each([
 { code: '42501', message: 'permission denied notification_dismissals' },
 { code: 'PGRST200', message: 'missing unrelated relation' },
 { code: '42P01', message: 'relation notifications does not exist' },
 { message: 'network failed' },
])('다른 조회 실패는 호환 우회하지 않는다: %j', async error => {
 responses.push({ data: null, error });
 await expect(getNotificationPage('s', owner)).rejects.toThrow(error.message);
 expect(supabase.from).toHaveBeenCalledTimes(1);
});
it('안 읽은 수는 행을 받지 않고 개수만 센다(목록과 같은 조건)', async () => {
 responses.push({ data: null, count: 7, error: null });
 expect(await countUnreadNotifications('s', { ...owner, canManageStore: false })).toBe(7);
 expect(chains[0].select).toHaveBeenCalledWith('id, notification_dismissals(notification_id)', { count: 'exact', head: true });
 expect(chains[0].eq).toHaveBeenCalledWith('store_id', 's');
 expect(chains[0].eq).toHaveBeenCalledWith('is_read', false);
 expect(chains[0].is).toHaveBeenCalledWith('notification_dismissals', null);
 expect(chains[0].not).toHaveBeenCalledWith('category', 'in', '(members)');
 expect(chains[0].or).toHaveBeenCalledWith(expect.stringContaining('category.neq.attendance'));
 expect(chains[0].range).not.toHaveBeenCalled();
});
it('개수를 받지 못하면 0으로 바꾸지 않고 실패한다', async () => {
 responses.push({ data: null, count: null, error: null });
 await expect(countUnreadNotifications('s', owner)).rejects.toThrow('알림 개수');
 responses.push({ data: null, count: null, error: { code: '42501', message: 'permission denied' } });
 await expect(countUnreadNotifications('s', owner)).rejects.toThrow('permission denied');
});
it('삭제는 본인 표식만 추가하고 서버 확인 후 완료한다', async () => {
 responses.push({ error: null }, { data: { notification_id: 'n1' }, error: null });
 await dismissNotification('s', 'u1', 'n1');
 expect(chains[0].table).toBe('notification_dismissals');
 expect(chains[0].upsert).toHaveBeenCalledWith({ store_id: 's', user_id: 'u1', notification_id: 'n1' }, { onConflict: 'user_id,notification_id', ignoreDuplicates: true });
 expect(chains[1].eq).toHaveBeenCalledWith('user_id', 'u1');
 expect(chains[1].eq).toHaveBeenCalledWith('store_id', 's');
 expect(chains[1].eq).toHaveBeenCalledWith('notification_id', 'n1');
});
it('계정이 바뀌면 삭제 요청을 보내지 않는다', async () => {
 await expect(dismissNotification('s', 'other', 'n1')).rejects.toThrow('계정이 변경');
 expect(supabase.from).not.toHaveBeenCalled();
});
it('새 SQL 미적용 삭제는 서버 업데이트 필요를 명시한다', async () => {
 responses.push({ error: { code: 'PGRST205', message: "Could not find the table 'public.notification_dismissals'" } });
 await expect(dismissNotification('s', 'u1', 'n1')).rejects.toThrow('알림 삭제를 위한 서버 업데이트가 필요해요.');
});
it('응답 유실·권한 거절·확인 불가를 성공으로 바꾸지 않는다', async () => {
 responses.push({ error: null }, { data: null, error: null });
 await expect(dismissNotification('s', 'u1', 'n1')).rejects.toThrow('삭제 결과');
 responses.push({ error: { code: '42501', message: 'permission denied' } });
 await expect(dismissNotification('s', 'u1', 'n1')).rejects.toThrow('permission denied');
});
