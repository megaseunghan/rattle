/**
 * POS 주문 합계 규칙(상세 손익 S27). 서버 get_pos_order_totals(20261204152000)와 같은 식이어야 한다.
 * scripts/validate-review-requests-db-sql.mjs가 이 파일을 그대로 불러 같은 가상 자료로 서버 결과와 비교한다.
 * 그래서 이 파일은 다른 모듈을 import하지 않는다.
 */
export interface PosOrderRow {
  total_amount: number | string | null;
  card_amount: number | string | null;
  cash_amount: number | string | null;
}

export interface PosOrderTotals {
  cardAmount: number;
  cashAmount: number;
  /** 카드+현금이 0보다 크면 그 합, 아니면 total_amount(카드·현금 칸이 없던 예전 주문 호환). */
  revenue: number;
  orderCount: number;
}

/** 원본 주문 행을 더한다. 서버 함수가 아직 없는 서버(PGRST202)에서만 쓰는 대체 경로다. */
export function sumPosOrderRows(rows: readonly PosOrderRow[]): PosOrderTotals {
  let cardAmount = 0, cashAmount = 0, revenue = 0;
  for (const row of rows) {
    const card = Number(row.card_amount ?? 0);
    const cash = Number(row.cash_amount ?? 0);
    cardAmount += card;
    cashAmount += cash;
    revenue += card + cash > 0 ? card + cash : Number(row.total_amount ?? 0);
  }
  return { cardAmount, cashAmount, revenue, orderCount: rows.length };
}
