-- 목적: (N1) 출퇴근 휴대폰 바꾸기는 그 직원이 재직 중인 매장 '모두'의 사장·점장이 승인해야 켜지게 한다.
--        (PN3) 처음 등록하는 휴대폰은 지금처럼 바로 켜지지만, 그 매장 사장·점장에게 '출퇴근 휴대폰이 등록됐어요' 알림을 남긴다.
--   사용자 결정 2026-12-05(노션 「Fable 검토 2차 결과」 N1 '추천대로'·PN3 '추천대로'). 보안 보고서 security-2 N1·PN3.
--   위험(N1): 승인 판정이 '그 사람이 재직 중인 아무 매장의 관리자'라, 직원이 친구가 만든 매장에도 직원으로 들어가 있으면
--     그 친구가 승인해 새 휴대폰이 켜졌다(기기는 사람당 하나). 원래 매장의 '승인을 기다려요' 알림도 함께 사라졌다.
-- 정한 것:
--   - 승인이 필요한 매장 = 그 사람이 재직 중(직원 행 활성·멤버 승인·매장 활성)이면서 본인이 사장이 아닌 매장 전부.
--     본인이 사장인 매장은 뺀다(윗사람이 없다. 그 매장 점장의 승인은 필요하지도, 인정되지도 않는다).
--   - 매장별 승인 기록(private.attendance_device_store_approvals)을 남기고, 필요한 매장이 모두 승인되면 그때 켜진다.
--     여러 매장을 함께 관리하는 사람(같은 사장)이 누르면 그 사람이 관리하는 매장은 한 번에 승인된다.
--   - 한 매장만 승인한 상태: 기기는 계속 '승인 대기', 쓰던 휴대폰은 그대로 쓴다. 승인한 매장의 알림만 해결 처리되고
--     나머지 매장의 '승인을 기다려요' 알림은 그대로 남는다.
--   - 한 매장이라도 거절(기존 revoke_attendance_device)하면 요청 전체가 끝난다(모든 매장 알림 해결 처리, 직원은 다시 요청).
--   - 매장이 하나뿐인 직원은 지금과 같다(그 매장 사장·점장 한 번 승인으로 바로 켜짐).
--   - 승인 대기 중에 재직 매장이 줄면(퇴사 등) 남은 매장 기준으로 다시 판단한다. 남은 매장이 이미 승인했으면
--     그 매장 관리자가 승인을 한 번 더 누르면 켜진다(목록에서 can_approve가 다시 true로 보인다).
--   - 승인 목록(list_pending_attendance_devices)에 waiting_other_stores 칸을 더한다: 이 매장은 승인했고 다른 매장을 기다리는 중.
--     본인이 사장인 매장의 목록에는 그 사람 요청을 보이지 않는다.
--   - 알림(PN3): 종류는 기존 attendance_device_changed를 그대로 쓴다(읽기 관문·서버 전용 쓰기 감시·앱 아이콘이 종류 기준).
--     처음 등록 알림은 본인이 사장이 아닌 재직 매장에만 남긴다. 등록한 본인에게는 보이지 않는다(기존 관문).
--     승인 대기 알림도 승인이 필요한 매장(본인이 사장이 아닌 매장)에만 남긴다.
--     쓰던 기기가 풀릴 때(바꾸기 승인으로 켜짐·사장 본인의 바로 바꾸기) 옛 기기의 알림도 해결 처리한다(풀린 기기 알림이 남지 않게).
--     다른 매장에서도 일하는 사장의 바꾸기가 승인으로 켜지면 본인이 사장인 재직 매장에 '바뀌었어요'를 남긴다(그 매장 점장이 본다).
-- 바꾸는 것: register_attendance_device·approve_attendance_device(20261204173000 정의에 위 내용만 더함),
--   list_pending_attendance_devices(반환 칸이 늘어 DROP 후 다시 만든다). revoke·상태 조회는 그대로다.
--   삭제 대기 매장 보정(3차 교차검증 HIGH): 20261114120000의 guard_deleted_store_write가 실행 역할과 상관없이 삭제 대기
--   (deleted_at 있음) 매장의 notifications 행 INSERT·UPDATE를 STORE_DELETED로 막는다(예외는 파기 중 rattle.store_purge=on).
--   그래서 휴대폰 알림을 해결 처리하는 UPDATE가 삭제 대기 매장 알림에 닿으면 승인·다시 등록·거절·퇴사 처리가 통째로 실패했다
--   (다른 매장이 삭제 대기인 동안 퇴사 처리 불가 등). 알림을 고치는 곳을 모두 활성 매장 행(public.is_store_active)으로 좁힌다:
--     private.resolve_attendance_device_notice(20261204173000 정의 + 활성 매장 조건, register·approve·revoke_attendance_device가 부른다),
--     public.revoke_attendance_devices_on_resign(20261204181000 정의 + 두 UPDATE에 활성 매장 조건, 그 밖의 동작·해제 사유 문자열·권한 그대로),
--     private.resolve_attendance_device_store_notices(이 파일, 넘겨받는 매장은 이미 활성 매장뿐이지만 같은 조건을 둔다).
--   알림을 넣는 INSERT(register·approve)는 원래 활성 매장 직원 행만 고른다(ON CONFLICT DO NOTHING이어도 BEFORE 트리거는 돈다).
--   기기 표(attendance_devices)와 승인 기록 표(private)는 매장 칸이 없거나 public 밖이라 이 감시에 걸리지 않는다.
--   삭제 대기 매장에 남은 열린 알림은 읽기 관문(can_read_attendance_notification의 is_store_active)이 가린다. 그 매장이 복구되면
--   열린 채로 다시 보일 수 있다(이미 켜졌거나 풀린 기기라면 누르면 '대기 중이 아님'으로 끝난다). 이는 받아들인다.
-- 정책 문서: docs/intent/점장-권한.md 「출퇴근·근무표」 '본인 출퇴근 기기 등록·변경'.
-- 선행 파일(적용 순서): 20261116120000_qr_attendance.sql, 20261116130000_qr_attendance_fixes.sql(attendance_member_approved),
--   20261119131000_attendance_unprocessed_notifications.sql, 20261203160000_manager_own_schedule_device_change.sql(알림 관문),
--   20261204173000_attendance_device_change_approval.sql(직전 정의·resolve_attendance_device_notice),
--   20261204181000_attendance_device_notice_followups.sql.
-- 적용 순서: 이 파일 → 20261205211000 → 20261205212000(서로 의존 없음). 앱 순서: SQL을 먼저 적용해도 된다.
--   예전 앱은 '다른 매장을 기다리는 줄'을 '내 요청이에요'로 잘못 보여 준다(승인 단추는 없다). 새 앱(OTA)이 고친다.
-- 자료 변경 없음(새 표는 비어 있다). 지금 승인 대기 중인 기기는 새 규칙으로 승인된다.
-- 남는 것: 요청 당시 직원이던 매장의 소유권을 넘겨받은 뒤 그 요청이 승인으로 켜지면, 그 매장에는 같은 dedupe_key의
--   '승인을 기다려요' 알림이 이미 있어(해결 처리된 채) '바뀌었어요'가 남지 않는다(ON CONFLICT DO NOTHING).
-- 잠금: 함수 교체와 빈 표 생성뿐이다. 새 표의 외래 키가 stores·attendance_devices에 짧은 잠금(SHARE ROW EXCLUSIVE)을 잡는다.
--   5초 안에 못 잡으면 멈춘다(다시 실행하면 된다). 재실행: IF NOT EXISTS / DROP IF EXISTS / CREATE OR REPLACE라 여러 번 실행해도 같은 결과다.
-- 되돌리기: 20261204173000의 세 함수 정의를 새 보정 파일로 다시 만든다(list_pending_attendance_devices는 반환 칸이 달라
--   DROP 후 CREATE). 새 표·내부 함수는 남겨도 쓰이지 않는다. resolve_attendance_device_notice·revoke_attendance_devices_on_resign은
--   되돌리지 않는다(되돌리면 삭제 대기 매장이 있을 때 다시 STORE_DELETED로 실패한다).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 매장별 승인 기록. 서버 전용(클라이언트 역할 권한 없음). 기기·매장이 지워지면 함께 지워진다.
-- approved_by는 계정 삭제를 막지 않도록 외래 키를 두지 않는다(attendance_devices.activated_by와 같은 방식).
CREATE TABLE IF NOT EXISTS private.attendance_device_store_approvals (
  device_id uuid NOT NULL REFERENCES public.attendance_devices(id) ON DELETE CASCADE,
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  approved_by uuid NOT NULL,
  approved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (device_id, store_id)
);
ALTER TABLE private.attendance_device_store_approvals ENABLE ROW LEVEL SECURITY;
-- 매장이 실제로 지워질 때(ON DELETE CASCADE) 표 전체를 훑지 않게 매장 칸 색인을 둔다.
CREATE INDEX IF NOT EXISTS attendance_device_store_approvals_store_idx ON private.attendance_device_store_approvals(store_id);
REVOKE ALL ON TABLE private.attendance_device_store_approvals FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON TABLE private.attendance_device_store_approvals IS
  '출퇴근 휴대폰 바꾸기의 매장별 승인 기록. 필요한 매장이 모두 있으면 기기가 켜진다(20261205210000)';

-- 내부용: 이 사람의 휴대폰 바꾸기에 승인이 필요한 매장(재직 중이고 본인이 사장이 아닌 매장).
CREATE OR REPLACE FUNCTION private.attendance_device_required_stores(p_user_id uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT e.store_id), '{}'::uuid[])
  FROM public.employees e JOIN public.stores s ON s.id = e.store_id AND s.deleted_at IS NULL
  WHERE p_user_id IS NOT NULL AND e.user_id = p_user_id AND e.is_active
    AND s.owner_id IS DISTINCT FROM p_user_id
    AND public.attendance_member_approved(e.store_id, p_user_id);
$$;
REVOKE ALL ON FUNCTION private.attendance_device_required_stores(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- 내부용: 필요한 매장 가운데 아직 승인 기록이 없는 매장.
CREATE OR REPLACE FUNCTION private.attendance_device_missing_stores(p_device_id uuid, p_user_id uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT coalesce(array_agg(r.store_id), '{}'::uuid[])
  FROM unnest(private.attendance_device_required_stores(p_user_id)) AS r(store_id)
  WHERE NOT EXISTS (SELECT 1 FROM private.attendance_device_store_approvals a
                    WHERE a.device_id = p_device_id AND a.store_id = r.store_id);
$$;
REVOKE ALL ON FUNCTION private.attendance_device_missing_stores(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- 내부용: 이 기기의 알림을 주어진 매장에서만 해결 처리한다(행은 지우지 않는다). (store_id, dedupe_key) 고유 색인을 탄다.
-- 삭제 대기 매장 행은 건드리지 않는다(쓰기 감시 STORE_DELETED).
CREATE OR REPLACE FUNCTION private.resolve_attendance_device_store_notices(p_device_id uuid, p_store_ids uuid[]) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.notifications n SET resolved_at = clock_timestamp(), is_read = true
  WHERE n.store_id = ANY (p_store_ids)
    AND n.dedupe_key = 'attendance_device_changed:' || p_device_id::text AND n.resolved_at IS NULL
    AND public.is_store_active(n.store_id);
$$;
REVOKE ALL ON FUNCTION private.resolve_attendance_device_store_notices(uuid, uuid[]) FROM PUBLIC, anon, authenticated, service_role;

-- 20261204173000 정의 + 활성 매장 조건. 삭제 대기 매장의 알림은 그대로 두고(읽기 관문이 가린다) 나머지 매장만 해결 처리한다.
-- 권한은 원래대로(PUBLIC·anon·authenticated 회수). CREATE OR REPLACE라 기존 권한도 유지된다.
CREATE OR REPLACE FUNCTION private.resolve_attendance_device_notice(p_device_id uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- 기기 주인의 직원 행으로 좁혀 부분 색인(notifications_attendance_employee)을 탄다(알림 표 전체를 읽지 않게).
  UPDATE public.notifications n SET resolved_at = clock_timestamp(), is_read = true
  WHERE n.attendance_employee_id IN (
      SELECT e.id FROM public.attendance_devices d JOIN public.employees e ON e.user_id = d.user_id WHERE d.id = p_device_id)
    AND n.dedupe_key = 'attendance_device_changed:' || p_device_id::text AND n.resolved_at IS NULL
    AND public.is_store_active(n.store_id);
$$;
REVOKE ALL ON FUNCTION private.resolve_attendance_device_notice(uuid) FROM PUBLIC, anon, authenticated;

-- 퇴사 자동 해제 트리거 함수: 20261204181000 정의 그대로이고 알림 UPDATE 두 곳에만 활성 매장 조건을 더한다.
-- (다른 매장이 삭제 대기면 '재직이 모두 끝남' 분기가 그 매장 알림을 고치려다 STORE_DELETED로 퇴사 처리 자체가 실패했다.)
CREATE OR REPLACE FUNCTION public.revoke_attendance_devices_on_resign() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = extensions, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (OLD.is_active, OLD.user_id) IS NOT DISTINCT FROM (NEW.is_active, NEW.user_id) THEN RETURN NEW; END IF;
  END IF;
  IF OLD.user_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('attendance_device:' || OLD.user_id::text, 0));
    IF NOT EXISTS (SELECT 1 FROM public.employees e
                   WHERE e.user_id = OLD.user_id AND e.is_active AND public.is_store_active(e.store_id)) THEN
      UPDATE public.attendance_devices
      SET status = 'revoked', revoked_at = now(), revoked_reason = '재직 관계 종료로 자동 해제'
      WHERE user_id = OLD.user_id AND status IN ('pending', 'active');
      -- 재직이 모두 끝났으면 그 사람의 휴대폰 알림을 모든 활성 매장에서 해결 처리한다(목록에서 빠짐, 행은 남김).
      UPDATE public.notifications n SET resolved_at = clock_timestamp(), is_read = true
      WHERE n.attendance_employee_id IN (SELECT e.id FROM public.employees e WHERE e.user_id = OLD.user_id)
        AND n.type = 'attendance_device_changed' AND n.resolved_at IS NULL
        AND public.is_store_active(n.store_id);
    END IF;
  END IF;
  -- 이 직원 행이 퇴사·연결 해제되면 그 매장에 남은 휴대폰 알림도 해결 처리한다(다른 매장 재직은 그대로).
  -- 행 삭제는 notifications.attendance_employee_id의 ON DELETE CASCADE가 알림을 함께 지운다.
  IF TG_OP = 'UPDATE' AND (NOT NEW.is_active OR NEW.user_id IS DISTINCT FROM OLD.user_id) THEN
    UPDATE public.notifications n SET resolved_at = clock_timestamp(), is_read = true
    WHERE n.attendance_employee_id = OLD.id AND n.type = 'attendance_device_changed' AND n.resolved_at IS NULL
      AND public.is_store_active(n.store_id);
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.revoke_attendance_devices_on_resign() FROM PUBLIC, anon, authenticated;

-- 1) 등록·바꾸기. 20261204173000 본문 그대로이고 알림만 바꾼다:
--    처음 등록에도 알림(PN3), 승인 대기·처음 등록 알림은 본인이 사장이 아닌 매장에만.
CREATE OR REPLACE FUNCTION public.register_attendance_device(p_label text DEFAULT '')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = extensions, public, pg_temp AS $$
DECLARE caller uuid := auth.uid(); had_any boolean; owner_only boolean; dev public.attendance_devices;
  v_secret bytea := gen_random_bytes(32); old_pending uuid; old_active uuid;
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
    -- 처음 등록, 또는 사장 본인: 바로 사용(쓰던 기기는 풀리고 그 기기의 알림도 해결 처리).
    FOR old_active IN
      UPDATE public.attendance_devices SET status = 'revoked', revoked_at = now(), revoked_by = caller, revoked_reason = '새 기기로 바꿈'
      WHERE user_id = caller AND status = 'active' RETURNING id
    LOOP
      PERFORM private.resolve_attendance_device_notice(old_active);
    END LOOP;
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

  -- 알림(재직 매장마다 한 건, 등록한 본인에게는 보이지 않는다):
  --   승인 대기 → 승인이 필요한 매장(본인이 사장이 아닌 매장)에 '승인을 기다려요'
  --   처음 등록 → 본인이 사장이 아닌 매장에 '등록됐어요'(PN3)
  --   사장 본인의 바꾸기(바로 사용) → 재직 매장에 '바뀌었어요'(20261204173000과 같다)
  INSERT INTO public.notifications(store_id, category, type, title, message, dedupe_key, attendance_employee_id)
  SELECT e.store_id, 'attendance', 'attendance_device_changed',
    CASE WHEN dev.status = 'pending' THEN '출퇴근 휴대폰 승인을 기다려요'
         WHEN NOT had_any THEN '출퇴근 휴대폰이 등록됐어요'
         ELSE '출퇴근 휴대폰이 바뀌었어요' END,
    coalesce(nullif(btrim(e.name), ''), '직원') ||
      CASE WHEN dev.status = 'pending' THEN '님이 새 휴대폰으로 출퇴근하려고 해요. 승인해 주세요'
           WHEN NOT had_any THEN '님의 출퇴근 휴대폰이 등록됐어요'
           ELSE '님이 새 휴대폰으로 출퇴근해요' END,
    'attendance_device_changed:' || dev.id::text, e.id
  FROM public.employees e
  WHERE e.user_id = caller AND e.is_active AND public.is_store_active(e.store_id)
    AND public.attendance_member_approved(e.store_id, caller)
    AND ((had_any AND dev.status = 'active') OR NOT coalesce(public.is_store_owner(e.store_id), false))
  ON CONFLICT (store_id, dedupe_key) DO NOTHING;
  RETURN jsonb_build_object('device_id', dev.id, 'status', dev.status, 'secret', encode(v_secret, 'base64'));
END $$;
REVOKE ALL ON FUNCTION public.register_attendance_device(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_attendance_device(text) TO authenticated;
COMMENT ON FUNCTION public.register_attendance_device(text) IS
  '본인 출퇴근 기기 등록·바꾸기. 처음은 바로 사용 + 매장 관리자 알림, 바꾸기는 재직 매장 모두의 사장·점장 승인 뒤 사용(사장 본인만 있는 경우 바로). 20261205210000';

-- 2) 승인: 승인이 필요한 매장 가운데 호출자가 사장·점장인 매장을 승인 기록으로 남기고, 모두 채워지면 켠다.
--    자기 기기는 자기가 승인하지 못한다. 잠금 순서는 20261204173000과 같다(사용자 단위 잠금 → 기기 행 잠금).
CREATE OR REPLACE FUNCTION public.approve_attendance_device(p_device_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = extensions, public, pg_temp AS $$
DECLARE caller uuid := auth.uid(); dev public.attendance_devices; mine uuid[]; old_active uuid;
BEGIN
  IF caller IS NULL THEN RAISE EXCEPTION 'ATTENDANCE_AUTH_REQUIRED'; END IF;
  SELECT * INTO dev FROM public.attendance_devices WHERE id = p_device_id;
  IF NOT FOUND OR dev.status <> 'pending' THEN RAISE EXCEPTION 'ATTENDANCE_DEVICE_NOT_PENDING'; END IF;
  IF dev.user_id = caller THEN RAISE EXCEPTION 'ATTENDANCE_DEVICE_SELF_APPROVAL' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM unnest(private.attendance_device_required_stores(dev.user_id)) AS r(store_id)
                 WHERE public.is_store_admin(r.store_id)) THEN
    RAISE EXCEPTION 'ATTENDANCE_ADMIN_REQUIRED';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('attendance_device:' || dev.user_id::text, 0));
  SELECT * INTO dev FROM public.attendance_devices WHERE id = p_device_id FOR UPDATE;
  IF dev.status <> 'pending' THEN RAISE EXCEPTION 'ATTENDANCE_DEVICE_NOT_PENDING'; END IF;
  -- 잠금 뒤 다시 본다: 승인이 필요한 매장 가운데 내가 사장·점장인 매장.
  SELECT coalesce(array_agg(r.store_id), '{}'::uuid[]) INTO mine
  FROM unnest(private.attendance_device_required_stores(dev.user_id)) AS r(store_id)
  WHERE public.is_store_admin(r.store_id);
  IF cardinality(mine) = 0 THEN RAISE EXCEPTION 'ATTENDANCE_ADMIN_REQUIRED'; END IF;

  INSERT INTO private.attendance_device_store_approvals(device_id, store_id, approved_by)
  SELECT dev.id, s.store_id, caller FROM unnest(mine) AS s(store_id)
  ON CONFLICT (device_id, store_id) DO NOTHING;
  -- 내가 승인한 매장의 알림은 해결 처리한다(다른 매장의 '승인을 기다려요'는 그대로 남는다).
  PERFORM private.resolve_attendance_device_store_notices(dev.id, mine);

  -- 아직 승인하지 않은 매장이 있으면 기기는 계속 승인 대기다.
  IF cardinality(private.attendance_device_missing_stores(dev.id, dev.user_id)) > 0 THEN RETURN; END IF;

  -- 쓰던 기기는 풀리고 그 기기의 '등록됐어요'·'바뀌었어요' 알림도 해결 처리한다.
  FOR old_active IN
    UPDATE public.attendance_devices SET status = 'revoked', revoked_at = now(), revoked_by = caller, revoked_reason = '새 기기 승인으로 대체'
    WHERE user_id = dev.user_id AND status = 'active' RETURNING id
  LOOP
    PERFORM private.resolve_attendance_device_notice(old_active);
  END LOOP;
  UPDATE public.attendance_devices SET status = 'active', activated_at = now(), activated_by = caller WHERE id = dev.id;
  PERFORM private.resolve_attendance_device_notice(dev.id);
  -- 기기 주인이 사장인 재직 매장(다른 매장에서도 일하는 사장)에는 '바뀌었어요'를 남긴다. 그 매장 점장이 본다(20261203160000 관문).
  -- register의 사장 경로와 같은 글·같은 dedupe_key 모양. 사장 판정은 기기 주인 기준(is_store_owner()는 호출자 기준이라 쓰지 않는다).
  -- 본인이 사장인 매장이 없으면 아무것도 넣지 않는다(일반 직원 동작 그대로).
  INSERT INTO public.notifications(store_id, category, type, title, message, dedupe_key, attendance_employee_id)
  SELECT e.store_id, 'attendance', 'attendance_device_changed', '출퇴근 휴대폰이 바뀌었어요',
    coalesce(nullif(btrim(e.name), ''), '직원') || '님이 새 휴대폰으로 출퇴근해요', 'attendance_device_changed:' || dev.id::text, e.id
  FROM public.employees e JOIN public.stores s ON s.id = e.store_id AND s.owner_id = dev.user_id
  WHERE e.user_id = dev.user_id AND e.is_active AND public.is_store_active(e.store_id)
    AND public.attendance_member_approved(e.store_id, dev.user_id)
  ON CONFLICT (store_id, dedupe_key) DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION public.approve_attendance_device(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_attendance_device(uuid) TO authenticated;
COMMENT ON FUNCTION public.approve_attendance_device(uuid) IS
  '출퇴근 휴대폰 바꾸기 승인. 그 직원이 재직 중인 매장(본인이 사장인 매장 제외) 모두가 승인해야 켜진다(20261205210000)';

-- 3) 관리자 승인 목록: 이 매장이 승인해야 하는 승인 대기 기기.
--    can_approve: 본인 기기가 아니고, 이 매장 승인이 아직 필요하다(또는 이 매장은 승인했고 더 기다릴 매장이 없어 다시 누르면 켜진다).
--    waiting_other_stores: 이 매장은 승인했고 다른 매장 승인을 기다린다.
DROP FUNCTION IF EXISTS public.list_pending_attendance_devices(uuid);
CREATE FUNCTION public.list_pending_attendance_devices(p_store_id uuid)
RETURNS TABLE(device_id uuid, employee_id uuid, employee_name text, label text, requested_at timestamptz, can_approve boolean,
  waiting_other_stores boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = extensions, public, pg_temp AS $$
BEGIN
  IF auth.uid() IS NULL OR p_store_id IS NULL OR NOT coalesce(public.is_store_admin(p_store_id), false) THEN
    RAISE EXCEPTION 'ATTENDANCE_ADMIN_REQUIRED' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT q.device_id, q.employee_id, q.employee_name, q.label, q.requested_at,
      q.user_id <> auth.uid() AND NOT (q.approved_here AND q.others_missing),
      q.approved_here AND q.others_missing
    FROM (
      SELECT d.id AS device_id, e.id AS employee_id, e.name AS employee_name, d.label, d.requested_at, d.user_id,
        a.device_id IS NOT NULL AS approved_here,
        cardinality(private.attendance_device_missing_stores(d.id, d.user_id)) > 0 AS others_missing
      FROM public.employees e
      JOIN public.stores s ON s.id = e.store_id AND s.deleted_at IS NULL
      JOIN public.attendance_devices d ON d.user_id = e.user_id
      LEFT JOIN private.attendance_device_store_approvals a ON a.device_id = d.id AND a.store_id = e.store_id
      WHERE e.store_id = p_store_id AND e.is_active AND d.status = 'pending'
        AND s.owner_id IS DISTINCT FROM d.user_id
        AND public.attendance_member_approved(e.store_id, d.user_id)
    ) q
    ORDER BY q.requested_at, q.device_id;
END $$;
REVOKE ALL ON FUNCTION public.list_pending_attendance_devices(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_pending_attendance_devices(uuid) TO authenticated;
COMMENT ON FUNCTION public.list_pending_attendance_devices(uuid) IS
  '출퇴근 휴대폰 바꾸기 승인 대기 목록(사장·점장). waiting_other_stores=이 매장은 승인했고 다른 매장을 기다림. 비밀값은 주지 않는다(20261205210000)';

NOTIFY pgrst, 'reload schema';
COMMIT;
