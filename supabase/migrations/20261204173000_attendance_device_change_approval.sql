-- 목적: QR 출퇴근 휴대폰을 바꿀 때(두 번째 기기부터)는 관리자가 승인해야 켜지게 한다(질문함 #48, 2026-12-04 사용자 답 'ㅇㅇ'. 보안 보고서 P1).
--   위험: 동료 폰에 자기 계정으로 로그인해 새 기기를 등록하면 바로 쓸 수 있어 대리 출퇴근이 된다(위치정보를 쓰지 않는 정책의 남는 위험).
--   - 처음 등록(이 사람의 기기 기록이 하나도 없음)은 지금처럼 바로 '사용 중'이다.
--   - 바꾸기(이전 기기 기록이 있음)는 '승인 대기'로 만들고, 쓰던 기기는 승인될 때까지 그대로 쓴다.
--     재직 매장마다 사장·점장에게 앱 안 알림을 남긴다(종류 attendance_device_changed, 승인·거절되면 해결 처리되어 목록에서 빠짐).
--   - 예외: 재직 중인 매장이 모두 본인이 사장인 매장이면 승인할 윗사람이 없으므로 바로 쓰고, 예전처럼 '바뀌었어요' 알림만 남긴다.
--   - 승인: 그 사람이 재직 중인 매장의 사장·점장. 자기 기기는 자기가 승인하지 못한다(점장 본인 기기는 사장이나 다른 점장이 승인).
--   - 거절: 기존 revoke_attendance_device(관리자가 대기 기기 해제). 해제하면 그 알림도 해결 처리한다.
--   - 관리자 승인 목록: list_pending_attendance_devices(매장) — 승인할 수 있는지(can_approve)를 함께 준다.
--   - 직원 화면: get_my_attendance_device_status(본인 기기)로 '승인 대기'와 '승인되지 않음'을 구분한다.
--   새 발송 인프라(푸시·메일)는 만들지 않는다. 매장폰(S46+S52) 등록과 GPS는 이 파일 범위 밖이다.
-- 대체하는 결정: docs/intent/점장-권한.md 「출퇴근·근무표」 '본인 출퇴근 기기 등록·변경'(12-03 '승인 대기 없이 바로 사용 + 알림')을
--   12-04 사용자 결정(#48)으로 바꾼다. 권한 표 줄도 함께 고친다.
-- 선행 파일(적용 순서): 20261116120000_qr_attendance.sql(approve/revoke/list·attendance_can_manage_user·attendance_devices),
--   20261117130000_qr_attendance_hardening.sql, 20261119131000_attendance_unprocessed_notifications.sql(notifications 근태 칸·resolved_at·관문),
--   20261203160000_manager_own_schedule_device_change.sql(register_attendance_device 직전 정의·attendance_device_changed 알림·읽기 관문).
-- 필수: 이 SQL을 새 앱보다 먼저 적용한다. 새 앱 멤버 관리는 list_pending_attendance_devices를 부르므로, 적용 전에는 '불러오지 못했어요'가 보인다.
-- 적용 순서: D 세션 마지막(170000 → 171000 → 172000 → 173000). 앱 순서: SQL을 먼저 적용하면 예전 앱 직원은 바꾼 휴대폰에서
--   '이 휴대폰 등록이 끝나지 않았어요'를 보고, 관리자는 예전 앱에 승인 화면이 없다(알림만 보임). 새 앱을 함께 발행한다.
-- 자료 변경 없음(지금 승인 대기 기기 행이 있으면 그대로 두고 새 승인 목록에 보인다).
-- 잠금: 함수 교체뿐이다. 재실행: CREATE OR REPLACE라 여러 번 실행해도 같은 결과다.
BEGIN;

-- 내부용: 이 기기의 바꾸기 알림을 해결 처리한다(목록에서 빠짐). 행은 지우지 않는다.
CREATE OR REPLACE FUNCTION private.resolve_attendance_device_notice(p_device_id uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- 기기 주인의 직원 행으로 좁혀 부분 색인(notifications_attendance_employee)을 탄다(알림 표 전체를 읽지 않게).
  UPDATE public.notifications n SET resolved_at = clock_timestamp(), is_read = true
  WHERE n.attendance_employee_id IN (
      SELECT e.id FROM public.attendance_devices d JOIN public.employees e ON e.user_id = d.user_id WHERE d.id = p_device_id)
    AND n.dedupe_key = 'attendance_device_changed:' || p_device_id::text AND n.resolved_at IS NULL;
$$;
REVOKE ALL ON FUNCTION private.resolve_attendance_device_notice(uuid) FROM PUBLIC, anon, authenticated;

-- 1) 등록·바꾸기. 하루 5번 제한·사용자 잠금·재직 확인 순서는 20261203160000과 같다.
CREATE OR REPLACE FUNCTION public.register_attendance_device(p_label text DEFAULT '')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = extensions, public, pg_temp AS $$
DECLARE caller uuid := auth.uid(); had_any boolean; owner_only boolean; dev public.attendance_devices;
  v_secret bytea := gen_random_bytes(32); old_pending uuid;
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
  -- 재직 매장이 모두 본인이 사장인 매장이면 승인할 사람이 없다.
  owner_only := NOT EXISTS (SELECT 1 FROM public.employees e WHERE e.user_id = caller AND e.is_active AND public.is_store_active(e.store_id)
                   AND public.attendance_member_approved(e.store_id, caller) AND NOT coalesce(public.is_store_owner(e.store_id), false));

  -- 앞서 낸 승인 대기 요청은 새 요청으로 대체한다(그 알림도 해결 처리).
  FOR old_pending IN
    UPDATE public.attendance_devices SET status = 'revoked', revoked_at = now(), revoked_by = caller, revoked_reason = '새 기기 등록 요청으로 대체'
    WHERE user_id = caller AND status = 'pending' RETURNING id
  LOOP
    PERFORM private.resolve_attendance_device_notice(old_pending);
  END LOOP;

  IF NOT had_any OR owner_only THEN
    -- 처음 등록, 또는 사장 본인: 바로 사용(쓰던 기기는 풀린다).
    UPDATE public.attendance_devices SET status = 'revoked', revoked_at = now(), revoked_by = caller, revoked_reason = '새 기기로 바꿈'
    WHERE user_id = caller AND status = 'active';
    INSERT INTO public.attendance_devices(user_id, label, status, activated_at, activated_by)
    VALUES (caller, left(btrim(coalesce(p_label, '')), 60), 'active', now(), caller)
    RETURNING * INTO dev;
  ELSE
    -- 바꾸기: 승인 대기. 쓰던 기기는 승인될 때까지 그대로 쓴다.
    INSERT INTO public.attendance_devices(user_id, label, status)
    VALUES (caller, left(btrim(coalesce(p_label, '')), 60), 'pending')
    RETURNING * INTO dev;
  END IF;
  INSERT INTO private.attendance_device_secrets(device_id, secret) VALUES (dev.id, v_secret);

  IF had_any THEN
    INSERT INTO public.notifications(store_id, category, type, title, message, dedupe_key, attendance_employee_id)
    SELECT e.store_id, 'attendance', 'attendance_device_changed',
      CASE WHEN dev.status = 'pending' THEN '출퇴근 휴대폰 승인을 기다려요' ELSE '출퇴근 휴대폰이 바뀌었어요' END,
      coalesce(nullif(btrim(e.name), ''), '직원') ||
        CASE WHEN dev.status = 'pending' THEN '님이 새 휴대폰으로 출퇴근하려고 해요. 승인해 주세요' ELSE '님이 새 휴대폰으로 출퇴근해요' END,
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
  '본인 출퇴근 기기 등록·바꾸기. 처음은 바로 사용, 바꾸기는 재직 매장 사장·점장 승인 뒤 사용(사장 본인만 있는 경우 바로). 20261204173000';

-- 2) 승인: 그 사람이 재직 중인 매장의 사장·점장. 자기 기기는 자기가 승인하지 못한다.
CREATE OR REPLACE FUNCTION public.approve_attendance_device(p_device_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = extensions, public, pg_temp AS $$
DECLARE caller uuid := auth.uid(); dev public.attendance_devices;
BEGIN
  IF caller IS NULL THEN RAISE EXCEPTION 'ATTENDANCE_AUTH_REQUIRED'; END IF;
  SELECT * INTO dev FROM public.attendance_devices WHERE id = p_device_id;
  IF NOT FOUND OR dev.status <> 'pending' THEN RAISE EXCEPTION 'ATTENDANCE_DEVICE_NOT_PENDING'; END IF;
  IF dev.user_id = caller THEN RAISE EXCEPTION 'ATTENDANCE_DEVICE_SELF_APPROVAL' USING ERRCODE = '42501'; END IF;
  IF NOT public.attendance_can_manage_user(dev.user_id) THEN RAISE EXCEPTION 'ATTENDANCE_ADMIN_REQUIRED'; END IF;
  -- register와 같은 순서: 사용자 단위 잠금 → 행 잠금. 잠금 뒤 상태·재직을 다시 본다.
  PERFORM pg_advisory_xact_lock(hashtextextended('attendance_device:' || dev.user_id::text, 0));
  SELECT * INTO dev FROM public.attendance_devices WHERE id = p_device_id FOR UPDATE;
  IF dev.status <> 'pending' THEN RAISE EXCEPTION 'ATTENDANCE_DEVICE_NOT_PENDING'; END IF;
  IF NOT public.attendance_can_manage_user(dev.user_id) THEN RAISE EXCEPTION 'ATTENDANCE_ADMIN_REQUIRED'; END IF;
  UPDATE public.attendance_devices SET status = 'revoked', revoked_at = now(), revoked_by = caller, revoked_reason = '새 기기 승인으로 대체'
  WHERE user_id = dev.user_id AND status = 'active';
  UPDATE public.attendance_devices SET status = 'active', activated_at = now(), activated_by = caller WHERE id = dev.id;
  PERFORM private.resolve_attendance_device_notice(dev.id);
END $$;
REVOKE ALL ON FUNCTION public.approve_attendance_device(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_attendance_device(uuid) TO authenticated;

-- 3) 해제(관리자가 대기 기기를 거절할 때도 이것): 20261116120000과 같고, 해제하면 그 기기 알림을 해결 처리한다.
CREATE OR REPLACE FUNCTION public.revoke_attendance_device(p_device_id uuid, p_reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = extensions, public, pg_temp AS $$
DECLARE caller uuid := auth.uid(); dev public.attendance_devices;
BEGIN
  IF caller IS NULL THEN RAISE EXCEPTION 'ATTENDANCE_AUTH_REQUIRED'; END IF;
  SELECT * INTO dev FROM public.attendance_devices WHERE id = p_device_id FOR UPDATE;
  IF NOT FOUND OR dev.status = 'revoked' THEN RAISE EXCEPTION 'ATTENDANCE_DEVICE_NOT_FOUND'; END IF;
  IF dev.user_id <> caller AND NOT public.attendance_can_manage_user(dev.user_id) THEN RAISE EXCEPTION 'ATTENDANCE_ADMIN_REQUIRED'; END IF;
  UPDATE public.attendance_devices SET status = 'revoked', revoked_at = now(), revoked_by = caller,
    revoked_reason = left(nullif(btrim(coalesce(p_reason, '')), ''), 200)
  WHERE id = dev.id;
  PERFORM private.resolve_attendance_device_notice(dev.id);
END $$;
REVOKE ALL ON FUNCTION public.revoke_attendance_device(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_attendance_device(uuid, text) TO authenticated;

-- 4) 관리자 승인 목록: 이 매장 재직 직원의 승인 대기 기기. 본인 기기는 can_approve=false(사장이나 다른 점장이 승인).
CREATE OR REPLACE FUNCTION public.list_pending_attendance_devices(p_store_id uuid)
RETURNS TABLE(device_id uuid, employee_id uuid, employee_name text, label text, requested_at timestamptz, can_approve boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = extensions, public, pg_temp AS $$
BEGIN
  IF auth.uid() IS NULL OR p_store_id IS NULL OR NOT coalesce(public.is_store_admin(p_store_id), false) THEN
    RAISE EXCEPTION 'ATTENDANCE_ADMIN_REQUIRED' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT d.id, e.id, e.name, d.label, d.requested_at, d.user_id <> auth.uid()
    FROM public.employees e JOIN public.attendance_devices d ON d.user_id = e.user_id
    WHERE e.store_id = p_store_id AND e.is_active AND d.status = 'pending'
    ORDER BY d.requested_at, d.id;
END $$;
REVOKE ALL ON FUNCTION public.list_pending_attendance_devices(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_pending_attendance_devices(uuid) TO authenticated;
COMMENT ON FUNCTION public.list_pending_attendance_devices(uuid) IS
  '출퇴근 휴대폰 바꾸기 승인 대기 목록(사장·점장). 비밀값은 주지 않는다(20261204173000)';

-- 5) 직원 본인 기기 상태: 승인 대기·사용 중·해제(거절 포함). 본인 기기만, 다른 사람 기기는 NULL.
CREATE OR REPLACE FUNCTION public.get_my_attendance_device_status(p_device_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT d.status FROM public.attendance_devices d WHERE d.id = p_device_id AND d.user_id = (SELECT auth.uid());
$$;
REVOKE ALL ON FUNCTION public.get_my_attendance_device_status(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_attendance_device_status(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
