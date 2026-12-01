-- 목적: 직원·파트타이머도 홈 근무표에서 같은 매장 동료의 고정 근무(이름·구분·요일·시간)를 본다.
--   급여·시급·계좌·연락처·근태는 지금처럼 본인과 관리자만 본다(사용자 결정 2026-12-01).
--   employees 표에는 급여·계좌·연락처가 함께 있어 표 권한(can_read_employee)은 넓히지 않고,
--   근무표에 필요한 값만 돌려주는 함수를 둔다(표 분리는 하지 않음, 사용자 결정 2026-12-01).
-- 정책 문서: Notion 「기능 후보」 F9, DESIGN.md 「S04 매장 홈 시안 확정」 근무표.
-- 선행 파일: 20260910_schedule_and_corrections.sql(employee_schedules), 20261114120000_store_soft_delete.sql(is_store_member),
--   20261117160000_store_visibility.sql(employees·employee_schedules 본인/관리자 읽기 제한 — 그대로 둔다).
-- 자료 변경 없음. 재실행: CREATE OR REPLACE.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 매장 구성원(소유자 또는 승인된 멤버) 또는 이 매장에 연결된 재직 중 직원만 부를 수 있다(삭제된 매장 제외).
--   직원 연결 허용은 private.assert_store_visibility_access(20261117160000)와 같은 기준이다 — 멤버 행 없이 직원만 연결된
--   예전 계정도 이전처럼 근무표를 받는다(DB 검토 반영). 승인 대기·다른 매장·익명은 거절한다.
-- 재직 중인 직원의 근무하는 요일만, 출근 순으로 돌려준다.
CREATE OR REPLACE FUNCTION public.get_store_crew_schedule(p_store_id uuid)
RETURNS TABLE(employee_id uuid, employee_name text, employment_type text, day_of_week smallint, start_time time, end_time time)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
#variable_conflict use_column
BEGIN
  IF auth.uid() IS NULL OR p_store_id IS NULL
    OR NOT EXISTS (SELECT 1 FROM public.stores st WHERE st.id = p_store_id AND st.deleted_at IS NULL)
    OR NOT (public.is_store_member(p_store_id) OR EXISTS (SELECT 1 FROM public.employees me
      WHERE me.store_id = p_store_id AND me.user_id = auth.uid() AND me.is_active)) THEN
    RAISE EXCEPTION 'STORE_ACCESS_DENIED' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT e.id, e.name::text, e.employment_type::text, s.day_of_week::smallint, s.start_time, s.end_time
    FROM public.employee_schedules s
    JOIN public.employees e ON e.id = s.employee_id AND e.store_id = s.store_id
    WHERE s.store_id = p_store_id AND s.is_working AND e.is_active
    ORDER BY s.start_time NULLS LAST, e.name, e.id, s.day_of_week;
END $$;

REVOKE ALL ON FUNCTION public.get_store_crew_schedule(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_store_crew_schedule(uuid) TO authenticated, service_role;
COMMENT ON FUNCTION public.get_store_crew_schedule(uuid) IS '매장 구성원용 근무표: 동료의 이름·구분·요일·시간만(급여·연락처 제외)';

COMMIT;
