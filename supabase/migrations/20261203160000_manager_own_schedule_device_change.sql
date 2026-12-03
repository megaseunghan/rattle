-- 목적: 권한 표 ② 근무표·출퇴근 영역을 확정 표대로 맞춘다(사용자 확정 2026-12-03).
--   (1) 점장이 본인 근무표를 직접 편집하고, 본인 근무 변경 신청도 직접 승인·반려한다(근무표 편집·변경 신청 승인 ○ 본인 포함).
--       출퇴근 기록(정정 승인·직접 기록)·근무시간·급여의 점장 본인 차단은 그대로 둔다(attendance·attendance_corrections·
--       payroll_work_submissions·payroll_daily_work 트리거와 20261202200000 점장 본인 급여 가드는 건드리지 않는다).
--   (2) 출퇴근 휴대폰을 바꾸면 승인 대기 없이 바로 쓰고, 그 직원이 일하는 매장의 사장·점장에게 앱 안 알림을 남긴다.
--       새 발송 인프라(푸시·메일)는 만들지 않는다. 처음 등록은 알리지 않는다.
-- 정책 문서: docs/intent/점장-권한.md 「출퇴근·근무표」 표·「어긋나는 PR·파일」 main 서버 항목, docs/QR-출퇴근-설계안-2026-11-16.md.
-- 선행 파일(적용 순서): 20261117130000_qr_attendance_hardening.sql(register_attendance_device 직전 정의),
--   20261117170000_manager_rpc_policy.sql(manager_self_attendance_guard 트리거·manager_target_*/manager_request_insert 정책),
--   20261119131000_attendance_unprocessed_notifications.sql(notifications 근태 칸·읽기 관문·guard_attendance_notification_write),
--   20261201131000_review_schedule_request_rpc.sql, 20261201132000_save_store_schedules_rpc.sql,
--   20261202235000_rls_store_ids_initplan.sql(새 정책은 rls.admin_store_ids() 모양을 쓴다).
--   이 파일 다음: 없음. 원격 적용은 별도 승인 필요.
-- 자료 변경 없음(기존 승인 대기 기기 행은 그대로 둔다 — 그 직원이 다시 등록하면 바로 사용으로 바뀐다).
-- 재실행: CREATE OR REPLACE / DROP ... IF EXISTS 후 CREATE라 다시 실행해도 같은 결과다.
BEGIN;
-- 정책·트리거 교체는 표마다 배타 잠금을 잡는다. 오래 기다리지 말고 실패시켜 한가한 시간에 다시 시도한다.
SET LOCAL lock_timeout = '5s';

-- ── (1) 점장 본인 근무표 ──────────────────────────────────────────────

-- 트리거: 근무표·변경 신청 두 표에서만 점장 본인 차단을 뗀다. 함수 본문(다른 네 표에 계속 쓰임)은 바꾸지 않는다.
DROP TRIGGER IF EXISTS manager_self_attendance_guard ON public.employee_schedules;
DROP TRIGGER IF EXISTS manager_self_attendance_guard ON public.schedule_requests;

-- 직접 쓰기 정책(이전 설치본의 표 직접 쓰기 경로): 매장 관리자(사장·점장)면 본인 행도 된다.
-- 직원이 같은 매장 소속인 행만 쓰게 하는 묶음은 유지한다(다른 매장 직원 행 금지).
DROP POLICY IF EXISTS manager_target_insert ON public.employee_schedules;
CREATE POLICY manager_target_insert ON public.employee_schedules AS RESTRICTIVE FOR INSERT TO authenticated
WITH CHECK (COALESCE(store_id = ANY ((SELECT rls.admin_store_ids())::uuid[]), false)
  AND EXISTS (SELECT 1 FROM public.employees e WHERE e.id = employee_schedules.employee_id AND e.store_id = employee_schedules.store_id));
DROP POLICY IF EXISTS manager_target_update ON public.employee_schedules;
CREATE POLICY manager_target_update ON public.employee_schedules AS RESTRICTIVE FOR UPDATE TO authenticated
USING (COALESCE(store_id = ANY ((SELECT rls.admin_store_ids())::uuid[]), false)
  AND EXISTS (SELECT 1 FROM public.employees e WHERE e.id = employee_schedules.employee_id AND e.store_id = employee_schedules.store_id))
WITH CHECK (COALESCE(store_id = ANY ((SELECT rls.admin_store_ids())::uuid[]), false)
  AND EXISTS (SELECT 1 FROM public.employees e WHERE e.id = employee_schedules.employee_id AND e.store_id = employee_schedules.store_id));
DROP POLICY IF EXISTS manager_target_delete ON public.employee_schedules;
CREATE POLICY manager_target_delete ON public.employee_schedules AS RESTRICTIVE FOR DELETE TO authenticated
USING (COALESCE(store_id = ANY ((SELECT rls.admin_store_ids())::uuid[]), false)
  AND EXISTS (SELECT 1 FROM public.employees e WHERE e.id = employee_schedules.employee_id AND e.store_id = employee_schedules.store_id));

DROP POLICY IF EXISTS manager_target_update ON public.schedule_requests;
CREATE POLICY manager_target_update ON public.schedule_requests AS RESTRICTIVE FOR UPDATE TO authenticated
USING (COALESCE(store_id = ANY ((SELECT rls.admin_store_ids())::uuid[]), false)
  AND EXISTS (SELECT 1 FROM public.employees e WHERE e.id = schedule_requests.employee_id AND e.store_id = schedule_requests.store_id))
WITH CHECK (COALESCE(store_id = ANY ((SELECT rls.admin_store_ids())::uuid[]), false)
  AND EXISTS (SELECT 1 FROM public.employees e WHERE e.id = schedule_requests.employee_id AND e.store_id = schedule_requests.store_id));
DROP POLICY IF EXISTS manager_target_delete ON public.schedule_requests;
CREATE POLICY manager_target_delete ON public.schedule_requests AS RESTRICTIVE FOR DELETE TO authenticated
USING (COALESCE(store_id = ANY ((SELECT rls.admin_store_ids())::uuid[]), false)
  AND EXISTS (SELECT 1 FROM public.employees e WHERE e.id = schedule_requests.employee_id AND e.store_id = schedule_requests.store_id));
-- 신청 넣기: 관리자는 자기 매장 직원 행(본인 포함), 그 밖에는 본인 직원 행의 '대기' 신청만(이전과 같음).
DROP POLICY IF EXISTS manager_request_insert ON public.schedule_requests;
CREATE POLICY manager_request_insert ON public.schedule_requests AS RESTRICTIVE FOR INSERT TO authenticated
WITH CHECK ((COALESCE(store_id = ANY ((SELECT rls.admin_store_ids())::uuid[]), false)
    AND EXISTS (SELECT 1 FROM public.employees e WHERE e.id = schedule_requests.employee_id AND e.store_id = schedule_requests.store_id))
  OR (status = 'pending' AND reviewed_by IS NULL AND reviewed_at IS NULL
    AND EXISTS (SELECT 1 FROM public.employees e WHERE e.id = schedule_requests.employee_id AND e.store_id = schedule_requests.store_id
      AND e.user_id = (SELECT auth.uid()))));

-- 관리자 근무표 일괄 저장: 점장 본인 행도 저장한다(20261201132000에서 SCHEDULE_OWNER_REQUIRED 검사만 뺐다).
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
  '관리자 근무표 일괄 저장(여러 직원·요일을 한 번에, 일부만 저장되지 않음). 점장 본인 행도 저장(2026-12-03 권한 표)';

-- 신청 승인·반려: 점장 본인 신청도 점장이 처리한다(20261201131000에서 SCHEDULE_OWNER_REQUIRED 검사만 뺐다).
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
  -- 신청 매장과 직원 매장이 다른 예전 행은 처리 불가로 돌려준다.
  IF NOT EXISTS (SELECT 1 FROM public.employees WHERE id = req.employee_id AND store_id = req.store_id) THEN
    RAISE EXCEPTION 'SCHEDULE_REVIEW_FORBIDDEN' USING ERRCODE = '42501';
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
  '스케줄 변경 신청 승인(근무표 반영 + 상태)·반려(사유 필수 + 상태)를 한 번에. 점장 본인 신청도 점장이 처리(2026-12-03 권한 표)';

-- ── (2) 출퇴근 휴대폰 바꾸기: 바로 사용 + 사장·점장 알림 ───────────────────

-- 클라이언트가 새 알림 종류를 꾸며 넣거나 지우지 못하게 서버 전용 종류에 더한다(20261119131000 정의 + 'attendance_device_changed').
CREATE OR REPLACE FUNCTION public.guard_attendance_notification_write() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF current_user IN ('anon','authenticated') THEN
  IF TG_OP='DELETE' THEN
   IF OLD.attendance_employee_id IS NOT NULL THEN RAISE EXCEPTION 'NOTIFICATION_SERVER_OWNED' USING ERRCODE='42501'; END IF;
  ELSIF TG_OP='INSERT' THEN
   IF NEW.attendance_employee_id IS NOT NULL OR NEW.attendance_punch_id IS NOT NULL OR NEW.attendance_work_date IS NOT NULL OR NEW.resolved_at IS NOT NULL
    OR NEW.type IN ('attendance_missing_checkout','attendance_labor_failed','attendance_device_changed') THEN
    RAISE EXCEPTION 'NOTIFICATION_SERVER_OWNED' USING ERRCODE='42501'; END IF;
  ELSIF OLD.attendance_employee_id IS NOT NULL OR NEW.attendance_employee_id IS NOT NULL
   OR OLD.type IN ('attendance_missing_checkout','attendance_labor_failed','attendance_device_changed')
   OR NEW.type IN ('attendance_missing_checkout','attendance_labor_failed','attendance_device_changed') THEN
   IF to_jsonb(NEW)-'is_read' IS DISTINCT FROM to_jsonb(OLD)-'is_read' THEN
    RAISE EXCEPTION 'NOTIFICATION_SERVER_OWNED' USING ERRCODE='42501'; END IF;
  END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_attendance_notification_write() FROM PUBLIC,anon,authenticated,service_role;

-- 알림 읽기 관문: 기기 바뀜 알림은 그 기기를 바꾼 본인에게는 보이지 않는다(자기 일을 자기가 확인하지 않음).
-- 알림 행의 is_read는 매장 공용이라, 점장이 본인 알림을 '읽음'으로 만들면 사장 화면에서도 읽음이 되는 것을 막는다.
-- 사장 본인 기기 변경은 같은 매장 점장이 보고, 점장이 없으면 아무에게도 뜨지 않는다. 다른 종류는 20261119131000과 같다.
CREATE OR REPLACE FUNCTION public.can_read_attendance_notification(p_store_id uuid,p_employee_id uuid,p_type text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,private,pg_temp AS $$
 SELECT public.is_store_active(p_store_id) AND ((public.is_store_admin(p_store_id)
   AND (p_type IS DISTINCT FROM 'attendance_device_changed'
    OR NOT EXISTS(SELECT 1 FROM public.employees e WHERE e.id=p_employee_id AND e.user_id=(SELECT auth.uid()))))
  OR (p_type='attendance_missing_checkout' AND public.attendance_member_approved(p_store_id,(SELECT auth.uid()))
   AND EXISTS(SELECT 1 FROM public.employees e WHERE e.id=p_employee_id AND e.store_id=p_store_id
    AND e.user_id=(SELECT auth.uid()) AND e.is_active)));
$$;
REVOKE ALL ON FUNCTION public.can_read_attendance_notification(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.can_read_attendance_notification(uuid,uuid,text) TO authenticated;

-- 기기 등록: 처음이든 바꾸기든 바로 '사용 중'. 바꾸기(이전 기기 기록이 있음)면 쓰던 기기를 해제하고
-- 그 사람이 재직 중인 매장마다 근태 알림 한 건을 남긴다. 알림은 바꾼 본인이 아닌 매장 관리자(사장·점장)만 읽는다
-- (visibility_attendance_notification_gate → 위 can_read_attendance_notification).
-- 앞으로는 바꾼 휴대폰의 첫 출퇴근에 'new_device' 표시(activated_by ≠ 본인)가 붙지 않는다. 이 알림이 그 역할을 대신한다.
-- 하루 5번 제한·사용자 잠금·재직 확인 순서는 20261117130000과 같다.
CREATE OR REPLACE FUNCTION public.register_attendance_device(p_label text DEFAULT '')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = extensions, public, pg_temp AS $$
DECLARE caller uuid := auth.uid(); had_any boolean; dev public.attendance_devices; v_secret bytea := gen_random_bytes(32);
BEGIN
  IF caller IS NULL THEN RAISE EXCEPTION 'ATTENDANCE_AUTH_REQUIRED'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('attendance_device:' || caller::text, 0));
  -- 재직 확인도 사용자 잠금 안에서 수행: 삭제/퇴사 후 대기 중이던 등록이 활성 기기를 만들지 않게 한다.
  IF NOT EXISTS (SELECT 1 FROM public.employees e WHERE e.user_id = caller AND e.is_active AND public.is_store_active(e.store_id)
                   AND public.attendance_member_approved(e.store_id, caller)) THEN
    RAISE EXCEPTION 'ATTENDANCE_EMPLOYEE_REQUIRED';
  END IF;
  IF (SELECT count(*) FROM public.attendance_devices WHERE user_id = caller AND requested_at > now() - interval '1 day') >= 5 THEN
    RAISE EXCEPTION 'ATTENDANCE_DEVICE_RATE_LIMIT';
  END IF;
  SELECT EXISTS (SELECT 1 FROM public.attendance_devices WHERE user_id = caller) INTO had_any;
  UPDATE public.attendance_devices SET status = 'revoked', revoked_at = now(), revoked_by = caller,
    revoked_reason = CASE WHEN status = 'pending' THEN '새 기기 등록 요청으로 대체' ELSE '새 기기로 바꿈' END
  WHERE user_id = caller AND status IN ('pending', 'active');
  INSERT INTO public.attendance_devices(user_id, label, status, activated_at, activated_by)
  VALUES (caller, left(btrim(coalesce(p_label, '')), 60), 'active', now(), caller)
  RETURNING * INTO dev;
  INSERT INTO private.attendance_device_secrets(device_id, secret) VALUES (dev.id, v_secret);
  IF had_any THEN
    INSERT INTO public.notifications(store_id, category, type, title, message, dedupe_key, attendance_employee_id)
    SELECT e.store_id, 'attendance', 'attendance_device_changed', '출퇴근 휴대폰이 바뀌었어요',
      coalesce(nullif(btrim(e.name), ''), '직원') || '님이 새 휴대폰으로 출퇴근해요',
      'attendance_device_changed:' || dev.id::text, e.id
    FROM public.employees e
    WHERE e.user_id = caller AND e.is_active AND public.is_store_active(e.store_id)
      AND public.attendance_member_approved(e.store_id, caller)
    ON CONFLICT (store_id, dedupe_key) DO NOTHING;
  END IF;
  RETURN jsonb_build_object('device_id', dev.id, 'status', dev.status, 'secret', encode(v_secret, 'base64'));
END $$;
REVOKE ALL ON FUNCTION public.register_attendance_device(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_attendance_device(text) TO authenticated;
COMMENT ON FUNCTION public.register_attendance_device(text) IS
  '본인 출퇴근 기기 등록·바꾸기. 승인 대기 없이 바로 사용, 바꾸기는 재직 매장 관리자에게 앱 안 알림(2026-12-03 권한 표)';

NOTIFY pgrst, 'reload schema';
COMMIT;
