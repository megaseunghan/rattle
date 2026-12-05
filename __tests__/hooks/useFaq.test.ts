import { renderHook } from '@testing-library/react-native';
import { useFaqActions, useFaqCompose, useFaqImport } from '../../lib/hooks/useFaq';
import { queryClient, queryKeys, useQueryScope } from '../../lib/query';
import type { FaqList } from '../../lib/types/faq';

const mockReorderTopics = jest.fn(), mockImport = jest.fn(), mockSubmit = jest.fn(), mockRemovePhotos = jest.fn();
let mockUuid = 0;
let mockAuth = { user: { id: 'u' }, store: { id: 'store-a' }, permissionRevision: 'r1', devPreviewMode: 'self', realRole: 'admin', currentRole: 'admin' };
jest.mock('expo-crypto', () => ({ randomUUID: () => `REQ-${++mockUuid}` }));
jest.mock('expo-router', () => ({ useFocusEffect: jest.fn() }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => mockAuth }));
jest.mock('../../lib/services/faq', () => ({
  reorderFaqTopics: (...args: unknown[]) => mockReorderTopics(...args),
  importFaqItems: (...args: unknown[]) => mockImport(...args),
}));
jest.mock('../../lib/services/faqPhotos', () => ({ removeFaqPhotos: (...args: unknown[]) => mockRemovePhotos(...args) }));
jest.mock('../../lib/faq/submitFaq', () => ({
  newFaqSubmitSession: (requestId: string) => ({ requestId }),
  submitFaq: (...args: unknown[]) => mockSubmit(...args),
}));

const list: FaqList = { role: 'owner', can_edit: true, topics: [{ id: 't1', name: '가', items: [] }, { id: 't2', name: '나', items: [] }] };

beforeEach(() => {
  jest.clearAllMocks();
  queryClient.clear();
  mockAuth = { user: { id: 'u' }, store: { id: 'store-a' }, permissionRevision: 'r1', devPreviewMode: 'self', realRole: 'admin', currentRole: 'admin' };
  mockSubmit.mockResolvedValue({ itemIds: ['i1'], removedPaths: ['x.jpg'], savedEarlierVersion: false });
  mockImport.mockResolvedValue({ item_ids: ['n1'], skipped: 0, reused: false });
});

function setup() {
  const view = renderHook(() => ({ actions: useFaqActions(), scope: useQueryScope() }));
  const key = queryKeys.store(view.result.current.scope, 'store-a', 'faq', 'list');
  queryClient.setQueryData(key, list);
  return { ...view, key };
}

test('주제 순서 저장이 실패하면 화면 캐시를 원래 순서로 되돌린다', async () => {
  const { result, key } = setup();
  mockReorderTopics.mockRejectedValueOnce({ message: 'FAQ_STALE' });
  await expect(result.current.actions.reorderTopics(['t2', 't1'])).rejects.toEqual({ message: 'FAQ_STALE' });
  expect(queryClient.getQueryData<FaqList>(key)?.topics.map(topic => topic.id)).toEqual(['t1', 't2']);
});

test('주제 순서 저장이 되면 바꾼 순서가 남는다', async () => {
  const { result, key } = setup();
  mockReorderTopics.mockResolvedValueOnce(undefined);
  await result.current.actions.reorderTopics(['t2', 't1']);
  expect(mockReorderTopics).toHaveBeenCalledWith('store-a', ['t2', 't1']);
  expect(queryClient.getQueryData<FaqList>(key)?.topics.map(topic => topic.id)).toEqual(['t2', 't1']);
});

test('역할 미리보기 중에는 순서를 저장하지 않는다', async () => {
  mockAuth = { ...mockAuth, devPreviewMode: 'part_timer', currentRole: 'member' };
  const { result } = setup();
  await expect(result.current.actions.reorderTopics(['t2', 't1'])).rejects.toThrow();
  expect(mockReorderTopics).not.toHaveBeenCalled();
});

test('쓰기를 연 뒤 매장이 바뀌면 저장하지 않는다', async () => {
  const { result, rerender } = renderHook(() => useFaqCompose());
  mockAuth = { ...mockAuth, store: { id: 'store-b' } };
  rerender({});
  await expect(result.current.save({ storeIds: ['store-b'], input: { topicName: '가', question: 'q', answer: 'a' }, photos: [] }))
    .rejects.toThrow('매장이나 계정이 바뀌었어요');
  expect(mockSubmit).not.toHaveBeenCalled();
});

test('저장하면 같은 세션으로 보내고 안 쓰는 사진 파일을 치운다', async () => {
  const { result } = renderHook(() => useFaqCompose());
  const saved = await result.current.save({ storeIds: ['store-a', 'store-b'], input: { topicName: '가', question: 'q', answer: 'a' }, photos: [] });
  expect(saved).toEqual({ itemIds: ['i1'], savedEarlierVersion: false });
  expect(mockSubmit).toHaveBeenCalledWith(expect.objectContaining({ requestId: expect.stringMatching(/^req-/) }), expect.objectContaining({ storeId: 'store-a' }));
  expect(mockRemovePhotos).toHaveBeenCalledWith(['x.jpg']);
});

test('가져오기: 같은 선택을 다시 누르면 같은 요청 ID, 고른 것이 바뀌면 새 요청 ID', async () => {
  const { result } = renderHook(() => useFaqImport());
  await result.current.run('store-b', ['i2', 'i1']);
  await result.current.run('store-b', ['i1', 'i2']);
  await result.current.run('store-b', ['i1']);
  const ids = mockImport.mock.calls.map(call => call[0]);
  expect(ids[0]).toBe(ids[1]);
  expect(ids[2]).not.toBe(ids[1]);
  expect(mockImport).toHaveBeenLastCalledWith(ids[2], 'store-b', 'store-a', ['i1']);
});

test('고치기 화면을 연 뒤 매장이 바뀌면 지우지 않는다', async () => {
  const { result, rerender } = renderHook(() => useFaqCompose());
  mockAuth = { ...mockAuth, store: { id: 'store-b' } };
  rerender({});
  await expect(result.current.remove('item-1')).rejects.toThrow('매장이나 계정이 바뀌었어요');
});
