-- 목적: (PN2) 파트타이머는 매입에서 품목 이름만 본다. 합계 금액·카테고리별 금액·수량·단위·단가는 서버가 내려주지 않는다.
--   사용자 결정 2026-12-05(노션 「Fable 검토 2차 결과」 PN2 '품목만 볼 수 있게'). 보안 보고서 security-2 PN2.
--   지금: 손익 공유가 '직원과 파트타이머'인 매장의 파트타이머는 purchases 행(합계 amount·category_amounts)을 표에서 직접 읽고,
--     get_purchase_item_lines(20261204171000)로 품목 이름·수량·단위를 받는다. 품목 행(단가·금액)과 증빙은 이미 막혀 있다(171000·180000).
-- 바꾸는 것:
--   (1) purchases 읽기에 RESTRICTIVE 정책 purchases_cost_gate를 더한다. 판정은 171000의 purchase_items_cost_gate와 같다
--       (rls.cost_store_ids() = can_manage_recipes = 사장·점장·파트가 아닌 승인 멤버). 파트타이머는 purchases 0행이 되고,
--       purchases를 따라가는 purchase_amount_lines 읽기 정책(EXISTS purchases)·category_amounts(SECURITY INVOKER)·
--       list_purchase_suppliers(SECURITY INVOKER)도 함께 0행이 된다. 사장·점장·정규직의 읽기는 그대로다(좁히기만 한다).
--       매입 쓰기: purchase_items 표 쓰기만 클라이언트 권한이 회수돼 있다(20261120121000). purchases 표 쓰기는 RESTRICTIVE
--       ledger_write_roles_*(can_write_store_sales, 20261202130000; 20261204140000도 그대로 둠)와 financial_sharing_gate가 막는다.
--       등록·수정 RPC(create_purchase_entry 등)는 SECURITY DEFINER라 이 정책을 거치지 않는다. 표 직접 INSERT ... RETURNING
--       (예전 앱 createPurchase)·UPDATE·delete_purchase_entry(SECURITY INVOKER)는 새 SELECT 관문도 거치지만, 쓸 수 있는 사람
--       (can_write_store_sales = 사장·점장·재직 승인 정규직)은 모두 원가를 볼 수 있는 사람(can_manage_recipes)이라 막히지 않는다.
--       정규직 근거: 승인 멤버 + 재직 직원 행 → is_store_member, 직원 행은 매장당 한 사람 하나(uq_employees_store_user)라
--       정규직 행이 있으면 is_store_part_timer가 거짓이다. 파트타이머 쓰기는 지금처럼 ledger_write_roles_*가 거절한다.
--   (2) get_purchase_item_lines(uuid): 시그니처·반환 칸·권한 그대로, 원가를 볼 수 없는 사람(can_manage_recipes 거짓)에게는
--       quantity·unit을 NULL로 준다(새 앱은 쓰지 않는다. 예전 앱·직접 호출 대비).
--   (3) 새 함수 get_purchase_name_rows(매장, 시작일, 끝일): 날짜·거래처·품목 이름·(품목이 없는 금액별 매입의) 카테고리 이름만 준다.
--       금액·수량·단위·단가 칸은 없다. 로그인 + is_store_member + can_read_store_financials(손익 공유 범위)일 때만 부른다.
--       금액이 없어 누가 받아도 원가가 새지 않는다(관리자의 '파트타이머 미리보기'도 이 함수로 본다). 기간은 93일 이하.
--   남는 범위(이번에 바꾸지 않음): 손익을 공유받은 파트타이머의 홈 손익 요약(get_home_financial_summary → get_financial_summaries,
--     SECURITY DEFINER)은 '월 매입 합계'를 그대로 준다. 사장이 켠 손익 공유의 범위이고 수량이 없어 단가는 나눌 수 없다.
-- 예전 앱: 파트타이머의 매입 화면은 '매입 0건'으로 보인다(목록·달력·거래처 거르기 모두 빈 값). 출시 전이라 실제 파트타이머가 없고,
--   새 앱(OTA)과 함께 발행한다. 사장·점장·정규직 화면은 예전 앱도 그대로다.
-- 정책 문서: docs/intent/점장-권한.md 「매출·매입·재고·레시피」(매입·비용 줄, #45 메모), docs/intent/세부-화면-개편과-매입비용-권한.md 권한 표 ③.
-- 선행 파일(적용 순서): 20260602_purchases_expenses.sql(purchases), 20261023123000_store_setup_financial_sharing.sql(financial_sharing_gate),
--   20261120120000_purchase_explicit_category_amounts.sql(list_purchase_suppliers), 20261120121000_purchase_entry_modes.sql
--   (purchase_amount_lines·category_amounts), 20261202235000_rls_store_ids_initplan.sql(rls 후보 함수),
--   20261204171000_part_timer_purchase_item_prices.sql(rls.cost_store_ids·purchase_items_cost_gate·get_purchase_item_lines 직전 정의),
--   20261204180000_part_timer_purchase_evidence_hidden.sql(증빙 숨김), 20261204233000_resigned_member_access.sql(is_store_member 현재 정의).
-- 적용 순서: 20261205210000 → 20261205211000 → 이 파일(서로 의존 없음). 앱 순서: SQL을 먼저 적용해도 사장·점장·정규직은 그대로다.
--   새 앱의 파트타이머 매입 화면은 get_purchase_name_rows를 부르므로 이 SQL이 먼저여야 한다(없으면 '불러오지 못했어요').
-- 자료 변경 없음. 잠금: 정책 추가가 purchases에 짧은 배타 잠금을 잡는다. 5초 안에 못 잡으면 멈춘다(다시 실행하면 된다).
-- 재실행: DROP POLICY IF EXISTS 후 CREATE, CREATE OR REPLACE, REVOKE/GRANT라 여러 번 실행해도 같은 결과다.
-- 되돌리기: 새 보정 파일에서 purchases_cost_gate를 지우고 get_purchase_item_lines를 20261204171000 정의로 다시 만든다
--   (get_purchase_name_rows는 남겨도 금액이 없다).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- (1) 매입 건 읽기: 원가를 볼 수 있는 사람만. 기존 허용 정책·손익 공유 관문과 함께 걸린다(좁히기만 한다).
DROP POLICY IF EXISTS purchases_cost_gate ON public.purchases;
CREATE POLICY purchases_cost_gate ON public.purchases AS RESTRICTIVE FOR SELECT TO authenticated
  USING (COALESCE(store_id = ANY ((SELECT rls.cost_store_ids())::uuid[]), false));
COMMENT ON POLICY purchases_cost_gate ON public.purchases IS
  '파트타이머는 매입 합계·카테고리별 금액을 읽지 못한다. 품목 이름은 get_purchase_name_rows로 받는다(20261205212000)';

-- (2) 단가·금액 없는 품목 줄. 20261204171000 정의에 '원가를 볼 수 없으면 수량·단위 NULL'만 더한다.
CREATE OR REPLACE FUNCTION public.get_purchase_item_lines(p_purchase_id uuid)
RETURNS TABLE (id uuid, purchase_id uuid, store_id uuid, ingredient_id uuid, name text, quantity numeric, unit text,
  category text, category_id uuid, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT i.id, i.purchase_id, i.store_id, i.ingredient_id, i.name,
    CASE WHEN coalesce(public.can_manage_recipes(i.store_id), false) THEN i.quantity END,
    CASE WHEN coalesce(public.can_manage_recipes(i.store_id), false) THEN i.unit END,
    i.category, i.category_id, i.created_at
  FROM public.purchase_items i
  WHERE i.purchase_id = p_purchase_id
    AND (SELECT auth.uid()) IS NOT NULL
    AND public.is_store_member(i.store_id)
    AND public.can_read_store_financials(i.store_id)
  ORDER BY i.created_at, i.id
$$;
REVOKE ALL ON FUNCTION public.get_purchase_item_lines(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_purchase_item_lines(uuid) TO authenticated;
COMMENT ON FUNCTION public.get_purchase_item_lines(uuid) IS
  '매입 품목 줄(단가·금액 제외). 손익을 볼 수 있는 매장 멤버만, 파트타이머는 수량·단위도 NULL(20261205212000)';

-- (3) 파트타이머 매입 화면용: 날짜·거래처·품목 이름·카테고리 이름만. 금액·수량·단위·단가 칸은 없다.
CREATE OR REPLACE FUNCTION public.get_purchase_name_rows(p_store_id uuid, p_from date, p_to date)
RETURNS TABLE (purchase_id uuid, purchase_date date, supplier text, item_names text[], category_names text[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
BEGIN
  IF auth.uid() IS NULL OR p_store_id IS NULL
    OR NOT coalesce(public.is_store_member(p_store_id), false)
    OR NOT coalesce(public.can_read_store_financials(p_store_id), false) THEN
    RAISE EXCEPTION 'PURCHASE_NAMES_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  -- 시작·끝 포함 93일 이하(한 달 화면 + 앞뒤 여유).
  IF p_from IS NULL OR p_to IS NULL OR p_from > p_to OR p_to - p_from > 92 THEN
    RAISE EXCEPTION 'PURCHASE_NAMES_RANGE' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
    SELECT p.id, p.date, btrim(coalesce(p.supplier, '')),
      coalesce(items.names, '{}'::text[]),
      CASE WHEN items.names IS NOT NULL THEN '{}'::text[]
           ELSE coalesce(amounts.names, ARRAY[coalesce(nullif(btrim(p.category), ''), '기타')]) END
    FROM public.purchases p
    -- 품목 이름(화면 순서). 이름이 빈 품목은 뺀다.
    LEFT JOIN LATERAL (
      SELECT array_agg(i.name ORDER BY i.created_at, i.id) AS names
      FROM public.purchase_items i
      WHERE i.purchase_id = p.id AND btrim(i.name) <> ''
    ) items ON true
    -- 품목이 없는 금액별 매입의 카테고리 이름(분류 순서).
    LEFT JOIN LATERAL (
      SELECT array_agg(t.name ORDER BY t.sort_order, t.name) AS names
      FROM public.purchase_amount_lines l JOIN public.store_taxonomies t ON t.id = l.category_id
      WHERE l.purchase_id = p.id
    ) amounts ON true
    WHERE p.store_id = p_store_id AND p.date BETWEEN p_from AND p_to
    ORDER BY p.date DESC, p.created_at, p.id;
END $$;
REVOKE ALL ON FUNCTION public.get_purchase_name_rows(uuid, date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_purchase_name_rows(uuid, date, date) TO authenticated;
COMMENT ON FUNCTION public.get_purchase_name_rows(uuid, date, date) IS
  '매입 이름 목록(날짜·거래처·품목 이름·카테고리 이름, 금액·수량 없음). 손익을 볼 수 있는 매장 멤버, 93일 이하(20261205212000)';

NOTIFY pgrst, 'reload schema';
COMMIT;
