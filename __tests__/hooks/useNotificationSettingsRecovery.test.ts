import { act, renderHook, waitFor } from '@testing-library/react-native';
import { notifyManager } from '@tanstack/react-query';
import { useNotificationSettings } from '../../lib/hooks/useNotificationSettings';
import { clearQueryData } from '../../lib/query/client';
import { queryClient } from '../../lib/query';

const mockRead = jest.fn(), mockWrite = jest.fn();
let mockStoreId = 's1';
let mockPreviewMode = 'self';
let mockManager = true;
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({
  store: { id: mockStoreId }, user: { id: 'u' }, realRole: 'admin', currentRole: 'admin', canReadFinancials: true, memberRoles: {},
  canManageStore: mockManager, devPreviewMode: mockPreviewMode,
}) }));
jest.mock('../../lib/services/notifications', () => ({
  ...jest.requireActual('../../lib/services/notifications'),
  getNotificationPreferences: (...args: unknown[]) => mockRead(...args),
  setNotificationPreference: (...args: unknown[]) => mockWrite(...args),
}));
function deferred<T>() { let resolve!: (v: T) => void; let reject!: (e: Error) => void; const promise = new Promise<T>((r, j) => { resolve = r; reject = j; }); return { resolve, reject, promise }; }
const all = { stock_low: true, attendance: true, member_requests: true, board_notice: true, board_suggest: true, board_change: true, board_comment: true, shift_cover: true };

beforeAll(() => { notifyManager.setNotifyFunction(callback => { act(() => callback()); }); });
afterAll(() => { notifyManager.setNotifyFunction(callback => callback()); });
beforeEach(async () => {
  await act(async () => { await clearQueryData(); });
  mockStoreId = 's1'; mockPreviewMode = 'self'; mockManager = true;
  mockRead.mockReset().mockResolvedValue(all); mockWrite.mockReset().mockResolvedValue(undefined);
});
afterEach(async () => { await act(async () => { await clearQueryData(); }); });

it('사장·점장은 건의·출퇴근·매장 참여까지, 직원·파트는 공지·매장 변경·댓글·품절 임박·대타만 고른다', async () => {
  const { result, rerender } = renderHook(() => useNotificationSettings());
  await waitFor(() => expect(result.current.preferences).toEqual(all));
  expect(result.current.defs.map(def => def.key)).toEqual(['board_notice', 'board_suggest', 'board_change', 'board_comment', 'stock_low', 'attendance', 'shift_cover', 'member_requests']);
  mockManager = false; rerender({});
  expect(result.current.defs.map(def => def.key)).toEqual(['board_notice', 'board_change', 'board_comment', 'stock_low', 'shift_cover']);
  expect(mockRead).toHaveBeenCalledWith('s1', 'u');
});

it('조회 실패면 기본값 스위치 대신 오류를 보이고 다시 읽어 복구한다', async () => {
  mockRead.mockRejectedValueOnce(new Error('offline'));
  const { result } = renderHook(() => useNotificationSettings());
  await waitFor(() => expect(result.current.error).toBeTruthy());
  expect(result.current.preferences).toBeNull();
  await act(async () => { await result.current.toggle('stock_low', false); });
  expect(mockWrite).not.toHaveBeenCalled();
  await act(async () => { await result.current.refetch(); });
  await waitFor(() => expect(result.current).toMatchObject({ error: null, preferences: all }));
});

it('스위치마다 바로 저장하고 그 줄에 저장 중·저장함을 보인다', async () => {
  const pending = deferred<void>(); mockWrite.mockReturnValueOnce(pending.promise);
  const { result } = renderHook(() => useNotificationSettings());
  await waitFor(() => expect(result.current.preferences).toEqual(all));
  let write!: Promise<void>;
  await act(async () => { write = result.current.toggle('stock_low', false); });
  expect(result.current.rows.stock_low).toEqual({ status: 'saving' });
  await waitFor(() => expect(result.current.preferences?.stock_low).toBe(false));
  // 같은 줄 연타는 하나만 저장한다.
  await act(async () => { await result.current.toggle('stock_low', true); });
  expect(mockWrite).toHaveBeenCalledTimes(1);
  await act(async () => { pending.resolve(); await write; });
  expect(mockWrite).toHaveBeenCalledWith('s1', 'u', 'stock_low', false);
  expect(result.current.rows.stock_low).toEqual({ status: 'saved' });
  expect(result.current.rows.attendance).toBeUndefined();
});

it('저장 실패면 그 줄에 다시 시도를 남기고 실제 값을 다시 읽는다', async () => {
  const { result } = renderHook(() => useNotificationSettings());
  await waitFor(() => expect(result.current.preferences).toEqual(all));
  mockWrite.mockRejectedValueOnce(new Error('offline'));
  await act(async () => { await result.current.toggle('attendance', false); });
  expect(result.current.rows.attendance).toEqual({ status: 'failed', enabled: false });
  await waitFor(() => expect(result.current.preferences?.attendance).toBe(true));
  expect(mockRead).toHaveBeenCalledTimes(2);
  await act(async () => { await result.current.toggle('attendance', false); });
  expect(result.current.rows.attendance).toEqual({ status: 'saved' });
});

it('저장하면 알림 목록 캐시를 무효화해 꺼 둔 알림이 목록·배지에서 빠지게 한다', async () => {
  const { result } = renderHook(() => useNotificationSettings());
  await waitFor(() => expect(result.current.preferences).toEqual(all));
  const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
  await act(async () => { await result.current.toggle('stock_low', false); });
  const keys = invalidate.mock.calls.map(([filters]) => JSON.stringify(filters?.queryKey));
  expect(keys.some(key => key.endsWith('"s1","notifications","list"]'))).toBe(true);
  expect(keys.some(key => key.endsWith('"s1","notifications","unread"]'))).toBe(true);
  invalidate.mockRestore();
});

it('역할 미리보기 중에는 저장하지 않는다', async () => {
  mockPreviewMode = 'part_timer';
  const { result } = renderHook(() => useNotificationSettings());
  await waitFor(() => expect(result.current.preferences).toEqual(all));
  expect(result.current.canSave).toBe(false);
  await act(async () => { await result.current.toggle('stock_low', false); });
  expect(mockWrite).not.toHaveBeenCalled();
});

it('매장을 바꾸면 이전 매장 줄 상태가 새 매장에 남지 않는다', async () => {
  const { result, rerender } = renderHook(() => useNotificationSettings());
  await waitFor(() => expect(result.current.preferences).toEqual(all));
  await act(async () => { await result.current.toggle('stock_low', false); });
  expect(result.current.rows.stock_low).toEqual({ status: 'saved' });
  mockStoreId = 's2'; rerender({});
  expect(result.current.rows).toEqual({});
  await waitFor(() => expect(mockRead).toHaveBeenLastCalledWith('s2', 'u'));
});

it('저장에 성공하면 알림 목록(탭 배지 포함)을 무효화해 새 설정으로 다시 읽는다', async () => {
  const cancel = jest.spyOn(queryClient, 'cancelQueries');
  const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
  const { result } = renderHook(() => useNotificationSettings());
  await waitFor(() => expect(result.current.preferences).toEqual(all));
  await act(async () => { await result.current.toggle('stock_low', false); });
  for (const part of ['list', 'unread']) {
    const call = invalidate.mock.calls.find(([filters]) => (filters?.queryKey as unknown[] | undefined)?.at(-1) === part);
    expect(call?.[0]).toEqual(expect.objectContaining({ exact: true }));
    expect((call?.[0]?.queryKey as unknown[]).slice(2)).toEqual(['s1', 'notifications', part]);
    const invalidateOrder = invalidate.mock.invocationCallOrder[invalidate.mock.calls.indexOf(call!)];
    const cancelOrder = cancel.mock.invocationCallOrder[cancel.mock.calls.findIndex(([filters]) => (filters?.queryKey as unknown[] | undefined)?.at(-1) === part)];
    expect(cancelOrder).toBeLessThan(invalidateOrder);
  }
  cancel.mockRestore(); invalidate.mockRestore();
});
it('저장에 실패하면 알림 목록은 건드리지 않는다', async () => {
  mockWrite.mockRejectedValueOnce(new Error('offline'));
  const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
  const { result } = renderHook(() => useNotificationSettings());
  await waitFor(() => expect(result.current.preferences).toEqual(all));
  await act(async () => { await result.current.toggle('stock_low', false); });
  expect(invalidate.mock.calls.some(([filters]) => ['list', 'unread'].includes(String((filters?.queryKey as unknown[] | undefined)?.at(-1))))).toBe(false);
  invalidate.mockRestore();
});
