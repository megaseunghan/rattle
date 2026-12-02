import { supabase } from '../../lib/supabase';
import { confirmCategoryCheck } from '../../lib/services/stockChecks';
import { deleteRecipe, normalizeRecipeDetails, saveRecipeDetails } from '../../lib/services/recipes';
import { recipeDetailsOf } from '../../lib/types/stockRecipe';
import { recipeDetailsChanged, emptyRecipeDetailsDraft } from '../../lib/components/recipe/RecipeDetailsFields';

const mockUpload = jest.fn();
const mockRemove = jest.fn();
const mockNotify = jest.fn();
const mockInvalidateStore = jest.fn();
jest.mock('../../lib/supabase', () => ({
  supabase: {
    from: jest.fn(),
    rpc: jest.fn(),
    storage: { from: jest.fn(() => ({ upload: (...args: unknown[]) => mockUpload(...args), remove: (...args: unknown[]) => mockRemove(...args) })) },
  },
}));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE' }));
jest.mock('../../lib/services/notifications', () => ({ notifyIfEnabled: (...args: unknown[]) => mockNotify(...args) }));
jest.mock('../../lib/query/client', () => ({ invalidateStoreData: (...args: unknown[]) => mockInvalidateStore(...args) }));
jest.mock('../../lib/services/cacheInvalidation', () => ({ invalidateCachedStore: jest.fn(async () => undefined) }));
// 이 파일은 동적 import 없이 쓰는 media 모듈을 끌어오지 않도록 RecipeDetailsFields의 picker를 막는다.
jest.mock('../../lib/media/recipePhoto', () => ({ pickRecipePhoto: jest.fn() }));
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));

const db = supabase as unknown as { from: jest.Mock; rpc: jest.Mock };

function updateChain(result: { data: unknown; error: unknown }) {
  const chain: Record<string, jest.Mock> = {};
  chain.update = jest.fn(() => chain);
  chain.eq = jest.fn(() => chain);
  chain.delete = jest.fn(() => chain);
  chain.select = jest.fn(async () => result);
  return chain;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockUpload.mockResolvedValue({ error: null });
  mockRemove.mockResolvedValue({ error: null });
  mockNotify.mockResolvedValue(undefined);
  mockInvalidateStore.mockResolvedValue(undefined);
});

describe('confirmCategoryCheck', () => {
  const base = { storeId: 's', category: '비품', items: [{ id: 'a', name: '휴지', unit: '롤', min_stock: 6 }] };

  it('고친 수량만 보내고 기준 이하가 된 품목만 알림을 남긴다', async () => {
    db.rpc.mockResolvedValue({ data: { category: '비품', checked_at: '2026-12-02T01:00:00Z', checked_by_name: '이도윤' }, error: null });
    const saved = await confirmCategoryCheck({ ...base, counts: [{ id: 'a', current_stock: 3 }] });
    expect(db.rpc).toHaveBeenCalledWith('confirm_ingredient_category_check', { p_store_id: 's', p_category: '비품', p_counts: [{ id: 'a', current_stock: 3 }] });
    expect(saved.checked_by_name).toBe('이도윤');
    expect(mockNotify).toHaveBeenCalledTimes(1);
    expect(mockInvalidateStore).toHaveBeenCalledWith('s', ['ingredients', 'ingredient-checks', 'home-alerts']);
  });

  it('수량을 안 고쳐도 확인만 남긴다(알림 없음)', async () => {
    db.rpc.mockResolvedValue({ data: { category: '비품', checked_at: 'x', checked_by_name: null }, error: null });
    await confirmCategoryCheck({ ...base, counts: [] });
    expect(mockNotify).not.toHaveBeenCalled();
  });

  it.each([
    ['STOCK_CHECK_STALE', undefined, '그 사이 품목이 바뀌었어요. 다시 불러온 뒤 확인해 주세요.'],
    ['STOCK_CHECK_FORBIDDEN', '42501', '이 매장 재고를 확인할 수 없어요.'],
    ['STOCK_CHECK_INVALID', undefined, '수량을 0 이상의 숫자로 적어 주세요.'],
  ])('서버 오류 %s는 다음 행동을 알려 주는 문구로 바꾼다', async (message, code, expected) => {
    db.rpc.mockResolvedValue({ data: null, error: { message, code } });
    await expect(confirmCategoryCheck({ ...base, counts: [] })).rejects.toThrow(expected);
    expect(mockInvalidateStore).not.toHaveBeenCalled();
  });

  it('저장 뒤 캐시 갱신만 실패하면 성공으로 두고 새로고침이 필요하다고 알린다', async () => {
    db.rpc.mockResolvedValue({ data: { category: '비품', checked_at: 'x', checked_by_name: null }, error: null });
    mockInvalidateStore.mockRejectedValue(new Error('offline'));
    await expect(confirmCategoryCheck({ ...base, counts: [] })).resolves.toMatchObject({ cacheRefreshFailed: true });
  });
});

describe('레시피 사진·만드는 법 저장', () => {
  const input = { storeId: 's', recipeId: 'r', servingNote: '  차갑게 · 300mL 유리잔 ', steps: [' 얼음을 넣어요 ', '', '물을 부어요'], previousPhotoPath: null };

  it('입력을 서버 제약에 맞춰 다듬는다(빈 단계 빼기·80자·20단계)', () => {
    expect(normalizeRecipeDetails(input.servingNote, input.steps)).toEqual({ serving_note: '차갑게 · 300mL 유리잔', steps: ['얼음을 넣어요', '물을 부어요'] });
    expect(normalizeRecipeDetails('   ', []).serving_note).toBeNull();
    expect(normalizeRecipeDetails('가'.repeat(90), Array(25).fill('단계')).steps).toHaveLength(20);
    expect(normalizeRecipeDetails('가'.repeat(90), []).serving_note).toHaveLength(80);
  });

  it('새 사진은 먼저 올리고 레시피를 바꾼 뒤 예전 사진을 지운다', async () => {
    const chain = updateChain({ data: [{ id: 'r' }], error: null });
    db.from.mockReturnValue(chain);
    const result = await saveRecipeDetails({ ...input, photo: { kind: 'new', bytes: new ArrayBuffer(4) }, previousPhotoPath: 's/r/old.jpg' });
    expect(result.photoPath).toBe('s/r/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.jpg');
    expect(mockUpload).toHaveBeenCalledWith(result.photoPath, expect.any(ArrayBuffer), expect.objectContaining({ contentType: 'image/jpeg', upsert: false }));
    expect(chain.update).toHaveBeenCalledWith({ serving_note: '차갑게 · 300mL 유리잔', steps: ['얼음을 넣어요', '물을 부어요'], photo_path: result.photoPath });
    expect(mockRemove).toHaveBeenCalledWith(['s/r/old.jpg']);
    expect(mockUpload.mock.invocationCallOrder[0]).toBeLessThan(chain.update.mock.invocationCallOrder[0]);
  });

  it('사진을 그대로 두면 사진 칸을 보내지 않고(남이 바꾼 사진을 덮지 않음) 올리지도 지우지도 않는다', async () => {
    const chain = updateChain({ data: [{ id: 'r' }], error: null });
    db.from.mockReturnValue(chain);
    await saveRecipeDetails({ ...input, photo: { kind: 'keep' }, previousPhotoPath: 's/r/old.jpg' });
    expect(chain.update.mock.calls[0][0]).not.toHaveProperty('photo_path');
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it('레시피를 못 바꾸면(권한 없음·0줄) 방금 올린 사진을 지우고 실패를 알린다', async () => {
    db.from.mockReturnValue(updateChain({ data: [], error: null }));
    await expect(saveRecipeDetails({ ...input, photo: { kind: 'new', bytes: new ArrayBuffer(4) } })).rejects.toThrow('이 레시피를 고칠 수 없어요.');
    expect(mockRemove).toHaveBeenCalledWith(['s/r/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.jpg']);
  });

  it('사진 올리기가 실패하면 레시피 줄을 바꾸지 않는다', async () => {
    mockUpload.mockResolvedValue({ error: new Error('upload failed') });
    const chain = updateChain({ data: [{ id: 'r' }], error: null });
    db.from.mockReturnValue(chain);
    await expect(saveRecipeDetails({ ...input, photo: { kind: 'new', bytes: new ArrayBuffer(4) } })).rejects.toThrow('upload failed');
    expect(chain.update).not.toHaveBeenCalled();
  });

  it('레시피 줄을 먼저 지우고 사진은 그다음에 지운다', async () => {
    const chain = updateChain({ data: null, error: null });
    chain.eq = jest.fn(async () => ({ error: null })) as never;
    db.from.mockReturnValue(chain);
    await deleteRecipe('r', 's/r/p.jpg');
    expect(mockRemove).toHaveBeenCalledWith(['s/r/p.jpg']);
    expect(chain.delete.mock.invocationCallOrder[0]).toBeLessThan(mockRemove.mock.invocationCallOrder[0]);
  });

  it('레시피 줄 삭제가 실패하면 사진을 지우지 않는다(사진만 사라지지 않게)', async () => {
    const chain = updateChain({ data: null, error: null });
    chain.eq = jest.fn(async () => ({ error: { message: 'offline' } })) as never;
    db.from.mockReturnValue(chain);
    await expect(deleteRecipe('r', 's/r/p.jpg')).rejects.toThrow('offline');
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it('다른 레시피 폴더의 사진 경로는 지우지 않는다', async () => {
    const chain = updateChain({ data: null, error: null });
    chain.eq = jest.fn(async () => ({ error: null })) as never;
    db.from.mockReturnValue(chain);
    await deleteRecipe('r', 's/other/p.jpg');
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it('저장 뒤 화면 새로고침만 실패하면 저장 성공으로 돌려준다(사진을 다시 올리지 않게)', async () => {
    db.from.mockReturnValue(updateChain({ data: [{ id: 'r' }], error: null }));
    const { invalidateCachedStore } = jest.requireMock('../../lib/services/cacheInvalidation') as { invalidateCachedStore: jest.Mock };
    invalidateCachedStore.mockRejectedValueOnce(new Error('offline'));
    await expect(saveRecipeDetails({ ...input, photo: { kind: 'new', bytes: new ArrayBuffer(4) } })).resolves.toMatchObject({ cacheRefreshFailed: true });
    expect(mockUpload).toHaveBeenCalledTimes(1);
  });
});

describe('레시피 새 칸 읽기·고침 판정', () => {
  it('SQL 적용 전 서버(칸 없음)도 빈 값으로 읽는다', () => {
    expect(recipeDetailsOf({})).toEqual({ photo_path: null, serving_note: null, steps: [] });
    expect(recipeDetailsOf({ steps: ['  ', '넣어요'] }).steps).toEqual(['넣어요']);
  });
  it('아무것도 안 넣은 새 레시피는 고친 것이 아니다', () => {
    const original = { servingNote: '', steps: [] };
    expect(recipeDetailsChanged(emptyRecipeDetailsDraft(), original)).toBe(false);
    expect(recipeDetailsChanged({ ...emptyRecipeDetailsDraft(), steps: ['얼음'] }, original)).toBe(true);
    expect(recipeDetailsChanged({ ...emptyRecipeDetailsDraft(), photo: { kind: 'remove' } }, original)).toBe(true);
    expect(recipeDetailsChanged({ photo: { kind: 'keep' }, servingNote: ' 잔 ', steps: ['a', ''] }, { servingNote: '잔', steps: ['a'] })).toBe(false);
  });
});
