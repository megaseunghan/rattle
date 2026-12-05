/**
 * 파트타이머 매입 화면용 줄(get_purchase_name_rows, 20261205212000). 금액·수량·단위·단가는 어떤 칸에도 없다.
 * 통합 계획: types/index.ts 소유 작업에서 Purchase 옆으로 옮긴다.
 */
export interface PurchaseNameRow {
  purchase_id: string;
  /** YYYY-MM-DD */
  purchase_date: string;
  supplier: string | null;
  /** 그 매입의 품목 이름(등록 순) */
  item_names: readonly string[];
  /** 품목이 없는 '금액별' 매입의 카테고리 이름 */
  category_names: readonly string[];
}
