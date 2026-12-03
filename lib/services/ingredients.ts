import { invalidateCachedStore } from './cacheInvalidation';
import { UserFacingError } from '../utils/error';
import { supabase } from '../supabase';
import { Ingredient } from '../../types';
import { notifyIfEnabled } from './notifications';
import type { PackFields } from '../types/stockRecipe';
import { packOf, wholePacks } from '../utils/pack';

/**
 * 재료 표에서 읽는 칸. 단가(last_price)는 서버가 표에서 직접 읽기를 막으므로(20261202190000)
 * select('*')를 쓰지 않고 이 칸만 읽는다. 단가는 파트타이머가 아닐 때만 getIngredientPrices로 받는다.
 */
export const INGREDIENT_COLUMNS = 'id,store_id,name,category,current_stock,unit,min_stock,updated_at,created_at,unit_volume,unit_volume_unit,category_id';

/** 재고 화면·품목 정보가 읽는 칸: 위 칸 + 묶음 단위(20261203150000). 레시피 쪽은 묶음을 쓰지 않아 INGREDIENT_COLUMNS 그대로다. */
export const STOCK_COLUMNS = `${INGREDIENT_COLUMNS},pack_size,pack_label`;

/** 재고 품목(묶음 단위 칸 포함). SQL 적용 전 서버에서는 묶음 칸이 없다. */
export type StockIngredient = Ingredient & PackFields;

export type IngredientRow = Omit<Ingredient, 'last_price'> & PackFields & { last_price?: number | null };
/** 표에서 읽은 줄은 단가가 없으므로 '모름'(null)으로 둔다. 묶음 크기는 numeric이라 글로 올 수 있어 수로 맞춘다. */
export function toIngredient(row: IngredientRow): StockIngredient {
  const base = { ...row, last_price: row.last_price ?? null };
  return row.pack_size == null ? base : { ...base, pack_size: Number(row.pack_size) };
}

/** 묶음 칸이 아직 없는 서버(SQL 20261203150000 적용 전)만 true. 다른 오류는 그대로 던진다. */
export function isMissingPackColumn(error: { code?: string; message?: string } | null | undefined): boolean {
  return error?.code === '42703' && /pack_(size|label)/.test(error.message ?? '');
}

/**
 * 묶음 칸을 보냈는데 서버에 칸이 없을 때(SQL 20261203150000 적용 전, PostgREST PGRST204). 저장되지 않았으므로
 * 원문 대신 다음 행동을 알린다. 그 밖의 오류는 원문 그대로 둔다.
 */
export function packWriteError(error: { code?: string; message?: string }): Error {
  return error.code === 'PGRST204' && /pack_(size|label)/.test(error.message ?? '')
    ? new UserFacingError('묶음 설정은 아직 저장할 수 없어요. 묶음을 끄고 저장해 주세요.')
    : new Error(error.message);
}

/**
 * 묶음 칸까지 읽고, 칸이 없는 서버면 예전 칸으로 한 번 더(묶음 없이 보인다). 쓰기 요청도 칸 오류면 문장 전체가
 * 실행되지 않으므로 다시 보내도 두 번 쓰이지 않는다. SQL 적용 후 지운다.
 */
export async function withPackColumns<T>(run: (columns: string) => PromiseLike<T & { error: { code?: string; message?: string } | null }>): Promise<T & { error: { code?: string; message?: string } | null }> {
  const first = await run(STOCK_COLUMNS);
  return isMissingPackColumn(first.error) ? run(INGREDIENT_COLUMNS) : first;
}

/** 알림 글 등에 쓰는 남은 양: 묶음이 있으면 '3팩(3,000ml)', 없으면 '3000ml'. */
export function stockAmountText(quantity: number, item: Pick<Ingredient, 'unit'> & PackFields): string {
  const pack = packOf(item);
  return pack ? `${wholePacks(quantity, pack)}${pack.label}(${quantity}${item.unit})` : `${quantity}${item.unit}`;
}

/** 사장·점장·정규직만 단가를 받는다. 파트타이머는 서버가 빈 결과를 준다. ids를 주면 그 재료만. */
export async function getIngredientPrices(storeId: string, ids?: readonly string[]): Promise<Map<string, number | null>> {
  const { data, error } = await supabase.rpc('get_ingredient_prices', { p_store_id: storeId, p_ids: ids ? [...ids] : null });
  let rows = data as { id: string; last_price: number | string | null }[] | null;
  if (isMissingFunction(error, 'get_ingredient_prices')) {
    // SQL 20261202190000 적용 전 서버 호환(함수가 아직 없을 때만, 그때는 표에서 단가를 읽을 수 있다). 적용 후 지운다.
    let legacy = supabase.from('ingredients').select('id,last_price').eq('store_id', storeId);
    if (ids) legacy = legacy.in('id', [...ids]);
    const fallback = await legacy;
    if (fallback.error) throw new Error(fallback.error.message);
    rows = fallback.data as typeof rows;
  } else if (error) throw new Error(error.message);
  return new Map((rows ?? [])
    .map(row => [row.id, row.last_price == null ? null : Number(row.last_price)]));
}

/** 서버에 함수가 아직 없을 때(SQL 적용 전)만 true. 권한 거절 등 다른 오류는 그대로 던진다. */
export function isMissingFunction(error: { code?: string; message?: string } | null, name: string): boolean {
  return error?.code === 'PGRST202' && !!error.message?.includes(name);
}

/** 받은 단가를 재료에 붙인다(단가 목록에 없는 재료는 그대로 '모름'). */
export function applyIngredientPrices<T extends Pick<Ingredient, 'id' | 'last_price'>>(item: T, prices: ReadonlyMap<string, number | null>): T {
  return prices.has(item.id) ? { ...item, last_price: prices.get(item.id) ?? null } : item;
}

export async function getIngredients(
  storeId: string,
  page?: number,
  pageSize = 20,
  signal?: AbortSignal
): Promise<Ingredient[]> {
  let query = supabase
    .from('ingredients')
    .select(INGREDIENT_COLUMNS)
    .eq('store_id', storeId)
    .order('name', { ascending: true });

  if (page !== undefined) {
    const from = page * pageSize;
    query = query.range(from, from + pageSize - 1);
  }

  if (signal) query = query.order('id', { ascending: true }).abortSignal(signal);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return ((data ?? []) as IngredientRow[]).map(toIngredient);
}

/** withPrice: 파트타이머가 아닌 화면에서만 true(단가를 함께 받는다). */
export async function getIngredientById(id: string, options: { withPrice?: boolean } = {}): Promise<StockIngredient> {
  const { data, error } = await withPackColumns(columns => supabase
    .from('ingredients')
    .select(columns)
    .eq('id', id)
    .single());

  if (error) throw new Error(error.message);
  const ingredient = toIngredient(data as unknown as IngredientRow);
  if (!options.withPrice) return ingredient;
  return applyIngredientPrices(ingredient, await getIngredientPrices(ingredient.store_id, [ingredient.id]));
}

export async function createIngredient(
  data: Omit<Ingredient, 'id' | 'updated_at' | 'created_at'> & PackFields
): Promise<StockIngredient> {
  const { data: result, error } = await withPackColumns(columns => supabase
    .from('ingredients')
    .insert(data)
    .select(columns)
    .single());

  if (error) throw packWriteError(error);
  await invalidateCachedStore(data.store_id, ['ingredients', 'home-alerts']);
  return toIngredient(result as unknown as IngredientRow);
}

export type IngredientUpdate = Partial<Pick<Ingredient, 'name' | 'category' | 'current_stock' | 'unit' | 'min_stock' | 'last_price' | 'unit_volume' | 'unit_volume_unit'> & PackFields>;

export async function updateIngredient(
  id: string,
  data: IngredientUpdate
): Promise<StockIngredient & { cacheRefreshFailed?: boolean }> {
  const payload = { ...data, updated_at: new Date().toISOString() };
  const { data: result, error } = await withPackColumns(columns => supabase
    .from('ingredients')
    .update(payload)
    .eq('id', id)
    .select(columns)
    .single());

  if (error) throw packWriteError(error);
  const ingredient = toIngredient(result as unknown as IngredientRow);

  if (data.current_stock !== undefined && ingredient.current_stock <= ingredient.min_stock) {
    notifyIfEnabled({
      storeId: ingredient.store_id,
      settingKey: 'stock_low',
      category: 'stock',
      type: 'low_stock',
      title: '품절 임박',
      message: `${ingredient.name}이(가) ${stockAmountText(ingredient.current_stock, ingredient)} 남았어요`,
      dedupeKey: `low_stock:${ingredient.id}:${new Date().toISOString().slice(0, 10)}`,
    }).catch(() => {});
  }

  try { await invalidateCachedStore(); }
  catch { return { ...ingredient, cacheRefreshFailed: true }; }
  return ingredient;
}

export async function deleteIngredient(id: string): Promise<void> {
  const { error } = await supabase
    .from('ingredients')
    .delete()
    .eq('id', id);

  if (error) throw new Error(error.message);
  await invalidateCachedStore();
}

/** 주어진 품목 ID 가운데 이 매장에 아직 남아 있는 것만 돌려준다(이어서 적는 매입의 재고 연결 확인용). */
export async function findExistingIngredientIds(storeId: string, ids: readonly string[]): Promise<Set<string>> {
  const unique = [...new Set(ids)];
  if (!storeId || !unique.length) return new Set();
  const { data, error } = await supabase.from('ingredients').select('id').eq('store_id', storeId).in('id', unique);
  if (error) throw new Error(error.message);
  return new Set(((data ?? []) as { id: string }[]).map(row => row.id));
}

export async function getIngredientsByCategory(storeId: string, category: string): Promise<{ id: string; name: string }[]> {
  const { data, error } = await supabase
    .from('ingredients')
    .select('id, name')
    .eq('store_id', storeId)
    .eq('category', category)
    .order('name', { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as { id: string; name: string }[];
}

export async function bulkCreateIngredients(
  items: Omit<Ingredient, 'id' | 'updated_at' | 'created_at'>[]
): Promise<number> {
  if (items.length === 0) return 0;

  const storeId = items[0].store_id;
  const existing = await getIngredients(storeId);
  const existingByName = new Map(existing.map((e) => [e.name, e]));

  const toInsert = items.filter((item) => !existingByName.has(item.name));
  const toUpdate = items.filter((item) => existingByName.has(item.name));

  const updates = toUpdate.map((item) => {
    const found = existingByName.get(item.name)!;
    return supabase
      .from('ingredients')
      .update({
        current_stock: found.current_stock + item.current_stock,
        min_stock: item.min_stock,
        last_price: item.last_price,
        updated_at: new Date().toISOString(),
      })
      .eq('id', found.id);
  });

  const results = await Promise.all(updates);
  const failed = results.find(result => result.error);
  if (failed?.error) {
    await invalidateCachedStore(storeId);
    throw new Error(failed.error.message);
  }

  if (toInsert.length > 0) {
    const { error } = await supabase.from('ingredients').insert(toInsert);
    if (error) throw new Error(error.message);
  }

  await invalidateCachedStore();
  return toInsert.length + toUpdate.length;
}

/** One store-scoped update and one cache invalidation for the whole selection. */
export async function updateIngredientCategories(storeId: string, ids: string[], category: string): Promise<void> {
  if (!ids.length) return;
  const { error } = await supabase.from('ingredients').update({ category, updated_at: new Date().toISOString() })
    .in('id', [...new Set(ids)]).eq('store_id', storeId);
  if (error) throw new Error(error.message);
  await invalidateCachedStore(storeId);
}
