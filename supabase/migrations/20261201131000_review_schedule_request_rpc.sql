-- 목적: 스케줄 변경 신청 승인·반려를 한 트랜잭션으로 처리한다(근무표 편집 SCHED, 사용자 결정 2026-12-01 Q1 2번).
--   승인 = 신청한 요일을 근무표(employee_schedules)에 반영 + 신청 상태 'approved'.
--   반려 = 사유(필수, 500자 이하) + 신청 상태 'rejected'.
--   지금 앱(reviewScheduleRequest)은 둘을 따로 저장해 근무표만 바뀌고 신청은 대기로 남는 중간 실패가 가능했다.
-- 권한: 사장은 모든 재직 직원 신청, 점장은 본인 외 신청만(can_manage_employee_attendance, guard_manager_self_attendance와 같은 기준).
-- 정책 문서: docs/intent/근무표-편집-화면.md 「Q1 SQL」 2번.
-- 선행 파일: 20260910_schedule_and_corrections.sql, 20261117170000_manager_rpc_policy.sql(can_manage_employee_attendance),
--   20261117150000_role_model_core.sql(is_store_owner·is_store_manager·is_store_admin),
--   20261130120000_schedule_same_time_check.sql(시작 = 끝 제약), 20261201130000_schedule_request_review_note.sql(review_note).
-- 기존 표 권한·정책은 바꾸지 않는다(설치된 이전 앱의 직접 갱신 경로 유지). 자료 변경 없음. 재실행: CREATE OR REPLACE.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 오류는 고정 코드만 돌려준다.
--   SCHEDULE_REVIEW_FORBIDDEN(42501): 로그인 없음·관리 권한 없음·다른 매장
--   SCHEDULE_OWNER_REQUIRED(42501): 점장 본인 신청(사장만 처리)
--   (없는 신청도 SCHEDULE_REVIEW_FORBIDDEN — 다른 매장 신청이 있는지 알 수 없게 한다)
--   SCHEDULE_REQUEST_ALREADY_REVIEWED(P0001) / SCHEDULE_EMPLOYEE_INACTIVE(P0001, 퇴사 직원 신청 승인 — 반려는 된다)
--   SCHEDULE_REJECT_NOTE_REQUIRED(22023, 비었거나 500자 초과) / SCHEDULE_INVALID_DAYS(22023)
-- 근무표 쓰기는 요일 순서로 해서 같은 직원 행을 동시에 쓰는 저장과 교착하지 않게 한다(DB 검토 반영).
CREATE OR REPLACE FUNCTION public.review_schedule_request(p_request_id uuid, p_approve boolean, p_note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $$
DECLARE
  req public.schedule_requests;
  emp public.employees;
  note text := nullif(btrim(coalesce(p_note, ''), E' \t\r\n'), '');
  target_store uuid;
  bad_days integer;
BEGIN
  IF auth.uid() IS NULL OR p_request_id IS NULL OR p_approve IS NULL THEN
    RAISE EXCEPTION 'SCHEDULE_REVIEW_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  -- 권한을 먼저 보고(잠금 없이), 그다음 같은 신청을 두 관리자가 동시에 처리하지 못하게 행을 잠근다.
  SELECT store_id INTO target_store FROM public.schedule_requests WHERE id = p_request_id;
  IF target_store IS NULL OR NOT public.is_store_admin(target_store) THEN
    RAISE EXCEPTION 'SCHEDULE_REVIEW_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO req FROM public.schedule_requests WHERE id = p_request_id AND store_id = target_store FOR UPDATE;
  IF req.id IS NULL THEN RAISE EXCEPTION 'SCHEDULE_REVIEW_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  -- 신청 매장과 직원 매장이 다른 예전 행은 '점장 본인' 안내가 아니라 처리 불가로 돌려준다.
  IF NOT EXISTS (SELECT 1 FROM public.employees WHERE id = req.employee_id AND store_id = req.store_id) THEN
    RAISE EXCEPTION 'SCHEDULE_REVIEW_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF NOT public.can_manage_employee_attendance(req.store_id, req.employee_id) THEN
    RAISE EXCEPTION 'SCHEDULE_OWNER_REQUIRED' USING ERRCODE = '42501';
  END IF;
  IF req.status <> 'pending' THEN RAISE EXCEPTION 'SCHEDULE_REQUEST_ALREADY_REVIEWED'; END IF;

  IF NOT p_approve THEN
    IF note IS NULL OR char_length(note) > 500 THEN RAISE EXCEPTION 'SCHEDULE_REJECT_NOTE_REQUIRED' USING ERRCODE = '22023'; END IF;
    UPDATE public.schedule_requests
      SET status = 'rejected', reviewed_at = now(), reviewed_by = auth.uid(), review_note = note
      WHERE id = req.id;
    RETURN jsonb_build_object('request_id', req.id, 'status', 'rejected');
  END IF;

  -- 승인 중 퇴사 처리가 끼어들지 않게 직원 행을 공유 잠금한다(신청 행 → 직원 행 순서, 일괄 저장과 순환 없음).
  SELECT * INTO emp FROM public.employees WHERE id = req.employee_id AND store_id = req.store_id FOR SHARE;
  IF emp.id IS NULL OR NOT emp.is_active THEN RAISE EXCEPTION 'SCHEDULE_EMPLOYEE_INACTIVE'; END IF;

  -- 승인: 요일 0~6이 겹치지 않고, 근무하는 요일은 시작·끝 시각이 형식에 맞고 서로 달라야 한다(끝 < 시작은 익일 근무).
  IF jsonb_typeof(req.days) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'SCHEDULE_INVALID_DAYS' USING ERRCODE = '22023'; END IF;
  IF jsonb_array_length(req.days) = 0 THEN RAISE EXCEPTION 'SCHEDULE_INVALID_DAYS' USING ERRCODE = '22023'; END IF;
  SELECT count(*) INTO bad_days FROM jsonb_array_elements(req.days) AS d(day)
  WHERE jsonb_typeof(d.day) <> 'object'
    OR coalesce(d.day ->> 'day_of_week', '') !~ '^[0-6]$'
    OR jsonb_typeof(d.day -> 'is_working') IS DISTINCT FROM 'boolean'
    OR (CASE WHEN jsonb_typeof(d.day -> 'is_working') = 'boolean' THEN (d.day ->> 'is_working')::boolean ELSE false END AND (
      coalesce(d.day ->> 'start_time', '') !~ '^([01]?[0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$'
      OR coalesce(d.day ->> 'end_time', '') !~ '^(([01]?[0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?|24:00(:00)?)$'));
  IF bad_days > 0 OR (SELECT count(DISTINCT d.day ->> 'day_of_week') FROM jsonb_array_elements(req.days) AS d(day))
      <> jsonb_array_length(req.days) THEN
    RAISE EXCEPTION 'SCHEDULE_INVALID_DAYS' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(req.days) AS d(day)
    WHERE (d.day ->> 'is_working')::boolean AND (d.day ->> 'start_time')::time = (d.day ->> 'end_time')::time) THEN
    RAISE EXCEPTION 'SCHEDULE_INVALID_DAYS' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.employee_schedules (store_id, employee_id, day_of_week, is_working, start_time, end_time, updated_at)
  SELECT req.store_id, req.employee_id, (d.day ->> 'day_of_week')::smallint, (d.day ->> 'is_working')::boolean,
    CASE WHEN (d.day ->> 'is_working')::boolean THEN (d.day ->> 'start_time')::time END,
    CASE WHEN (d.day ->> 'is_working')::boolean THEN (d.day ->> 'end_time')::time END,
    now()
  FROM jsonb_array_elements(req.days) AS d(day)
  ORDER BY (d.day ->> 'day_of_week')::smallint
  ON CONFLICT (employee_id, day_of_week) DO UPDATE
    SET store_id = excluded.store_id, is_working = excluded.is_working,
        start_time = excluded.start_time, end_time = excluded.end_time, updated_at = excluded.updated_at;

  UPDATE public.schedule_requests
    SET status = 'approved', reviewed_at = now(), reviewed_by = auth.uid(), review_note = NULL
    WHERE id = req.id;
  RETURN jsonb_build_object('request_id', req.id, 'status', 'approved');
END $$;

REVOKE ALL ON FUNCTION public.review_schedule_request(uuid, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_schedule_request(uuid, boolean, text) TO authenticated, service_role;
COMMENT ON FUNCTION public.review_schedule_request(uuid, boolean, text) IS
  '스케줄 변경 신청 승인(근무표 반영 + 상태)·반려(사유 필수 + 상태)를 한 번에. 점장 본인 신청은 사장만';

NOTIFY pgrst, 'reload schema';
COMMIT;
