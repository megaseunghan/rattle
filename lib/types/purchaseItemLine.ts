/**
 * 단가·금액 없는 매입 품목 줄(get_purchase_item_lines, 20261204171000).
 * 파트타이머는 매입 품목 단가를 받지 못하므로 매입 상세에서 이 모양으로 이름·수량만 본다(질문함 #45).
 * 통합 계획: types/index.ts 소유 작업에서 PurchaseItem 옆으로 옮긴다(Pick<PurchaseItem, ...>와 같은 칸).
 */
export interface PurchaseItemLine {
  id: string;
  purchase_id: string;
  store_id: string;
  ingredient_id: string | null;
  name: string;
  quantity: number;
  unit: string;
  category: string | null;
  category_id: string | null;
  created_at: string;
}
