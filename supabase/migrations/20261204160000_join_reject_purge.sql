-- 목적: 합류 신청을 거절하면 신청자가 낸 개인정보를 바로 지운다(묶음 1-8, 개인정보 검토 #2, 2026-12-04).
--   지우는 것: store_members의 이름(applicant_name)·휴대폰(phone)·이메일(user_email),
--             store_join_profiles 행 전체(계좌번호 암호화 토큰·은행명·급여 조건·입사일·검토 사본 reviewed_profile),
--             합류 요청 알림 문구에 들어간 신청자 이름.
--   남기는 것: 거절 사실 — store_members 행(매장·계정 id·status='rejected')과 새 칸 rejected_by(누가)·rejected_at(언제).
--             행을 남겨야 같은 계정의 재신청이 '거절된 상태'로 계속 막힌다(submit_join_onboarding·초대 코드 합류).
--   건드리지 않는 것: employees(기존 직원 ID·급여 원본)·employee_wage_history. 거절은 승인 전 신청만 대상이다.
--   Vault: 계좌번호 키(rattle_account_number_key)는 모든 계좌가 함께 쓰는 키 하나다. 신청자별 Vault 비밀은 없으므로
--          신청 행의 토큰을 지우면 그 계좌번호는 복구할 수 없다. 키는 지우지 않는다.
-- 방식: 앱의 거절은 store_members.status를 'rejected'로 바꾸는 UPDATE다(lib/services/storeMembers.ts rejectStoreMember).
--   경로와 상관없이 지워지도록 store_members 트리거로 한다.
--   - 거절은 승인 전(pending) 신청만 대상이다. 이미 승인된 멤버를 'rejected'로 바꾸는 것은 막는다(MEMBER_REJECT_NOT_PENDING).
--     승인된 멤버를 내보내는 것은 '제거'(행 삭제)이고, 승인 뒤 거절로 바꾸면 합류 기록(store_join_profiles)까지 지워지기 때문이다.
--   - BEFORE INSERT OR UPDATE: 거절 상태가 아닌 행은 거절 기록 칸이 늘 비어 있다. 거절 상태인 행은 이름·휴대폰·이메일을 항상 비운다(거절 뒤 다시 채우는 것도 막음).
--                    pending → rejected 순간 rejected_by = auth.uid(), rejected_at = now()를 적는다.
--                    거절을 풀면(rejected → 다른 상태) 거절 기록 칸도 비운다.
--   - AFTER UPDATE OF status: pending → rejected 순간 store_join_profiles 행을 지우고 알림 문구에서 이름을 뺀다.
--     관리자에게 store_join_profiles DELETE 권한이 없으므로 SECURITY DEFINER로 한다(대상은 NEW.id 한 행뿐).
-- 기존 거절 행 정리: 이 파일은 하지 않는다. supabase/operations/join-rejected-purge-20261204.sql(별도 승인 후 실행).
-- 근거 문서: docs/private/fable-review/privacy-report.md #2(로컬), 노션 '검토 5종 결과와 고칠 것' 묶음 1-8.
-- 선행 파일: 20260414_store_members.sql, 20260608_member_to_employee.sql(applicant_name·phone),
--   20261022_employee_join_onboarding.sql(store_join_profiles), 20261127125000_account_number_encryption.sql.
-- 적용 순서: B 세션 파일 중 첫 번째(160000 → 161000 → 162000). 다른 세션 파일과 의존 없음.
-- 잠금: store_members에 칸 2개 추가(기본값 없음, 메타데이터만 바뀜)와 트리거 생성뿐이라 짧다. 자료 다시 쓰기 없음.
--   다만 칸 추가는 store_members에 ACCESS EXCLUSIVE 잠금을 잡는다.
--   긴 트랜잭션 뒤에서 기다리며 다른 요청을 줄 세우지 않도록 lock_timeout 3초를 둔다(넘으면 실패 → 한가할 때 다시 실행).
-- 재실행: 칸 IF NOT EXISTS, 함수 CREATE OR REPLACE, 트리거 DROP IF EXISTS 후 생성.
BEGIN;

SET LOCAL lock_timeout = '3s';

-- rejected_by에는 외래키를 두지 않는다(접근 기록 표와 같은 방식). ON DELETE SET NULL 외래키를 두면 삭제 대기 매장에서
-- 거절했던 점장이 탈퇴할 때 그 UPDATE가 삭제 대기 쓰기 가드(STORE_DELETED)에 걸린다. 이 칸이 그 실패 경로를 새로 만들지 않게 한다.
-- (주의: employees.user_id 같은 기존 SET NULL 외래키 때문에 삭제 대기 매장 점장의 탈퇴는 원래부터 막힐 수 있다. 이 파일 범위 밖.)
-- 거절자가 탈퇴하면 이 칸에는 더 이상 없는 계정 id가 남는다(이름·연락처가 아니라 거절 사실의 행위자 id뿐이다).
ALTER TABLE public.store_members ADD COLUMN IF NOT EXISTS rejected_by uuid;
-- 이 파일의 앞선 초안(외래키 있음)을 적용한 로컬·브랜치 DB에서도 같은 결과가 되도록 외래키를 지운다.
ALTER TABLE public.store_members DROP CONSTRAINT IF EXISTS store_members_rejected_by_fkey;
ALTER TABLE public.store_members ADD COLUMN IF NOT EXISTS rejected_at timestamptz;
COMMENT ON COLUMN public.store_members.rejected_by IS '합류 거절한 사람. 거절된 신청은 이름·연락처·이메일을 비우고 이 기록만 남긴다(20261204160000)';
COMMENT ON COLUMN public.store_members.rejected_at IS '합류 거절 시각(20261204160000)';

CREATE OR REPLACE FUNCTION private.clear_rejected_member_identity() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- 새 신청에 거절 기록을 미리 넣지 못한다. 처음부터 거절 상태로 넣으면(운영 스크립트 등) 이름·연락처를 비운다.
    IF NEW.status = 'rejected' THEN
      NEW.applicant_name := NULL;
      NEW.phone := NULL;
      NEW.user_email := NULL;
      NEW.rejected_by := auth.uid();
      NEW.rejected_at := now();
    ELSE
      NEW.rejected_by := NULL;
      NEW.rejected_at := NULL;
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status = 'rejected' THEN
    IF OLD.status = 'approved' THEN
      RAISE EXCEPTION 'MEMBER_REJECT_NOT_PENDING' USING ERRCODE = '22023';
    END IF;
    NEW.applicant_name := NULL;
    NEW.phone := NULL;
    NEW.user_email := NULL;
    IF OLD.status = 'pending' THEN
      NEW.rejected_by := auth.uid();
      NEW.rejected_at := now();
    ELSE
      -- 거절 기록은 한 번 적으면 바꾸지 않는다.
      NEW.rejected_by := OLD.rejected_by;
      NEW.rejected_at := OLD.rejected_at;
    END IF;
  ELSE
    -- 거절 상태가 아니면 거절 기록 칸은 늘 비어 있다(거절을 풀었을 때, 클라이언트가 값을 넣으려 할 때).
    NEW.rejected_by := NULL;
    NEW.rejected_at := NULL;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.clear_rejected_member_identity() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.purge_rejected_join_profile() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.status = 'rejected' AND OLD.status = 'pending' THEN
    DELETE FROM public.store_join_profiles WHERE member_id = NEW.id;
    UPDATE public.notifications SET message = '매장 참여 요청을 거절했어요.', is_read = true
      WHERE store_id = NEW.store_id AND dedupe_key = 'membership_request:' || NEW.id::text;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION private.purge_rejected_join_profile() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS clear_rejected_member_identity ON public.store_members;
CREATE TRIGGER clear_rejected_member_identity BEFORE INSERT OR UPDATE ON public.store_members
  FOR EACH ROW EXECUTE FUNCTION private.clear_rejected_member_identity();
DROP TRIGGER IF EXISTS purge_rejected_join_profile ON public.store_members;
CREATE TRIGGER purge_rejected_join_profile AFTER UPDATE OF status ON public.store_members
  FOR EACH ROW EXECUTE FUNCTION private.purge_rejected_join_profile();

NOTIFY pgrst, 'reload schema';
COMMIT;
