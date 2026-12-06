import {
  confirmBoardPost, createBoardComment, createBoardPosts, deleteBoardPost, getBoardPost, getBoardSummary, getBoardWriteBlock, listBoardMentionCandidates,
  listBoardPosts, reportBoardContent, requestBoardPush, reserveBoardPhotos, setBoardPostHidden, updateBoardComment, updateBoardPost,
} from '../../lib/services/board';
import { getBoardPhotoUrls, removeBoardPhotos, uploadBoardPhotoBytes } from '../../lib/services/boardPhotos';
import type { BoardPostInput } from '../../lib/types/board';

const mockRpc = jest.fn();
const mockInvoke = jest.fn();
const mockSign = jest.fn();
const mockUpload = jest.fn();
const mockRemove = jest.fn();
const mockFromBucket = jest.fn((_bucket: string) => ({ createSignedUrls: mockSign, upload: mockUpload, remove: mockRemove }));
jest.mock('../../lib/supabase', () => ({ supabase: {
  rpc: (...args: unknown[]) => mockRpc(...args),
  functions: { invoke: (...args: unknown[]) => mockInvoke(...args) },
  storage: { from: (bucket: string) => mockFromBucket(bucket) },
} }));

const input: BoardPostInput = {
  kind: 'notice', title: '영업시간 변경', body: '11시까지', audience: 'staff', isPinned: true, mustConfirm: true, adminOnly: false, allowComments: false,
};

beforeEach(() => {
  jest.clearAllMocks();
  mockRpc.mockResolvedValue({ data: null, error: null });
  mockInvoke.mockResolvedValue({ data: { sent: 1, failed: 0 }, error: null });
});

test('목록은 종류와 이어 받을 시각을 서버에 넘긴다(전체는 종류 없음)', async () => {
  const page = { pinned: [], posts: [], has_more: false, role: 'employee' };
  mockRpc.mockResolvedValue({ data: page, error: null });
  expect(await listBoardPosts('store-1', 'all')).toBe(page);
  expect(mockRpc).toHaveBeenLastCalledWith('list_board_posts', { p_store_id: 'store-1', p_kind: null, p_before: null, p_limit: 30 });
  await listBoardPosts('store-1', 'suggest', '2026-12-05T01:00:00Z');
  expect(mockRpc).toHaveBeenLastCalledWith('list_board_posts', { p_store_id: 'store-1', p_kind: 'suggest', p_before: '2026-12-05T01:00:00Z', p_limit: 30 });
});

test('서버 오류는 그대로 던진다(빈 목록으로 꾸미지 않는다)', async () => {
  const error = { message: 'BOARD_ACCESS_DENIED', code: '42501' };
  mockRpc.mockResolvedValue({ data: null, error });
  await expect(listBoardPosts('store-1', 'all')).rejects.toBe(error);
  await expect(getBoardSummary('store-1')).rejects.toBe(error);
  await expect(getBoardPost('post-1')).rejects.toBe(error);
});

test('글을 열면 읽음으로 적고, 고치려고 열 때는 읽음을 남기지 않을 수 있다', async () => {
  await getBoardPost('post-1');
  expect(mockRpc).toHaveBeenLastCalledWith('get_board_post', { p_post_id: 'post-1', p_mark_read: true });
  await getBoardPost('post-1', false);
  expect(mockRpc).toHaveBeenLastCalledWith('get_board_post', { p_post_id: 'post-1', p_mark_read: false });
});

test('글 올리기는 요청 ID·매장들·옵션·사진 묶음을 넘기고 만든 글 ID를 돌려준다', async () => {
  mockRpc.mockResolvedValue({ data: { post_ids: ['p1', 'p2'], reused: false }, error: null });
  const stores = ['store-1', 'store-2'] as const;
  expect(await createBoardPosts('req-1', stores, input, 'set-1')).toEqual({ post_ids: ['p1', 'p2'], reused: false });
  expect(mockRpc).toHaveBeenCalledWith('create_board_posts', {
    p_request_id: 'req-1', p_store_ids: ['store-1', 'store-2'], p_kind: 'notice', p_title: '영업시간 변경', p_body: '11시까지',
    p_audience: 'staff', p_is_pinned: true, p_must_confirm: true, p_admin_only: false, p_allow_comments: false, p_photo_set_id: 'set-1',
  });
});

test('글 고치기는 종류를 보내지 않는다', async () => {
  const { kind: _kind, ...rest } = input;
  await updateBoardPost('post-1', rest);
  expect(mockRpc).toHaveBeenCalledWith('update_board_post', {
    p_post_id: 'post-1', p_title: '영업시간 변경', p_body: '11시까지', p_audience: 'staff', p_is_pinned: true, p_must_confirm: true,
    p_admin_only: false, p_allow_comments: false,
  });
});

test('지우기는 치울 사진 경로를 돌려준다(없으면 빈 배열)', async () => {
  mockRpc.mockResolvedValueOnce({ data: { photo_paths: ['set/a.jpg'] }, error: null });
  expect(await deleteBoardPost('post-1')).toEqual(['set/a.jpg']);
  mockRpc.mockResolvedValueOnce({ data: null, error: null });
  expect(await deleteBoardPost('post-1')).toEqual([]);
});

test('확인·숨기기·사진 자리·댓글은 정해진 RPC 인자로 부른다', async () => {
  mockRpc.mockResolvedValueOnce({ data: '2026-12-05T06:10:00Z', error: null });
  expect(await confirmBoardPost('post-1')).toBe('2026-12-05T06:10:00Z');
  await setBoardPostHidden('post-1', true);
  expect(mockRpc).toHaveBeenLastCalledWith('set_board_post_hidden', { p_post_id: 'post-1', p_hidden: true });
  await reserveBoardPhotos('store-1', 3);
  expect(mockRpc).toHaveBeenLastCalledWith('reserve_board_photos', { p_store_id: 'store-1', p_count: 3 });
  await createBoardComment('c-1', 'post-1', '확인했어요', 'c-0');
  expect(mockRpc).toHaveBeenLastCalledWith('create_board_comment', { p_id: 'c-1', p_post_id: 'post-1', p_body: '확인했어요', p_reply_to: 'c-0' });
});

test('푸시 요청은 글 ID들 또는 댓글 ID 하나만 보낸다(받는 사람·문구는 보내지 않는다)', async () => {
  await requestBoardPush({ postIds: ['p1', 'p2'] });
  expect(mockInvoke).toHaveBeenLastCalledWith('board-push', { body: { postIds: ['p1', 'p2'] } });
  await requestBoardPush({ commentId: 'c-1' });
  expect(mockInvoke).toHaveBeenLastCalledWith('board-push', { body: { commentId: 'c-1' } });
});

test('푸시 요청이 실패해도 던지지 않는다(글은 이미 저장됐다)', async () => {
  mockInvoke.mockRejectedValueOnce(new Error('network'));
  await expect(requestBoardPush({ postIds: ['p1'] })).resolves.toBeUndefined();
  mockInvoke.mockResolvedValueOnce({ data: null, error: new Error('503') });
  await expect(requestBoardPush({ commentId: 'c-1' })).resolves.toBeUndefined();
});

test('사진 주소는 한 번에 받고, 받지 못한 사진은 뺀다', async () => {
  mockSign.mockResolvedValue({ data: [{ path: 'set/a.jpg', signedUrl: 'https://signed/a', error: null }, { path: 'set/b.jpg', signedUrl: null, error: 'not found' }], error: null });
  expect(await getBoardPhotoUrls(['set/a.jpg', 'set/b.jpg', 'set/a.jpg', ''])).toEqual({ 'set/a.jpg': 'https://signed/a' });
  expect(mockFromBucket).toHaveBeenCalledWith('board-photos');
  expect(mockSign).toHaveBeenCalledWith(['set/a.jpg', 'set/b.jpg'], 3600);
  mockSign.mockClear();
  expect(await getBoardPhotoUrls([])).toEqual({});
  expect(mockSign).not.toHaveBeenCalled();
});

test('사진 올리기는 같은 자리에 다시 올릴 수 있고(응답 유실 뒤 재시도), 실패하면 던진다. 지우기 실패는 false로 알린다', async () => {
  mockUpload.mockResolvedValueOnce({ error: null });
  await uploadBoardPhotoBytes('set/a.jpg', new ArrayBuffer(4));
  expect(mockUpload).toHaveBeenCalledWith('set/a.jpg', expect.any(ArrayBuffer), { contentType: 'image/jpeg', cacheControl: '3600', upsert: true });
  mockUpload.mockResolvedValueOnce({ error: new Error('denied') });
  await expect(uploadBoardPhotoBytes('set/a.jpg', new ArrayBuffer(4))).rejects.toThrow('denied');
  mockRemove.mockResolvedValueOnce({ error: new Error('denied') });
  expect(await removeBoardPhotos(['set/a.jpg'])).toBe(false);
  expect(await removeBoardPhotos([])).toBe(true);
});

describe('게시판 2차 — 태그·신고·쓰기 제한 RPC', () => {
  const tagged = [{ user_id: 'u1', start: 0, name: '김민' }, { user_id: 'u2', start: 4, name: '박' }];

  test('태그가 없는 새 댓글은 p_mentions 칸을 보내지 않는다(예전 서버에서도 그대로 된다)', async () => {
    // Act
    await createBoardComment('c-1', 'post-1', '안녕하세요', null, []);
    await createBoardComment('c-2', 'post-1', '안녕하세요', null);
    // Assert
    expect(mockRpc).toHaveBeenNthCalledWith(1, 'create_board_comment', { p_id: 'c-1', p_post_id: 'post-1', p_body: '안녕하세요', p_reply_to: null });
    expect(mockRpc).toHaveBeenNthCalledWith(2, 'create_board_comment', { p_id: 'c-2', p_post_id: 'post-1', p_body: '안녕하세요', p_reply_to: null });
  });

  test('태그가 있으면 사람과 위치만 보낸다(이름은 보내지 않는다)', async () => {
    await createBoardComment('c-1', 'post-1', '@김민 @박', 'c-0', tagged);
    expect(mockRpc).toHaveBeenLastCalledWith('create_board_comment', {
      p_id: 'c-1', p_post_id: 'post-1', p_body: '@김민 @박', p_reply_to: 'c-0', p_mentions: [{ user_id: 'u1', start: 0 }, { user_id: 'u2', start: 4 }],
    });
  });

  test('댓글 고치기는 태그가 없으면 p_mentions 칸을 보내지 않는다(태그 기능 전 서버에서도 고칠 수 있다)', async () => {
    await updateBoardComment('c-1', '고친 글', []);
    expect(mockRpc).toHaveBeenLastCalledWith('update_board_comment', { p_comment_id: 'c-1', p_body: '고친 글' });
    await updateBoardComment('c-1', '@김민 고친 글', tagged.slice(0, 1));
    expect(mockRpc).toHaveBeenLastCalledWith('update_board_comment', { p_comment_id: 'c-1', p_body: '@김민 고친 글', p_mentions: [{ user_id: 'u1', start: 0 }] });
  });

  test('부를 사람 목록은 글 ID로 받고, 빈 응답은 빈 목록이다', async () => {
    const people = [{ user_id: 'u1', name: '김민', role: 'employee' }];
    mockRpc.mockResolvedValueOnce({ data: people, error: null });
    expect(await listBoardMentionCandidates('post-1')).toEqual(people);
    expect(mockRpc).toHaveBeenLastCalledWith('list_board_mention_candidates', { p_post_id: 'post-1' });
    mockRpc.mockResolvedValueOnce({ data: null, error: null });
    expect(await listBoardMentionCandidates('post-1')).toEqual([]);
  });

  test('신고는 글·댓글·사유·설명을 보내고 이미 신고했는지 돌려준다(빈 설명은 null)', async () => {
    mockRpc.mockResolvedValueOnce({ data: { reused: false }, error: null });
    expect(await reportBoardContent('post-1', null, 'spam', '  ')).toEqual({ reused: false });
    expect(mockRpc).toHaveBeenLastCalledWith('report_board_content', { p_post_id: 'post-1', p_comment_id: null, p_reason: 'spam', p_detail: null });
    mockRpc.mockResolvedValueOnce({ data: { reused: true }, error: null });
    expect(await reportBoardContent('post-1', 'c-1', 'other', ' 계속 욕을 해요 ')).toEqual({ reused: true });
    expect(mockRpc).toHaveBeenLastCalledWith('report_board_content', { p_post_id: 'post-1', p_comment_id: 'c-1', p_reason: 'other', p_detail: '계속 욕을 해요' });
  });

  test('쓰기 제한은 인자 없이 묻는다', async () => {
    mockRpc.mockResolvedValueOnce({ data: { blocked: true, until: '2026-12-20T00:00:00Z' }, error: null });
    expect(await getBoardWriteBlock()).toEqual({ blocked: true, until: '2026-12-20T00:00:00Z' });
    expect(mockRpc).toHaveBeenLastCalledWith('get_board_write_block', {});
  });

  test('새 RPC도 서버 오류를 그대로 던진다(호출하는 쪽이 정한다)', async () => {
    const error = { message: 'BOARD_REPORT_LIMIT', code: '22023' };
    mockRpc.mockResolvedValue({ data: null, error });
    await expect(reportBoardContent('post-1', null, 'abuse', '')).rejects.toBe(error);
    await expect(listBoardMentionCandidates('post-1')).rejects.toBe(error);
    await expect(getBoardWriteBlock()).rejects.toBe(error);
    await expect(createBoardComment('c-1', 'post-1', '@김민', null, tagged)).rejects.toBe(error);
    await expect(updateBoardComment('c-1', '글', [])).rejects.toBe(error);
  });
});
