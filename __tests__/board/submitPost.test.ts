import { newBoardSubmitSession, submitBoardPost } from '../../lib/board/submitPost';
import { UserFacingError } from '../../lib/utils/error';
import type { BoardPostInput } from '../../lib/types/board';

const mockReserve = jest.fn();
const mockCreate = jest.fn();
const mockPush = jest.fn();
const mockUpload = jest.fn();
const mockPrepare = jest.fn();
jest.mock('../../lib/services/board', () => ({
  reserveBoardPhotos: (...args: unknown[]) => mockReserve(...args),
  createBoardPosts: (...args: unknown[]) => mockCreate(...args),
  requestBoardPush: (...args: unknown[]) => mockPush(...args),
}));
jest.mock('../../lib/services/boardPhotos', () => ({ uploadBoardPhotoBytes: (...args: unknown[]) => mockUpload(...args) }));
jest.mock('../../lib/media/boardPhoto', () => ({ prepareBoardPhotoBytes: (...args: unknown[]) => mockPrepare(...args) }));

const input: BoardPostInput = { kind: 'change', title: '제빙기 필터 교체', body: '', audience: 'all', isPinned: false, mustConfirm: false, adminOnly: false, allowComments: true };
const reservation = { set_id: 'set-1', photos: [{ id: 'a', path: 'set-1/a.jpg' }, { id: 'b', path: 'set-1/b.jpg' }] };
const args = { storeId: 'store-1', storeIds: ['store-1'], input, photoUris: ['file:///1.jpg', 'file:///2.jpg'] };

beforeEach(() => {
  jest.clearAllMocks();
  mockReserve.mockResolvedValue(reservation);
  mockPrepare.mockResolvedValue(new ArrayBuffer(8));
  mockUpload.mockResolvedValue(undefined);
  mockCreate.mockResolvedValue({ post_ids: ['post-1'], reused: false });
  mockPush.mockResolvedValue(undefined);
});

test('사진이 없으면 자리를 잡지 않고 글만 올린 뒤 푸시를 요청한다', async () => {
  const session = newBoardSubmitSession('req-1');
  expect(await submitBoardPost(session, { ...args, photoUris: [] })).toEqual(['post-1']);
  expect(mockReserve).not.toHaveBeenCalled();
  expect(mockCreate).toHaveBeenCalledWith('req-1', ['store-1'], input, null);
  expect(mockPush).toHaveBeenCalledWith({ postIds: ['post-1'] });
});

test('사진을 순서대로 올리고 그 묶음으로 글을 올린다', async () => {
  const session = newBoardSubmitSession('req-1');
  await submitBoardPost(session, args);
  expect(mockReserve).toHaveBeenCalledWith('store-1', 2);
  expect(mockUpload.mock.calls.map(call => call[0])).toEqual(['set-1/a.jpg', 'set-1/b.jpg']);
  expect(mockCreate).toHaveBeenCalledWith('req-1', ['store-1'], input, 'set-1');
});

test('사진 올리기에 실패하면 글을 올리지 않고, 다시 누르면 남은 사진만 올린다', async () => {
  const session = newBoardSubmitSession('req-1');
  mockUpload.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('network'));
  await expect(submitBoardPost(session, args)).rejects.toBeInstanceOf(UserFacingError);
  expect(mockCreate).not.toHaveBeenCalled();
  expect(mockPush).not.toHaveBeenCalled();

  await submitBoardPost(session, args);
  expect(mockReserve).toHaveBeenCalledTimes(1);
  expect(mockUpload.mock.calls.map(call => call[0])).toEqual(['set-1/a.jpg', 'set-1/b.jpg', 'set-1/b.jpg']);
  expect(mockCreate).toHaveBeenCalledWith('req-1', ['store-1'], input, 'set-1');
});

test('글 저장 응답을 못 받아 다시 누르면 같은 요청 ID와 같은 사진 묶음으로 보낸다(사진을 다시 올리지 않는다)', async () => {
  const session = newBoardSubmitSession('req-1');
  mockCreate.mockRejectedValueOnce(new Error('timeout'));
  await expect(submitBoardPost(session, args)).rejects.toThrow('timeout');
  await submitBoardPost(session, args);
  expect(mockReserve).toHaveBeenCalledTimes(1);
  expect(mockUpload).toHaveBeenCalledTimes(2);
  expect(mockCreate.mock.calls.map(call => [call[0], call[3]])).toEqual([['req-1', 'set-1'], ['req-1', 'set-1']]);
});

test('실패한 뒤 사진을 바꾸면 자리를 새로 잡는다', async () => {
  const session = newBoardSubmitSession('req-1');
  mockUpload.mockRejectedValueOnce(new Error('network'));
  await expect(submitBoardPost(session, args)).rejects.toBeInstanceOf(UserFacingError);
  mockReserve.mockResolvedValueOnce({ set_id: 'set-2', photos: [{ id: 'c', path: 'set-2/c.jpg' }] });
  await submitBoardPost(session, { ...args, photoUris: ['file:///3.jpg'] });
  expect(mockReserve).toHaveBeenLastCalledWith('store-1', 1);
  expect(mockCreate).toHaveBeenCalledWith('req-1', ['store-1'], input, 'set-2');
});

test('열 수 없는 사진은 몇 번째인지 알린다', async () => {
  const session = newBoardSubmitSession('req-1');
  mockPrepare.mockResolvedValueOnce(new ArrayBuffer(8)).mockRejectedValueOnce(new Error('decode'));
  await expect(submitBoardPost(session, args)).rejects.toThrow('2번째 사진을 열지 못했어요');
  expect(mockCreate).not.toHaveBeenCalled();
});

test('서버가 잡아 준 자리 수가 고른 사진 수와 다르면 올리지 않는다', async () => {
  const session = newBoardSubmitSession('req-1');
  mockReserve.mockResolvedValueOnce({ set_id: 'set-1', photos: [reservation.photos[0]] });
  await expect(submitBoardPost(session, args)).rejects.toBeInstanceOf(UserFacingError);
  expect(mockUpload).not.toHaveBeenCalled();
  expect(mockCreate).not.toHaveBeenCalled();
});
