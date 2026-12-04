-- 목적: 상세 손익(S27, 월별·연간)이 POS 주문 원본 행을 500행씩 전부 받아 앱에서 더하던 것을 서버 합계 한 줄로 바꾼다
--   (검토 묶음 1-12, 아키텍처 보고서 A6 ①, 2026-12-04). 하루 150건 매장이면 한 달 요청 9번 → 1번, 연간 100번 이상 → 12번.
-- 계산(앱 lib/services/posOrderTotals.ts sumPosOrderRows와 같아야 함 — scripts/validate-review-requests-db-sql.mjs가 같은 가상 자료로 비교):
--   card_amount = Σ coalesce(card_amount,0), cash_amount = Σ coalesce(cash_amount,0),
--   revenue = Σ (card+cash > 0 이면 card+cash, 아니면 coalesce(total_amount,0))  ← 카드·현금 칸이 없던 예전 주문 호환,
--   order_count = 행 수. 대상은 이 매장의 COMPLETED 주문, p_from <= order_at <= p_to(앱의 기존 조회 경계 .gte/.lte 그대로).
--   p_from > p_to(아직 시작하지 않은 달)면 0건·0원 한 줄을 돌려준다(앱의 기존 조회도 빈 결과였다).
-- 권한: SECURITY INVOKER라 toss_orders의 RLS(멤버 읽기 + financial_sharing_gate RESTRICTIVE)가 지금 앱 직접 조회와 똑같이 걸린다.
--   여기에 더해 매장 접근(user_has_store_access)·손익 공유(can_read_store_financials)를 먼저 확인해, 권한이 없으면 0원 대신 42501로 실패한다.
--   상세 손익 화면은 지금처럼 이 함수 전에 assert_store_finance_access(관리자)를 따로 부른다(앱 쪽 변경 없음).
-- 앱 대체 경로: 이 함수가 아직 없는 서버(PGRST202)에서만 기존 원본 행 조회로 계산한다(AGENTS.md '서버 집계 RPC로 옮긴 경우').
-- 선행 파일: 20261023121000_pos_read_models.sql(같은 모양의 get_pos_daily_summaries), 20261023123000_store_setup_financial_sharing.sql
--   (can_read_store_financials·financial_sharing_gate). 이 파일 다음: 없음(20261204150000·151000과 서로 독립).
-- 잠금·자료: 새 함수만 만든다(표·행·정책 변경 없음). 재실행 안전: CREATE OR REPLACE + 같은 REVOKE/GRANT.
-- 배포 순서: SQL을 먼저 적용하면 바로 새 경로를 쓴다. 앱이 먼저 나가도 PGRST202 대체 경로로 지금과 같은 값이 나온다.
BEGIN;
CREATE OR REPLACE FUNCTION public.get_pos_order_totals(p_store_id uuid, p_from timestamptz, p_to timestamptz)
RETURNS TABLE(card_amount numeric, cash_amount numeric, revenue numeric, order_count bigint)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT public.user_has_store_access(p_store_id) THEN
    RAISE EXCEPTION 'store access denied' USING ERRCODE = '42501';
  END IF;
  IF NOT public.can_read_store_financials(p_store_id) THEN
    RAISE EXCEPTION 'FINANCIAL_SHARING_DENIED' USING ERRCODE = '42501';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to - p_from > interval '370 days' THEN
    RAISE EXCEPTION 'invalid POS period' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT coalesce(sum(coalesce(o.card_amount, 0)), 0)::numeric,
    coalesce(sum(coalesce(o.cash_amount, 0)), 0)::numeric,
    coalesce(sum(CASE WHEN coalesce(o.card_amount, 0) + coalesce(o.cash_amount, 0) > 0
      THEN coalesce(o.card_amount, 0) + coalesce(o.cash_amount, 0) ELSE coalesce(o.total_amount, 0) END), 0)::numeric,
    count(o.id)
  FROM public.toss_orders o
  WHERE o.store_id = p_store_id AND o.status = 'COMPLETED' AND o.order_at >= p_from AND o.order_at <= p_to;
END $$;
REVOKE ALL ON FUNCTION public.get_pos_order_totals(uuid, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_pos_order_totals(uuid, timestamptz, timestamptz) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
