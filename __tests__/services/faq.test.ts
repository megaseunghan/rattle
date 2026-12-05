import {
  createFaqItems, deleteFaqItem, deleteFaqTopic, importFaqItems, listFaq, listFaqImportSources, renameFaqTopic, reorderFaqItems, reorderFaqTopics,
  reserveFaqPhotos, updateFaqItem,
} from '../../lib/services/faq';
import { FAQ_PHOTO_BUCKET, getFaqPhotoUrls, removeFaqPhotos, uploadFaqPhotoBytes } from '../../lib/services/faqPhotos';
import type { FaqInput } from '../../lib/types/faq';

const mockRpc = jest.fn();
const mockSign = jest.fn();
const mockUpload = jest.fn();
const mockRemove = jest.fn();
const mockFromBucket = jest.fn((_bucket: string) => ({ createSignedUrls: mockSign, upload: mockUpload, remove: mockRemove }));
jest.mock('../../lib/supabase', () => ({ supabase: {
  rpc: (...args: unknown[]) => mockRpc(...args),
  storage: { from: (bucket: string) => mockFromBucket(bucket) },
} }));

const input: FaqInput = { topicName: '포스·결제', question: '포스 마감 어떻게 해요?', answer: '오른쪽 위 마감을 눌러요.' };

beforeEach(() => {
  jest.clearAllMocks();
  mockRpc.mockResolvedValue({ data: null, error: null });
});

test('목록·가져올 매장은 매장 ID만 넘긴다', async () => {
  const list = { role: 'employee', can_edit: false, topics: [] };
  mockRpc.mockResolvedValueOnce({ data: list, error: null });
  expect(await listFaq('store-1')).toBe(list);
  expect(mockRpc).toHaveBeenLastCalledWith('list_faq', { p_store_id: 'store-1' });
  mockRpc.mockResolvedValueOnce({ data: [{ store_id: 'store-2', name: '신동점', count: 9 }], error: null });
  expect(await listFaqImportSources('store-1')).toEqual([{ store_id: 'store-2', name: '신동점', count: 9 }]);
  expect(mockRpc).toHaveBeenLastCalledWith('list_faq_import_sources', { p_store_id: 'store-1' });
});

test('서버 오류는 그대로 던진다(빈 목록으로 꾸미지 않는다)', async () => {
  const error = { message: 'FAQ_ACCESS_DENIED', code: '42501' };
  mockRpc.mockResolvedValue({ data: null, error });
  await expect(listFaq('store-1')).rejects.toBe(error);
  await expect(createFaqItems('req-1', ['store-1'], input, [])).rejects.toBe(error);
  await expect(reorderFaqTopics('store-1', ['t1'])).rejects.toBe(error);
});

test('쓰기는 요청 ID·매장들·주제 이름·질문·답·사진 ID를 넘긴다', async () => {
  mockRpc.mockResolvedValue({ data: { item_ids: ['i1', 'i2'], reused: false }, error: null });
  const stores = ['store-1', 'store-2'] as const;
  expect(await createFaqItems('req-1', stores, input, ['p1'])).toEqual({ item_ids: ['i1', 'i2'], reused: false });
  expect(mockRpc).toHaveBeenCalledWith('create_faq_items', {
    p_request_id: 'req-1', p_store_ids: ['store-1', 'store-2'], p_topic_name: '포스·결제', p_question: '포스 마감 어떻게 해요?',
    p_answer: '오른쪽 위 마감을 눌러요.', p_photo_ids: ['p1'],
  });
});

test('고치기·지우기는 더 이상 쓰지 않는 사진 경로를 돌려준다(없으면 빈 목록)', async () => {
  mockRpc.mockResolvedValueOnce({ data: { photo_paths: ['a.jpg'] }, error: null });
  expect(await updateFaqItem('item-1', input, ['p2'])).toEqual(['a.jpg']);
  expect(mockRpc).toHaveBeenLastCalledWith('update_faq_item', {
    p_item_id: 'item-1', p_topic_name: '포스·결제', p_question: '포스 마감 어떻게 해요?', p_answer: '오른쪽 위 마감을 눌러요.', p_photo_ids: ['p2'],
  });
  mockRpc.mockResolvedValueOnce({ data: null, error: null });
  expect(await deleteFaqItem('item-1')).toEqual([]);
  expect(mockRpc).toHaveBeenLastCalledWith('delete_faq_item', { p_item_id: 'item-1' });
});

test('순서·주제·가져오기 인자', async () => {
  await reorderFaqTopics('store-1', ['t2', 't1']);
  expect(mockRpc).toHaveBeenLastCalledWith('reorder_faq_topics', { p_store_id: 'store-1', p_topic_ids: ['t2', 't1'] });
  await reorderFaqItems('t1', ['i2', 'i1']);
  expect(mockRpc).toHaveBeenLastCalledWith('reorder_faq_items', { p_topic_id: 't1', p_item_ids: ['i2', 'i1'] });
  await renameFaqTopic('t1', '결제');
  expect(mockRpc).toHaveBeenLastCalledWith('rename_faq_topic', { p_topic_id: 't1', p_name: '결제' });
  await deleteFaqTopic('t1');
  expect(mockRpc).toHaveBeenLastCalledWith('delete_faq_topic', { p_topic_id: 't1' });
  mockRpc.mockResolvedValueOnce({ data: { photos: [{ id: 'p', path: 'p.jpg' }] }, error: null });
  expect(await reserveFaqPhotos('store-1', 2)).toEqual({ photos: [{ id: 'p', path: 'p.jpg' }] });
  expect(mockRpc).toHaveBeenLastCalledWith('reserve_faq_photos', { p_store_id: 'store-1', p_count: 2 });
  mockRpc.mockResolvedValueOnce({ data: { item_ids: ['n1'], skipped: 1, reused: false }, error: null });
  expect(await importFaqItems('req-2', 'store-2', 'store-1', ['i1', 'i2'])).toEqual({ item_ids: ['n1'], skipped: 1, reused: false });
  expect(mockRpc).toHaveBeenLastCalledWith('import_faq_items', { p_request_id: 'req-2', p_from_store: 'store-2', p_to_store: 'store-1', p_item_ids: ['i1', 'i2'] });
});

test('사진: 비공개 버킷에서 서명 주소, 받지 못한 사진은 빠진다', async () => {
  mockSign.mockResolvedValue({ data: [{ path: 'a.jpg', signedUrl: 'https://s/a' }, { path: 'b.jpg', signedUrl: null, error: 'x' }], error: null });
  expect(await getFaqPhotoUrls(['a.jpg', 'b.jpg', 'a.jpg', ''])).toEqual({ 'a.jpg': 'https://s/a' });
  expect(mockFromBucket).toHaveBeenCalledWith(FAQ_PHOTO_BUCKET);
  expect(mockSign).toHaveBeenCalledWith(['a.jpg', 'b.jpg'], 3600);
  expect(await getFaqPhotoUrls([])).toEqual({});
});

test('사진 올리기는 jpeg·덮어쓰기 허용, 지우기 실패는 false', async () => {
  mockUpload.mockResolvedValue({ error: null });
  await uploadFaqPhotoBytes('a.jpg', new ArrayBuffer(4));
  expect(mockUpload).toHaveBeenCalledWith('a.jpg', expect.any(ArrayBuffer), expect.objectContaining({ contentType: 'image/jpeg', upsert: true }));
  mockUpload.mockResolvedValue({ error: { message: 'denied' } });
  await expect(uploadFaqPhotoBytes('a.jpg', new ArrayBuffer(4))).rejects.toEqual({ message: 'denied' });
  mockRemove.mockResolvedValue({ error: { message: 'x' } });
  expect(await removeFaqPhotos(['a.jpg'])).toBe(false);
  expect(await removeFaqPhotos([])).toBe(true);
});
