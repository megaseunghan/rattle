import { removeCleaningItem, reorderCleaningItems, updateCleaningItem } from '../../lib/services/cleaning';

const mockResults: { data: unknown[] | null; error: { message: string } | null }[] = [];
const mockCalls: string[] = [];
jest.mock('../../lib/services/cacheInvalidation', () => ({ invalidateCachedStore: jest.fn(async () => {}) }));
jest.mock('../../lib/supabase', () => {
  const builder = (): any => {
    const b: any = {};
    for (const name of ['update', 'delete', 'eq']) b[name] = (..._args: unknown[]) => { mockCalls.push(name); return b; };
    b.select = (columns: string) => { mockCalls.push(`select:${columns}`); return Promise.resolve(mockResults.shift() ?? { data: [{ id: 'x' }], error: null }); };
    return b;
  };
  return { supabase: { from: () => builder() } };
});

beforeEach(() => { mockResults.length = 0; mockCalls.length = 0; });

it('서버가 권한 없이 0행으로 거절한 고치기는 실패로 알린다', async () => {
  mockResults.push({ data: [], error: null });
  await expect(updateCleaningItem('a', '새 이름')).rejects.toThrow('이 항목을 고칠 수 없어요. 다시 불러와 주세요.');
  expect(mockCalls).toContain('select:id');
});
it('바뀐 행이 있으면 고치기·지우기는 성공한다', async () => {
  await expect(updateCleaningItem('a', '새 이름', 3)).resolves.toBeUndefined();
  await expect(removeCleaningItem('a')).resolves.toBeUndefined();
});
it('0행으로 끝난 지우기는 실패로 알린다', async () => {
  mockResults.push({ data: null, error: null });
  await expect(removeCleaningItem('a')).rejects.toThrow('이 항목을 고칠 수 없어요');
});
it('순서 저장 중 한 줄이라도 0행이면 실패로 알린다', async () => {
  mockResults.push({ data: [{ id: 'a' }], error: null }, { data: [], error: null });
  await expect(reorderCleaningItems([{ id: 'a', sort_order: 0 }, { id: 'b', sort_order: 1 }])).rejects.toThrow('이 항목을 고칠 수 없어요');
});
it('서버 오류는 그대로 실패시킨다', async () => {
  mockResults.push({ data: null, error: { message: 'boom' } });
  await expect(updateCleaningItem('a', 'x')).rejects.toThrow('boom');
});
