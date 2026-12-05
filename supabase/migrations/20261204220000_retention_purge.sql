-- 목적: 보유 기간이 지난 개인정보를 지우거나(삭제) 비우는(익명화) 서버 장치(2026-12-04, 사용자 결정 '공개 전에 삭제 장치를 만든다').
--   기간 숫자는 출시 전 전문가 확인 뒤 확정한다. 지금 값은 임시이며 private.retention_policies 한 곳에서만 바꾼다.
-- 정책 문서: 개인정보처리방침 초안(PR #207, docs/privacy-policy.html 4절), 메인 세션 보유 기간 결정(12-04·12-05):
--   ① 근무표·출퇴근·급여 기록은 매장이 있는 동안 자동으로 지우지 않는다(사용자 결정 12-05, 노무사 답: 3년 보존 대상이고
--      실무에서는 폐업 전까지 보존). 급여 명세·명세 이력·근무 제출·일별 근무와 그 이력·출퇴근 줄·인건비 반영 기록·정정 요청·
--      예전 출퇴근·정정 기록·근무 묶음·근무표·근무표 변경 신청·급여 조건 이력·일용 근무/지급이 모두 여기에 든다. 매장 삭제·계정 탈퇴는 기존 규칙대로다.
--      단, 이 기록이 하나도 없는 퇴사 직원의 급여 조건 이력과 기본급·비과세·시급은 ②-2에서 5년 뒤 지운다(처리방침 4절에 같은 예외).
--      예외: 처리 안 된 인건비 반영 실패 기록(attendance_work_sync state='failed')은 근무일이 속한 달이 끝난 날부터 6년
--      (예전 보관 기간 5년 + 1년, 사용자 결정 12-05) 뒤 처리 여부와 관계없이 지우고, 그 '인건비를 확인해주세요' 알림을 해결한다.
--      실패 기록이 지워져도 그날 출퇴근 줄·일별 근무는 남는다. 오래된 실패 기록은 운영 점검(health.sql)에 드러난다.
--      실패 기록을 이번 실행에서 못 지운 날(잠금·한도·오류)의 알림은 해결하지 않고 다음 실행에 넘긴다.
--      그래서 dry-run의 실패 알림 해결 개수도 최소값이다(dry-run은 실패 기록을 실제로 지우지 않는다).
--   ② 퇴사 직원 연락처·계좌 3년 — 퇴사한 날(employees.resigned_at, 이 파일에서 추가)부터. 일용근로자는 마지막 근무일부터
--      직원 행이 지워져 매장 멤버로만 남은 사람의 연락처는 매장에서 빠진 날(store_members.left_at, 이 파일에서 추가)부터 3년.
--      처리 안 된 합류 대기 신청은 신청한(다시 낸) 날(store_members.requested_at, 이 파일에서 추가)부터 3년 뒤 신청서 행 전체를 지운다
--      (이름·연락처·계좌 사본·급여 조건이 든 store_join_profiles도 외래키 CASCADE로 함께, 사용자 결정 12-04).
--   ②-2 퇴사 5년 — 퇴사한 달(일용근로자는 등록한 날)이 끝난 날부터 5년 뒤 이름을 가리고 급여 값을 비운다(사용자 결정 12-04).
--      단, ①의 근무·급여 기록이 하나라도 남은 직원·일용근로자는 하지 않는다(기록과 이름이 함께 남아야 기록으로 쓸 수 있다,
--      12-05 결정에 맞춘 처리). 기록은 매장이 있는 동안 남으므로 실제로는 근무·급여 기록이 전혀 없는 사람만 가려진다.
--      직원: 이름 → '(퇴사 직원)', 기본급·비과세·시급 비움, 로그인 계정 연결(user_id) 끊기(사용자 결정 12-04 밤),
--        남은 급여 조건 이력 줄 삭제(기록이 없는 직원만), 매장 멤버 행의 신청 이름 비움.
--        입사일·고용 형태·주 근무시간·부양가족 수·수습 정보는 남긴다.
--        계정 연결을 끊기 전에 같은 계정의 승인된 매장 멤버 행(사장·관리자 행 제외)을 행 전체 삭제한다(신청서 사본 CASCADE,
--        사용자 결정 12-04 밤 ㉠). 남은 멤버 행의 계정·시각으로 가린 직원 행을 다시 이을 수 없게 하려는 것이다.
--        사장·관리자 멤버 행은 남기고 신청 이름·연락처·신청서 사본만 비운다. 멤버 행 처리가 밀린 날은 연결도 끊지 않고 다음 실행에 한다.
--        계정 연결이 끊기면 기존 트리거가 출퇴근 기기 해제·점장 해제를 한다(계정 탈퇴 때 user_id가 비는 것과 같은 상태).
--        남는 연결 단서도 지운다(사용자 결정 12-04 밤): 점장 지정 이력(private.store_manager_events)에서 그 직원 줄의
--        계정 ID·멤버 ID를 비운다(직원 ID·순서·시각은 남김. 지정한 사람은 본인이 한 줄(자기 멤버 행 삭제 등)만 비움).
--        출퇴근 알림('퇴근 기록이 없어요'·'인건비를 확인해주세요')은 문구의 이름을 '(퇴사 직원)'으로 바꾸고 해결 처리한다
--        (출퇴근 줄이 없는 직원만 해당하므로 대개 남은 알림이 없다).
--      직원 행 없이 매장에서 빠진 멤버도 빠진 지 5년이면 신청 이름을 비운다(소유자·관리자 행 제외).
--      일용근로자: 이름 → '(일용근로자)', 메모·평일/주말 일당 비움, 비활성(근무·지급 기록이 없는 사람만).
--      dry-run 개수는 최소값이다(같은 실행에서 멤버 행을 실제로 처리하지 않아 직원 행 가림을 기다리는 것으로 세기 때문).
--      이 파일 전에 생긴 행은 그 시각을 모르므로 추정하지 않고 적용 시각(retention_settings.legacy_resigned_basis)을 기준으로 쓴다.
--   ③ 앱 알림 1년 ④ 개인정보 열람 기록 2년(retain_until 채움) ⑤ 토스 연결 전 가맹점 정보 — 연결·해제되면 바로 비우고, 연결 안 된 채 30일 지나면 삭제
--   ⑥ 실제 삭제는 꺼진 상태(dry-run)로 들어간다. 켜는 것은 사용자 승인 뒤 운영자가 한 줄로 한다(아래 '켜고 끄기').
-- 지우기와 비우기:
--   삭제 — 6년 지난 인건비 반영 실패 기록, 알림, 열람 기록, 연결 안 된 토스 대기 정보, 퇴사자의 승인된 합류 신청서(계좌 사본),
--     오래 처리 안 된 합류 대기 신청(신청서 행 전체), 퇴사 5년 지난 직원(근무·급여 기록 없음)의 남은 급여 조건 이력과
--     승인된 매장 멤버 행(사장·관리자 제외)
--   비우기 — 퇴사 직원·일용근로자의 연락처·은행·계좌(3년, 이름은 남김), 퇴사 직원·매장에서 빠진 멤버의
--     매장 멤버 행 휴대폰·이메일(3년), 퇴사 5년 지난 직원·일용근로자(근무·급여 기록 없음)·관리자 멤버의 이름(가림)·급여 값·
--     메모(일용은 비활성)·직원 행 계정 연결, 연결·해제된 토스 대기 행의 대표자명·연락처·주소·사업자번호·원본
--   근무·급여 기록(출퇴근 원장·정정 사슬·급여 스냅샷)은 이 장치가 건드리지 않는다.
-- 켜고 끄기(운영자, 사용자 승인 뒤). 켜는 때는 처리방침 공개 직전이다(사용자 결정 12-04: 켠 다음 공개 — 꺼진 동안은 '삭제합니다'가 사실이 아님):
--   켜기:  UPDATE private.retention_settings SET delete_enabled = true, updated_at = now();
--   끄기:  UPDATE private.retention_settings SET delete_enabled = false, updated_at = now();
--   지금 개수만 보기: SELECT private.run_retention_purge(true);  결과: private.retention_purge_results
--   꺼져 있으면 run_retention_purge(false)를 불러도 지우지 않는다(켜는 길은 설정 한 줄뿐).
-- 권한: 표·함수 모두 서버 전용. PUBLIC·anon·authenticated·service_role 권한을 회수한다(예약 작업은 postgres로 돈다).
-- 선행 파일: 20261204160000_join_reject_purge.sql(store_members 거절 트리거),
--   20261204161000_personal_info_access_log.sql(retain_until), 20261020_03_webhook_transaction.sql(토스 대기 행 상태 변경),
--   20261019_payroll_submissions.sql(guard_employee_account_link 원본 — 이 파일이 파기 예외만 더해 다시 정의),
--   20261204181000_attendance_device_notice_followups.sql(계정 연결이 끊길 때 출퇴근 기기 해제), 20261117150000_role_model_core.sql(점장 해제).
-- 이어지는 파일: 20261204221000_store_purge_recipe_photos.sql, 20261204222000_retention_purge_schedule.sql(하루 한 번 예약).
-- 잠금: employees·store_members·toss_pending_installations에 NULL 칸 추가(메타데이터만, 짧은 배타 잠금 — lock_timeout 5초).
--   파기 함수는 한 번에 대상별 batch_limit 줄만 잠그고(SKIP LOCKED) lock_timeout 3초로 기다린다.
-- 재실행: 표 IF NOT EXISTS, 설정·기간 행은 ON CONFLICT DO NOTHING(바꾼 값을 되돌리지 않음), 함수 CREATE OR REPLACE,
--   트리거 DROP IF EXISTS 후 생성, 백필은 비어 있는 칸만 채운다.
-- 되돌리기: 예약 해제(SELECT cron.unschedule('rattle-retention-purge')) 후 delete_enabled=false로 두면 아무것도 지우지 않는다.
--   추가한 칸(resigned_at, pending_since, left_at, requested_at)은 남겨도 앱 동작에 영향이 없다. 이미 지운 자료는 되돌릴 수 없다(백업만 가능).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1) 설정 한 곳 ---------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS private.retention_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  delete_enabled boolean NOT NULL DEFAULT false,
  batch_limit integer NOT NULL DEFAULT 5000 CHECK (batch_limit BETWEEN 1 AND 50000),
  -- 이 장치가 들어오기 전에 이미 비활성이던 직원은 퇴사 시각을 모른다. 추정하지 않고 적용 시각을 퇴사 기준으로 쓴다.
  legacy_resigned_basis timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO private.retention_settings(singleton) VALUES (true) ON CONFLICT (singleton) DO NOTHING;
COMMENT ON TABLE private.retention_settings IS
  '보유 기간 파기 스위치(20261204220000). delete_enabled=false면 개수만 기록한다. 켜는 것은 사용자 승인 뒤';

CREATE TABLE IF NOT EXISTS private.retention_policies (
  item text PRIMARY KEY CHECK (item IN ('sync_failures', 'staff_contacts', 'resigned_staff', 'notifications', 'access_logs', 'toss_pending')),
  keep_for interval NOT NULL CHECK (keep_for >= interval '30 days'),  -- 실수로 0이나 1일을 넣어 한꺼번에 지우는 것을 막는다
  basis text NOT NULL,
  note text
);
INSERT INTO private.retention_policies(item, keep_for, basis, note) VALUES
  ('sync_failures', interval '6 years', '처리 안 된 인건비 반영 실패 기록의 근무일이 속한 달이 끝난 날', '근무·출퇴근·급여 기록 자체는 매장이 있는 동안 지우지 않는다(사용자 결정 12-05). 이 기간은 실패 기록과 그 알림에만 쓴다'),
  ('staff_contacts', interval '3 years', '직원=퇴사 시각(resigned_at), 직원 행 없는 멤버=빠진 시각(left_at), 대기 신청=신청·재신청 시각(requested_at, 신청서 수정 시각), 모르면 적용 시각. 일용근로자=마지막 근무일', '임시 — 전문가 확인 필요'),
  ('resigned_staff', interval '5 years', '퇴사한 달(일용근로자=등록한 날)이 끝난 날. 퇴사 시각을 모르면 적용 시각', '임시 — 근무·급여 기록이 없는 사람만. 이름 가림·급여 값·계정 연결 비움, 관리자 아닌 멤버 행 삭제, 점장 지정 이력의 계정·멤버 ID 비움, 출퇴근 알림 문구 가림·해결. 관리자 멤버 행이 있으면 staff_contacts(3년)가 먼저 비워야 연결을 끊는다. 전문가 확인 필요'),
  ('notifications', interval '1 year', '알림을 만든 시각', '임시'),
  ('access_logs', interval '2 years', '열람 시각(retain_until에 미리 적음)', '검토 의견 2년 — 전문가 확인 필요'),
  ('toss_pending', interval '30 days', '연결 안 된 대기 정보를 받은(다시 받은) 시각. 연결·해제되면 바로 비움', '임시')
ON CONFLICT (item) DO NOTHING;

CREATE TABLE IF NOT EXISTS private.retention_purge_runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz,
  dry_run boolean NOT NULL
);
CREATE TABLE IF NOT EXISTS private.retention_purge_results (
  run_id bigint NOT NULL REFERENCES private.retention_purge_runs(id) ON DELETE CASCADE,
  item text NOT NULL,
  target text NOT NULL,
  action text NOT NULL CHECK (action IN ('delete', 'anonymize')),
  matched bigint,   -- 기간이 지난 줄 수(이번 실행 전)
  affected bigint,  -- 실제로 지우거나 비운 줄 수(dry-run이면 0)
  error_code text,
  error_message text,
  PRIMARY KEY (run_id, target)
);
REVOKE ALL ON private.retention_settings, private.retention_policies, private.retention_purge_runs, private.retention_purge_results
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE private.retention_purge_runs_id_seq FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.retention_keep_for(p_item text) RETURNS interval
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT keep_for FROM private.retention_policies WHERE item = p_item
$$;
CREATE OR REPLACE FUNCTION private.retention_delete_enabled() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT delete_enabled FROM private.retention_settings WHERE singleton), false)
$$;
REVOKE ALL ON FUNCTION private.retention_keep_for(text), private.retention_delete_enabled() FROM PUBLIC, anon, authenticated, service_role;

-- 2) 퇴사 시각 ------------------------------------------------------------------------------------
-- 비활성으로 바뀔 때 서버 시각을 적고, 다시 활성이 되면 비운다. 클라이언트가 직접 넣은 값은 무시한다.
-- 이름은 점장 본인 급여 가드('a_'로 시작하는 트리거) 뒤에 돌도록 'employees_'로 시작한다(가드가 클라이언트 원래 값을 먼저 본다).
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS resigned_at timestamptz;
COMMENT ON COLUMN public.employees.resigned_at IS
  '퇴사(비활성) 처리 시각. 서버 트리거만 쓴다. NULL이면서 비활성이면 20261204220000 적용 전 퇴사(시각 모름)';

CREATE OR REPLACE FUNCTION private.stamp_employee_resigned_at() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.resigned_at := CASE WHEN NEW.is_active THEN NULL ELSE clock_timestamp() END;
  ELSIF NEW.is_active AND NOT OLD.is_active THEN
    NEW.resigned_at := NULL;
  ELSIF OLD.is_active AND NOT NEW.is_active THEN
    NEW.resigned_at := clock_timestamp();
  ELSE
    NEW.resigned_at := OLD.resigned_at;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.stamp_employee_resigned_at() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS employees_resigned_at ON public.employees;
CREATE TRIGGER employees_resigned_at BEFORE INSERT OR UPDATE ON public.employees
  FOR EACH ROW EXECUTE FUNCTION private.stamp_employee_resigned_at();

-- 2-2) 매장 멤버의 기준 시각 ------------------------------------------------------------------------
-- left_at: 같은 매장·계정의 직원 행이 모두 지워진 시각(직원 행 없이 멤버로만 남은 사람의 연락처 기한).
-- requested_at: 합류 대기 신청을 낸(다시 낸) 시각. 다시 신청하면 이름·휴대폰만 바뀌고 created_at은 그대로라 따로 둔다.
-- 두 칸 모두 서버 트리거만 쓴다(클라이언트가 넣은 값은 무시). 이 파일 전에 있던 행은 비워 두고 파기 때 적용 시각을 기준으로 쓴다.
ALTER TABLE public.store_members ADD COLUMN IF NOT EXISTS left_at timestamptz;
ALTER TABLE public.store_members ADD COLUMN IF NOT EXISTS requested_at timestamptz;
COMMENT ON COLUMN public.store_members.left_at IS
  '같은 매장·계정의 직원 행이 모두 지워진 시각(20261204220000). 서버 트리거만 쓴다. 3년 뒤 휴대폰·이메일을 비운다';
COMMENT ON COLUMN public.store_members.requested_at IS
  '합류 대기 신청을 낸(다시 낸) 시각(20261204220000). 서버 트리거만 쓴다. 대기인 채 3년 지나면 신청서 행 전체를 지운다';

CREATE OR REPLACE FUNCTION private.stamp_store_member_retention() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.left_at := NULL;
    NEW.requested_at := CASE WHEN NEW.status = 'pending' THEN clock_timestamp() END;
    RETURN NEW;
  END IF;
  -- 매장에서 빠진 시각은 직원 삭제 트리거(아래)만 적는다.
  IF coalesce(current_setting('rattle.member_left_stamp', true), '') <> 'on' THEN
    NEW.left_at := OLD.left_at;
  END IF;
  -- 대기 신청을 새로 내거나 신청 내용을 바꾸면 신청 시각을 다시 적는다. 보유 기간 파기가 비우는 것은 신청이 아니다.
  IF NEW.status = 'pending' AND coalesce(current_setting('rattle.retention_purge', true), '') <> 'on'
    AND (OLD.status IS DISTINCT FROM 'pending' OR NEW.phone IS DISTINCT FROM OLD.phone
      OR NEW.applicant_name IS DISTINCT FROM OLD.applicant_name OR NEW.user_email IS DISTINCT FROM OLD.user_email) THEN
    NEW.requested_at := clock_timestamp();
  ELSE
    NEW.requested_at := OLD.requested_at;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.stamp_store_member_retention() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS store_members_retention_stamp ON public.store_members;
CREATE TRIGGER store_members_retention_stamp BEFORE INSERT OR UPDATE ON public.store_members
  FOR EACH ROW EXECUTE FUNCTION private.stamp_store_member_retention();

-- 직원 행이 지워져 같은 매장·계정의 직원이 하나도 없으면 승인된 멤버 행에 빠진 시각을 적는다.
-- 이미 퇴사(비활성) 처리된 직원이면 퇴사 시각(모르면 적용 시각)을 쓴다. 나중에 행을 지웠다고 기한을 다시 세지 않는다.
-- 매장 파기(rattle.store_purge)·삭제 대기 매장·매장 자체 삭제의 연쇄에서는 적지 않는다(그 멤버 행도 함께 지워지거나 쓰기가 막힌다).
CREATE OR REPLACE FUNCTION private.mark_member_left_on_employee_delete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF OLD.user_id IS NULL OR coalesce(current_setting('rattle.store_purge', true), '') = 'on'
    OR NOT EXISTS (SELECT 1 FROM public.stores s WHERE s.id = OLD.store_id AND s.deleted_at IS NULL) THEN
    RETURN OLD;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.employees e WHERE e.store_id = OLD.store_id AND e.user_id = OLD.user_id) THEN
    PERFORM set_config('rattle.member_left_stamp', 'on', true);
    UPDATE public.store_members SET left_at = CASE WHEN OLD.is_active THEN clock_timestamp()
        ELSE coalesce(OLD.resigned_at, (SELECT r.legacy_resigned_basis FROM private.retention_settings r WHERE r.singleton), clock_timestamp()) END
      WHERE store_id = OLD.store_id AND user_id = OLD.user_id AND status = 'approved' AND role IS DISTINCT FROM 'admin';
    PERFORM set_config('rattle.member_left_stamp', 'off', true);
  END IF;
  RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION private.mark_member_left_on_employee_delete() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS employees_member_left ON public.employees;
CREATE TRIGGER employees_member_left AFTER DELETE ON public.employees
  FOR EACH ROW EXECUTE FUNCTION private.mark_member_left_on_employee_delete();

-- 이미 직원 행 없이 남아 있는 승인 멤버(소유자 본인 제외)는 빠진 시각을 모르므로 적용 시각으로 한 번 채운다(추정하지 않음).
-- 소유자가 아닌 멤버는 직원 행과 함께 다니므로(역할 모델 20261117150000) 직원 행이 없으면 매장에서 빠진 사람이다.
-- 삭제 대기 매장은 쓰기가 막혀 있고 매장과 함께 파기되므로 건너뛴다. 재실행하면 이미 채운 행은 건드리지 않는다.
DO $$BEGIN
  PERFORM set_config('rattle.member_left_stamp', 'on', true);
  UPDATE public.store_members m SET left_at = (SELECT r.legacy_resigned_basis FROM private.retention_settings r WHERE r.singleton)
  WHERE m.status = 'approved' AND m.left_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.employees e WHERE e.store_id = m.store_id AND e.user_id = m.user_id)
    AND m.role IS DISTINCT FROM 'admin'  -- 소유권을 넘긴 이전 사장 등 관리자 멤버 행은 매장을 떠난 것이 아니다
    AND EXISTS (SELECT 1 FROM public.stores s WHERE s.id = m.store_id AND s.deleted_at IS NULL AND s.owner_id IS DISTINCT FROM m.user_id);
  PERFORM set_config('rattle.member_left_stamp', 'off', true);
END $$;

-- 직원 계정 연결 보호(20261019_payroll_submissions.sql)에 보유 기간 파기 예외만 더한다. 나머지 판정은 그대로다.
-- 파기 함수가 거래 안에서만 rattle.retention_purge=on을 켜고, 로그인한 요청(auth.uid())은 이 예외를 쓸 수 없다. 연결을 끊는 것만 허용한다.
CREATE OR REPLACE FUNCTION public.guard_employee_account_link() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE deleted_account_unlink boolean := false;
BEGIN
  IF (TG_OP = 'INSERT' AND NEW.user_id IS NOT NULL) THEN
    IF NOT public.is_store_admin(NEW.store_id) THEN RAISE EXCEPTION '직원 계정 연결은 관리자만 변경할 수 있습니다'; END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.user_id IS NULL AND pg_trigger_depth() > 1 THEN
      SELECT NOT EXISTS (SELECT 1 FROM auth.users WHERE id = OLD.user_id) INTO deleted_account_unlink;
    END IF;
    IF NEW.user_id IS NULL AND coalesce(current_setting('rattle.retention_purge', true), '') = 'on' AND auth.uid() IS NULL THEN
      deleted_account_unlink := true;
    END IF;
    IF NEW.user_id IS DISTINCT FROM OLD.user_id AND NOT public.is_store_admin(OLD.store_id)
      AND NOT deleted_account_unlink THEN
      RAISE EXCEPTION '직원 계정 연결은 관리자만 변경할 수 있습니다';
    END IF;
    IF NEW.store_id IS DISTINCT FROM OLD.store_id THEN RAISE EXCEPTION '직원의 매장은 변경할 수 없습니다'; END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- 3) 토스 연결 전 가맹점 정보 ----------------------------------------------------------------------
-- 연결(matched)·해제(ignored)되면 가맹점 식별번호만 남기고 비운다(삭제 스위치가 켜져 있을 때).
-- pending_since: 연결 안 된 대기 정보를 받은(다시 받은) 시각. 30일 기한은 이 시각부터 센다(재설치 때 created_at은 안 바뀌므로).
ALTER TABLE public.toss_pending_installations ADD COLUMN IF NOT EXISTS pending_since timestamptz;
UPDATE public.toss_pending_installations SET pending_since = created_at WHERE pending_since IS NULL;

CREATE OR REPLACE FUNCTION private.toss_pending_retention() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.status = 'pending' THEN
    IF TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'pending' OR NEW.raw_payload IS DISTINCT FROM OLD.raw_payload THEN
      NEW.pending_since := clock_timestamp();
    END IF;
  ELSIF private.retention_delete_enabled() THEN
    NEW.business_number := NULL; NEW.merchant_name := NULL; NEW.owner_name := NULL;
    NEW.phone_number := NULL; NEW.address := NULL; NEW.raw_payload := NULL;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.toss_pending_retention() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS toss_pending_retention ON public.toss_pending_installations;
CREATE TRIGGER toss_pending_retention BEFORE INSERT OR UPDATE ON public.toss_pending_installations
  FOR EACH ROW EXECUTE FUNCTION private.toss_pending_retention();

-- 4) 열람 기록 보관 기한 --------------------------------------------------------------------------
-- 넣을 때 기한을 미리 적는다(나중에 기간 값을 바꿔도 이미 적힌 기한은 그대로).
CREATE OR REPLACE FUNCTION private.fill_access_log_retain_until() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.retain_until IS NULL THEN
    NEW.retain_until := ((NEW.occurred_at AT TIME ZONE 'Asia/Seoul')::date
      + coalesce(private.retention_keep_for('access_logs'), interval '2 years'))::date;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.fill_access_log_retain_until() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS fill_retain_until ON public.personal_info_access_logs;
CREATE TRIGGER fill_retain_until BEFORE INSERT ON public.personal_info_access_logs
  FOR EACH ROW EXECUTE FUNCTION private.fill_access_log_retain_until();
UPDATE public.personal_info_access_logs
  SET retain_until = ((occurred_at AT TIME ZONE 'Asia/Seoul')::date + private.retention_keep_for('access_logs'))::date
  WHERE retain_until IS NULL;
COMMENT ON COLUMN public.personal_info_access_logs.retain_until IS
  '보관 기한(20261204220000). 넣을 때 열람일 + access_logs 기간으로 채운다. 지나면 private.run_retention_purge가 지운다';

-- 5) 대상 한 가지 처리 -----------------------------------------------------------------------------
-- p_candidates: 'SELECT t.ctid AS row_ref FROM <표> t WHERE ...'(별칭 t, 최상위에 집계·DISTINCT 없음). $1=기준 시각, $2=기준 날짜.
-- 이 함수는 SQL 문자열을 실행하므로 정의자 함수가 아니며 누구에게도 실행 권한을 주지 않는다(파기 함수만 부른다).
CREATE OR REPLACE FUNCTION private.retention_apply(p_run bigint, p_item text, p_target text, p_table text,
  p_candidates text, p_set text, p_dry boolean, p_limit integer, p_cut_ts timestamptz, p_cut_date date)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_matched bigint; v_affected bigint := 0;
BEGIN
  BEGIN
    EXECUTE format('SELECT count(*) FROM (%s) c', p_candidates) INTO v_matched USING p_cut_ts, p_cut_date;
    IF NOT p_dry AND v_matched > 0 THEN
      IF p_set IS NULL THEN
        EXECUTE format('WITH c AS (%s LIMIT %s FOR UPDATE OF t SKIP LOCKED) DELETE FROM %s x USING c WHERE x.ctid = c.row_ref',
          p_candidates, p_limit, p_table) USING p_cut_ts, p_cut_date;
      ELSE
        EXECUTE format('WITH c AS (%s LIMIT %s FOR UPDATE OF t SKIP LOCKED) UPDATE %s x SET %s FROM c WHERE x.ctid = c.row_ref',
          p_candidates, p_limit, p_table, p_set) USING p_cut_ts, p_cut_date;
      END IF;
      GET DIAGNOSTICS v_affected = ROW_COUNT;
    END IF;
    INSERT INTO private.retention_purge_results(run_id, item, target, action, matched, affected)
      VALUES (p_run, p_item, p_target, CASE WHEN p_set IS NULL THEN 'delete' ELSE 'anonymize' END, v_matched, v_affected);
  EXCEPTION WHEN OTHERS THEN
    -- 한 대상이 실패해도 다른 대상은 계속한다. 실패한 대상의 변경은 이 블록에서 모두 되돌려진다.
    INSERT INTO private.retention_purge_results(run_id, item, target, action, matched, affected, error_code, error_message)
      VALUES (p_run, p_item, p_target, CASE WHEN p_set IS NULL THEN 'delete' ELSE 'anonymize' END, NULL, 0, SQLSTATE, left(SQLERRM, 500));
    RAISE WARNING 'RETENTION_PURGE_FAILED target=% sqlstate=% message=%', p_target, SQLSTATE, SQLERRM;
  END;
END $$;
REVOKE ALL ON FUNCTION private.retention_apply(bigint, text, text, text, text, text, boolean, integer, timestamptz, date)
  FROM PUBLIC, anon, authenticated, service_role;

-- 6) 하루 한 번 도는 파기 ---------------------------------------------------------------------------
-- p_dry_run=true면 개수만 센다. 설정이 꺼져 있으면 p_dry_run과 상관없이 개수만 센다.
-- 삭제 대기 매장(deleted_at)의 자료는 매장 파기가 따로 지우므로 건드리지 않는다(열람 기록만 예외: 매장과 무관하게 남는 기록).
CREATE OR REPLACE FUNCTION private.run_retention_purge(p_dry_run boolean DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE
  s private.retention_settings;
  v_dry boolean; v_run bigint; v_lim integer;
  today date := (clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date;
  keep interval; cd date; ct timestamptz;
  live CONSTANT text := ' AND NOT EXISTS (SELECT 1 FROM public.stores ds WHERE ds.id = t.store_id AND ds.deleted_at IS NOT NULL)';
  -- 매장이 있는 동안 지우지 않는 근무·급여 기록(사용자 결정 12-05)이 그 직원(%1$s = 직원 ID 식)에게 하나도 없다.
  -- ②-2(이름 가림·계정 연결 끊기 등)는 이 조건을 만족하는 직원만 한다. 기록이 남은 사람의 이름을 가리면 기록을 쓸 수 없다.
  no_records CONSTANT text := '(NOT EXISTS (SELECT 1 FROM public.payroll r1 WHERE r1.employee_id = %1$s)'
    || ' AND NOT EXISTS (SELECT 1 FROM public.payroll_work_submissions r2 WHERE r2.employee_id = %1$s)'
    || ' AND NOT EXISTS (SELECT 1 FROM public.payroll_work_history r3 WHERE r3.employee_id = %1$s)'
    || ' AND NOT EXISTS (SELECT 1 FROM public.payroll_daily_work r4 WHERE r4.employee_id = %1$s)'
    || ' AND NOT EXISTS (SELECT 1 FROM public.payroll_daily_work_history r5 WHERE r5.employee_id = %1$s)'
    || ' AND NOT EXISTS (SELECT 1 FROM public.attendance_punches r6 WHERE r6.employee_id = %1$s)'
    || ' AND NOT EXISTS (SELECT 1 FROM public.attendance_correction_requests r7 WHERE r7.employee_id = %1$s)'
    || ' AND NOT EXISTS (SELECT 1 FROM private.attendance_work_sync r8 WHERE r8.employee_id = %1$s)'
    || ' AND NOT EXISTS (SELECT 1 FROM public.attendance r9 WHERE r9.employee_id = %1$s)'
    || ' AND NOT EXISTS (SELECT 1 FROM public.attendance_corrections r10 WHERE r10.employee_id = %1$s)'
    || ' AND NOT EXISTS (SELECT 1 FROM public.employee_schedules r11 WHERE r11.employee_id = %1$s)'
    || ' AND NOT EXISTS (SELECT 1 FROM public.schedule_requests r12 WHERE r12.employee_id = %1$s)'
    || ' AND NOT EXISTS (SELECT 1 FROM private.attendance_work_shifts r13 WHERE r13.employee_id = %1$s))';
  emp_gone text; result jsonb;
  ready text;
  -- 출퇴근 알림의 가린 문구(20261119131000 refresh_attendance_notifications와 같은 모양, 이름만 '(퇴사 직원)').
  masked_msg CONSTANT text := '(''(퇴사 직원)님 · '' || coalesce(to_char(%1$s.attendance_work_date, ''FMMM월 FMDD일'') || '' · '', '''')'
    || ' || CASE WHEN %1$s.type = ''attendance_missing_checkout'' THEN ''출퇴근 기록을 확인하고 정정을 요청해주세요'''
    || ' ELSE ''퇴근 기록의 인건비를 반영하지 못했어요. 급여 탭에서 확인해주세요'' END)';
BEGIN
  SELECT * INTO s FROM private.retention_settings WHERE singleton;
  v_dry := coalesce(NOT s.delete_enabled, true) OR coalesce(p_dry_run, false);
  v_lim := coalesce(s.batch_limit, 5000);
  PERFORM set_config('lock_timeout', '3s', true);
  -- 지연 검사 제약도 대상별 블록 안에서 실패하게 해 한 대상의 실패가 전체를 되돌리지 않게 한다.
  SET CONSTRAINTS ALL IMMEDIATE;
  INSERT INTO private.retention_purge_runs(dry_run) VALUES (v_dry) RETURNING id INTO v_run;
  IF NOT v_dry THEN PERFORM set_config('rattle.retention_purge', 'on', true); END IF;

  -- ① 근무표·출퇴근·급여 기록은 매장이 있는 동안 지우지 않는다(사용자 결정 12-05). 예외로 처리 안 된 인건비 반영 실패 기록만
  --   근무일이 속한 달이 끝난 날부터 6년 뒤 지우고, 그 '인건비를 확인해주세요' 알림을 해결한다(처리 여부와 관계없이, 12-05).
  --   그날 출퇴근 줄·일별 근무는 남는다. 해결한 알림은 ③ 앱 알림 1년 규칙으로 지워진다.
  keep := private.retention_keep_for('sync_failures');
  IF keep IS NOT NULL THEN
    cd := date_trunc('month', today - keep)::date;
    ct := cd::timestamp AT TIME ZONE 'Asia/Seoul';
    PERFORM private.retention_apply(v_run, 'sync_failures', 'attendance_work_sync', 'private.attendance_work_sync',
      'SELECT t.ctid AS row_ref FROM private.attendance_work_sync t WHERE t.state = ''failed'' AND t.work_date < $2' || live,
      NULL, v_dry, v_lim, ct, cd);
    PERFORM private.retention_apply(v_run, 'sync_failures', 'notifications_failed_expired', 'public.notifications',
      'SELECT t.ctid AS row_ref FROM public.notifications t WHERE t.type = ''attendance_labor_failed'' AND t.resolved_at IS NULL'
      || ' AND t.attendance_work_date < $2'
      -- 실패 기록이 아직 남은 날(잠금·한도·오류로 이번에 못 지움)의 알림은 열어 둔다. 다음 실행에서 기록이 지워진 뒤 해결한다.
      || ' AND NOT EXISTS (SELECT 1 FROM private.attendance_work_sync s WHERE s.employee_id = t.attendance_employee_id'
      || ' AND s.work_date = t.attendance_work_date AND s.state = ''failed'')' || live,
      'resolved_at = clock_timestamp(), is_read = true', v_dry, v_lim, ct, cd);
  END IF;

  -- ② 퇴사 직원·일용근로자의 연락처·계좌(비우기). 이름·급여 기록과의 연결은 남긴다.
  keep := private.retention_keep_for('staff_contacts');
  IF keep IS NOT NULL THEN
    cd := (today - keep)::date;
    ct := cd::timestamp AT TIME ZONE 'Asia/Seoul';
    emp_gone := format('NOT %1$s.is_active AND coalesce(%1$s.resigned_at, %2$L::timestamptz) < $1', 'e', s.legacy_resigned_basis);
    PERFORM private.retention_apply(v_run, 'staff_contacts', 'employees', 'public.employees',
      'SELECT t.ctid AS row_ref FROM public.employees t WHERE (t.phone IS NOT NULL OR t.bank_name IS NOT NULL OR t.account_number IS NOT NULL)'
      || ' AND EXISTS (SELECT 1 FROM public.employees e WHERE e.id = t.id AND ' || emp_gone || ')' || live,
      'phone = NULL, bank_name = NULL, account_number = NULL', v_dry, v_lim, ct, cd);
    -- 승인된 매장 멤버 행에 남은 신청 때 휴대폰·이메일: 같은 매장·계정의 직원이 모두 퇴사 기한을 넘겼을 때만 비운다.
    --   이름(applicant_name)은 직원 이름처럼 남긴다. 대기(pending) 신청은 아래 store_members_pending이 따로 본다.
    PERFORM private.retention_apply(v_run, 'staff_contacts', 'store_members', 'public.store_members',
      'SELECT t.ctid AS row_ref FROM public.store_members t WHERE t.status = ''approved'' AND (t.phone IS NOT NULL OR t.user_email IS NOT NULL)'
      || ' AND EXISTS (SELECT 1 FROM public.employees e WHERE e.store_id = t.store_id AND e.user_id = t.user_id AND ' || emp_gone || ')'
      || ' AND NOT EXISTS (SELECT 1 FROM public.employees e WHERE e.store_id = t.store_id AND e.user_id = t.user_id AND NOT (' || emp_gone || '))'
      || live, 'phone = NULL, user_email = NULL', v_dry, v_lim, ct, cd);
    -- 직원 행이 지워져 매장 멤버로만 남은 사람: 매장에서 빠진 시각(left_at)부터 3년. 빠진 시각이 적힌 행만, 소유자 본인은 제외.
    PERFORM private.retention_apply(v_run, 'staff_contacts', 'store_members_left', 'public.store_members',
      'SELECT t.ctid AS row_ref FROM public.store_members t WHERE t.status = ''approved'' AND (t.phone IS NOT NULL OR t.user_email IS NOT NULL)'
      || ' AND t.left_at < $1'
      || ' AND NOT EXISTS (SELECT 1 FROM public.employees e WHERE e.store_id = t.store_id AND e.user_id = t.user_id)'
      || ' AND NOT EXISTS (SELECT 1 FROM public.stores s WHERE s.id = t.store_id AND s.owner_id = t.user_id) AND t.role IS DISTINCT FROM ''admin'''
      || live, 'phone = NULL, user_email = NULL', v_dry, v_lim, ct, cd);
    -- 오래 처리 안 된 합류 대기 신청: 신청·재신청 시각(requested_at, 모르면 적용 시각)과 신청서 수정 시각 중 늦은 것부터 3년 뒤
    --   신청서 행 전체를 지운다. store_join_profiles(계좌 사본·급여 조건)는 외래키 CASCADE로 함께 지워진다.
    PERFORM private.retention_apply(v_run, 'staff_contacts', 'store_members_pending', 'public.store_members',
      'SELECT t.ctid AS row_ref FROM public.store_members t WHERE t.status = ''pending'''
      || format(' AND greatest(coalesce(t.requested_at, %L::timestamptz),', s.legacy_resigned_basis)
      ||   ' (SELECT p.updated_at FROM public.store_join_profiles p WHERE p.member_id = t.id)) < $1'
      || live, NULL, v_dry, v_lim, ct, cd);
    -- 승인된 합류 신청서에 남은 계좌 사본: 같은 매장·계정의 직원이 모두 퇴사 기한을 넘겼을 때만 지운다.
    PERFORM private.retention_apply(v_run, 'staff_contacts', 'store_join_profiles', 'public.store_join_profiles',
      'SELECT t.ctid AS row_ref FROM public.store_join_profiles t WHERE EXISTS (SELECT 1 FROM public.store_members m WHERE m.id = t.member_id AND m.status = ''approved'')'
      || ' AND EXISTS (SELECT 1 FROM public.employees e WHERE e.store_id = t.store_id AND e.user_id = t.applicant_user_id AND ' || emp_gone || ')'
      || ' AND NOT EXISTS (SELECT 1 FROM public.employees e WHERE e.store_id = t.store_id AND e.user_id = t.applicant_user_id AND NOT (' || emp_gone || '))'
      || live, NULL, v_dry, v_lim, ct, cd);
    PERFORM private.retention_apply(v_run, 'staff_contacts', 'daily_laborers', 'public.daily_laborers',
      'SELECT t.ctid AS row_ref FROM public.daily_laborers t WHERE (t.phone IS NOT NULL OR t.bank_name IS NOT NULL OR t.account_number IS NOT NULL)'
      -- 마지막 근무일(근무 기록의 최댓값)이 기준 날짜 전. 근무 기록이 없으면 등록한 날 기준.
      || ' AND NOT EXISTS (SELECT 1 FROM public.daily_labor_entries e WHERE e.laborer_id = t.id AND e.work_date >= $2)'
      || ' AND (t.created_at < $1 OR EXISTS (SELECT 1 FROM public.daily_labor_entries e WHERE e.laborer_id = t.id))'
      || live, 'phone = NULL, bank_name = NULL, account_number = NULL', v_dry, v_lim, ct, cd);
  END IF;

  -- ②-2 퇴사 5년: 이름 가림·급여 값 비움·남은 급여 조건 이력 삭제(퇴사한 달이 끝난 날 기준 달 경계).
  --   근무·급여 기록(no_records)이 하나라도 남은 직원은 모든 단계에서 빠진다(emp_gone에 포함).
  keep := private.retention_keep_for('resigned_staff');
  IF keep IS NOT NULL THEN
    cd := date_trunc('month', today - keep)::date;
    ct := cd::timestamp AT TIME ZONE 'Asia/Seoul';
    emp_gone := format('NOT %1$s.is_active AND coalesce(%1$s.resigned_at, %2$L::timestamptz) < $1', 'e', s.legacy_resigned_basis)
      || ' AND ' || format(no_records, 'e.id');
    PERFORM private.retention_apply(v_run, 'resigned_staff', 'employee_wage_history_resigned', 'public.employee_wage_history',
      'SELECT t.ctid AS row_ref FROM public.employee_wage_history t WHERE EXISTS (SELECT 1 FROM public.employees e WHERE e.id = t.employee_id AND '
      || emp_gone || ')' || live, NULL, v_dry, v_lim, ct, cd);
    -- 순서: 멤버 행(삭제·신청 이름) → 직원 행(계정 연결 끊기). 연결을 끊은 뒤에는 멤버 행과 직원 행을 이을 수 없다.
    -- 멤버 행은 지웠는데 직원 행이 밀린 날(잠금·배치 한도)에는 다음 실행까지 '계정 연결은 있고 멤버 행은 없는' 상태가 된다.
    -- 관리자 판정은 role='admin'이다. 역할 모델(20261117150000) 이후 소유권을 넘긴 이전 사장은 'member'로 남아 삭제 대상이 될 수 있다.
    -- 같은 매장·계정의 직원이 모두 퇴사 5년을 넘기고 근무·급여 기록이 없는 승인 멤버 행(사장·관리자 제외)은 행 전체를 지운다(store_join_profiles CASCADE,
    -- 점장 지정은 role_model_member_revoke가 먼저 푼다). 남겨 두면 계정·시각으로 가린 직원 행을 다시 이을 수 있다.
    PERFORM private.retention_apply(v_run, 'resigned_staff', 'store_members_resigned', 'public.store_members',
      'SELECT t.ctid AS row_ref FROM public.store_members t WHERE t.status = ''approved'''
      || ' AND t.role IS DISTINCT FROM ''admin'' AND NOT EXISTS (SELECT 1 FROM public.stores s WHERE s.id = t.store_id AND s.owner_id = t.user_id)'
      || ' AND EXISTS (SELECT 1 FROM public.employees e WHERE e.store_id = t.store_id AND e.user_id = t.user_id AND ' || emp_gone || ')'
      || ' AND NOT EXISTS (SELECT 1 FROM public.employees e WHERE e.store_id = t.store_id AND e.user_id = t.user_id AND NOT (' || emp_gone || '))'
      || live, NULL, v_dry, v_lim, ct, cd);
    -- 매장 멤버 행의 신청 때 이름: 같은 매장·계정의 직원이 모두 퇴사 5년을 넘긴 관리자 멤버 행(위에서 지우지 않는 행),
    -- 또는 직원 행 없이 매장에서 빠진 지 5년이 지난 관리자 아닌 멤버 행이면 비운다.
    PERFORM private.retention_apply(v_run, 'resigned_staff', 'store_members_identity', 'public.store_members',
      'SELECT t.ctid AS row_ref FROM public.store_members t WHERE t.status = ''approved'' AND t.applicant_name IS NOT NULL'
      || ' AND NOT EXISTS (SELECT 1 FROM public.stores s WHERE s.id = t.store_id AND s.owner_id = t.user_id)'
      -- 퇴사 경로는 직원 행 이름 가림과 같은 조건(근무·급여 기록이 없을 때). 빠진 멤버 경로는 관리자 행(이전 사장 등) 제외.
      || ' AND ((t.role = ''admin'' AND EXISTS (SELECT 1 FROM public.employees e WHERE e.store_id = t.store_id AND e.user_id = t.user_id AND ' || emp_gone || ')'
      ||   ' AND NOT EXISTS (SELECT 1 FROM public.employees e WHERE e.store_id = t.store_id AND e.user_id = t.user_id AND NOT (' || emp_gone || ')))'
      ||   ' OR (t.left_at < $1 AND t.role IS DISTINCT FROM ''admin'''
      ||     ' AND NOT EXISTS (SELECT 1 FROM public.employees e WHERE e.store_id = t.store_id AND e.user_id = t.user_id)))'
      || live, 'applicant_name = NULL', v_dry, v_lim, ct, cd);
    -- 남는 연결 단서: 이름을 가릴 수 있는 직원(퇴사 5년, 근무·급여 기록 없음)을 직원 ID로 찾는다.
    ready := 'EXISTS (SELECT 1 FROM public.employees e WHERE e.id = %s AND ' || emp_gone || ')';
    -- 점장 지정 이력: 그 직원 줄의 계정 ID·멤버 ID를 비운다(직원 ID·순서·시각은 남김). 지정한 사람(actor_id)은
    -- 그 직원 본인일 때만 비운다(예: 점장이 자기 멤버 행을 지운 줄). 같은 문장의 비교는 바꾸기 전 값으로 한다.
    PERFORM private.retention_apply(v_run, 'resigned_staff', 'store_manager_events', 'private.store_manager_events',
      'SELECT t.ctid AS row_ref FROM private.store_manager_events t WHERE (((t.user_id IS NOT NULL OR t.member_id IS NOT NULL) AND '
      || format(ready, 't.employee_id') || ') OR ((t.previous_user_id IS NOT NULL OR t.previous_member_id IS NOT NULL) AND '
      || format(ready, 't.previous_employee_id') || '))' || live,
      format('actor_id = CASE WHEN (%1$s AND x.actor_id = x.user_id) OR (%2$s AND x.actor_id = x.previous_user_id) THEN NULL ELSE x.actor_id END,'
        || ' user_id = CASE WHEN %1$s THEN NULL ELSE x.user_id END, member_id = CASE WHEN %1$s THEN NULL ELSE x.member_id END,'
        || ' previous_user_id = CASE WHEN %2$s THEN NULL ELSE x.previous_user_id END,'
        || ' previous_member_id = CASE WHEN %2$s THEN NULL ELSE x.previous_member_id END',
        format(ready, 'x.employee_id'), format(ready, 'x.previous_employee_id')), v_dry, v_lim, ct, cd);
    -- 출퇴근 알림: 문구의 이름을 가리고 해결 처리한다(출퇴근·반영 기록이 남은 직원은 ready에서 빠져 그대로 둔다).
    PERFORM private.retention_apply(v_run, 'resigned_staff', 'notifications_identity', 'public.notifications',
      'SELECT t.ctid AS row_ref FROM public.notifications t WHERE t.type IN (''attendance_missing_checkout'', ''attendance_labor_failed'')'
      || ' AND ' || format(ready, 't.attendance_employee_id')
      || ' AND (t.message IS DISTINCT FROM ' || format(masked_msg, 't') || ' OR t.resolved_at IS NULL)' || live,
      format('message = %s, resolved_at = coalesce(x.resolved_at, clock_timestamp()), is_read = true', format(masked_msg, 'x')),
      v_dry, v_lim, ct, cd);
    -- 직원 행: 이름 가림·급여 값 비움·계정 연결 끊기. 입사일·고용 형태·주 근무시간·부양가족 수·수습 정보는 남긴다.
    PERFORM private.retention_apply(v_run, 'resigned_staff', 'employees_identity', 'public.employees',
      'SELECT t.ctid AS row_ref FROM public.employees t WHERE (t.name <> ''(퇴사 직원)'' OR t.base_salary <> 0 OR t.non_taxable <> 0'
      || ' OR t.hourly_wage IS NOT NULL OR t.user_id IS NOT NULL)'
      -- 근무·급여 기록이 남은 직원은 emp_gone에서 빠진다(보관 중인 명세·출퇴근이 '(퇴사 직원)'으로 보이지 않게).
      || ' AND EXISTS (SELECT 1 FROM public.employees e WHERE e.id = t.id AND ' || emp_gone || ')'
      -- 같은 계정의 멤버 행 처리(관리자 아닌 행 삭제, 관리자 행의 연락처·신청서 사본·신청 이름 비우기)가 끝난 뒤에만 한다.
      -- 잠금·배치 한도·오류로 밀리면 다음 실행에 다시 시도한다(연결을 먼저 끊으면 그 행들을 계정으로 다시 찾을 수 없어 영구히 남는다).
      || ' AND NOT EXISTS (SELECT 1 FROM public.store_members m WHERE m.store_id = t.store_id AND m.user_id = t.user_id AND m.status = ''approved'''
      ||   ' AND (m.role IS DISTINCT FROM ''admin'' OR m.applicant_name IS NOT NULL OR m.phone IS NOT NULL OR m.user_email IS NOT NULL'
      ||     ' OR EXISTS (SELECT 1 FROM public.store_join_profiles p WHERE p.member_id = m.id))'
      ||   ' AND NOT EXISTS (SELECT 1 FROM public.stores s WHERE s.id = m.store_id AND s.owner_id = m.user_id))' || live,
      'name = ''(퇴사 직원)'', base_salary = 0, non_taxable = 0, hourly_wage = NULL, user_id = NULL', v_dry, v_lim, ct, cd);
    PERFORM private.retention_apply(v_run, 'resigned_staff', 'daily_laborers_identity', 'public.daily_laborers',
      'SELECT t.ctid AS row_ref FROM public.daily_laborers t WHERE (t.name <> ''(일용근로자)'' OR t.memo IS NOT NULL'
      || ' OR t.weekday_wage IS NOT NULL OR t.weekend_wage IS NOT NULL)'
      -- 근무·지급 기록은 매장이 있는 동안 남으므로(사용자 결정 12-05) 기록이 하나도 없고 등록한 지 5년 지난 사람만 가린다.
      || ' AND NOT EXISTS (SELECT 1 FROM public.daily_labor_entries e WHERE e.laborer_id = t.id)'
      || ' AND NOT EXISTS (SELECT 1 FROM public.daily_labor_payments p WHERE p.laborer_id = t.id)'
      || ' AND t.created_at < $1'
      -- 가린 사람은 활성 명단에서 뺀다.
      || live, 'name = ''(일용근로자)'', memo = NULL, weekday_wage = NULL, weekend_wage = NULL, is_active = false', v_dry, v_lim, ct, cd);
  END IF;

  -- ③ 앱 알림(삭제). 아직 처리 안 된 출퇴근 알림(할 일)은 남긴다.
  keep := private.retention_keep_for('notifications');
  IF keep IS NOT NULL THEN
    ct := clock_timestamp() - keep;
    PERFORM private.retention_apply(v_run, 'notifications', 'notifications', 'public.notifications',
      'SELECT t.ctid AS row_ref FROM public.notifications t WHERE t.created_at < $1'
      || ' AND NOT (t.attendance_employee_id IS NOT NULL AND t.resolved_at IS NULL)' || live, NULL, v_dry, v_lim, ct, NULL);
  END IF;

  -- ④ 개인정보 열람 기록(삭제). 매장이 지워져도 기한까지 남는 기록이라 매장 상태는 보지 않는다.
  keep := private.retention_keep_for('access_logs');
  IF keep IS NOT NULL THEN
    PERFORM private.retention_apply(v_run, 'access_logs', 'personal_info_access_logs', 'public.personal_info_access_logs',
      format('SELECT t.ctid AS row_ref FROM public.personal_info_access_logs t'
      || ' WHERE coalesce(t.retain_until, ((t.occurred_at AT TIME ZONE ''Asia/Seoul'')::date + %L::interval)::date) < $2', keep),
      NULL, v_dry, v_lim, NULL, today);
  END IF;

  -- ⑤ 토스 연결 전 가맹점 정보: 연결 안 된 채 기한이 지나면 삭제, 연결·해제된 행에 남은 정보는 비우기.
  keep := private.retention_keep_for('toss_pending');
  IF keep IS NOT NULL THEN
    ct := clock_timestamp() - keep;
    PERFORM private.retention_apply(v_run, 'toss_pending', 'toss_pending_unlinked', 'public.toss_pending_installations',
      'SELECT t.ctid AS row_ref FROM public.toss_pending_installations t WHERE t.status = ''pending'' AND coalesce(t.pending_since, t.created_at) < $1',
      NULL, v_dry, v_lim, ct, NULL);
    PERFORM private.retention_apply(v_run, 'toss_pending', 'toss_pending_linked', 'public.toss_pending_installations',
      'SELECT t.ctid AS row_ref FROM public.toss_pending_installations t WHERE t.status <> ''pending'' AND (t.business_number IS NOT NULL'
      || ' OR t.merchant_name IS NOT NULL OR t.owner_name IS NOT NULL OR t.phone_number IS NOT NULL OR t.address IS NOT NULL OR t.raw_payload IS NOT NULL)',
      'business_number = NULL, merchant_name = NULL, owner_name = NULL, phone_number = NULL, address = NULL, raw_payload = NULL',
      v_dry, v_lim, ct, NULL);
  END IF;

  IF NOT v_dry THEN
    -- 파기 실행 기록 자체도 2년 지나면 정리한다(개인정보 없음, 개수만).
    DELETE FROM private.retention_purge_runs WHERE started_at < clock_timestamp() - interval '2 years';
    PERFORM set_config('rattle.retention_purge', 'off', true);
  END IF;
  UPDATE private.retention_purge_runs SET finished_at = clock_timestamp() WHERE id = v_run;
  SELECT jsonb_build_object('run_id', v_run, 'dry_run', v_dry, 'results', coalesce(jsonb_agg(jsonb_build_object(
      'item', r.item, 'target', r.target, 'action', r.action, 'matched', r.matched, 'affected', r.affected, 'error', r.error_code)
      ORDER BY r.item, r.target), '[]'::jsonb))
    INTO result FROM private.retention_purge_results r WHERE r.run_id = v_run;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION private.run_retention_purge(boolean) FROM PUBLIC, anon, authenticated, service_role;

-- 7) 경보: 실패한 대상, 실제 삭제인데 다 못 지운 대상(batch_limit에 걸려 남음), 이틀 넘게 실행 기록이 없음.
--   처리방침에 '삭제합니다'라고 적은 것이 실제로 안 지워지는 상태를 운영 점검(supabase/operations/health.sql)에서 드러낸다.
CREATE OR REPLACE VIEW private.retention_purge_alerts WITH (security_invoker = true) AS
  SELECT CASE WHEN r.error_code IS NOT NULL THEN 'failed' ELSE 'backlog' END AS issue,
         u.started_at AS since, r.item, r.target, r.error_code, r.matched, r.affected
  FROM private.retention_purge_results r JOIN private.retention_purge_runs u ON u.id = r.run_id
  WHERE u.started_at >= now() - interval '7 days'
    AND (r.error_code IS NOT NULL OR (NOT u.dry_run AND r.matched > r.affected))
  UNION ALL
  SELECT 'no_recent_run', (SELECT max(started_at) FROM private.retention_purge_runs), NULL, NULL, NULL, NULL, NULL
  WHERE NOT EXISTS (SELECT 1 FROM private.retention_purge_runs WHERE started_at >= now() - interval '48 hours');
REVOKE ALL ON private.retention_purge_alerts FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
