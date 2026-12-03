/** S07 재고: 매장 품목 전체 읽기와 분류별 '다 확인했어요'(20261202171000_stock_check_recipe_details.sql). */
import { supabase } from '../supabase';
import { Ingredient } from '../../types';
import { readAllRows } from './readAllRows';
import { INGREDIENT_COLUMNS, STOCK_COLUMNS, isMissingPackColumn, stockAmountText, toIngredient, type IngredientRow, type StockIngredient } from './ingredients';
import type { PackFields } from '../types/stockRecipe';
import { invalidateStoreData } from '../query/client';
import { notifyIfEnabled } from './notifications';
import { UserFacingError } from '../utils/error';
import type { CategoryCheck } from '../utils/stockCheck';

/** 분류 카드로 묶으려면 품목이 모두 있어야 한다. 이름·ID 순으로 끝까지 읽는다. */
export async function getAllIngredients(storeId: string): Promise<StockIngredient[]> {
  // 단가는 읽지 않는다(서버가 표 직접 읽기를 막음, 재고 화면은 단가를 쓰지 않음).
  // 칸 목록을 글로 넘기면 supabase 타입이 행 모양을 모르므로 행 타입을 밝힌다.
  const read = (columns: string) => readAllRows<IngredientRow>((from, to) => supabase.from('ingredients').select(columns)
    .eq('store_id', storeId).order('name', { ascending: true }).order('id', { ascending: true }).range(from, to) as unknown as PromiseLike<{ data: IngredientRow[] | null; error: unknown }>);
  try {
    return (await read(STOCK_COLUMNS)).map(toIngredient);
  } catch (error) {
    // 묶음 칸이 없는 서버(SQL 20261203150000 적용 전)는 묶음 없이 예전처럼 읽는다. 다른 오류는 그대로.
    if (!isMissingPackColumn(error as { code?: string; message?: string })) throw error;
    return (await read(INGREDIENT_COLUMNS)).map(toIngredient);
  }
}

export async function getCategoryChecks(storeId: string): Promise<CategoryCheck[]> {
  const { data, error } = await supabase.from('ingredient_category_checks')
    .select('category, checked_at, checked_by_name').eq('store_id', storeId);
  if (error) throw error;
  return (data ?? []) as CategoryCheck[];
}

export interface CategoryCheckInput {
  storeId: string;
  category: string;
  /** 바뀐 품목만 */
  counts: { id: string; current_stock: number }[];
  /** 알림 글에 쓸 품목 이름·기준(바뀐 품목 포함) */
  items: (Pick<Ingredient, 'id' | 'name' | 'unit' | 'min_stock'> & PackFields)[];
}

function checkError(error: { message?: string; code?: string }): Error {
  const message = error.message ?? '';
  if (/STOCK_CHECK_STALE/.test(message)) return new UserFacingError('그 사이 품목이 바뀌었어요. 다시 불러온 뒤 확인해 주세요.');
  if (/STOCK_CHECK_FORBIDDEN|INVENTORY_QUANTITY_ONLY/.test(message) || error.code === '42501') return new UserFacingError('이 매장 재고를 확인할 수 없어요.');
  if (/STOCK_CHECK_INVALID/.test(message)) return new UserFacingError('수량을 0 이상의 숫자로 적어 주세요.');
  return error instanceof Error ? error : new Error(message || 'STOCK_CHECK_FAILED');
}

/** 고친 수량 저장과 확인 기록을 한 번에. 성공 후 재고·확인·홈 알림 캐시를 다시 받게 한다. */
export async function confirmCategoryCheck(input: CategoryCheckInput): Promise<CategoryCheck & { cacheRefreshFailed?: boolean }> {
  const { data, error } = await supabase.rpc('confirm_ingredient_category_check', {
    p_store_id: input.storeId, p_category: input.category, p_counts: input.counts,
  });
  if (error) throw checkError(error);
  const saved = data as CategoryCheck;
  const today = new Date().toISOString().slice(0, 10);
  for (const count of input.counts) {
    const item = input.items.find(entry => entry.id === count.id);
    if (!item || count.current_stock > item.min_stock) continue;
    notifyIfEnabled({
      storeId: input.storeId, settingKey: 'stock_low', category: 'stock', type: 'low_stock', title: '품절 임박',
      message: `${item.name}이(가) ${stockAmountText(count.current_stock, item)} 남았어요`,
      dedupeKey: `low_stock:${item.id}:${today}`,
    }).catch(() => {});
  }
  try { await invalidateStoreData(input.storeId, ['ingredients', 'ingredient-checks', 'home-alerts']); }
  catch { return { ...saved, cacheRefreshFailed: true }; }
  return saved;
}
