-- 목적: 사장·점장이 근무표 편집 화면에서 여러 직원·요일을 한 번에 저장한다(일부만 저장되지 않게, 사용자 결정 2026-12-01 Q1 3번).
--   요일 고정 근무만 다룬다. 이미 지난 출퇴근 기록·급여 스냅샷은 바꾸지 않는다(저장 즉시 다음 해당 요일부터 적용).
--   다른 관리자와 동시에 고친 경우는 마지막 저장 기준(충돌 화면은 범위 밖).
-- 권한: 매장 관리자(is_store_admin)만. 점장 본인 행이 하나라도 있으면 전체를 거절한다(서버 guard_manager_self_attendance 규칙 유지).
-- 정책 문서: docs/intent/근무표-편집-화면.md 「Q1 SQL」 3번, 「Q2 익일 근무 허용」.
-- 선행 파일: 20260910_schedule_and_corrections.sql, 20261117150000_role_model_core.sql,
--   20261117170000_manager_rpc_policy.sql(can_manage_employee_attendance), 20261130120000_schedule_same_time_check.sql.
-- 자료 변경 없음. 재실행: CREATE OR REPLACE.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- p_changes: [{employee_id, day_of_week(0=일~6), is_working, start_time 'HH:MM[:SS]', end_time}] 1~700개.
--   쉬는 날(is_working=false)은 시각을 저장하지 않는다. 끝 < 시작은 익일 근무로 허용하고 시작 = 끝만 막는다.
-- 오류(고정 코드): SCHEDULE_ADMIN_REQUIRED(42501) / SCHEDULE_OWNER_REQUIRED(42501, 점장 본인 행)
--   / SCHEDULE_EMPLOYEE_NOT_FOUND(P0001, 다른 매장·퇴사·없는 직원) / SCHEDULE_INVALID_CHANGES(22023)
-- 돌려주는 값: 저장한 행 수.
CREATE OR REPLACE FUNCTION public.save_store_schedules(p_store_id uuid, p_changes jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $$
DECLARE
  saved integer;
BEGIN
  IF auth.uid() IS NULL OR p_store_id IS NULL OR NOT public.is_store_admin(p_store_id) THEN
    RAISE EXCEPTION 'SCHEDULE_ADMIN_REQUIRED' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_changes) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'SCHEDULE_INVALID_CHANGES' USING ERRCODE = '22023'; END IF;
  IF jsonb_array_length(p_changes) NOT BETWEEN 1 AND 700 THEN RAISE EXCEPTION 'SCHEDULE_INVALID_CHANGES' USING ERRCODE = '22023'; END IF;

  -- 형식을 먼저 확인한 값만 형 변환한다(잘못된 값이 형 변환 오류 대신 고정 코드로 거절되게).
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_changes) AS c(item)
    WHERE jsonb_typeof(c.item) <> 'object'
      OR coalesce(c.item ->> 'employee_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      OR coalesce(c.item ->> 'day_of_week', '') !~ '^[0-6]$'
      OR jsonb_typeof(c.item -> 'is_working') IS DISTINCT FROM 'boolean'
      OR (CASE WHEN jsonb_typeof(c.item -> 'is_working') = 'boolean' THEN (c.item ->> 'is_working')::boolean ELSE false END AND (
        coalesce(c.item ->> 'start_time', '') !~ '^([01]?[0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$'
        OR coalesce(c.item ->> 'end_time', '') !~ '^(([01]?[0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?|24:00(:00)?)$'))) THEN
    RAISE EXCEPTION 'SCHEDULE_INVALID_CHANGES' USING ERRCODE = '22023';
  END IF;

  -- 임시 표는 쓰지 않는다(호출자가 미리 만든 같은 이름의 임시 표·트리거가 정의자 권한으로 실행될 수 있어서). 매번 jsonb에서 읽는다.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_changes) AS c(item)
      GROUP BY lower(c.item ->> 'employee_id'), c.item ->> 'day_of_week' HAVING count(*) > 1)
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_changes) AS c(item)
      WHERE (c.item ->> 'is_working')::boolean AND (c.item ->> 'start_time')::time = (c.item ->> 'end_time')::time) THEN
    RAISE EXCEPTION 'SCHEDULE_INVALID_CHANGES' USING ERRCODE = '22023';
  END IF;

  -- 이 매장의 재직 직원만. 저장하는 동안 직원 행이 퇴사·이동으로 바뀌지 않게 잠근다(이 매장 직원 행만 잠근다).
  PERFORM 1 FROM public.employees e
    WHERE e.store_id = p_store_id
      AND e.id IN (SELECT (c.item ->> 'employee_id')::uuid FROM jsonb_array_elements(p_changes) AS c(item))
    ORDER BY e.id FOR SHARE;
  IF EXISTS (SELECT 1 FROM (SELECT DISTINCT (c.item ->> 'employee_id')::uuid AS employee_id FROM jsonb_array_elements(p_changes) AS c(item)) x
    LEFT JOIN public.employees e ON e.id = x.employee_id AND e.store_id = p_store_id AND e.is_active
    WHERE e.id IS NULL) THEN
    RAISE EXCEPTION 'SCHEDULE_EMPLOYEE_NOT_FOUND';
  END IF;
  IF EXISTS (SELECT 1 FROM (SELECT DISTINCT (c.item ->> 'employee_id')::uuid AS employee_id FROM jsonb_array_elements(p_changes) AS c(item)) x
    WHERE NOT public.can_manage_employee_attendance(p_store_id, x.employee_id)) THEN
    RAISE EXCEPTION 'SCHEDULE_OWNER_REQUIRED' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.employee_schedules (store_id, employee_id, day_of_week, is_working, start_time, end_time, updated_at)
  SELECT p_store_id, (c.item ->> 'employee_id')::uuid, (c.item ->> 'day_of_week')::smallint, (c.item ->> 'is_working')::boolean,
    CASE WHEN (c.item ->> 'is_working')::boolean THEN (c.item ->> 'start_time')::time END,
    CASE WHEN (c.item ->> 'is_working')::boolean THEN (c.item ->> 'end_time')::time END,
    now()
  FROM jsonb_array_elements(p_changes) AS c(item)
  -- 직원·요일 순서로 써서 동시에 저장하는 다른 관리자·승인과 교착하지 않게 한다(DB 검토 반영).
  ORDER BY (c.item ->> 'employee_id')::uuid, (c.item ->> 'day_of_week')::smallint
  ON CONFLICT (employee_id, day_of_week) DO UPDATE
    SET store_id = excluded.store_id, is_working = excluded.is_working,
        start_time = excluded.start_time, end_time = excluded.end_time, updated_at = excluded.updated_at;
  GET DIAGNOSTICS saved = ROW_COUNT;
  RETURN saved;
END $$;

REVOKE ALL ON FUNCTION public.save_store_schedules(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_store_schedules(uuid, jsonb) TO authenticated, service_role;
COMMENT ON FUNCTION public.save_store_schedules(uuid, jsonb) IS
  '관리자 근무표 일괄 저장(여러 직원·요일을 한 번에, 일부만 저장되지 않음). 점장 본인 행은 거절';

NOTIFY pgrst, 'reload schema';
COMMIT;
