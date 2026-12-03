import { supabase } from '../../lib/supabase';
import { getAllIngredients } from '../../lib/services/stockChecks';
import { getIngredientById, INGREDIENT_COLUMNS, isMissingPackColumn, STOCK_COLUMNS, stockAmountText, updateIngredient } from '../../lib/services/ingredients';
import { getErrorMessage } from '../../lib/utils/error';

jest.mock('../../lib/supabase', () => ({ supabase: { from: jest.fn(), rpc: jest.fn() } }));
jest.mock('../../lib/services/notifications', () => ({ notifyIfEnabled: jest.fn(async () => undefined) }));
jest.mock('../../lib/services/cacheInvalidation', () => ({ invalidateCachedStore: jest.fn(async () => undefined) }));
jest.mock('../../lib/query/client', () => ({ invalidateStoreData: jest.fn(async () => undefined) }));

const db = supabase as unknown as { from: jest.Mock };
const MISSING = { code: '42703', message: 'column ingredients.pack_size does not exist' };
const row = { id: 'm', store_id: 's', name: '우유', category: '식자재', current_stock: 18500, unit: 'ml', min_stock: 0, updated_at: '', created_at: '' };

/** select(columns)에 따라 결과를 돌려주는 가짜 체인. 부른 칸 목록을 남긴다. */
function chain(resultFor: (columns: string) => { data: unknown; error: unknown }) {
  const calls: string[] = [];
  let columns = '';
  const c: Record<string, unknown> = {};
  for (const name of ['eq', 'order', 'update', 'insert']) c[name] = jest.fn(() => c);
  c.select = jest.fn((cols: string) => { columns = cols; calls.push(cols); return c; });
  c.range = jest.fn(async () => resultFor(columns));
  c.single = jest.fn(async () => resultFor(columns));
  return { c, calls };
}

beforeEach(() => jest.clearAllMocks());

it('묶음 칸 없음(42703)만 알아본다', () => {
  expect(isMissingPackColumn(MISSING)).toBe(true);
  expect(isMissingPackColumn({ code: '42703', message: 'column ingredients.foo does not exist' })).toBe(false);
  expect(isMissingPackColumn({ code: '42501', message: 'permission denied for pack_size' })).toBe(false);
  expect(isMissingPackColumn(null)).toBe(false);
});

it('재고 화면은 묶음 칸까지 읽고, 칸이 없는 서버면 예전 칸으로 다시 읽는다', async () => {
  const { c, calls } = chain(cols => cols.includes('pack_size') ? { data: null, error: MISSING } : { data: [row], error: null });
  db.from.mockReturnValue(c);
  await expect(getAllIngredients('s')).resolves.toEqual([expect.objectContaining({ id: 'm', last_price: null })]);
  expect(calls).toEqual([STOCK_COLUMNS, INGREDIENT_COLUMNS]);
});

it('권한 거절 같은 다른 오류는 다시 읽지 않고 그대로 던진다', async () => {
  const denied = { code: '42501', message: 'permission denied for table ingredients' };
  const { c, calls } = chain(() => ({ data: null, error: denied }));
  db.from.mockReturnValue(c);
  await expect(getAllIngredients('s')).rejects.toEqual(denied);
  expect(calls).toEqual([STOCK_COLUMNS]);
});

it('묶음 크기는 글로 와도 수로 맞춘다', async () => {
  const { c } = chain(() => ({ data: { ...row, pack_size: '1000', pack_label: '팩' }, error: null }));
  db.from.mockReturnValue(c);
  await expect(getIngredientById('m')).resolves.toEqual(expect.objectContaining({ pack_size: 1000, pack_label: '팩' }));
});

it('고치기도 칸이 없는 서버면 예전 칸으로 한 번 더 보낸다(42703은 문장 전체가 실패한 것)', async () => {
  const { c, calls } = chain(cols => cols.includes('pack_size') ? { data: null, error: MISSING } : { data: { ...row, current_stock: 17000 }, error: null });
  db.from.mockReturnValue(c);
  await expect(updateIngredient('m', { current_stock: 17000 })).resolves.toEqual(expect.objectContaining({ current_stock: 17000 }));
  expect(calls).toEqual([STOCK_COLUMNS, INGREDIENT_COLUMNS]);
});

it("알림 글은 묶음이 있으면 '3팩(3000ml)'", () => {
  expect(stockAmountText(3500, { unit: 'ml', pack_size: 1000, pack_label: '팩' })).toBe('3팩(3500ml)');
  expect(stockAmountText(3, { unit: '롤' })).toBe('3롤');
});

it('묶음 칸을 보냈는데 서버에 칸이 없으면(PGRST204) 다시 보내지 않고 묶음을 끄라고 알린다', async () => {
  const noColumn = { code: 'PGRST204', message: "Could not find the 'pack_size' column of 'ingredients' in the schema cache" };
  const { c, calls } = chain(() => ({ data: null, error: noColumn }));
  db.from.mockReturnValue(c);
  const failure = await updateIngredient('m', { pack_size: 1000, pack_label: '팩' }).catch((e: unknown) => e);
  expect(getErrorMessage(failure, '저장하지 못했어요.')).toBe('묶음 설정은 아직 저장할 수 없어요. 묶음을 끄고 저장해 주세요.');
  expect(calls).toEqual([STOCK_COLUMNS]);
});

it('권한 거절(42501)은 묶음 칸 문제로 보지 않는다', () => {
  expect(isMissingPackColumn({ code: '42501', message: 'permission denied for column pack_size' })).toBe(false);
});
