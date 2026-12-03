-- 목적: 파트타이머가 API로 직접 조회해도 원가(재료 단가·레시피 원가·마진율·발주 단가)를 받지 못하게 한다.
--   사장·점장·정규직(can_manage_recipes)은 권한을 확인하는 함수(get_ingredient_prices, get_recipe_costs)로만 받는다.
-- 정책: 사용자 결정 2026-12-02 「원가를 서버에서도 못 읽게 막기」 → 2026-12-03 권한 표 확정(docs/intent/점장-권한.md
--   「매출·매입·재고·레시피」: 재료 단가·레시피 원가 보기 사장·점장·직원 ○, 파트 ✕). 판매가(recipes.selling_price)는 모두 보인다.
--   레시피 재료 줄(recipe_ingredients)은 매장 멤버 모두 읽는다(파트도 단가·원가 없이 재료는 봄). 원격에만 있던 읽기 정책을 7절에 명시한다.
-- 선행: 20261120122000_recipe_cost_unknown.sql(recipe_costs 뷰), 20261202171000_stock_check_recipe_details.sql(recipes 새 칸)
-- 방식: 칸 단위 SELECT 권한. 표 전체 SELECT를 회수하고 원가가 아닌 칸만 다시 준다.
--   ※ 이 표들은 이제 select('*')로 읽을 수 없다. 앱은 칸 이름을 적어 읽는다.
--   ※ 이 표에 칸을 새로 더하면 authenticated에 그 칸의 SELECT를 따로 GRANT해야 한다(원가가 아닌 칸만).
--   쓰기(INSERT/UPDATE) 권한과 쓰기 RLS는 바꾸지 않는다. 7절은 원격과 같은 읽기 정책을 명시한다(DROP IF EXISTS 후 CREATE).
--   매입 등록 함수(SECURITY DEFINER)의 단가 반영도 그대로다.
-- 재실행: REVOKE/GRANT, CREATE OR REPLACE, DROP POLICY IF EXISTS 후 CREATE라 다시 실행해도 같은 결과다.
-- 적용 순서(중요): 예전 앱은 select('*')·recipe_costs 직접 조회라 이 파일 적용 뒤 사장·점장 포함 전원의 재고·레시피 조회가 막힌다.
--   새 앱(칸 지정 조회, 함수가 없으면 PGRST202일 때만 예전 경로)을 production에 발행하고 실기기 수신을 확인한 뒤에 적용한다.
--   20261202191000(파트타이머 수량 저장 보정)은 이 파일과 독립이라 먼저 적용해도 된다.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1. 재료: 단가(last_price), 매입 전 단가(price_before_purchases)
REVOKE SELECT ON public.ingredients FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, store_id, name, category, current_stock, unit, min_stock, updated_at, created_at, is_low_stock,
  unit_volume, unit_volume_unit, category_id, manual_price_version, legacy_latest_receipt_id)
  ON public.ingredients TO authenticated;

-- 2. 레시피: 저장된 원가·마진율(cost, margin_rate). 판매가는 보인다.
REVOKE SELECT ON public.recipes FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, store_id, name, category, selling_price, created_at, photo_path, serving_note, steps)
  ON public.recipes TO authenticated;

-- 3. 예전 발주 품목: 단가·소계. (orders.total_amount 합계는 예전 발주 표라 이번 범위 밖, 품목 하나짜리 발주는 합계로 단가를 역산할 수 있음)
REVOKE SELECT ON public.order_items FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, order_id, ingredient_id, quantity, unit) ON public.order_items TO authenticated;

-- 4. 원가 뷰는 직접 읽지 못하게 하고 함수로만 내보낸다(뷰는 security_invoker라 칸 권한이 없으면 어차피 못 읽는다).
REVOKE ALL ON public.recipe_costs FROM PUBLIC, anon, authenticated;

-- 5. 재료 단가: 사장·점장·정규직(can_manage_recipes)만. 파트타이머·다른 매장·지운 매장은 빈 결과.
CREATE OR REPLACE FUNCTION public.get_ingredient_prices(p_store_id uuid, p_ids uuid[] DEFAULT NULL)
RETURNS TABLE (id uuid, last_price numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT i.id, i.last_price
  FROM public.ingredients i
  WHERE i.store_id = p_store_id
    AND (p_ids IS NULL OR i.id = ANY (p_ids))
    AND public.can_manage_recipes(p_store_id)
    AND NOT (p_store_id = ANY (coalesce(public.deleted_store_ids(), '{}'::uuid[])))
$$;
REVOKE ALL ON FUNCTION public.get_ingredient_prices(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_ingredient_prices(uuid, uuid[]) TO authenticated;

-- 6. 레시피 원가·마진율(재료 단가로 매번 계산한 값): 사장·점장·정규직만. 한 번에 최대 500개.
CREATE OR REPLACE FUNCTION public.get_recipe_costs(p_recipe_ids uuid[])
RETURNS TABLE (recipe_id uuid, cost numeric, margin_rate numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.recipe_id, c.cost, c.margin_rate
  FROM public.recipe_costs c
  WHERE c.recipe_id = ANY (p_recipe_ids[1:500])
    AND public.can_manage_recipes(c.store_id)
    AND NOT (c.store_id = ANY (coalesce(public.deleted_store_ids(), '{}'::uuid[])))
$$;
REVOKE ALL ON FUNCTION public.get_recipe_costs(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_recipe_costs(uuid[]) TO authenticated;

-- 7. 레시피 재료 줄 읽기: 매장 멤버 모두(파트 포함, 권한 표 2026-12-03 「레시피 재료 보기」).
--    원격(2026-12-02 읽기 조회)에 같은 이름·조건으로 있으나 저장소 마이그레이션에 없어 새로 만드는 DB와 다를 수 있으므로 명시한다.
DROP POLICY IF EXISTS recipe_ingredients_select ON public.recipe_ingredients;
CREATE POLICY recipe_ingredients_select ON public.recipe_ingredients FOR SELECT
  USING (recipe_id IN (SELECT r.id FROM public.recipes r WHERE public.is_store_member(r.store_id)));

COMMIT;
