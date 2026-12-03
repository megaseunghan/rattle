-- 목적: RLS 정책이 행마다 부르던 권한 함수를 "요청(문장)당 한 번" 계산하도록 바꾼다.
-- 정책 문서: docs/intent/DB-속도-개선-RLS.md, 측정 근거 docs/intent/운영DB-용량-조사.md
-- 선행: 20261117150000_role_model_core.sql(is_store_owner/is_store_manager/is_store_admin),
--       20261117160000_store_visibility.sql(can_read_employee/can_read_store_financials),
--       20261114120000_store_soft_delete.sql(is_store_member/user_has_store_access),
--       20261119120000_release_rls_auth_initplan.sql(같은 방식의 정책 식 치환 선례).
-- 원격 적용은 별도 승인 필요.
--
-- 바꾸는 것: public 정책 식 안의 아래 호출만 같은 뜻의 식으로 치환한다.
--   is_store_member(X)            -> COALESCE(X = ANY ((SELECT rls.member_store_ids())::uuid[]), false)
--   user_has_store_access(X)      -> COALESCE(X = ANY ((SELECT rls.access_store_ids())::uuid[]), false)
--   is_store_admin(X)             -> COALESCE(X = ANY ((SELECT rls.admin_store_ids())::uuid[]), false)
--   can_read_store_financials(X)  -> COALESCE(X = ANY ((SELECT rls.financial_store_ids())::uuid[]), false)
--   can_read_employee(S, E)       -> 관리자 매장 목록 OR (S, E)가 본인 직원 행 목록에 있음
-- (SELECT ...)로 감싼 호출은 행과 무관하므로 Postgres가 문장당 한 번(InitPlan) 계산한다.
--
-- 같은 뜻인 이유:
-- - 목록 함수는 "호출자와 연결된 매장 후보"(소유·멤버·직원·점장 행)를 모은 뒤 원래 권한 함수로 거른다.
--   원래 함수가 true가 될 수 있는 매장은 모두 후보에 들어 있으므로(소유자 또는 멤버 또는 점장 행이 필요),
--   "X가 목록에 있음"과 "원래 함수(X)가 true"는 같다. 판정 규칙은 원래 함수 하나에만 남는다.
-- - 원래 함수는 NULL을 돌려주지 않는다(false/true). X가 NULL이면 원래 함수는 false이고,
--   'X = ANY(...)'는 NULL이 되므로 COALESCE(..., false)로 맞춘다(NOT 안에서도 결과가 같다).
-- - 같은 문장 안에서 STABLE 함수가 보는 스냅샷은 같으므로, 한 번 계산해도 행마다 계산한 결과와 같다.
-- 다른 권한 함수(can_write_store_sales, can_manage_employee_attendance 등)와 정책 이름·대상 역할·명령·
-- permissive/restrictive는 바꾸지 않는다. 다시 실행해도 이미 바꾼 식은 건드리지 않는다.
--
-- 목록 함수는 PostgREST에 노출되지 않는 rls 스키마에 둔다(/rest/v1/rpc로 부를 수 없음, 정책 안에서만 쓰임).
-- 바꾸기 전 정책 식은 private.rls_store_ids_policy_backup에 남기고, 되돌릴 때는
-- supabase/operations/rollback-rls-store-ids-initplan.sql을 쓴다(목록 함수·백업 표는 남겨 둔다).
-- 이후 새 정책은 원래 함수 대신 위 치환 모양(rls.*_store_ids)을 쓴다. 원래 권한 함수에 새 접근 경로를
-- 더하면 rls.candidate_store_ids()의 후보도 함께 넓혀야 한다(scripts/validate-rls-store-ids-sql.mjs가 감시).
BEGIN;

-- 정책 변경은 표마다 배타 잠금을 잡고 COMMIT까지 놓지 않는다. 오래 기다리지 말고 실패시켜 한가한 시간에 다시 시도한다.
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';
-- pg_policies의 식 글은 읽는 세션의 search_path에 따라 달라진다. 적용·백업·되돌림이 같은 글을 보도록
-- pg_catalog만 두어 모든 이름이 스키마까지 적힌 모양으로 읽고 쓴다(되돌림 스크립트도 같은 값을 쓴다).
SET LOCAL search_path = pg_catalog;

-- 정책은 함수를 OID로 저장하므로 실행에 스키마 USAGE가 필요 없다. 클라이언트 역할에 스키마 권한을 주지 않는다.
CREATE SCHEMA IF NOT EXISTS rls;
REVOKE ALL ON SCHEMA rls FROM PUBLIC, anon, authenticated, service_role;

-- 호출자와 연결된 매장 후보. 원래 권한 함수가 true일 수 있는 매장을 모두 포함해야 한다.
CREATE OR REPLACE FUNCTION rls.candidate_store_ids()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT s.id FROM public.stores s WHERE s.owner_id = (SELECT auth.uid())
  UNION SELECT m.store_id FROM public.store_members m WHERE m.user_id = (SELECT auth.uid()) AND m.store_id IS NOT NULL
  UNION SELECT e.store_id FROM public.employees e WHERE e.user_id = (SELECT auth.uid()) AND e.store_id IS NOT NULL
  UNION SELECT sm.store_id FROM private.store_managers sm WHERE sm.user_id = (SELECT auth.uid());
$$;

CREATE OR REPLACE FUNCTION rls.member_store_ids()
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT coalesce(array_agg(c.id ORDER BY c.id), '{}'::uuid[])
  FROM rls.candidate_store_ids() AS c(id) WHERE public.is_store_member(c.id);
$$;

CREATE OR REPLACE FUNCTION rls.access_store_ids()
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT coalesce(array_agg(c.id ORDER BY c.id), '{}'::uuid[])
  FROM rls.candidate_store_ids() AS c(id) WHERE public.user_has_store_access(c.id);
$$;

CREATE OR REPLACE FUNCTION rls.admin_store_ids()
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT coalesce(array_agg(c.id ORDER BY c.id), '{}'::uuid[])
  FROM rls.candidate_store_ids() AS c(id) WHERE public.is_store_admin(c.id);
$$;

CREATE OR REPLACE FUNCTION rls.financial_store_ids()
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT coalesce(array_agg(c.id ORDER BY c.id), '{}'::uuid[])
  FROM rls.candidate_store_ids() AS c(id) WHERE public.can_read_store_financials(c.id);
$$;

-- 본인 직원 행(매장, 직원). can_read_employee의 "본인 행" 갈래를 원래 함수로 거른다.
CREATE OR REPLACE FUNCTION rls.my_employee_keys()
RETURNS TABLE(store_id uuid, employee_id uuid) LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT e.store_id, e.id FROM public.employees e
  WHERE e.user_id = (SELECT auth.uid()) AND public.can_read_employee(e.store_id, e.id);
$$;

-- 실행 권한은 anon·authenticated 기준으로 대신하는 원래 함수와 같게 둔다: member·access 목록은 anon과 authenticated,
-- 나머지는 authenticated만. (원래 is_store_member·user_has_store_access는 PUBLIC 실행이지만 public 정책을 평가하는
-- 클라이언트 역할은 anon·authenticated뿐이다.) 후보 함수는 정책에서 직접 쓰지 않으므로 아무에게도 주지 않는다.
REVOKE ALL ON FUNCTION rls.candidate_store_ids() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION rls.member_store_ids() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION rls.access_store_ids() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION rls.admin_store_ids() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION rls.financial_store_ids() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION rls.my_employee_keys() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION rls.member_store_ids() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION rls.access_store_ids() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION rls.admin_store_ids() TO authenticated;
GRANT EXECUTE ON FUNCTION rls.financial_store_ids() TO authenticated;
GRANT EXECUTE ON FUNCTION rls.my_employee_keys() TO authenticated;

-- 적용 전에는 정책이 원래 권한 함수를 직접 참조해 함수 삭제가 막혀 있었다. 목록 함수 본문(SQL 문자열)은
-- 의존성이 기록되지 않으므로, 같은 보호를 유지하려고 원래 함수를 참조하는 보호용 뷰를 둔다(조회 권한 없음, 쓰이지 않음).
-- CREATE OR REPLACE FUNCTION으로 고치는 것은 그대로 된다. 시그니처를 바꾸려면(삭제 후 생성) 이 뷰와 rls.* 본문을 함께 다시 만든다.
CREATE OR REPLACE VIEW rls.permission_function_guard AS
SELECT public.is_store_member(NULL::uuid) AS is_store_member,
       public.user_has_store_access(NULL::uuid) AS user_has_store_access,
       public.is_store_admin(NULL::uuid) AS is_store_admin,
       public.can_read_store_financials(NULL::uuid) AS can_read_store_financials,
       public.can_read_employee(NULL::uuid, NULL::uuid) AS can_read_employee;
REVOKE ALL ON TABLE rls.permission_function_guard FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON FUNCTION rls.candidate_store_ids() IS
  '원래 권한 함수(is_store_member 등 5종)가 true일 수 있는 매장을 모두 포함해야 한다. 권한 함수에 새 접근 경로를 더하면 여기도 고친다.';
COMMENT ON FUNCTION public.is_store_member(uuid) IS '정책에서는 rls.member_store_ids()로 쓴다. 접근 경로를 늘리면 rls.candidate_store_ids()도 고친다.';
COMMENT ON FUNCTION public.user_has_store_access(uuid) IS '정책에서는 rls.access_store_ids()로 쓴다. 접근 경로를 늘리면 rls.candidate_store_ids()도 고친다.';
COMMENT ON FUNCTION public.is_store_admin(uuid) IS '정책에서는 rls.admin_store_ids()로 쓴다. 접근 경로를 늘리면 rls.candidate_store_ids()도 고친다.';
COMMENT ON FUNCTION public.can_read_store_financials(uuid) IS '정책에서는 rls.financial_store_ids()로 쓴다. 접근 경로를 늘리면 rls.candidate_store_ids()도 고친다.';
COMMENT ON FUNCTION public.can_read_employee(uuid, uuid) IS '정책에서는 rls.admin_store_ids()·rls.my_employee_keys()로 쓴다. 접근 경로를 늘리면 rls.candidate_store_ids()도 고친다.';

-- 되돌림용: 바꾸기 전·후 정책 식. 서버 전용(클라이언트 역할 권한 없음).
CREATE TABLE IF NOT EXISTS private.rls_store_ids_policy_backup (
  schemaname text NOT NULL,
  tablename text NOT NULL,
  policyname text NOT NULL,
  old_qual text,
  old_with_check text,
  new_qual text,
  new_with_check text,
  saved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (schemaname, tablename, policyname)
);
ALTER TABLE private.rls_store_ids_policy_backup ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.rls_store_ids_policy_backup FROM PUBLIC, anon, authenticated, service_role;

-- 현재 DB에 걸린 정책 식(pg_policies)을 읽어 대상 호출만 치환한다(여러 마이그레이션에 걸친 정책을 손으로 다시 쓰지 않는다).
CREATE OR REPLACE FUNCTION pg_temp.rls_store_ids_rewrite(expr text) RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  -- 앞이 식별자 문자나 점이 아닌 곳에서만 찾는다(다른 이름의 함수·다른 스키마 함수 제외). public. 접두는 허용.
  head constant text := '(?<![A-Za-z0-9_."])(?:public\.)?';
  col constant text := '((?:[a-z_][a-z0-9_]*\.)?[a-z_][a-z0-9_]*)';
  out text := expr;
BEGIN
  IF out IS NULL THEN RETURN NULL; END IF;
  out := regexp_replace(out, head || 'can_read_employee\(' || col || ',\s*' || col || '\)',
    '(COALESCE(\1 = ANY ((SELECT rls.admin_store_ids())::uuid[]), false) OR COALESCE((\1, \2) IN (SELECT k.store_id, k.employee_id FROM rls.my_employee_keys() k), false))', 'g');
  out := regexp_replace(out, head || 'is_store_member\(' || col || '\)',
    'COALESCE(\1 = ANY ((SELECT rls.member_store_ids())::uuid[]), false)', 'g');
  out := regexp_replace(out, head || 'user_has_store_access\(' || col || '\)',
    'COALESCE(\1 = ANY ((SELECT rls.access_store_ids())::uuid[]), false)', 'g');
  out := regexp_replace(out, head || 'is_store_admin\(' || col || '\)',
    'COALESCE(\1 = ANY ((SELECT rls.admin_store_ids())::uuid[]), false)', 'g');
  out := regexp_replace(out, head || 'can_read_store_financials\(' || col || '\)',
    'COALESCE(\1 = ANY ((SELECT rls.financial_store_ids())::uuid[]), false)', 'g');
  RETURN out;
END $$;

DO $$
DECLARE
  p record;
  target constant text := '(?<![A-Za-z0-9_."])(?:public\.)?(is_store_member|user_has_store_access|is_store_admin|can_read_store_financials|can_read_employee)\(';
  stmt text;
  leftover text;
BEGIN
  FOR p IN
    SELECT schemaname, tablename, policyname, qual, with_check
    FROM pg_policies
    WHERE schemaname = 'public'
      AND (coalesce(qual, '') ~ target OR coalesce(with_check, '') ~ target)
    ORDER BY tablename, policyname  -- 잠금 순서를 고정한다
  LOOP
    stmt := format('ALTER POLICY %I ON %I.%I', p.policyname, p.schemaname, p.tablename);
    IF p.qual IS NOT NULL THEN stmt := stmt || format(' USING (%s)', pg_temp.rls_store_ids_rewrite(p.qual)); END IF;
    IF p.with_check IS NOT NULL THEN stmt := stmt || format(' WITH CHECK (%s)', pg_temp.rls_store_ids_rewrite(p.with_check)); END IF;
    EXECUTE stmt;
    -- 처음 바꾼 원래 식만 남긴다(다시 실행해도 원본을 덮지 않음). 바꾼 뒤 식은 되돌림 전 일치 확인용.
    INSERT INTO private.rls_store_ids_policy_backup(schemaname, tablename, policyname, old_qual, old_with_check, new_qual, new_with_check)
    SELECT p.schemaname, p.tablename, p.policyname, p.qual, p.with_check, a.qual, a.with_check
    FROM pg_policies a WHERE a.schemaname = p.schemaname AND a.tablename = p.tablename AND a.policyname = p.policyname
    ON CONFLICT (schemaname, tablename, policyname) DO NOTHING;
  END LOOP;

  -- 치환하지 못한 모양(식 인자·따옴표 이름 등)이 남으면 일부만 바뀐 상태로 두지 않고 전체를 되돌린다.
  SELECT string_agg(format('%s.%s', tablename, policyname), ', ') INTO leftover
  FROM pg_policies
  WHERE schemaname = 'public' AND (coalesce(qual, '') ~ target OR coalesce(with_check, '') ~ target);
  IF leftover IS NOT NULL THEN
    RAISE EXCEPTION 'RLS_STORE_IDS_REWRITE_INCOMPLETE: %', leftover;
  END IF;
END $$;

DROP FUNCTION pg_temp.rls_store_ids_rewrite(text);

COMMIT;
