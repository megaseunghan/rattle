/**
 * S07 레시피 새 칸(20261202171000_stock_check_recipe_details.sql).
 * types/index.ts의 Recipe에 합칠 때까지 여기 둔다(AGENTS.md 「협업」: 소유자가 아닌 작업은 lib/types/에 교차 타입).
 */
export interface RecipeDetails {
  /** <store_id>/<recipe_id>/<uuid>.jpg, 비공개 저장소 'recipe-photos' */
  photo_path: string | null;
  /** 잔/그릇 설명: '차갑게 · 300mL 유리잔' */
  serving_note: string | null;
  /** 만드는 법 단계(최대 20개) */
  steps: string[];
}

/** SQL 적용 전 서버(칸 없음)와 빈 값을 같은 모양으로. */
export function recipeDetailsOf(row: Partial<RecipeDetails>): RecipeDetails {
  return {
    photo_path: row.photo_path ?? null,
    serving_note: row.serving_note ?? null,
    steps: Array.isArray(row.steps) ? row.steps.filter(step => typeof step === 'string' && step.trim()) : [],
  };
}

/**
 * S07 재고 묶음 단위 칸(20261203150000_ingredient_pack_unit.sql).
 * types/index.ts의 Ingredient에 합칠 때까지 여기 둔다(AGENTS.md 「협업」: 소유자가 아닌 작업은 lib/types/에 교차 타입).
 * SQL 적용 전 서버에서는 칸이 없어 undefined다.
 */
export interface PackFields {
  /** 품목 단위 기준 한 묶음 양(단위 ml, 1팩 = 1000) */
  pack_size?: number | null;
  /** 팩·병·봉지·박스·캔·통 */
  pack_label?: string | null;
}
