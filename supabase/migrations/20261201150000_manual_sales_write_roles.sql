-- 목적: 매출 직접 입력(manual_sales)의 입력·수정·삭제를 사장·점장·정규직으로 좁힌다. 파트타이머는 보기만 한다.
--   읽기는 그대로(손익 공유 범위 안의 멤버). 화면도 같은 기준이다(app/pos/index.tsx, 하루 시트).
-- 정책 문서: docs/intent/매출-달력-화면.md, DESIGN.md 「탭 구조·주요 화면 시안 확정 · 2026-11-30」 '매출·매입·비용' 줄,
--   Notion 「화면 검토 결과 › S25 매출」 확정 · 2026-11-30(파트타이머 보기만, 삭제는 정규직까지).
-- 선행 파일: 20260912_manual_sales.sql(manual_sales_store_member FOR ALL),
--   20261023123000_store_setup_financial_sharing.sql(financial_sharing_gate RESTRICTIVE),
--   20261117150000_role_model_core.sql(is_store_admin = 사장 또는 점장).
-- 방식: 기존 정책은 그대로 두고 쓰기(INSERT·UPDATE·DELETE)에만 RESTRICTIVE 정책을 더한다. RESTRICTIVE는 기존 허용과 AND로 묶여
--   권한을 넓히지 못하고 좁히기만 한다. SELECT에는 걸지 않는다.
-- 자료 변경 없음. 기존 파트타이머 입력 행도 그대로 남는다(앞으로 고치기·지우기만 막힘).
-- 잠금: CREATE/DROP POLICY가 manual_sales에 짧게 강한 잠금을 잡는다. 5초 안에 못 잡으면 멈춘다(다시 실행하면 된다).
-- 재실행: 함수는 CREATE OR REPLACE, 정책은 DROP POLICY IF EXISTS 뒤 다시 만든다.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 사장·점장, 또는 같은 매장 승인 멤버이면서 재직 중인 정규직(employment_type='regular').
CREATE OR REPLACE FUNCTION public.can_write_store_sales(p_store_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT auth.uid() IS NOT NULL AND (public.is_store_admin(p_store_id) OR EXISTS (
    SELECT 1 FROM public.stores s
    JOIN public.store_members m ON m.store_id = s.id AND m.user_id = auth.uid() AND m.status = 'approved'
    JOIN public.employees e ON e.store_id = s.id AND e.user_id = auth.uid() AND e.is_active AND e.employment_type = 'regular'
    WHERE s.id = p_store_id AND s.deleted_at IS NULL));
$$;
REVOKE ALL ON FUNCTION public.can_write_store_sales(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_write_store_sales(uuid) TO authenticated;

DROP POLICY IF EXISTS manual_sales_write_roles_insert ON public.manual_sales;
DROP POLICY IF EXISTS manual_sales_write_roles_update ON public.manual_sales;
DROP POLICY IF EXISTS manual_sales_write_roles_delete ON public.manual_sales;
CREATE POLICY manual_sales_write_roles_insert ON public.manual_sales AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (public.can_write_store_sales(store_id));
CREATE POLICY manual_sales_write_roles_update ON public.manual_sales AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (public.can_write_store_sales(store_id)) WITH CHECK (public.can_write_store_sales(store_id));
CREATE POLICY manual_sales_write_roles_delete ON public.manual_sales AS RESTRICTIVE FOR DELETE TO authenticated
  USING (public.can_write_store_sales(store_id));

COMMIT;
