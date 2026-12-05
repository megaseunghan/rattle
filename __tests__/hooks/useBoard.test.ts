import { act, renderHook, waitFor } from '@testing-library/react-native';
import { notifyManager } from '@tanstack/react-query';
import { useBoardList, useBoardPhotoUrls, useBoardPost, useBoardSummary } from '../../lib/hooks/useBoard';
import { clearQueryData } from '../../lib/query/client';

const mockList = jest.fn(), mockSummary = jest.fn(), mockGet = jest.fn(), mockConfirm = jest.fn(), mockComment = jest.fn(), mockPush = jest.fn();
const mockDelete = jest.fn(), mockRemovePhotos = jest.fn(), mockPhotoUrls = jest.fn();
let mockPreview = 'self';
let mockStore: { id: string } | null = { id: 'store-1' };
jest.mock('expo-router', () => ({ useFocusEffect: (callback: () => void | (() => void)) => {
  const React = require('react'); React.useEffect(callback, [callback]);
} }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ store: mockStore, user: { id: 'u' }, realRole: 'member', currentRole: 'member', devPreviewMode: mockPreview, canReadFinancials: false, canManageStore: false, storeRole: 'employee' }) }));
jest.mock('../../lib/services/board', () => ({
  listBoardPosts: (...args: unknown[]) => mockList(...args),
  getBoardSummary: (...args: unknown[]) => mockSummary(...args),
  getBoardPost: (...args: unknown[]) => mockGet(...args),
  confirmBoardPost: (...args: unknown[]) => mockConfirm(...args),
  createBoardComment: (...args: unknown[]) => mockComment(...args),
  requestBoardPush: (...args: unknown[]) => mockPush(...args),
  deleteBoardPost: (...args: unknown[]) => mockDelete(...args),
  getBoardPostReaders: jest.fn(), setBoardPostHidden: jest.fn(), updateBoardComment: jest.fn(), deleteBoardComment: jest.fn(), setBoardCommentHidden: jest.fn(),
}));
jest.mock('../../lib/services/boardPhotos', () => ({ getBoardPhotoUrls: (...args: unknown[]) => mockPhotoUrls(...args), removeBoardPhotos: (...args: unknown[]) => mockRemovePhotos(...args) }));

const row = (id: string, createdAt: string) => ({ id, created_at: createdAt, title: id });
const pageOf = (ids: string[], hasMore: boolean) => ({ pinned: [], posts: ids.map((id, index) => row(id, `2026-12-05T0${9 - index}:00:00Z`)), has_more: hasMore, role: 'employee' });
const post = { id: 'p1', title: '영업시간 변경', needs_confirm: true, confirmed_at: null };

beforeAll(() => { notifyManager.setNotifyFunction(callback => { act(() => callback()); }); });
afterAll(() => { notifyManager.setNotifyFunction(callback => callback()); });
beforeEach(async () => {
  await act(async () => { await clearQueryData(); });
  jest.clearAllMocks(); mockStore = { id: 'store-1' }; mockPreview = 'self';
  mockPhotoUrls.mockResolvedValue({ 'set/a.jpg': 'https://signed/a' });
  mockList.mockResolvedValue(pageOf(['a', 'b'], true));
  mockSummary.mockResolvedValue({ unread_count: 2, must_confirm: [] });
  mockGet.mockResolvedValue(post);
  mockPush.mockResolvedValue(undefined);
  mockRemovePhotos.mockResolvedValue(true);
});
afterEach(async () => { await act(async () => { await clearQueryData(); }); });

test('목록은 고른 종류로 받고, 더 보기는 마지막 글 시각부터 이어 붙인다(겹친 글은 한 번만)', async () => {
  const { result } = renderHook(() => useBoardList('notice'));
  await waitFor(() => expect(result.current.page?.posts.map(item => item.id)).toEqual(['a', 'b']));
  expect(mockList).toHaveBeenCalledWith('store-1', 'notice');
  mockList.mockResolvedValueOnce(pageOf(['b', 'c'], false));
  await act(async () => { await result.current.loadMore(); });
  expect(mockList).toHaveBeenLastCalledWith('store-1', 'notice', '2026-12-05T08:00:00Z');
  expect(result.current.page?.posts.map(item => item.id)).toEqual(['a', 'b', 'c']);
  expect(result.current.page?.has_more).toBe(false);
});

test('더 보기에 실패하면 받은 목록은 그대로 두고 실패만 알린다', async () => {
  const { result } = renderHook(() => useBoardList('all'));
  await waitFor(() => expect(result.current.page).not.toBeNull());
  mockList.mockRejectedValueOnce(new Error('offline'));
  await act(async () => { await result.current.loadMore(); });
  expect(result.current.moreFailed).toBe(true);
  expect(result.current.page?.posts.map(item => item.id)).toEqual(['a', 'b']);
});

test('목록을 받지 못하면 빈 목록이 아니라 실패로 알린다', async () => {
  mockList.mockRejectedValue(new Error('BOARD_ACCESS_DENIED'));
  const { result } = renderHook(() => useBoardList('all'));
  await waitFor(() => expect(result.current.failed).toBe(true));
  expect(result.current.page).toBeNull();
});

test('새 글 수는 화면이 보일 때만 받고, 못 받으면 0이 아니라 null이다', async () => {
  const hidden = renderHook(() => useBoardSummary(false));
  expect(hidden.result.current.summary).toBeNull();
  expect(mockSummary).not.toHaveBeenCalled();
  hidden.unmount();

  mockSummary.mockRejectedValue(new Error('offline'));
  const failed = renderHook(() => useBoardSummary(true));
  await waitFor(() => expect(mockSummary).toHaveBeenCalledWith('store-1'));
  expect(failed.result.current.summary).toBeNull();
});

test('매장이 없으면 아무것도 받지 않는다', () => {
  mockStore = null;
  const { result } = renderHook(() => useBoardPost('p1'));
  expect(result.current.post).toBeNull();
  expect(result.current.loading).toBe(false);
  expect(mockGet).not.toHaveBeenCalled();
});

test('글을 열면 새 글 수를 그 화면으로 돌아올 때 다시 받는다(읽음이 서버에 적혔다)', async () => {
  const first = renderHook(() => useBoardSummary(true));
  await waitFor(() => expect(first.result.current.summary?.unread_count).toBe(2));
  first.unmount();
  // 방금 받은 값이라 글을 열지 않고 돌아오면 다시 받지 않는다.
  const again = renderHook(() => useBoardSummary(true));
  await act(async () => { await Promise.resolve(); });
  expect(mockSummary).toHaveBeenCalledTimes(1);
  again.unmount();

  const view = renderHook(() => useBoardPost('p1'));
  await waitFor(() => expect(view.result.current.post).toEqual(post));
  mockSummary.mockResolvedValue({ unread_count: 1, must_confirm: [] });
  const back = renderHook(() => useBoardSummary(true));
  await waitFor(() => expect(back.result.current.summary?.unread_count).toBe(1));
  expect(mockSummary).toHaveBeenCalledTimes(2);
});

test('확인했어요는 서버에 적은 뒤 화면 값을 바로 바꾸고 글을 다시 받는다', async () => {
  const { result } = renderHook(() => useBoardPost('p1'));
  await waitFor(() => expect(result.current.post).toEqual(post));
  mockConfirm.mockResolvedValue('2026-12-05T06:10:00Z');
  mockGet.mockResolvedValue({ ...post, needs_confirm: false, confirmed_at: '2026-12-05T06:10:00Z' });
  await act(async () => { await result.current.confirm(); });
  expect(mockConfirm).toHaveBeenCalledWith('p1');
  await waitFor(() => expect(result.current.post).toEqual(expect.objectContaining({ needs_confirm: false, confirmed_at: '2026-12-05T06:10:00Z' })));
  expect(mockGet.mock.calls.length).toBeGreaterThanOrEqual(2);
});

test('확인에 실패하면 던지고 화면 값은 그대로다', async () => {
  const { result } = renderHook(() => useBoardPost('p1'));
  await waitFor(() => expect(result.current.post).toEqual(post));
  mockConfirm.mockRejectedValue(new Error('offline'));
  await expect(act(async () => { await result.current.confirm(); })).rejects.toThrow('offline');
  expect(result.current.post).toEqual(post);
});

test('댓글을 올리면 푸시를 요청하고 글을 다시 받는다. 저장에 실패하면 푸시를 요청하지 않는다', async () => {
  const { result } = renderHook(() => useBoardPost('p1'));
  await waitFor(() => expect(result.current.post).toEqual(post));
  mockComment.mockResolvedValueOnce(undefined);
  await act(async () => { await result.current.addComment('c1', '확인했어요', null); });
  expect(mockComment).toHaveBeenCalledWith('c1', 'p1', '확인했어요', null);
  expect(mockPush).toHaveBeenCalledWith({ commentId: 'c1' });

  mockPush.mockClear();
  mockComment.mockRejectedValueOnce(new Error('BOARD_COMMENTS_CLOSED'));
  await expect(act(async () => { await result.current.addComment('c2', '또', null); })).rejects.toThrow('BOARD_COMMENTS_CLOSED');
  expect(mockPush).not.toHaveBeenCalled();
});

test('글을 지우면 사진 파일을 치우고 이 글의 캐시를 남기지 않는다', async () => {
  const { result } = renderHook(() => useBoardPost('p1'));
  await waitFor(() => expect(result.current.post).toEqual(post));
  mockDelete.mockResolvedValue(['set/a.jpg']);
  mockGet.mockRejectedValue(Object.assign(new Error('BOARD_POST_NOT_FOUND'), { code: 'P0002' }));
  await act(async () => { await result.current.remove(); });
  expect(mockDelete).toHaveBeenCalledWith('p1');
  expect(mockRemovePhotos).toHaveBeenCalledWith(['set/a.jpg']);
  // 지운 글의 캐시는 남기지 않는다: 다시 열면 서버에 물어 '없는 글'이 된다.
  const reopened = renderHook(() => useBoardPost('p1'));
  await waitFor(() => expect(reopened.result.current.error).not.toBeNull());
  expect(reopened.result.current.post).toBeNull();
});

test('역할 미리보기 중에는 확인·댓글·숨기기·지우기를 서버에 보내지 않는다', async () => {
  mockPreview = 'part_time';
  const { result } = renderHook(() => useBoardPost('p1'));
  await waitFor(() => expect(result.current.post).toEqual(post));
  await expect(act(async () => { await result.current.confirm(); })).rejects.toThrow();
  await expect(act(async () => { await result.current.addComment('c1', '댓글', null); })).rejects.toThrow();
  await expect(act(async () => { await result.current.remove(); })).rejects.toThrow();
  expect(mockConfirm).not.toHaveBeenCalled();
  expect(mockComment).not.toHaveBeenCalled();
  expect(mockDelete).not.toHaveBeenCalled();
  expect(mockPush).not.toHaveBeenCalled();
});

test('댓글을 써도 사진 주소는 다시 받지 않는다(사진을 다시 내려받지 않게)', async () => {
  const paths = ['set/a.jpg'];
  const photos = renderHook(() => useBoardPhotoUrls(paths));
  await waitFor(() => expect(photos.result.current).toEqual({ 'set/a.jpg': 'https://signed/a' }));
  const view = renderHook(() => useBoardPost('p1'));
  await waitFor(() => expect(view.result.current.post).toEqual(post));
  mockComment.mockResolvedValue(undefined);
  await act(async () => { await view.result.current.addComment('c1', '댓글', null); });
  await waitFor(() => expect(mockGet.mock.calls.length).toBeGreaterThanOrEqual(2));
  expect(mockPhotoUrls).toHaveBeenCalledTimes(1);
});
