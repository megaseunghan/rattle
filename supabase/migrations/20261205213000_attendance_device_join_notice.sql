-- 목적: 새 매장 합류와 출퇴근 휴대폰 알림. 매장마다 따로 본다(사용자 결정 2026-12-05 17:00 "새 매장 승인/알림은 별개로 봐야지",
--   교차검증 MEDIUM 1, docs/private/perm/design.md 7절).
--   ① 켜진 휴대폰이 있는 사람이 새 매장에 재직을 시작하면 그 매장에는 '첫 등록'과 같다 → 그 매장 사장·점장에게
--      '출퇴근 휴대폰이 등록돼 있어요'(○○님의 출퇴근 휴대폰이 등록돼 있어요).
--   ② 휴대폰 바꾸기 승인 대기 중에 새 매장에 재직을 시작하면 그 매장도 승인 대상이고(20261205210000이 승인 시점에 다시 계산)
--      그 매장 관리자에게 '출퇴근 휴대폰 승인을 기다려요'(register와 같은 글). 둘 다 있으면 알림도 둘 다.
--   ③ (2차 교차검증 MEDIUM) 승인 대기 중에 어느 매장 재직이 끝나 필요한 매장이 줄었는데 남은 매장이 모두 이미 승인했으면,
--      켜는 동작은 승인 RPC 안에서만 일어나므로 알림 없이 대기로 멈춘다. 그래서 '그 매장 재직이 끝나는 전이'를 잡아
--      남은 필요한 매장들의 그 기기 '승인을 기다려요' 알림을 다시 연다(없으면 만든다). 그 매장 관리자가 승인을 한 번 더 누르면 켜진다
--      (목록 can_approve가 true, 20261205210000). 서버가 자동으로 켜지는 않는다(켠 사람 기록이 남아야 한다).
--      남은 매장 중 아직 승인 안 한 곳이 있으면 아무것도 하지 않는다(그 매장 알림은 원래 열려 있다). 떠난 매장은 필요한 매장이 아니라 열지 않는다.
--      재직이 모두 끝났으면 퇴사 트리거가 기기를 이미 해제해 아무것도 하지 않는다. 필요한 매장이 0곳이 되는 경우(본인이 사장인 매장만 남음)도
--      그대로 둔다(그 사람이 다시 등록하면 바로 켜진다).
--      재직이 끝나는 경로(실제 정의 확인): employees의 is_active true→false(앱 deactivateEmployee·퇴사), user_id 연결 해제·변경
--      (관리자 연결 변경, 계정 삭제 정리), 행 삭제 / store_members의 approved에서 벗어남(상태 변경)·행 삭제(앱 멤버 내보내기, 계정 삭제).
--      store_members의 store_id·user_id는 guard_store_member_identity가 바꾸지 못하게 막으므로 status만 본다.
--      멤버 행 쪽으로 떠나면(직원 행은 활성인 채 멤버 행 삭제·승인 풀림) 그 매장의 그 사람 휴대폰 알림을 닫는다(3차 교차검증 MEDIUM,
--      활성 매장일 때만). 닫지 않으면 그 매장 관리자에게 '승인을 기다려요'가 남고 누르면 ATTENDANCE_ADMIN_REQUIRED였다.
--      직원 행 쪽(퇴사·연결 해제)은 퇴사 트리거가 그 행 알림을 이미 닫는다. 같은 매장에 다시 합류하면 합류 트리거가 다시 연다.
-- '그 매장에서 재직 시작' = 직원 행(user_id 연결 + is_active) + 멤버 승인(attendance_member_approved) + 매장 활성 + 본인이 사장이 아님
--   (20261205210000의 '승인이 필요한 매장'과 같은 조건). 합류 경로가 여러 개라 함수 하나가 아니라 표 트리거로 마지막 조각이 채워질 때 잡는다.
--   확인한 실제 경로(최신 정의):
--   - 최종 합류 approve_join_onboarding(20261118160000) → approve_store_member(20261019: UPDATE store_members SET status) /
--     resolve_store_member_approval(20261022: 새 직원은 create_employee_from_join의 INSERT employees(user_id 포함, is_active 기본 true),
--     재입사는 UPDATE employees SET user_id, is_active=true, 그 뒤 UPDATE store_members SET status='approved').
--   - 멤버 승인 트리거 trg_member_approve_employee(create_employee_on_member_approve, 20261022): 기존 직원 연결은
--     UPDATE employees SET user_id, 새 직원은 create_employee_from_join(INSERT).
--   - 앱의 직원 수정(lib/services/employees.ts updateEmployee)은 PostgREST라 보낸 칸만 SET한다(is_active·user_id 변경도 이 칸 목록에 걸린다).
--   - 참여 신청 submit_join_onboarding(_invite)은 store_members를 'pending'으로 INSERT한다(알림 없음, 승인될 때 잡힌다).
--   그래서 employees: AFTER INSERT / AFTER UPDATE OF user_id, is_active, store_id, store_members: AFTER INSERT / AFTER UPDATE OF status.
--   WHEN 조건으로 그 칸이 실제로 바뀐 경우만 돈다(급여·이름 수정, 같은 값을 다시 보내는 수정에는 돌지 않는다).
-- 트리거 순서(같은 표·같은 시점의 행 트리거는 이름 순): UPDATE 트리거는 track_attendance_device_join, INSERT 트리거는 track_attendance_device_join_insert다.
--   employees에서는 revoke_attendance_devices_on_resign(퇴사·연결 해제 때 그 직원 행 알림을 해결 처리) 뒤에 돈다.
--   같은 UPDATE가 user_id를 새로 연결하면 퇴사 트리거가 그 행의 옛 알림을 닫고, 그다음 이 트리거가 새 알림을 연다(순서가 바뀌면 새 알림이 바로 닫힌다).
--   store_members에서는 trg_member_approve_employee보다 먼저 돈다. 이때 직원 행이 아직 없으면 그냥 끝나고,
--   이어서 그 트리거가 직원 행을 만들거나 연결할 때 employees 쪽 트리거가 알림을 낸다(어느 쪽이 나중이든 한 번만 들어간다).
--   지연 제약 트리거(employee_join_wage_required·member_join_wage_required, COMMIT 때 확인)가 거절하면 알림도 함께 롤백된다.
-- 잠금: 내부 함수가 사용자 단위 잠금(pg_advisory_xact_lock(hashtextextended('attendance_device:'||user,0)))을 잡는다. register·approve·
--   revoke·퇴사 트리거와 같은 키라 승인과 합류가 겹치면 차례로 처리된다(합류가 먼저면 승인이 새 매장을 필요 매장으로 보고 대기로 남고,
--   승인이 먼저면 이 함수가 켜진 기기로 본다). 기기(pending/active)가 없는 사람은 잠금 전에 끝난다(대부분의 합류는 잠금 없음).
--   교착 검토: 합류 트랜잭션은 매장 행(FOR UPDATE)·멤버 행·직원 행을 잡은 뒤 이 사용자 잠금을 기다린다. 같은 사용자 잠금을 가진 쪽
--   (register·approve·revoke·퇴사 트리거)이 그 매장 행을 기다리려면 그 매장에 알림·승인 기록을 넣어야 하는데(외래 키 KEY SHARE),
--   그 매장 재직은 합류 트랜잭션이 아직 커밋하지 않아 그쪽에서 보이지 않으므로 넣지 않는다. 그래서 순환이 생기지 않는다고 본다
--   (생기더라도 Postgres 교착 감지가 한쪽을 오류로 끝내고 다시 시도하면 된다). 이 함수가 잡는 행 잠금은 알림 행(INSERT/ON CONFLICT)뿐이다.
--   재직 끝 트리거(③)는 퇴사 트리거와 같은 사용자 잠금을 쓴다. employees 경로는 퇴사 트리거가 같은 거래에서 이미 잡은 잠금이라 다시 잡아도
--   기다리지 않는다(같은 거래 재진입). store_members 경로는 멤버 행 잠금을 쥔 채 사용자 잠금을 기다리는데, 사용자 잠금을 가진 쪽
--   (register·approve·revoke·퇴사·합류)은 멤버 행을 잠그지 않으므로(읽기만) 순환이 없다. 알림을 넣을 때 다른 매장 직원 행에 KEY SHARE를 잡는다.
--   같은 사람의 그 직원 행을 동시에 '삭제'하는 거래가 사용자 잠금을 기다리면 교착이 될 수 있는데, 이는 register가 알림을 넣을 때도 있던
--   모양이다(드묾, 생기면 Postgres가 한쪽을 오류로 끝내고 다시 시도하면 된다).
--   두 사람의 직원 행 연결 계정을 동시에 맞바꾸는 드문 경우(한 문장이 X의 행을 Y로, Y의 행을 X로 바꿈, 또는 두 거래가 서로 반대로)에는
--   퇴사·합류·재직 끝 트리거가 행마다 OLD·NEW 두 사용자 잠금을 차례로 잡으므로, 두 거래가 반대 순서로 잡으면 교착이 될 수 있다
--   (Postgres가 한쪽을 오류로 끝내고 다시 시도하면 된다. 한 문장 안에서는 같은 거래라 교착이 없다).
--   적용 잠금: DROP TRIGGER(IF EXISTS 포함)는 표에 ACCESS EXCLUSIVE, CREATE TRIGGER는 SHARE ROW EXCLUSIVE 잠금을 잡는다(PostgreSQL 문서·
--   trigger.c 기준). employees·store_members에 거래가 끝날 때까지 강한 잠금이 걸리므로 사용이 적은 때 적용하고, 5초 안에 못 잡으면 멈추니
--   다시 실행한다. 선행 확인: 20261205210000(매장별 승인 기록 표)·20261106092915(개인 숨김 표)가 없으면 맨 앞에서 멈춘다.
-- 알림을 넣는 방식: ON CONFLICT (store_id, dedupe_key) DO UPDATE ... WHERE notifications.resolved_at IS NOT NULL.
--   같은 매장에 다시 들어온 경우(재입사: 퇴사 트리거가 닫아 둔 알림)를 다시 열고, 아직 열린 알림은 건드리지 않는다(읽음 상태 유지).
--   승인은 그 재직 기간에 묶인다(사용자 결정 2026-12-05): 대기 기기가 있으면 이 매장의 승인 기록
--   (private.attendance_device_store_approvals, device_id = 대기 기기, store_id = 이 매장)을 지우고 '승인을 기다려요'를 넣거나 다시 연다.
--   이 함수는 재직이 실제로 (다시) 시작되는 전이에서만 불리므로(트리거 WHEN) 남아 있는 승인 기록은 지난 재직 기간의 것이다.
--   재직이 이어지는 동안(전이 없음)에는 트리거가 돌지 않아 승인 기록이 유지된다. 한 거래에서 직원 행·멤버 행 트리거가 둘 다 불려도
--   두 번째 호출은 지울 기록이 없고 알림은 이미 열려 있어 결과가 같다(멱등). 승인 기록 행 잠금(DELETE)도 사용자 잠금 안에서만 잡는다.
--   등록한 본인은 기존 읽기 관문(can_read_attendance_notification)으로 보지 못한다. 본인이 사장인 매장에는 알림이 없다.
--   다시 연 알림은 같은 행을 되살리므로, 그 알림을 개인적으로 숨긴 관리자(public.notification_dismissals, 20261106092915)에게는
--   계속 안 보였다. 다시 여는 두 곳(합류, 재직 끝)에서 다시 연 알림의 숨김 행을 지워 다시 보이게 한다(3차 교차검증 LOW).
--   숨김 표의 삭제 대기 매장 감시는 INSERT·UPDATE에만 걸리고(DELETE는 아님), 다시 여는 대상은 활성 매장뿐이다.
-- 삭제 대기 매장(3차 교차검증 HIGH): 20261114120000의 guard_deleted_store_write가 삭제 대기 매장 행의 INSERT·UPDATE를 막는다.
--   이 파일이 알림을 넣거나 고치는 곳은 모두 활성 매장만 대상으로 한다(합류: is_store_active 확인, 재직 끝: 필요한 매장 = 활성 매장,
--   멤버 행 쪽 닫기: OLD.store_id가 활성일 때만). 삭제 대기 매장의 직원·멤버 행은 INSERT·UPDATE를 같은 감시가 막고,
--   DELETE(계정 삭제의 멤버 행 연쇄 삭제, 파기 중 rattle.store_purge=on)는 지나가지만 그 매장은 활성 조건에서 빠져 건너뛴다.
-- 자료 변경 없음(이미 합류해 있는 사람에게 소급 알림을 만들지 않는다).
-- 남는 것(트리거가 잡지 못하는 경로):
--   - 소유권 이전으로 사장이 바뀐 매장: 직원으로 남은 옛 사장이 그 매장의 승인이 필요한 직원이 돼도 '등록돼 있어요'·'승인을 기다려요'
--     알림이 새 사장에게 가지 않는다(승인 목록에는 보인다). 반대로 새 사장의 그 매장은 필요한 매장에서 빠진다(알림 다시 열기 없음).
--   - 매장 복구(restore_deleted_store, deleted_at만 바뀜): 알림이 다시 생기지 않고, 삭제 전 그 매장 승인 기록이 그대로 유효하다.
--   - 매장 삭제(delete_owned_store, deleted_at 설정): 그 매장이 필요한 매장에서 빠져도 ③의 다시 열기가 돌지 않는다. 매장 행 잠금을 쥔 채
--     여러 사용자 잠금을 잡게 되면 register(사용자 잠금 → 매장 행 KEY SHARE)와 교착할 수 있어 stores 트리거는 두지 않았다.
-- 정책 문서: docs/intent/점장-권한.md 「출퇴근·근무표」 '본인 출퇴근 기기 등록·변경'.
-- 선행 파일(적용 순서): 20261116120000_qr_attendance.sql, 20261116130000_qr_attendance_fixes.sql(attendance_member_approved),
--   20261117130000_qr_attendance_hardening.sql(퇴사 트리거), 20261203160000_manager_own_schedule_device_change.sql(알림 관문),
--   20261204181000_attendance_device_notice_followups.sql(퇴사 트리거 최신 함수), 20261205210000_attendance_device_all_stores_approval.sql
--   (매장별 승인 기록 표). 적용 순서: 20261205210000 → 20261205211000 → 20261205212000 → 이 파일.
-- 재실행: CREATE OR REPLACE, DROP TRIGGER IF EXISTS 후 CREATE TRIGGER라 여러 번 실행해도 같은 결과다.
-- 되돌리기: 새 보정 파일에서 두 표의 track_attendance_device_join*·track_attendance_device_leave* 트리거를 지운다
--   (함수는 남겨도 쓰이지 않는다). 만들어진 알림은 남는다.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 선행 확인: 매장별 승인 기록 표(20261205210000)와 개인 숨김 표(20261106092915)가 있어야 한다.
DO $$
BEGIN
  IF to_regclass('private.attendance_device_store_approvals') IS NULL
     OR to_regprocedure('private.attendance_device_missing_stores(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION '20261205210000_attendance_device_all_stores_approval.sql을 먼저 적용해 주세요';
  END IF;
  -- 다시 연 알림의 개인 숨김을 지우는 데 쓴다(없으면 트리거가 실행 중에 실패해 합류·퇴사가 막힌다).
  IF to_regclass('public.notification_dismissals') IS NULL THEN
    RAISE EXCEPTION '20261106092915_notification_personal_dismissals.sql을 먼저 적용해 주세요';
  END IF;
END $$;

-- 내부용: 이 사람이 이 매장에서 재직을 시작했을 때 켜진 기기·승인 대기 기기 알림을 그 매장에 남긴다.
CREATE OR REPLACE FUNCTION private.notify_attendance_device_on_join(p_store_id uuid, p_user_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE emp record; active_id uuid; pending_id uuid;
BEGIN
  IF p_store_id IS NULL OR p_user_id IS NULL THEN RETURN; END IF;
  -- 기기가 없으면 잠금 없이 끝낸다.
  IF NOT EXISTS (SELECT 1 FROM public.attendance_devices d WHERE d.user_id = p_user_id AND d.status IN ('pending', 'active')) THEN
    RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('attendance_device:' || p_user_id::text, 0));
  -- 잠금 뒤 재직 조건을 이 매장에 대해 확인한다.
  SELECT e.id, e.name INTO emp FROM public.employees e
  WHERE e.store_id = p_store_id AND e.user_id = p_user_id AND e.is_active ORDER BY e.id LIMIT 1;
  IF emp.id IS NULL OR NOT coalesce(public.is_store_active(p_store_id), false)
     OR NOT coalesce(public.attendance_member_approved(p_store_id, p_user_id), false)
     OR EXISTS (SELECT 1 FROM public.stores s WHERE s.id = p_store_id AND s.owner_id = p_user_id) THEN
    RETURN;
  END IF;
  SELECT d.id INTO active_id FROM public.attendance_devices d WHERE d.user_id = p_user_id AND d.status = 'active'
  ORDER BY d.activated_at DESC NULLS LAST, d.id LIMIT 1;
  SELECT d.id INTO pending_id FROM public.attendance_devices d WHERE d.user_id = p_user_id AND d.status = 'pending'
  ORDER BY d.requested_at DESC, d.id LIMIT 1;
  -- 승인은 재직 기간에 묶인다: 지난 재직 기간에 이 매장이 남긴 승인 기록은 지우고 다시 승인받는다.
  IF pending_id IS NOT NULL THEN
    DELETE FROM private.attendance_device_store_approvals a WHERE a.device_id = pending_id AND a.store_id = p_store_id;
  END IF;

  -- 넣거나 다시 연 알림의 개인 숨김은 지운다(새로 넣은 알림은 숨김이 없어 지울 것이 없다).
  WITH touched AS (
    INSERT INTO public.notifications(store_id, category, type, title, message, dedupe_key, attendance_employee_id)
    SELECT p_store_id, 'attendance', 'attendance_device_changed', x.title,
      coalesce(nullif(btrim(emp.name), ''), '직원') || x.body, 'attendance_device_changed:' || x.device_id::text, emp.id
    FROM (VALUES (active_id, '출퇴근 휴대폰이 등록돼 있어요', '님의 출퇴근 휴대폰이 등록돼 있어요'),
                 (pending_id, '출퇴근 휴대폰 승인을 기다려요', '님이 새 휴대폰으로 출퇴근하려고 해요. 승인해 주세요')) AS x(device_id, title, body)
    WHERE x.device_id IS NOT NULL
    ON CONFLICT (store_id, dedupe_key) DO UPDATE
      SET resolved_at = NULL, is_read = false, title = excluded.title, message = excluded.message,
          attendance_employee_id = excluded.attendance_employee_id
      WHERE notifications.resolved_at IS NOT NULL
    RETURNING id
  )
  DELETE FROM public.notification_dismissals d USING touched t WHERE d.notification_id = t.id;
END $$;
REVOKE ALL ON FUNCTION private.notify_attendance_device_on_join(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON FUNCTION private.notify_attendance_device_on_join(uuid, uuid) IS
  '새 매장 재직 시작 때 켜진 휴대폰(등록돼 있어요)·승인 대기 휴대폰(승인을 기다려요) 알림을 그 매장에 남긴다(20261205213000)';

CREATE OR REPLACE FUNCTION private.attendance_device_join_from_employee() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM private.notify_attendance_device_on_join(NEW.store_id, NEW.user_id);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION private.attendance_device_join_from_employee() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.attendance_device_join_from_member() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM private.notify_attendance_device_on_join(NEW.store_id, NEW.user_id);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION private.attendance_device_join_from_member() FROM PUBLIC, anon, authenticated, service_role;

-- 직원 행: 연결·재직이 새로 채워질 때만(급여·이름 수정에는 돌지 않는다). 이름은 퇴사 트리거보다 뒤에 돌도록 정했다(머리 주석).
DROP TRIGGER IF EXISTS track_attendance_device_join ON public.employees;
DROP TRIGGER IF EXISTS track_attendance_device_join_insert ON public.employees;
CREATE TRIGGER track_attendance_device_join_insert AFTER INSERT ON public.employees
  FOR EACH ROW WHEN (NEW.user_id IS NOT NULL AND NEW.is_active)
  EXECUTE FUNCTION private.attendance_device_join_from_employee();
CREATE TRIGGER track_attendance_device_join AFTER UPDATE OF user_id, is_active, store_id ON public.employees
  FOR EACH ROW WHEN (NEW.user_id IS NOT NULL AND NEW.is_active
    AND (OLD.user_id, OLD.is_active, OLD.store_id) IS DISTINCT FROM (NEW.user_id, NEW.is_active, NEW.store_id))
  EXECUTE FUNCTION private.attendance_device_join_from_employee();

-- 멤버 행: 승인되는 순간만.
DROP TRIGGER IF EXISTS track_attendance_device_join ON public.store_members;
DROP TRIGGER IF EXISTS track_attendance_device_join_insert ON public.store_members;
CREATE TRIGGER track_attendance_device_join_insert AFTER INSERT ON public.store_members
  FOR EACH ROW WHEN (NEW.status = 'approved')
  EXECUTE FUNCTION private.attendance_device_join_from_member();
CREATE TRIGGER track_attendance_device_join AFTER UPDATE OF status ON public.store_members
  FOR EACH ROW WHEN (NEW.status = 'approved' AND OLD.status IS DISTINCT FROM 'approved')
  EXECUTE FUNCTION private.attendance_device_join_from_member();

-- ③ 재직이 끝나 필요한 매장이 줄었을 때: 남은 필요한 매장이 모두 승인했으면 그 매장들의 승인 요청 알림을 다시 연다(켜지는 않는다).
CREATE OR REPLACE FUNCTION private.reopen_attendance_device_request_on_leave(p_user_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pending_id uuid; required uuid[];
BEGIN
  IF p_user_id IS NULL THEN RETURN; END IF;
  -- 대기 기기가 없으면 잠금 없이 끝낸다.
  IF NOT EXISTS (SELECT 1 FROM public.attendance_devices d WHERE d.user_id = p_user_id AND d.status = 'pending') THEN RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('attendance_device:' || p_user_id::text, 0));
  -- 잠금 뒤 다시 본다(재직이 모두 끝났으면 퇴사 트리거가 이미 해제했다).
  SELECT d.id INTO pending_id FROM public.attendance_devices d WHERE d.user_id = p_user_id AND d.status = 'pending'
  ORDER BY d.requested_at DESC, d.id LIMIT 1;
  IF pending_id IS NULL THEN RETURN; END IF;
  required := private.attendance_device_required_stores(p_user_id);
  IF cardinality(required) = 0 THEN RETURN; END IF; -- 본인이 사장인 매장만 남음: 다시 등록하면 바로 켜진다.
  IF cardinality(private.attendance_device_missing_stores(pending_id, p_user_id)) > 0 THEN RETURN; END IF; -- 아직 승인할 매장이 남음.

  -- 필요한 매장은 활성 매장뿐이다(attendance_device_required_stores). 다시 연 알림의 개인 숨김은 지운다.
  WITH touched AS (
    INSERT INTO public.notifications(store_id, category, type, title, message, dedupe_key, attendance_employee_id)
    SELECT r.store_id, 'attendance', 'attendance_device_changed', '출퇴근 휴대폰 승인을 기다려요',
      coalesce(nullif(btrim(emp.name), ''), '직원') || '님이 새 휴대폰으로 출퇴근하려고 해요. 승인해 주세요',
      'attendance_device_changed:' || pending_id::text, emp.id
    FROM unnest(required) AS r(store_id)
    CROSS JOIN LATERAL (
      SELECT e.id, e.name FROM public.employees e
      WHERE e.store_id = r.store_id AND e.user_id = p_user_id AND e.is_active ORDER BY e.id LIMIT 1
    ) emp
    ON CONFLICT (store_id, dedupe_key) DO UPDATE
      SET resolved_at = NULL, is_read = false, title = excluded.title, message = excluded.message,
          attendance_employee_id = excluded.attendance_employee_id
      WHERE notifications.resolved_at IS NOT NULL
    RETURNING id
  )
  DELETE FROM public.notification_dismissals d USING touched t WHERE d.notification_id = t.id;
END $$;
REVOKE ALL ON FUNCTION private.reopen_attendance_device_request_on_leave(uuid) FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON FUNCTION private.reopen_attendance_device_request_on_leave(uuid) IS
  '재직이 끝나 필요한 매장이 줄고 남은 매장이 모두 승인했으면 그 매장들의 승인 요청 알림을 다시 연다(20261205213000)';

-- 직원 행 쪽: 그 행 알림은 퇴사 트리거(revoke_attendance_devices_on_resign)가 이미 닫았다. 남은 매장만 다시 본다.
CREATE OR REPLACE FUNCTION private.attendance_device_leave_from_employee() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM private.reopen_attendance_device_request_on_leave(OLD.user_id);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION private.attendance_device_leave_from_employee() FROM PUBLIC, anon, authenticated, service_role;

-- 멤버 행 쪽: 직원 행은 활성인 채 멤버 승인이 풀리거나 멤버 행이 지워졌다. 그 매장(OLD.store_id)의 그 사람 휴대폰 알림을 닫고
-- (활성 매장일 때만, 삭제 대기 매장은 쓰기 감시가 막고 읽기 관문이 가린다), 남은 매장을 다시 본다.
CREATE OR REPLACE FUNCTION private.attendance_device_leave_from_member() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF OLD.user_id IS NOT NULL AND OLD.store_id IS NOT NULL AND public.is_store_active(OLD.store_id) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('attendance_device:' || OLD.user_id::text, 0));
    UPDATE public.notifications n SET resolved_at = clock_timestamp(), is_read = true
    WHERE n.store_id = OLD.store_id
      AND n.attendance_employee_id IN (SELECT e.id FROM public.employees e WHERE e.store_id = OLD.store_id AND e.user_id = OLD.user_id)
      AND n.type = 'attendance_device_changed' AND n.resolved_at IS NULL;
  END IF;
  PERFORM private.reopen_attendance_device_request_on_leave(OLD.user_id);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION private.attendance_device_leave_from_member() FROM PUBLIC, anon, authenticated, service_role;

-- 직원 행: 재직 중이던 행의 퇴사·연결 해제/변경·삭제. 이름은 퇴사 트리거(revoke_attendance_devices_on_resign) 뒤에 돌도록 정했다.
DROP TRIGGER IF EXISTS track_attendance_device_leave ON public.employees;
DROP TRIGGER IF EXISTS track_attendance_device_leave_delete ON public.employees;
CREATE TRIGGER track_attendance_device_leave AFTER UPDATE OF user_id, is_active, store_id ON public.employees
  FOR EACH ROW WHEN (OLD.user_id IS NOT NULL AND OLD.is_active
    AND (NOT NEW.is_active OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.store_id IS DISTINCT FROM OLD.store_id))
  EXECUTE FUNCTION private.attendance_device_leave_from_employee();
CREATE TRIGGER track_attendance_device_leave_delete AFTER DELETE ON public.employees
  FOR EACH ROW WHEN (OLD.user_id IS NOT NULL AND OLD.is_active)
  EXECUTE FUNCTION private.attendance_device_leave_from_employee();

-- 멤버 행: 승인 상태에서 벗어남·삭제.
DROP TRIGGER IF EXISTS track_attendance_device_leave ON public.store_members;
DROP TRIGGER IF EXISTS track_attendance_device_leave_delete ON public.store_members;
CREATE TRIGGER track_attendance_device_leave AFTER UPDATE OF status ON public.store_members
  FOR EACH ROW WHEN (OLD.status = 'approved' AND NEW.status IS DISTINCT FROM 'approved')
  EXECUTE FUNCTION private.attendance_device_leave_from_member();
CREATE TRIGGER track_attendance_device_leave_delete AFTER DELETE ON public.store_members
  FOR EACH ROW WHEN (OLD.status = 'approved')
  EXECUTE FUNCTION private.attendance_device_leave_from_member();

COMMIT;
