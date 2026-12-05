import {
  confirmBoardPost, createBoardComment, createBoardPosts, deleteBoardPost, getBoardPost, getBoardSummary, listBoardPosts, requestBoardPush,
  reserveBoardPhotos, setBoardPostHidden, updateBoardPost,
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
