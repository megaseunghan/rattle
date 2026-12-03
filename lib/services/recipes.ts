import { invalidateCachedStore } from './cacheInvalidation';
import { supabase } from '../supabase';
import { Recipe, RecipeIngredient, Ingredient } from '../../types';
import type { RecipeDetails } from '../types/stockRecipe';
import { newRecipePhotoPath, removeRecipePhoto, uploadRecipePhotoBytes } from './recipePhotos';
import { UserFacingError } from '../utils/error';
import { INGREDIENT_COLUMNS, applyIngredientPrices, getIngredientPrices, isMissingFunction, toIngredient } from './ingredients';

// 사진·잔 설명·만드는 법(20261202171000) 칸. 조회는 이 칸을 이름으로 읽으므로 그 SQL이 먼저 적용돼 있어야 한다.
// types/index.ts 통합 전까지 여기 교차 타입으로 둔다(AGENTS.md 「협업」).
export type RecipeWithIngredients = Omit<Recipe, 'cost' | 'margin_rate'> & Partial<RecipeDetails> & {
  cost: number | null;
  margin_rate: number | null;
  recipe_ingredients: (RecipeIngredient & { ingredient: Ingredient | null })[];
};

/**
 * 레시피 표에서 읽는 칸. 저장된 원가·마진율(cost, margin_rate)과 재료 단가는 서버가 표에서 직접
 * 읽기를 막으므로(20261202190000) 칸 이름을 적어 읽고, 원가는 파트타이머가 아닐 때만 get_recipe_costs로 받는다.
 */
const RECIPE_SELECT = `id,store_id,name,category,selling_price,created_at,photo_path,serving_note,steps,recipe_ingredients(*,ingredient:ingredients(${INGREDIENT_COLUMNS}))`;

type RecipeRow = Omit<RecipeWithIngredients, 'cost' | 'margin_rate' | 'recipe_ingredients'> & {
  recipe_ingredients: (RecipeIngredient & { ingredient: Parameters<typeof toIngredient>[0] | null })[];
};
function toRecipe(row: RecipeRow): RecipeWithIngredients {
  return {
    ...row,
    cost: null,
    margin_rate: null,
    recipe_ingredients: (row.recipe_ingredients ?? []).map(ri => ({ ...ri, ingredient: ri.ingredient ? toIngredient(ri.ingredient) : null })),
  };
}

/** includeCost가 false면(파트타이머) 원가를 받지 않고 '모름'으로 둔다. */
async function withCurrentCosts(rows: RecipeWithIngredients[], includeCost: boolean): Promise<RecipeWithIngredients[]> {
  if (!rows.length || !includeCost) return rows;
  type CostRow = { recipe_id: string; cost: number | string | null; margin_rate: number | string | null };
  const ids = rows.map(row => row.id);
  const { data, error } = await supabase.rpc('get_recipe_costs', { p_recipe_ids: ids });
  let costRows = data as CostRow[] | null;
  if (isMissingFunction(error, 'get_recipe_costs')) {
    // SQL 20261202190000 적용 전 서버 호환(함수가 아직 없을 때만 예전 원가 뷰를 읽는다). 적용 후 지운다.
    const fallback = await supabase.from('recipe_costs').select('recipe_id,cost,margin_rate').in('recipe_id', ids);
    if (fallback.error) throw fallback.error;
    costRows = fallback.data as CostRow[] | null;
  } else if (error) throw error;
  const costs = new Map((costRows ?? []).map(row => [row.recipe_id, row]));
  return rows.map(row => {
    const cost = costs.get(row.id);
    if (cost?.cost === null && cost.margin_rate === null) {
      return { ...row, cost: null, margin_rate: null };
    }
    if (!cost || cost.cost == null || cost.margin_rate == null
      || !Number.isFinite(Number(cost.cost)) || !Number.isFinite(Number(cost.margin_rate))) {
      throw new Error('RECIPE_COST_REQUIRED');
    }
    return { ...row, cost: Number(cost.cost), margin_rate: Number(cost.margin_rate) };
  });
}

export async function getRecipes(
  storeId: string,
  page?: number,
  pageSize = 20,
  includeCost = false,
): Promise<RecipeWithIngredients[]> {
  let query = supabase
    .from('recipes')
    .select(RECIPE_SELECT)
    .eq('store_id', storeId)
    .order('name', { ascending: true })
    .order('id', { ascending: true }); // 이름이 같아도 쪽 경계에서 빠지거나 겹치지 않게

  if (page !== undefined) {
    const from = page * pageSize;
    query = query.range(from, from + pageSize - 1);
  }

  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return withCurrentCosts(((data ?? []) as unknown as RecipeRow[]).map(toRecipe), includeCost);
}

/** includeCost: 파트타이머가 아닌 화면에서만 true. 원가와 재료 줄 단가(줄별 원가 표시용)를 함께 받는다. */
export async function getRecipeById(id: string, options: { includeCost?: boolean } = {}): Promise<RecipeWithIngredients> {
  const { data, error } = await supabase
    .from('recipes')
    .select(RECIPE_SELECT)
    .eq('id', id)
    .single();

  if (error) throw new Error(error.message);
  const recipe = toRecipe(data as unknown as RecipeRow);
  if (!options.includeCost) return recipe;
  const ids = recipe.recipe_ingredients.flatMap(ri => (ri.ingredient ? [ri.ingredient.id] : []));
  const [costed, prices] = await Promise.all([
    withCurrentCosts([recipe], true),
    ids.length ? getIngredientPrices(recipe.store_id, ids) : Promise.resolve(new Map<string, number | null>()),
  ]);
  return {
    ...costed[0],
    recipe_ingredients: costed[0].recipe_ingredients.map(ri => ({ ...ri, ingredient: ri.ingredient ? applyIngredientPrices(ri.ingredient, prices) : null })),
  };
}

export async function createRecipeWithIngredients(
  storeId: string,
  name: string,
  category: string,
  sellingPrice: number,
  ingredients: { ingredient_id: string; quantity: number; unit: string }[]
): Promise<string> {
  const { data, error } = await supabase.rpc('create_recipe_with_ingredients', {
    p_store_id: storeId,
    p_name: name,
    p_category: category,
    p_selling_price: sellingPrice,
    p_ingredients: ingredients,
  });

  if (error) throw new Error(error.message);
  await invalidateCachedStore(storeId);
  return data as string;
}
export async function updateRecipeFull(
  id: string,
  name: string,
  category: string,
  sellingPrice: number,
  ingredients: { ingredient_id: string; quantity: number; unit: string }[]
): Promise<void> {
  const { error } = await supabase.rpc('update_recipe_full', {
    p_recipe_id: id,
    p_name: name,
    p_category: category,
    p_selling_price: sellingPrice,
    p_ingredients: ingredients,
  });
  if (error) throw new Error(error.message);
  await invalidateCachedStore();
}

export async function updateRecipeCategory(id: string, category: string): Promise<void> {
  const { error } = await supabase.from('recipes').update({ category }).eq('id', id);
  if (error) throw new Error(error.message);
  await invalidateCachedStore();
}

export async function renameRecipeCategory(
  storeId: string,
  oldName: string,
  newName: string
): Promise<void> {
  const { error } = await supabase
    .from('recipes')
    .update({ category: newName })
    .eq('store_id', storeId)
    .eq('category', oldName);

  if (error) throw new Error(error.message);
  await invalidateCachedStore(storeId);
}

export async function deleteRecipeCategory(
  storeId: string,
  category: string
): Promise<void> {
  const { error } = await supabase
    .from('recipes')
    .update({ category: '미분류' })
    .eq('store_id', storeId)
    .eq('category', category);

  if (error) throw new Error(error.message);
  await invalidateCachedStore(storeId);
}

export async function getRecipesByCategory(storeId: string, category: string): Promise<{ id: string; name: string }[]> {
  const { data, error } = await supabase
    .from('recipes')
    .select('id, name')
    .eq('store_id', storeId)
    .eq('category', category)
    .order('name', { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as { id: string; name: string }[];
}

/**
 * 레시피 줄을 먼저 지우고 사진은 그다음에 정리한다(줄 삭제가 실패해도 사진이 사라지지 않게).
 * 사진 정리 실패는 삭제를 실패로 만들지 않는다(남은 파일은 레시피 관리자가 지울 수 있음, 20261202171000).
 */
export async function deleteRecipe(id: string, photoPath?: string | null): Promise<void> {
  const { error } = await supabase
    .from('recipes')
    .delete()
    .eq('id', id);

  if (error) throw new Error(error.message);
  // 그 레시피 폴더(<매장>/<레시피>/…)의 사진만 지운다(다른 레시피 사진을 잘못 지우지 않게).
  if (photoPath && photoPath.split('/')[1] === id) await removeRecipePhoto(photoPath);
  await invalidateCachedStore();
}

export async function upsertRecipesFromCatalog(
  storeId: string,
  items: { name: string; category: string; sellingPrice: number }[]
): Promise<number> {
  if (items.length === 0) return 0;

  // 1. 현재 매장의 레시피 이름 목록 조회
  const { data: existing, error: fetchError } = await supabase
    .from('recipes')
    .select('id, name')
    .eq('store_id', storeId);

  if (fetchError) throw new Error(fetchError.message);

  const existingMap = new Map((existing ?? []).map(r => [r.name.trim(), r.id]));

  const toUpdate = items.filter(i => existingMap.has(i.name.trim()));
  const toInsert = items.filter(i => !existingMap.has(i.name.trim()));

  // 2. 기존 레시피 selling_price 업데이트 (재료/원가는 보존)
  // 개별 UPDATE 호출로 완전한 원자성을 보장하지 않음. 부분 실패 시 일부만 반영될 수 있음.
  const updateResults = await Promise.all(
    toUpdate.map(i =>
      supabase
        .from('recipes')
        .update({ selling_price: i.sellingPrice })
        .eq('id', existingMap.get(i.name.trim())!)
    )
  );
  for (const { error } of updateResults) {
    if (error) throw new Error(error.message);
  }

  // 3. 신규 레시피 삽입
  if (toInsert.length > 0) {
    const { error: insertError } = await supabase
      .from('recipes')
      .insert(
        toInsert.map(i => ({
          store_id: storeId,
          name: i.name,
          category: i.category,
          selling_price: i.sellingPrice,
          cost: 0,
          margin_rate: 0,
        }))
      );
    if (insertError) throw new Error(insertError.message);
  }

  await invalidateCachedStore(storeId);
  return items.length;
}

/** One store-scoped update and one cache invalidation for the whole selection. */
export async function updateRecipeCategories(storeId: string, ids: string[], category: string): Promise<void> {
  if (!ids.length) return;
  const { error } = await supabase.from('recipes').update({ category })
    .in('id', [...new Set(ids)]).eq('store_id', storeId);
  if (error) throw new Error(error.message);
  await invalidateCachedStore(storeId);
}

export type RecipePhotoChange = { kind: 'keep' } | { kind: 'remove' } | { kind: 'new'; bytes: ArrayBuffer };

export interface SaveRecipeDetailsInput {
  storeId: string;
  recipeId: string;
  servingNote: string;
  steps: string[];
  photo: RecipePhotoChange;
  previousPhotoPath: string | null;
}

/** 입력을 서버 제약(잔 설명 80자, 단계 20개·300자, 빈 단계 없음)에 맞춰 다듬는다. */
export function normalizeRecipeDetails(servingNote: string, steps: readonly string[]): { serving_note: string | null; steps: string[] } {
  const note = servingNote.trim().slice(0, 80);
  return { serving_note: note || null, steps: steps.map(step => step.trim().slice(0, 300)).filter(Boolean).slice(0, 20) };
}

/**
 * 사진·잔 설명·만드는 법 저장. 새 사진은 먼저 올리고, 레시피 줄을 바꾼 뒤 예전 사진을 지운다.
 * 레시피 줄을 못 바꾸면 방금 올린 사진을 지운다. 예전 사진 정리 실패는 저장을 실패로 만들지 않는다.
 */
export async function saveRecipeDetails(input: SaveRecipeDetailsInput): Promise<{ photoPath: string | null; cacheRefreshFailed?: boolean }> {
  const { serving_note, steps } = normalizeRecipeDetails(input.servingNote, input.steps);
  const uploaded = input.photo.kind === 'new' ? newRecipePhotoPath(input.storeId, input.recipeId) : null;
  if (uploaded && input.photo.kind === 'new') await uploadRecipePhotoBytes(uploaded, input.photo.bytes);
  const photoPath = input.photo.kind === 'keep' ? input.previousPhotoPath : uploaded;
  // 사진을 그대로 두면 사진 칸은 보내지 않는다(그 사이 다른 사람이 바꾼 사진을 옛 경로로 덮지 않게).
  const patch = input.photo.kind === 'keep' ? { serving_note, steps } : { serving_note, steps, photo_path: photoPath };
  const { data, error } = await supabase.from('recipes').update(patch)
    .eq('id', input.recipeId).eq('store_id', input.storeId).select('id');
  if (error || !data?.length) {
    if (uploaded) await removeRecipePhoto(uploaded);
    if (error) throw new Error(error.message);
    throw new UserFacingError('이 레시피를 고칠 수 없어요.');
  }
  if (input.photo.kind !== 'keep' && input.previousPhotoPath && input.previousPhotoPath !== photoPath) await removeRecipePhoto(input.previousPhotoPath);
  // 저장은 끝났다. 화면 새로고침 실패를 '저장 실패'로 알리면 다시 저장(사진 재업로드)하게 되므로 따로 알린다.
  try { await invalidateCachedStore(input.storeId, ['recipes', 'recipe-photos']); }
  catch { return { photoPath, cacheRefreshFailed: true }; }
  return { photoPath };
}
