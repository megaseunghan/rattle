/**
 * 매입 등록 임시 저장(S29, 2026-12-02 결정: 기기 안·사용자·매장별).
 * 저장 전에 적던 입력만 담는다. 서버 금액 자료의 캐시가 아니며 증빙 사진은 담지 않는다.
 * 통합 계획: types/index.ts 소유자가 정리할 때 옮겨도 되지만 기기 저장 형식(v1)은 바꾸지 않는다.
 */

/** 재고 품목 연결. 단가·재고 수량 같은 서버 값은 남기지 않는다. */
export interface PurchaseTempDraftIngredient {
  id: string;
  name: string;
  unit: string;
}

export interface PurchaseTempDraftRow {
  name: string;
  inputName?: string;
  category?: string;
  unit?: string;
  /** 숫자만(원). 비어 있으면 아직 안 적음 */
  amount: string;
  quantity: string;
  ingredient?: PurchaseTempDraftIngredient;
}

export interface PurchaseTempDraft {
  id: string;
  /** ISO 시각 */
  savedAt: string;
  /** 매입일 YYYY-MM-DD */
  date: string;
  supplier: string;
  mode: 'items' | 'amounts';
  /** 고른 매입 유형(수기가 없을 때만 의미 있음) */
  type: string;
  rows: PurchaseTempDraftRow[];
  /** 카테고리 → 숫자만(원) */
  amounts: Record<string, string>;
  /** 고정 지출 매달 날짜: 1~29, 31(말일). null이면 넣지 않음 */
  repeatDay: number | null;
}
