import { newFaqSubmitSession, submitFaq, type FaqDraftPhoto } from '../../lib/faq/submitFaq';
import { UserFacingError } from '../../lib/utils/error';
import type { FaqInput } from '../../lib/types/faq';

const mockReserve = jest.fn();
const mockCreate = jest.fn();
const mockUpdate = jest.fn();
const mockUpload = jest.fn();
const mockPrepare = jest.fn();
jest.mock('../../lib/services/faq', () => ({
  reserveFaqPhotos: (...args: unknown[]) => mockReserve(...args),
  createFaqItems: (...args: unknown[]) => mockCreate(...args),
  updateFaqItem: (...args: unknown[]) => mockUpdate(...args),
}));
jest.mock('../../lib/services/faqPhotos', () => ({ uploadFaqPhotoBytes: (...args: unknown[]) => mockUpload(...args) }));
jest.mock('../../lib/media/boardPhoto', () => ({ prepareBoardPhotoBytes: (...args: unknown[]) => mockPrepare(...args) }));

const input: FaqInput = { topicName: '재고·물품', question: '영수증 용지는 어디 있어요?', answer: '카운터 아래 서랍이에요.' };
const fresh: FaqDraftPhoto[] = [{ kind: 'new', uri: 'file:///1.jpg' }, { kind: 'new', uri: 'file:///2.jpg' }];
const reservation = { photos: [{ id: 'a', path: 'a.jpg' }, { id: 'b', path: 'b.jpg' }] };
const args = { storeId: 'store-1', storeIds: ['store-1', 'store-2'], input, photos: fresh };

beforeEach(() => {
  jest.clearAllMocks();
  mockReserve.mockResolvedValue(reservation);
  mockPrepare.mockResolvedValue(new ArrayBuffer(8));
  mockUpload.mockResolvedValue(undefined);
  mockCreate.mockResolvedValue({ item_ids: ['i1', 'i2'], reused: false });
  mockUpdate.mockResolvedValue(['old.jpg']);
});

test('사진이 없으면 자리를 잡지 않고 매장들에 질문만 올린다', async () => {
  const session = newFaqSubmitSession('req-1');
  expect(await submitFaq(session, { ...args, photos: [] })).toEqual({ itemIds: ['i1', 'i2'], removedPaths: [], savedEarlierVersion: false });
  expect(mockReserve).not.toHaveBeenCalled();
  expect(mockCreate).toHaveBeenCalledWith('req-1', ['store-1', 'store-2'], input, []);
});

test('사진을 순서대로 올리고 그 사진 ID로 질문을 올린다', async () => {
  await submitFaq(newFaqSubmitSession('req-1'), args);
  expect(mockReserve).toHaveBeenCalledWith('store-1', 2);
  expect(mockUpload.mock.calls.map(call => call[0])).toEqual(['a.jpg', 'b.jpg']);
  expect(mockCreate).toHaveBeenCalledWith('req-1', ['store-1', 'store-2'], input, ['a', 'b']);
});

test('사진 올리기에 실패하면 질문을 올리지 않고, 다시 누르면 남은 사진만 올리고 같은 요청 ID를 쓴다', async () => {
  const session = newFaqSubmitSession('req-1');
  mockUpload.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('network'));
  await expect(submitFaq(session, args)).rejects.toBeInstanceOf(UserFacingError);
  expect(mockCreate).not.toHaveBeenCalled();
  await submitFaq(session, args);
  expect(mockReserve).toHaveBeenCalledTimes(1);
  expect(mockUpload.mock.calls.map(call => call[0])).toEqual(['a.jpg', 'b.jpg', 'b.jpg']);
  expect(mockCreate).toHaveBeenCalledWith('req-1', ['store-1', 'store-2'], input, ['a', 'b']);
});

test('고른 사진이 바뀌면 자리를 새로 잡는다', async () => {
  const session = newFaqSubmitSession('req-1');
  mockUpload.mockRejectedValueOnce(new Error('network'));
  await expect(submitFaq(session, args)).rejects.toBeInstanceOf(UserFacingError);
  mockReserve.mockResolvedValueOnce({ photos: [{ id: 'c', path: 'c.jpg' }] });
  await submitFaq(session, { ...args, photos: [fresh[1]] });
  expect(mockReserve).toHaveBeenCalledTimes(2);
  expect(mockCreate).toHaveBeenCalledWith('req-1', expect.anything(), input, ['c']);
});

test('사진을 열지 못하면 그 사진을 빼라고 안내한다', async () => {
  mockPrepare.mockRejectedValueOnce(new Error('decode'));
  await expect(submitFaq(newFaqSubmitSession('req-1'), args)).rejects.toThrow('그 사진을 빼고');
});

test('고치기는 남긴 사진과 새 사진을 원래 순서대로 넘기고 치울 경로를 돌려준다', async () => {
  mockReserve.mockResolvedValueOnce({ photos: [{ id: 'n', path: 'n.jpg' }] });
  const photos: FaqDraftPhoto[] = [{ kind: 'new', uri: 'file:///3.jpg' }, { kind: 'saved', id: 's', path: 's.jpg' }];
  const result = await submitFaq(newFaqSubmitSession('req-1'), { ...args, photos, editItemId: 'item-1' });
  expect(mockUpdate).toHaveBeenCalledWith('item-1', input, ['n', 's']);
  expect(mockCreate).not.toHaveBeenCalled();
  expect(result).toEqual({ itemIds: ['item-1'], removedPaths: ['old.jpg'], savedEarlierVersion: false });
});

test('응답을 못 받은 뒤 내용을 바꿔 다시 보냈는데 서버가 처음 것을 돌려주면 알려 준다', async () => {
  const session = newFaqSubmitSession('req-1');
  mockCreate.mockRejectedValueOnce(new Error('network'));
  await expect(submitFaq(session, { ...args, photos: [] })).rejects.toThrow('network');
  mockCreate.mockResolvedValueOnce({ item_ids: ['i1', 'i2'], reused: true });
  const changed = await submitFaq(session, { ...args, photos: [], input: { ...input, answer: '바꾼 답' } });
  expect(changed.savedEarlierVersion).toBe(true);
  expect(mockCreate).toHaveBeenLastCalledWith('req-1', ['store-1', 'store-2'], { ...input, answer: '바꾼 답' }, []);
});

test('같은 내용을 다시 보내 서버가 처음 것을 돌려주면 그대로 성공이다', async () => {
  const session = newFaqSubmitSession('req-1');
  mockCreate.mockRejectedValueOnce(new Error('network'));
  await expect(submitFaq(session, { ...args, photos: [] })).rejects.toThrow('network');
  mockCreate.mockResolvedValueOnce({ item_ids: ['i1', 'i2'], reused: true });
  expect((await submitFaq(session, { ...args, photos: [] })).savedEarlierVersion).toBe(false);
});

test('서버가 오류 코드로 거절한 내용은 비교에서 빼서, 고쳐 보낸 것이 들어갔을 때 잘못 안내하지 않는다', async () => {
  const session = newFaqSubmitSession('req-1');
  mockCreate.mockRejectedValueOnce({ message: 'FAQ_LIMIT', code: '22023' });
  await expect(submitFaq(session, { ...args, photos: [] })).rejects.toEqual({ message: 'FAQ_LIMIT', code: '22023' });
  const changed = { ...args, photos: [], input: { ...input, answer: '바꾼 답' } };
  mockCreate.mockRejectedValueOnce(new Error('network'));
  await expect(submitFaq(session, changed)).rejects.toThrow('network');
  mockCreate.mockResolvedValueOnce({ item_ids: ['i1', 'i2'], reused: true });
  expect((await submitFaq(session, changed)).savedEarlierVersion).toBe(false);
});
