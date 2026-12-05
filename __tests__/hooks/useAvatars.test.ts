import { act, renderHook, waitFor } from '@testing-library/react-native';
import { notifyManager } from '@tanstack/react-query';
import { useAvatarSources, useMyAvatar } from '../../lib/hooks/useAvatars';
import { clearQueryData, queryClient } from '../../lib/query/client';

const mockGetSources = jest.fn(), mockUpload = jest.fn(), mockRemove = jest.fn();
let mockPreview = 'self';
let mockUser: { id: string } | null = { id: 'me' };
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({
  store: { id: 'store-1' }, user: mockUser, realRole: 'member', currentRole: 'member', devPreviewMode: mockPreview, canReadFinancials: false,
}) }));
jest.mock('../../lib/services/avatars', () => ({
  getAvatarSources: (...args: unknown[]) => mockGetSources(...args),
  uploadMyAvatar: (...args: unknown[]) => mockUpload(...args),
  removeMyAvatar: (...args: unknown[]) => mockRemove(...args),
}));

const photo = (id: string, version = 1) => ({ uri: `https://signed/${id}`, cacheKey: `avatar:${id}:${version}` });

beforeAll(() => { notifyManager.setNotifyFunction(callback => { act(() => callback()); }); });
afterAll(() => { notifyManager.setNotifyFunction(callback => callback()); });
beforeEach(async () => {
  await act(async () => { await clearQueryData(); });
  jest.clearAllMocks(); mockPreview = 'self'; mockUser = { id: 'me' };
  mockGetSources.mockResolvedValue({ a: photo('a') });
  mockUpload.mockResolvedValue(2);
  mockRemove.mockResolvedValue(undefined);
});
afterEach(async () => { await act(async () => { await clearQueryData(); }); });

test('빈 ID는 건너뛰고 같은 사람은 한 번만, 정렬해 한 번에 받는다', async () => {
  const { result } = renderHook(() => useAvatarSources(['b', null, 'a', undefined, 'A', '']));
  await waitFor(() => expect(result.current('a')).toEqual(photo('a')));
  expect(mockGetSources).toHaveBeenCalledTimes(1);
  expect(mockGetSources).toHaveBeenCalledWith(['a', 'b']);
  expect(result.current('A')).toEqual(photo('a'));
});

test('사진이 없는 사람과 ID가 없는 사람(탈퇴)은 null이다', async () => {
  const { result } = renderHook(() => useAvatarSources(['a', 'b']));
  await waitFor(() => expect(result.current('a')).not.toBeNull());
  expect(result.current('b')).toBeNull();
  expect(result.current(null)).toBeNull();
  expect(result.current(undefined)).toBeNull();
});

test('아무도 없으면 받지 않는다', async () => {
  const { result } = renderHook(() => useAvatarSources([null, undefined]));
  await act(async () => { await Promise.resolve(); });
  expect(mockGetSources).not.toHaveBeenCalled();
  expect(result.current('a')).toBeNull();
});

test('조회에 실패해도 던지지 않고 모두 null이다(화면은 첫 글자로 둔다)', async () => {
  mockGetSources.mockRejectedValue(new Error('offline'));
  const { result } = renderHook(() => useAvatarSources(['a']));
  await waitFor(() => expect(mockGetSources).toHaveBeenCalled());
  await act(async () => { await Promise.resolve(); });
  expect(result.current('a')).toBeNull();
});

test('사람이 늘어 다시 받는 동안에도 보이던 사진을 그대로 둔다', async () => {
  let ids = ['a'];
  const { result, rerender } = renderHook(() => useAvatarSources(ids));
  await waitFor(() => expect(result.current('a')).not.toBeNull());
  let finish: (value: unknown) => void = () => {};
  mockGetSources.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  ids = ['a', 'c'];
  rerender({});
  expect(result.current('a')).toEqual(photo('a'));
  await act(async () => { finish({ a: photo('a'), c: photo('c') }); });
  await waitFor(() => expect(result.current('c')).toEqual(photo('c')));
});

test('내 사진을 바꾸면 모든 매장의 대표 이미지 캐시를 버리고 다시 받는다', async () => {
  mockGetSources.mockResolvedValue({ me: photo('me', 1) });
  const other = ['rattle', 'scope', 'store-2', 'avatar', 'x'];
  const board = ['rattle', 'scope', 'store-1', 'board', 'list'];
  queryClient.setQueryData(other, { x: photo('x') });
  queryClient.setQueryData(board, { posts: [] });
  const { result } = renderHook(() => useMyAvatar());
  await waitFor(() => expect(result.current.source).toEqual(photo('me', 1)));

  mockGetSources.mockResolvedValue({ me: photo('me', 2) });
  const bytes = new ArrayBuffer(4);
  await act(async () => { await result.current.change(bytes); });
  expect(mockUpload).toHaveBeenCalledWith('me', bytes);
  await waitFor(() => expect(result.current.source).toEqual(photo('me', 2)));
  expect(queryClient.getQueryState(other)?.isInvalidated).toBe(true);
  expect(queryClient.getQueryState(board)?.isInvalidated).toBe(false);
  expect(result.current.busy).toBe(false);
});

test('내 사진을 지우면 지운 뒤 다시 받는다', async () => {
  mockGetSources.mockResolvedValue({ me: photo('me', 1) });
  const { result } = renderHook(() => useMyAvatar());
  await waitFor(() => expect(result.current.source).not.toBeNull());
  mockGetSources.mockResolvedValue({});
  await act(async () => { await result.current.remove(); });
  expect(mockRemove).toHaveBeenCalledWith('me');
  await waitFor(() => expect(result.current.source).toBeNull());
});

test('역할 미리보기 중에는 올리지도 지우지도 않는다', async () => {
  mockPreview = 'employee';
  const { result } = renderHook(() => useMyAvatar());
  await expect(result.current.change(new ArrayBuffer(1))).rejects.toThrow();
  await expect(result.current.remove()).rejects.toThrow();
  expect(mockUpload).not.toHaveBeenCalled();
  expect(mockRemove).not.toHaveBeenCalled();
});

test('올리기에 실패하면 던지고, 서버 상태를 다시 받는다(파일만 바뀐 채 끝났을 수 있다)', async () => {
  mockGetSources.mockResolvedValue({ me: photo('me', 1) });
  const { result } = renderHook(() => useMyAvatar());
  await waitFor(() => expect(result.current.source).not.toBeNull());
  mockUpload.mockRejectedValue(new Error('offline'));
  await act(async () => { await expect(result.current.change(new ArrayBuffer(1))).rejects.toThrow('offline'); });
  await waitFor(() => expect(mockGetSources).toHaveBeenCalledTimes(2));
  expect(result.current.source).toEqual(photo('me', 1));
  expect(result.current.busy).toBe(false);
});

test('앞선 저장이 끝나기 전에 또 부르면 성공처럼 끝내지 않고 던진다', async () => {
  let finish: (version: number) => void = () => undefined;
  mockUpload.mockImplementation(() => new Promise<number>(resolve => { finish = resolve; }));
  const { result } = renderHook(() => useMyAvatar());
  let first: Promise<void> = Promise.resolve();
  await act(async () => { first = result.current.change(new ArrayBuffer(1)); });
  await expect(result.current.change(new ArrayBuffer(1))).rejects.toThrow('AVATAR_BUSY');
  expect(mockUpload).toHaveBeenCalledTimes(1);
  await act(async () => { finish(2); await first; });
  expect(result.current.busy).toBe(false);
});
