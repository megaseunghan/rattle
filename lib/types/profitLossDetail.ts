import type { ProfitLoss } from '../../types';

/**
 * S27 상세 손익 화면이 더 쓰는 한 달 세부. 손익 계산 결과(ProfitLoss)는 그대로 두고 화면용 자료만 더한다.
 * types/index.ts는 공용 파일이라 여기 교차 타입으로 둔다(통합 때 ProfitLoss로 옮길지 결정).
 */
export type ProfitLossDetail = ProfitLoss & {
  /** 그 달 매출 기록(POS 완료 주문·직접 입력)이 한 건이라도 있는지. 없으면 화면은 '매출 기록 없음'. */
  hasRevenueRecords: boolean;
  /** 직접 입력(수기) 매출. 카드·현금 합계에 이미 들어 있다. */
  manualRevenue: { cardRevenue: number; cashRevenue: number; total: number };
  /** 매입 분류 → 거래처 → 금액(분류별 금액을 그 매입의 거래처에 나눠 담음). */
  purchaseByCategorySupplier: Record<string, Record<string, number>>;
  /** 인건비에 들어간 정규직 인원(명세 또는 조건으로 계산한 사람). */
  regularHeadcount: number;
  /** 인건비에 들어간 파트타이머 인원(그 달 명세가 있는 사람). */
  partTimeHeadcount: number;
};
