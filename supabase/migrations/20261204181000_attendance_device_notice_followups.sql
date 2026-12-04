-- 목적: 출퇴근 휴대폰 바꾸기 승인(#48, 20261204173000)의 남은 작은 문제 두 가지를 고친다(2026-12-04 사용자 결정, D 세션 보류 LOW).
--   (1) 퇴사·연결 해제로 기기가 자동 해제되거나 그 매장 재직이 끝나도 '출퇴근 휴대폰 승인을 기다려요' 알림이 관리자 목록에 남았다.
--       → 자동 해제 트리거가 그 사람의 휴대폰 알림을 해결 처리한다. 이미 남아 있는 알림도 한 번 정리한다(아래 (3)).
--   (2) 다른 휴대폰에서 새로 요청해 대체된 요청이 직원 화면에 '휴대폰 변경이 승인되지 않았어요'로 보였다.
--       → 본인 기기 상태를 이유까지 나눠 주는 get_my_attendance_device_state를 새로 둔다(기존 get_my_attendance_device_status는 그대로 둔다:
--         예전 앱이 'revoked'만 알기 때문). 값: pending·active·declined(관리자 거절·자동 해제)·superseded(본인이 다른 휴대폰에서 새로 요청)·
--         replaced(다른 휴대폰이 켜져 이 기기가 풀림)·NULL(내 기기가 아님).
--   승인과 거절이 거의 같은 때 들어오는 경합(승인 직후 거절이 방금 켠 기기를 푸는 일)은 이 파일에서 고치지 않는다(드묾·직원이 다시 요청하면 복구).
-- 선행 파일(적용 순서): 20261117130000_qr_attendance_hardening.sql(revoke_attendance_devices_on_resign 직전 정의·트리거),
--   20261119131000_attendance_unprocessed_notifications.sql(notifications 근태 칸·resolved_at·관문),
--   20261204173000_attendance_device_change_approval.sql(바꾸기 승인·대체 사유 '새 기기 등록 요청으로 대체'·'새 기기 승인으로 대체').
-- 적용 순서: 20261204180000 다음, D 세션 173000 뒤에 적용한다(173000이 없으면 대체 사유가 생기지 않을 뿐 오류는 없다).
-- 필수: 이 SQL을 새 앱보다 먼저 적용한다. 새 앱 직원 출퇴근 QR 화면이 get_my_attendance_device_state를 부른다
--   (없으면 승인 대기 휴대폰에서 '관리자 승인을 기다리고 있어요'로만 보인다).
-- 자료 변경: (3)이 남아 있는 휴대폰 알림 중 '그 직원 행이 퇴사·연결 해제됐거나, 기기가 퇴사로 자동 해제된 것'만 해결 처리한다
--   (행은 지우지 않는다. resolved_at·is_read만 채운다). 다른 알림·기기 행은 바꾸지 않는다.
-- 잠금: 함수 교체와 notifications 일부 행 갱신뿐이다. 5초 안에 못 잡으면 멈춘다(다시 실행하면 된다).
-- 재실행: CREATE OR REPLACE와 'resolved_at IS NULL' 조건이라 여러 번 실행해도 같은 결과다.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- (1) 퇴사·연결 해제 트리거: 20261117130000 본문 그대로에 알림 해결 처리만 더한다.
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
      -- 재직이 모두 끝났으면 그 사람의 휴대폰 알림을 모든 매장에서 해결 처리한다(목록에서 빠짐, 행은 남김).
      UPDATE public.notifications n SET resolved_at = clock_timestamp(), is_read = true
      WHERE n.attendance_employee_id IN (SELECT e.id FROM public.employees e WHERE e.user_id = OLD.user_id)
        AND n.type = 'attendance_device_changed' AND n.resolved_at IS NULL;
    END IF;
  END IF;
  -- 이 직원 행이 퇴사·연결 해제되면 그 매장에 남은 휴대폰 알림도 해결 처리한다(다른 매장 재직은 그대로).
  -- 행 삭제는 notifications.attendance_employee_id의 ON DELETE CASCADE가 알림을 함께 지운다.
  IF TG_OP = 'UPDATE' AND (NOT NEW.is_active OR NEW.user_id IS DISTINCT FROM OLD.user_id) THEN
    UPDATE public.notifications n SET resolved_at = clock_timestamp(), is_read = true
    WHERE n.attendance_employee_id = OLD.id AND n.type = 'attendance_device_changed' AND n.resolved_at IS NULL;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.revoke_attendance_devices_on_resign() FROM PUBLIC, anon, authenticated;

-- (2) 직원 본인 기기 상태(이유 포함). 본인 기기만, 다른 사람 기기는 NULL.
CREATE OR REPLACE FUNCTION public.get_my_attendance_device_state(p_device_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE
    WHEN d.status IN ('pending', 'active') THEN d.status
    -- 본인이 다른 휴대폰에서 새로 요청해 앞 요청이 대체됨(20261204173000 register).
    WHEN d.revoked_reason = '새 기기 등록 요청으로 대체' AND d.revoked_by = d.user_id THEN 'superseded'
    -- 다른 휴대폰이 켜져 이 기기가 풀림(본인 바꾸기 또는 관리자 승인).
    WHEN d.revoked_reason = '새 기기로 바꿈' AND d.revoked_by = d.user_id THEN 'replaced'
    WHEN d.revoked_reason = '새 기기 승인으로 대체' AND d.revoked_by IS DISTINCT FROM d.user_id THEN 'replaced'
    -- 그 밖(관리자 거절·해제, 퇴사 자동 해제)은 '승인되지 않음'으로 보여 준다.
    ELSE 'declined' END
  FROM public.attendance_devices d WHERE d.id = p_device_id AND d.user_id = (SELECT auth.uid());
$$;
REVOKE ALL ON FUNCTION public.get_my_attendance_device_state(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_attendance_device_state(uuid) TO authenticated;
COMMENT ON FUNCTION public.get_my_attendance_device_state(uuid) IS
  '본인 출퇴근 기기 상태: pending·active·declined·superseded·replaced, 내 기기가 아니면 NULL(20261204181000)';

-- (3) 이미 남아 있는 알림 한 번 정리: 직원 행이 퇴사·연결 해제됐거나, 알림의 기기가 퇴사로 자동 해제된 것만.
UPDATE public.notifications n SET resolved_at = clock_timestamp(), is_read = true
WHERE n.type = 'attendance_device_changed' AND n.resolved_at IS NULL AND n.attendance_employee_id IS NOT NULL
  AND (
    NOT EXISTS (SELECT 1 FROM public.employees e WHERE e.id = n.attendance_employee_id AND e.is_active AND e.user_id IS NOT NULL)
    OR EXISTS (SELECT 1 FROM public.attendance_devices d
               WHERE d.id::text = substr(n.dedupe_key, length('attendance_device_changed:') + 1)
                 AND d.status = 'revoked' AND d.revoked_reason IN ('재직 관계 종료로 자동 해제', '퇴사 처리로 자동 해제'))
  );

NOTIFY pgrst, 'reload schema';
COMMIT;
