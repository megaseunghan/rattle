import { renderHook } from '@testing-library/react-native';
import { useBoardCompose } from '../../lib/hooks/useBoardCompose';
import type { BoardPostInput } from '../../lib/types/board';

const mockSubmit = jest.fn(), mockUpdate = jest.fn(), mockInvalidate = jest.fn(), mockApplyEdit = jest.fn();
let mockAuth = { user: { id: 'u' }, store: { id: 'store-a' }, permissionRevision: 'r1', devPreviewMode: 'self' };
jest.mock('expo-crypto', () => ({ randomUUID: () => 'REQ-1' }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => mockAuth }));
jest.mock('../../lib/board/submitPost', () => ({
  newBoardSubmitSession: (requestId: string) => ({ requestId, reservation: null, uploaded: new Set() }),
  submitBoardPost: (...args: unknown[]) => mockSubmit(...args),
}));
jest.mock('../../lib/services/board', () => ({ updateBoardPost: (...args: unknown[]) => mockUpdate(...args) }));
jest.mock('../../lib/hooks/useBoard', () => ({
  refreshBoardInBackground: (...args: unknown[]) => mockInvalidate(...args),
  applyBoardPostEdit: (...args: unknown[]) => mockApplyEdit(...args),
}));
jest.mock('../../lib/query', () => ({ useQueryScope: () => 'scope-1' }));

const input: BoardPostInput = { kind: 'notice', title: '공지', body: '', audience: 'all', isPinned: false, mustConfirm: false, adminOnly: false, allowComments: true };

beforeEach(() => {
  jest.clearAllMocks();
  mockAuth = { user: { id: 'u' }, store: { id: 'store-a' }, permissionRevision: 'r1', devPreviewMode: 'self' };
  mockSubmit.mockResolvedValue(['p1', 'p2']);
  mockUpdate.mockResolvedValue(undefined);
  mockInvalidate.mockReturnValue(undefined);
  mockApplyEdit.mockResolvedValue(undefined);
});

test('글을 올리면 같은 요청 ID로 보내고 올린 매장들의 캐시를 버린다', async () => {
  const { result } = renderHook(() => useBoardCompose());
  expect(await result.current.create(['store-a', 'store-b'], input, ['file:///1.jpg'])).toEqual(['p1', 'p2']);
  expect(mockSubmit).toHaveBeenCalledWith(expect.objectContaining({ requestId: 'req-1' }), { storeId: 'store-a', storeIds: ['store-a', 'store-b'], input, photoUris: ['file:///1.jpg'] });
  expect(mockInvalidate).toHaveBeenCalledWith(['store-a', 'store-b']);
});

test('글이 저장되면 목록 다시 받기를 기다리지 않고 바로 끝난다(앞 화면으로 바로 돌아간다)', async () => {
  const { result } = renderHook(() => useBoardCompose());
  await expect(result.current.create(['store-a'], input, [])).resolves.toEqual(['p1', 'p2']);
  expect(mockInvalidate).toHaveBeenCalledWith(['store-a']);
  await expect(result.current.update('p1', input)).resolves.toBeUndefined();
  expect(mockApplyEdit).toHaveBeenCalledWith('scope-1', 'store-a', 'p1', input);
  expect(mockInvalidate).toHaveBeenLastCalledWith(['store-a']);
  // 글 보기 캐시에 고친 값을 넣은 뒤 다시 받는다.
  expect(mockApplyEdit.mock.invocationCallOrder[0]).toBeLessThan(mockInvalidate.mock.invocationCallOrder[1]);
});

test('글 고치기에 실패하면 캐시를 바꾸지 않는다', async () => {
  const { result } = renderHook(() => useBoardCompose());
  mockUpdate.mockRejectedValueOnce(new Error('offline'));
  await expect(result.current.update('p1', input)).rejects.toThrow('offline');
  expect(mockApplyEdit).not.toHaveBeenCalled();
  expect(mockInvalidate).not.toHaveBeenCalled();
});

test('글 저장에 실패하면 던지고 다시 받기를 하지 않으며, 다시 누르면 같은 요청 ID로 보낸다', async () => {
  const { result } = renderHook(() => useBoardCompose());
  mockSubmit.mockRejectedValueOnce(new Error('timeout'));
  await expect(result.current.create(['store-a'], input, [])).rejects.toThrow('timeout');
  expect(mockInvalidate).not.toHaveBeenCalled();
  await result.current.create(['store-a'], input, []);
  expect(mockSubmit.mock.calls.map(call => (call[0] as { requestId: string }).requestId)).toEqual(['req-1', 'req-1']);
});

test('글쓰기를 연 뒤 매장이 바뀌면(알림을 눌러 다른 매장으로 간 경우) 올리지도 고치지도 않는다', async () => {
  const { result, rerender } = renderHook(() => useBoardCompose());
  mockAuth = { ...mockAuth, store: { id: 'store-b' }, permissionRevision: 'r2' };
  rerender({});
  await expect(result.current.create(['store-b'], input, [])).rejects.toThrow('매장이나 계정이 바뀌었어요');
  await expect(result.current.update('p1', input)).rejects.toThrow('매장이나 계정이 바뀌었어요');
  expect(mockSubmit).not.toHaveBeenCalled();
  expect(mockUpdate).not.toHaveBeenCalled();
});

test('계정이 바뀌면 올리지 않고, 글쓰기를 연 매장으로 돌아오면 다시 올릴 수 있다', async () => {
  const { result, rerender } = renderHook(() => useBoardCompose());
  mockAuth = { ...mockAuth, user: { id: 'other' } };
  rerender({});
  await expect(result.current.create(['store-a'], input, [])).rejects.toThrow('매장이나 계정이 바뀌었어요');
  mockAuth = { ...mockAuth, user: { id: 'u' }, store: { id: 'store-b' } };
  rerender({});
  mockAuth = { ...mockAuth, store: { id: 'store-a' } };
  rerender({});
  await expect(result.current.create(['store-a'], input, [])).resolves.toEqual(['p1', 'p2']);
  expect(mockSubmit).toHaveBeenCalledTimes(1);
});

test('역할 미리보기 중에는 올리지 않는다', async () => {
  mockAuth = { ...mockAuth, devPreviewMode: 'regular' };
  const { result } = renderHook(() => useBoardCompose());
  await expect(result.current.create(['store-a'], input, [])).rejects.toThrow();
  expect(mockSubmit).not.toHaveBeenCalled();
});
