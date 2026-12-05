import { act, renderHook, waitFor } from '@testing-library/react-native';
import { notifyManager } from '@tanstack/react-query';
import {
  PHOTO_URL_STALE_MS, applyBoardPostEdit, photoUrlsStaleTime, useBoardList, useBoardMentionCandidates, useBoardPhotoUrls, useBoardPost, useBoardSummary,
  useBoardWriteBlock,
} from '../../lib/hooks/useBoard';
import { queryClient, queryKeys } from '../../lib/query/client';
import { clearQueryData } from '../../lib/query/client';

const mockList = jest.fn(), mockSummary = jest.fn(), mockGet = jest.fn(), mockConfirm = jest.fn(), mockComment = jest.fn(), mockPush = jest.fn();
const mockDelete = jest.fn(), mockRemovePhotos = jest.fn(), mockPhotoUrls = jest.fn(), mockHide = jest.fn();
const mockUpdateComment = jest.fn(), mockCandidates = jest.fn(), mockReport = jest.fn(), mockWriteBlock = jest.fn();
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
  getBoardPostReaders: jest.fn(), setBoardPostHidden: (...args: unknown[]) => mockHide(...args), deleteBoardComment: jest.fn(), setBoardCommentHidden: jest.fn(),
  updateBoardComment: (...args: unknown[]) => mockUpdateComment(...args),
  listBoardMentionCandidates: (...args: unknown[]) => mockCandidates(...args),
  reportBoardContent: (...args: unknown[]) => mockReport(...args),
  getBoardWriteBlock: (...args: unknown[]) => mockWriteBlock(...args),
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
  expect(mockComment).toHaveBeenCalledWith('c1', 'p1', '확인했어요', null, []);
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

const detail = { ...post, role: 'employee', is_mine: false, author_name: '사장님', comment_count: 0, comments: [] };

test('댓글을 저장하면 다시 받기를 기다리지 않고 바로 돌아오고, 글 보기에 먼저 보인다', async () => {
  mockGet.mockResolvedValue(detail);
  const { result } = renderHook(() => useBoardPost('p1'));
  await waitFor(() => expect(result.current.post).toEqual(detail));
  // 다시 받기가 끝나지 않아도(느린 연결) 저장은 끝난다.
  let finishRefetch: (value: unknown) => void = () => undefined;
  mockGet.mockImplementation(() => new Promise(resolve => { finishRefetch = resolve; }));
  mockComment.mockResolvedValueOnce(undefined);
  // 다시 받기(mockGet)가 아직 끝나지 않았는데 저장 함수가 끝났다 = 기다리지 않는다.
  await act(async () => { await result.current.addComment('c1', '알겠어요', null); });
  await waitFor(() => expect(result.current.post?.comments.map(thread => thread.id)).toEqual(['c1']));
  expect(result.current.post?.comment_count).toBe(1);
  // 뒤에서 이 글을 다시 받는다. 서버 값이 오면 그 값으로 바뀐다.
  await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(2));
  const fromServer = { ...detail, comment_count: 1, comments: [{ id: 'c1', state: 'visible', author_name: '김직원', body: '알겠어요', replies: [] }] };
  await act(async () => { finishRefetch(fromServer); });
  await waitFor(() => expect(result.current.post).toEqual(fromServer));
});

test('읽음 표시는 글을 처음 열 때만 적고, 쓰기 뒤 다시 받을 때는 적지 않는다', async () => {
  mockGet.mockResolvedValue(detail);
  const { result } = renderHook(() => useBoardPost('p1'));
  await waitFor(() => expect(result.current.post).toEqual(detail));
  expect(mockGet).toHaveBeenLastCalledWith('p1', true);
  mockComment.mockResolvedValueOnce(undefined);
  await act(async () => { await result.current.addComment('c1', '네', null); });
  await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(2));
  expect(mockGet).toHaveBeenLastCalledWith('p1', false);
  await act(async () => { await result.current.refetch(); });
  expect(mockGet).toHaveBeenLastCalledWith('p1', false);
});

test('댓글 저장에 실패하면 던지고 화면 값은 바꾸지 않는다(적던 글은 화면이 그대로 둔다)', async () => {
  mockGet.mockResolvedValue(detail);
  const { result } = renderHook(() => useBoardPost('p1'));
  await waitFor(() => expect(result.current.post).toEqual(detail));
  mockComment.mockRejectedValueOnce(new Error('offline'));
  await expect(act(async () => { await result.current.addComment('c1', '네', null); })).rejects.toThrow('offline');
  expect(result.current.post).toEqual(detail);
  expect(mockGet).toHaveBeenCalledTimes(1);
});

test('저장 뒤 다시 받기에 실패해도 저장된 댓글은 남고 오류 화면으로 바뀌지 않는다', async () => {
  jest.useFakeTimers();
  try {
    mockGet.mockResolvedValue(detail);
    const { result } = renderHook(() => useBoardPost('p1'));
    await waitFor(() => expect(result.current.post).toEqual(detail));
    mockGet.mockRejectedValue(new Error('offline'));
    mockComment.mockResolvedValueOnce(undefined);
    await act(async () => { await result.current.addComment('c1', '네', null); });
    // 한 번 더 조용히 받아 본다.
    await act(async () => { await jest.advanceTimersByTimeAsync(2000); });
    expect(mockGet).toHaveBeenCalledTimes(3);
    expect(result.current.error).toBeNull();
    expect(result.current.post?.comments.map(thread => thread.id)).toEqual(['c1']);
  } finally { jest.useRealTimers(); }
});

test('더 보기로 사진이 늘면 이미 받은 사진 주소는 다시 받지 않고 새 사진만 받는다', async () => {
  const first = renderHook(() => useBoardPhotoUrls(['set/a.jpg']));
  await waitFor(() => expect(first.result.current).toEqual({ 'set/a.jpg': 'https://signed/a' }));
  mockPhotoUrls.mockResolvedValueOnce({ 'set/b.jpg': 'https://signed/b' });
  const more = renderHook(() => useBoardPhotoUrls(['set/a.jpg', 'set/b.jpg']));
  await waitFor(() => expect(more.result.current).toEqual({ 'set/a.jpg': 'https://signed/a', 'set/b.jpg': 'https://signed/b' }));
  expect(mockPhotoUrls).toHaveBeenLastCalledWith(['set/b.jpg']);
  // 모두 받은 사진이면 서버에 묻지 않는다.
  const same = renderHook(() => useBoardPhotoUrls(['set/b.jpg']));
  await waitFor(() => expect(same.result.current).toEqual({ 'set/b.jpg': 'https://signed/b' }));
  expect(mockPhotoUrls).toHaveBeenCalledTimes(2);
});

test('앞 댓글의 다시 받기가 늦게 와도 방금 올린 댓글을 덮지 않는다', async () => {
  mockGet.mockResolvedValue(detail);
  const { result } = renderHook(() => useBoardPost('p1'));
  await waitFor(() => expect(result.current.post).toEqual(detail));
  // 댓글 1 뒤의 다시 받기는 옛 값(댓글 1만)을 늦게 돌려준다.
  let finishStale: (value: unknown) => void = () => undefined;
  mockGet.mockImplementationOnce(() => new Promise(resolve => { finishStale = resolve; }));
  mockComment.mockResolvedValue(undefined);
  await act(async () => { await result.current.addComment('c1', '하나', null); });
  await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(2));
  const both = { ...detail, comment_count: 2, comments: ['c1', 'c2'].map(id => ({ id, state: 'visible', body: id, replies: [] })) };
  mockGet.mockResolvedValue(both);
  await act(async () => { await result.current.addComment('c2', '둘', null); });
  await waitFor(() => expect(result.current.post).toEqual(both));
  await act(async () => { finishStale({ ...detail, comment_count: 1, comments: [{ id: 'c1', state: 'visible', body: 'c1', replies: [] }] }); });
  await act(async () => { await Promise.resolve(); });
  expect(result.current.post).toEqual(both);
});

test('숨긴 글을 되돌리면 댓글 허용 글은 바로 댓글을 달 수 있다', async () => {
  const hiddenPost = { ...detail, hidden: true, allow_comments: true, can_comment: false };
  mockGet.mockResolvedValue(hiddenPost);
  const { result } = renderHook(() => useBoardPost('p1'));
  await waitFor(() => expect(result.current.post).toEqual(hiddenPost));
  mockGet.mockImplementation(() => new Promise(() => undefined));
  mockHide.mockResolvedValue(undefined);
  await act(async () => { await result.current.setHidden(false); });
  await waitFor(() => expect(result.current.post).toEqual(expect.objectContaining({ hidden: false, can_comment: true })));
});

test('고치기 화면처럼 읽음 표시를 끈 곳은 글을 받아도 읽음으로 적지 않는다', async () => {
  mockGet.mockResolvedValue(detail);
  const { result } = renderHook(() => useBoardPost('p1', { markRead: false }));
  await waitFor(() => expect(result.current.post).toEqual(detail));
  expect(mockGet).toHaveBeenCalledWith('p1', false);
});

test('글을 고치면 글 보기 캐시에 고친 값이 먼저 들어간다', async () => {
  mockGet.mockResolvedValue({ ...detail, allow_comments: true, can_comment: true, hidden: false });
  const { result } = renderHook(() => useBoardPost('p1'));
  await waitFor(() => expect(result.current.post).not.toBeNull());
  const scope = queryClient.getQueryCache().findAll({ queryKey: ['rattle'] }).find(query => query.queryKey[3] === 'board' && query.queryKey[4] === 'post')!.queryKey[1] as string;
  await act(async () => {
    await applyBoardPostEdit(scope, 'store-1', 'p1', { title: '고친 제목', body: '고친 본문', audience: 'all', isPinned: true, mustConfirm: false, adminOnly: false, allowComments: false });
  });
  await waitFor(() => expect(result.current.post).toEqual(expect.objectContaining({ title: '고친 제목', body: '고친 본문', is_pinned: true, allow_comments: false, can_comment: false, needs_confirm: false })));
  expect(result.current.post?.edited_at).toEqual(expect.any(String));
  expect(queryClient.getQueryData(queryKeys.store(scope, 'store-1', 'board', 'post', 'p1'))).toEqual(result.current.post);
});

test('빌려 온 사진 주소는 처음 받은 시각으로 만료를 따진다(30분이 지나면 다시 받는다)', async () => {
  const start = Date.now();
  let now = start;
  const clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
  try {
    mockPhotoUrls.mockImplementation(async (paths: string[]) => Object.fromEntries(paths.map(path => [path, `https://signed/${path}@${now}`])));
    const a = renderHook(() => useBoardPhotoUrls(['set/a.jpg']));
    await waitFor(() => expect(a.result.current['set/a.jpg']).toBe(`https://signed/set/a.jpg@${start}`));
    now = start + 25 * 60_000;
    const b = renderHook(() => useBoardPhotoUrls(['set/a.jpg', 'set/b.jpg']));
    await waitFor(() => expect(Object.keys(b.result.current)).toHaveLength(2));
    expect(mockPhotoUrls).toHaveBeenLastCalledWith(['set/b.jpg']);
    now = start + PHOTO_URL_STALE_MS + 20 * 60_000;
    const c = renderHook(() => useBoardPhotoUrls(['set/a.jpg', 'set/b.jpg', 'set/c.jpg']));
    await waitFor(() => expect(Object.keys(c.result.current)).toHaveLength(3));
    // a는 50분 전에 받은 주소라 빌리지 않고 다시 받는다. b는 25분 전이라 빌린다.
    expect(mockPhotoUrls).toHaveBeenLastCalledWith(['set/a.jpg', 'set/c.jpg']);
    expect(c.result.current['set/b.jpg']).toBe(`https://signed/set/b.jpg@${start + 25 * 60_000}`);
  } finally { clock.mockRestore(); }
});

test('사진 주소 조회는 가장 먼저 받은 주소가 30분 되는 때에 오래된 것이 된다', () => {
  const at = 1_000_000;
  // 방금 받은 주소만 있으면 30분 뒤.
  expect(photoUrlsStaleTime({ state: { dataUpdatedAt: at, data: { a: { url: 'u', fetchedAt: at } } } })).toBe(PHOTO_URL_STALE_MS);
  // 20분 전에 받은 주소를 빌려 왔으면 10분 뒤.
  expect(photoUrlsStaleTime({ state: { dataUpdatedAt: at, data: { a: { url: 'u', fetchedAt: at }, b: { url: 'v', fetchedAt: at - 20 * 60_000 } } } })).toBe(10 * 60_000);
  expect(photoUrlsStaleTime({ state: { dataUpdatedAt: at, data: {} } })).toBe(0);
});

describe('게시판 2차 — 태그·신고·쓰기 제한', () => {
  const tags = [{ user_id: 'u1', name: '김민', start: 0 }];
  const withComment = { ...detail, comment_count: 1, comments: [{ id: 'c1', state: 'visible', body: '전', mentions: [], replies: [] }] };

  test('댓글을 올리면 태그를 서버에 넘기고 글 보기에 태그를 먼저 넣는다', async () => {
    // Arrange
    mockGet.mockResolvedValue(detail);
    const { result } = renderHook(() => useBoardPost('p1'));
    await waitFor(() => expect(result.current.post).toEqual(detail));
    mockGet.mockImplementation(() => new Promise(() => undefined));
    mockComment.mockResolvedValueOnce(undefined);
    // Act
    await act(async () => { await result.current.addComment('c1', '@김민 봐 주세요', null, tags); });
    // Assert
    expect(mockComment).toHaveBeenCalledWith('c1', 'p1', '@김민 봐 주세요', null, tags);
    await waitFor(() => expect(result.current.post?.comments[0]).toEqual(expect.objectContaining({ id: 'c1', mentions: tags })));
  });

  test('댓글을 고치면 태그를 서버에 넘기고 고친 태그를 먼저 넣는다', async () => {
    mockGet.mockResolvedValue(withComment);
    const { result } = renderHook(() => useBoardPost('p1'));
    await waitFor(() => expect(result.current.post).toEqual(withComment));
    mockGet.mockImplementation(() => new Promise(() => undefined));
    mockUpdateComment.mockResolvedValueOnce(undefined);
    await act(async () => { await result.current.editComment('c1', '@김민 고침', tags); });
    expect(mockUpdateComment).toHaveBeenCalledWith('c1', '@김민 고침', tags);
    expect(mockPush).toHaveBeenCalledWith({ commentId: 'c1' });
    await waitFor(() => expect(result.current.post?.comments[0]).toEqual(expect.objectContaining({ body: '@김민 고침', mentions: tags })));
  });

  test('태그 없이 댓글을 고치면 휴대폰 알림을 요청하지 않는다', async () => {
    mockGet.mockResolvedValue(withComment);
    const { result } = renderHook(() => useBoardPost('p1'));
    await waitFor(() => expect(result.current.post).toEqual(withComment));
    mockUpdateComment.mockResolvedValueOnce(undefined);
    mockPush.mockClear();
    await act(async () => { await result.current.editComment('c1', '고침'); });
    expect(mockUpdateComment).toHaveBeenCalledWith('c1', '고침', []);
    expect(mockPush).not.toHaveBeenCalled();
  });

  test('신고는 글·댓글·사유·설명을 보내고 이미 신고했는지 돌려준다. 화면 값(캐시)은 바꾸지 않는다', async () => {
    mockGet.mockResolvedValue(withComment);
    const { result } = renderHook(() => useBoardPost('p1'));
    await waitFor(() => expect(result.current.post).toEqual(withComment));
    mockReport.mockResolvedValueOnce({ reused: true });
    let reused: boolean | undefined;
    await act(async () => { reused = await result.current.report('c1', 'abuse', '욕을 해요'); });
    expect(mockReport).toHaveBeenCalledWith('p1', 'c1', 'abuse', '욕을 해요');
    expect(reused).toBe(true);
    expect(result.current.post).toEqual(withComment);
    expect(mockGet).toHaveBeenCalledTimes(1);
  });

  test('역할 미리보기 중에는 신고를 서버에 보내지 않는다', async () => {
    mockPreview = 'part_time';
    const { result } = renderHook(() => useBoardPost('p1'));
    await waitFor(() => expect(result.current.post).toEqual(post));
    await expect(act(async () => { await result.current.report(null, 'spam', ''); })).rejects.toThrow();
    expect(mockReport).not.toHaveBeenCalled();
  });

  test('부를 사람 목록은 처음 @를 친 뒤(enabled)부터 받고, 못 받으면 조용히 빈 목록이다', async () => {
    const off = renderHook(() => useBoardMentionCandidates('p1', false));
    expect(off.result.current).toEqual([]);
    expect(mockCandidates).not.toHaveBeenCalled();
    off.unmount();

    const people = [{ user_id: 'u1', name: '김민', role: 'employee' }];
    mockCandidates.mockResolvedValueOnce(people);
    const on = renderHook(() => useBoardMentionCandidates('p1', true));
    await waitFor(() => expect(on.result.current).toEqual(people));
    expect(mockCandidates).toHaveBeenCalledWith('p1');

    mockCandidates.mockRejectedValueOnce({ code: 'PGRST202', message: 'Could not find the function' });
    const failed = renderHook(() => useBoardMentionCandidates('p2', true));
    await waitFor(() => expect(mockCandidates).toHaveBeenCalledWith('p2'));
    await act(async () => { await Promise.resolve(); });
    expect(failed.result.current).toEqual([]);
  });

  test('쓰기 제한을 받으면 막힘과 기한을 돌려준다', async () => {
    mockWriteBlock.mockResolvedValueOnce({ blocked: true, until: '2026-12-20T00:00:00Z' });
    const { result } = renderHook(() => useBoardWriteBlock());
    await waitFor(() => expect(result.current).toEqual({ blocked: true, until: '2026-12-20T00:00:00Z' }));
  });

  test('쓰기 제한 조회에 실패하거나 예전 서버(함수 없음)면 막히지 않은 것으로 본다(막는 쪽은 서버다)', async () => {
    mockWriteBlock.mockRejectedValueOnce({ code: 'PGRST202', message: 'Could not find the function public.get_board_write_block' });
    const { result } = renderHook(() => useBoardWriteBlock());
    await waitFor(() => expect(mockWriteBlock).toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); });
    expect(result.current).toEqual({ blocked: false, until: null });
  });
});
