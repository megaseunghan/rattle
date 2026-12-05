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

test('사진 올리기가 두 번 끊기면 글을 올리지 않고, 다시 누르면 실패한 사진만 올린다', async () => {
  const session = newBoardSubmitSession('req-1');
  mockUpload.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('network')).mockRejectedValueOnce(new Error('network'));
  await expect(submitBoardPost(session, args)).rejects.toBeInstanceOf(UserFacingError);
  expect(mockCreate).not.toHaveBeenCalled();
  expect(mockPush).not.toHaveBeenCalled();

  await submitBoardPost(session, args);
  expect(mockReserve).toHaveBeenCalledTimes(1);
  expect(mockUpload.mock.calls.map(call => call[0])).toEqual(['set-1/a.jpg', 'set-1/b.jpg', 'set-1/b.jpg', 'set-1/b.jpg']);
  expect(mockPrepare).toHaveBeenCalledTimes(3);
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
  mockUpload.mockRejectedValue(new Error('network'));
  await expect(submitBoardPost(session, args)).rejects.toBeInstanceOf(UserFacingError);
  mockUpload.mockResolvedValue(undefined);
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

test('사진은 셋씩 동시에 줄이고 올린다(한 장씩 기다리지 않는다)', async () => {
  const uris = ['1', '2', '3', '4', '5'].map(n => `file:///${n}.jpg`);
  mockReserve.mockResolvedValueOnce({ set_id: 'set-5', photos: uris.map((_, index) => ({ id: `${index}`, path: `set-5/${index}.jpg` })) });
  let running = 0, peak = 0;
  const finishers: (() => void)[] = [];
  mockUpload.mockImplementation(() => new Promise<void>(resolve => {
    running += 1; peak = Math.max(peak, running);
    finishers.push(() => { running -= 1; resolve(); });
  }));
  const session = newBoardSubmitSession('req-1');
  const done = submitBoardPost(session, { ...args, photoUris: uris });
  const flush = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };
  await flush();
  expect(running).toBe(3);
  while (finishers.length) { finishers.shift()!(); await flush(); }
  await done;
  expect(peak).toBe(3);
  expect(mockUpload).toHaveBeenCalledTimes(5);
  expect(mockCreate).toHaveBeenCalledWith('req-1', ['store-1'], input, 'set-5');
});

test('한 번 끊긴 사진은 그 사진만 바로 한 번 더 올려 본다', async () => {
  const session = newBoardSubmitSession('req-1');
  mockUpload.mockImplementation(async (path: string) => {
    if (path === 'set-1/b.jpg' && mockUpload.mock.calls.filter(call => call[0] === path).length === 1) throw new Error('network');
  });
  await submitBoardPost(session, args);
  expect(mockUpload.mock.calls.map(call => call[0]).sort()).toEqual(['set-1/a.jpg', 'set-1/b.jpg', 'set-1/b.jpg']);
  expect(mockPrepare).toHaveBeenCalledTimes(2);
  expect(mockCreate).toHaveBeenCalledWith('req-1', ['store-1'], input, 'set-1');
});

test('사진 하나가 실패해도 이미 시작한 사진은 끝까지 올리고, 다시 누르면 실패한 사진만 같은 요청 ID로 이어 간다', async () => {
  const uris = ['file:///1.jpg', 'file:///2.jpg', 'file:///3.jpg'];
  mockReserve.mockResolvedValueOnce({ set_id: 'set-3', photos: uris.map((_, index) => ({ id: `${index}`, path: `set-3/${index}.jpg` })) });
  mockUpload.mockImplementation(async (path: string) => { if (path === 'set-3/0.jpg') throw new Error('network'); });
  const session = newBoardSubmitSession('req-7');
  await expect(submitBoardPost(session, { ...args, photoUris: uris })).rejects.toThrow('사진을 올리지 못했어요');
  expect([...session.uploaded].sort()).toEqual(['set-3/1.jpg', 'set-3/2.jpg']);
  expect(mockCreate).not.toHaveBeenCalled();

  mockUpload.mockReset(); mockUpload.mockResolvedValue(undefined);
  await submitBoardPost(session, { ...args, photoUris: uris });
  expect(mockUpload.mock.calls.map(call => call[0])).toEqual(['set-3/0.jpg']);
  expect(mockReserve).toHaveBeenCalledTimes(1);
  expect(mockCreate).toHaveBeenCalledWith('req-7', ['store-1'], input, 'set-3');
});
