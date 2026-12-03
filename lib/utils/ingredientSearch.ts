/** 레시피 재료 검색 칸(S32, RQ-29 2026-12-03)에서 쓰는 이름 거르기. */

/** 한 번에 보여 줄 결과 수. 키보드가 떠 있어도 칸과 결과가 함께 보이게 짧게 둔다. */
export const INGREDIENT_SEARCH_LIMIT = 5;

/** 띄어쓰기·대소문자를 무시하고 비교한다('우유 1L' ↔ '우유1l'). */
export function normalizeIngredientName(value: string): string {
  return value.replace(/\s+/g, '').toLowerCase();
}

export interface IngredientSearchResult<T> {
  /** 이름에 검색어가 든 재료. 똑같은 이름, 검색어로 시작하는 이름 순으로 먼저 온다. */
  matches: T[];
  /** 검색어와 이름이 똑같은 재료가 있는지. 없으면 '새 재료로 추가' 줄을 보인다. */
  hasExact: boolean;
}

export function searchIngredients<T extends { name: string }>(
  list: readonly T[], query: string, limit = INGREDIENT_SEARCH_LIMIT,
): IngredientSearchResult<T> {
  const q = normalizeIngredientName(query);
  if (!q) return { matches: [], hasExact: false };
  const hits = list
    .map(item => ({ item, name: normalizeIngredientName(item.name) }))
    .filter(entry => entry.name.includes(q));
  // 이름이 똑같은 재료가 맨 앞, 다음이 검색어로 시작하는 이름(개수 제한에 밀려 똑같은 재료가 안 보이는 일이 없게).
  const rank = (name: string) => (name === q ? 2 : name.startsWith(q) ? 1 : 0);
  const ranked = [...hits].sort((a, b) => rank(b.name) - rank(a.name));
  return {
    matches: ranked.slice(0, limit).map(entry => entry.item),
    hasExact: hits.some(entry => entry.name === q),
  };
}
