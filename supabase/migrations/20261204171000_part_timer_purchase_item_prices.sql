-- 목적: 손익 공유가 '직원과 파트타이머'인 매장에서도 파트타이머에게 매입 품목 단가가 내려가지 않게 서버에서 막는다
--   (질문함 #45, 2026-12-04 사용자 답 '추천대로'. 보안 보고서 P2).
-- 정책: docs/intent/점장-권한.md 「매출·매입·재고·레시피」 '재료 단가·레시피 원가 보기' 사장·점장·직원 ○, 파트 ✕.
--   #21: 손익 공유 매장에서 직원(정규직)이 매입 품목 단가를 보는 것은 그대로 허용한다.
-- 막는 칸: purchase_items.unit_price(단가)와 subtotal(품목 금액). 품목 금액과 수량이 함께 보이면 단가를 바로 나눌 수 있어서
--   둘 다 막는다. 매입 건 합계(purchases.amount·category_amounts)는 손익 공유 범위라 그대로 보인다.
--   한계: 품목이 하나뿐인 매입은 합계 ÷ 수량으로 단가를 짐작할 수 있다(20261202190000 예전 발주 합계와 같은 한계).
-- 방식: 칸 단위 권한은 역할(authenticated) 단위라 사람별로 나눌 수 없다. 그래서
--   (1) purchase_items 읽기에 RESTRICTIVE 정책을 더해, 원가를 볼 수 있는 사람(can_manage_recipes = 사장·점장·파트가 아닌 승인 멤버)만
--       품목 행을 읽게 한다. 사장·점장·직원의 기존 조회(select('*'), purchase_items(count))는 결과가 같다.
--   (2) 파트타이머 화면용으로 단가·금액 없이 품목 이름·수량·단위·분류만 돌려주는 함수를 둔다(get_purchase_item_lines).
--       손익을 볼 수 있는 매장 멤버(financial_sharing_gate와 같은 기준)만 부른다. 단가가 없으므로 누가 불러도 원가가 새지 않는다.
--   원가를 함수로만 내보내는 기존 방식(get_ingredient_prices·get_recipe_costs)과 같은 판정 함수(can_manage_recipes)를 쓴다.
-- 쓰기: 클라이언트 쓰기는 이미 회수돼 있다(20261120121000). 매입 등록·수정 함수(SECURITY DEFINER)는 정책을 거치지 않으므로 그대로다.
-- 선행 파일: 20260609_stock_member_access.sql(is_store_part_timer), 20261117170000_manager_rpc_policy.sql(can_manage_recipes 현재 정의),
--   20261023123000_store_setup_financial_sharing.sql(financial_sharing_gate), 20261202235000_rls_store_ids_initplan.sql(rls 스키마·후보 함수),
--   20261023120000_read_models_and_integrity.sql(category_id), 20260902_purchase_consolidation.sql(category).
-- 필수: 이 SQL을 새 앱보다 먼저 적용한다. 새 앱은 파트타이머 매입 상세에서 get_purchase_item_lines를 부른다(함수가 없으면 '최신 내용을 불러오지 못했어요'가 보임).
-- 적용 순서: 20261204170000 다음(의존 없음). 앱 순서: SQL을 먼저 적용해도 사장·점장·직원 화면은 그대로다. 예전 앱의 파트타이머는
--   매입 상세에서 품목 줄 대신 '금액만 입력된 매입' 카드가 보인다(출시 전이라 실제 파트타이머 없음). 새 앱은 함수로 품목을 보여 준다.
-- 자료 변경 없음. 잠금: 정책 추가가 purchase_items 배타 잠금을 짧게 잡는다. 5초 안에 못 잡으면 멈춘다.
-- 재실행: CREATE OR REPLACE / DROP POLICY IF EXISTS 후 CREATE라 여러 번 실행해도 같은 결과다.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 원가를 볼 수 있는 매장 목록(요청당 한 번 계산). can_manage_recipes가 true일 수 있는 매장은 모두 후보(소유·멤버·직원·점장)에 들어 있다.
CREATE OR REPLACE FUNCTION rls.cost_store_ids()
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT coalesce(array_agg(c.id ORDER BY c.id), '{}'::uuid[])
  FROM rls.candidate_store_ids() AS c(id) WHERE public.can_manage_recipes(c.id);
$$;
REVOKE ALL ON FUNCTION rls.cost_store_ids() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION rls.cost_store_ids() TO authenticated;
COMMENT ON FUNCTION rls.cost_store_ids() IS
  '정책용: can_manage_recipes(사장·점장·파트가 아닌 승인 멤버) 매장 목록. 접근 경로를 늘리면 rls.candidate_store_ids()도 고친다(20261204171000)';

-- (1) 품목 행 읽기: 원가를 볼 수 있는 사람만. 기존 허용 정책(purchase_items_member)·손익 공유 관문과 함께 걸린다(좁히기만 한다).
DROP POLICY IF EXISTS purchase_items_cost_gate ON public.purchase_items;
CREATE POLICY purchase_items_cost_gate ON public.purchase_items AS RESTRICTIVE FOR SELECT TO authenticated
  USING (COALESCE(store_id = ANY ((SELECT rls.cost_store_ids())::uuid[]), false));
COMMENT ON POLICY purchase_items_cost_gate ON public.purchase_items IS
  '파트타이머는 단가·금액이 담긴 품목 행을 읽지 못한다. 품목 이름·수량은 get_purchase_item_lines로 받는다(20261204171000)';

-- (2) 단가·금액 없는 품목 줄. 한 매입 건만, 화면 순서(created_at, id)로.
CREATE OR REPLACE FUNCTION public.get_purchase_item_lines(p_purchase_id uuid)
RETURNS TABLE (id uuid, purchase_id uuid, store_id uuid, ingredient_id uuid, name text, quantity numeric, unit text,
  category text, category_id uuid, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT i.id, i.purchase_id, i.store_id, i.ingredient_id, i.name, i.quantity, i.unit, i.category, i.category_id, i.created_at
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
  '매입 품목 줄(단가·금액 제외). 손익을 볼 수 있는 매장 멤버만. 파트타이머 매입 상세용(20261204171000)';

NOTIFY pgrst, 'reload schema';
COMMIT;
