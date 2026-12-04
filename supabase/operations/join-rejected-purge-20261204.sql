-- 목적: 20261204160000_join_reject_purge.sql 적용 전에 이미 거절된 합류 신청의 개인정보를 지운다(묶음 1-8 기존 행 정리).
--   지우는 것: 거절 행(store_members.status='rejected')의 이름·휴대폰·이메일, 그 행의 store_join_profiles(계좌 토큰·급여 조건),
--             그 신청의 합류 요청 알림 문구 속 이름. 남기는 것: 거절 행 자체(재신청 차단용). rejected_by·rejected_at은 알 수 없어 비워 둔다.
--   건드리지 않는 것: pending·approved 행, employees·급여 이력.
-- 정책 문서: 노션 '검토 5종 결과와 고칠 것' 묶음 1-8, docs/private/fable-review/privacy-report.md #2(로컬).
-- 실행 ID: QA-20261204-JOIN-REJECTED-PURGE (사용자 승인 후 SQL 편집기에서 한 번 실행. 출시 전이라 대상은 QA·데모 자료뿐이다)
-- 선행: 20261204160000_join_reject_purge.sql 적용(그 트리거가 이름·연락처 비우기를 한다. 없으면 멈춘다).
-- 범위: 모든 매장의 거절 행. 단 삭제 대기 매장(stores.deleted_at)은 이름·연락처 비우기와 알림 고치기가 쓰기 가드(STORE_DELETED)에
--   막혀 있어 건너뛰고 건수만 알린다(계좌 토큰·급여가 든 store_join_profiles 삭제는 가드에 걸리지 않아 그 매장도 지운다).
--   건너뛴 매장을 복구(restore_deleted_store)하면 이 스크립트를 다시 실행한다. 복구하지 않으면 기한 뒤 매장째 파기된다. 지울 수 없는 자료이므로 실행 전에 맨 아래 확인 쿼리로 건수를 먼저 본다.
-- 안전장치: 트리거가 없으면 JOIN_REJECT_PURGE_MIGRATION_MISSING으로 멈춘다. 거절 행이 아닌 store_join_profiles는 지우지 않는다.
-- 재실행: 두 번째부터는 지울 것이 없어 0건으로 끝난다.
--
-- 실행 전 건수 확인(읽기만):
--   SELECT count(*) FILTER (WHERE applicant_name IS NOT NULL OR phone IS NOT NULL OR user_email IS NOT NULL) AS members_with_identity,
--          (SELECT count(*) FROM public.store_join_profiles p JOIN public.store_members m ON m.id = p.member_id WHERE m.status = 'rejected') AS profiles
--   FROM public.store_members WHERE status = 'rejected';
BEGIN;

SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

DO $$
DECLARE v_profiles integer; v_members integer; v_skipped integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'clear_rejected_member_identity' AND tgrelid = 'public.store_members'::regclass) THEN
    RAISE EXCEPTION 'JOIN_REJECT_PURGE_MIGRATION_MISSING';
  END IF;
  SELECT count(*) INTO v_skipped FROM public.store_members m JOIN public.stores s ON s.id = m.store_id
    WHERE m.status = 'rejected' AND s.deleted_at IS NOT NULL
      AND (m.applicant_name IS NOT NULL OR m.phone IS NOT NULL OR m.user_email IS NOT NULL);
  DELETE FROM public.store_join_profiles p USING public.store_members m
    WHERE m.id = p.member_id AND m.status = 'rejected';
  GET DIAGNOSTICS v_profiles = ROW_COUNT;
  UPDATE public.notifications n SET message = '매장 참여 요청을 거절했어요.', is_read = true
    FROM public.store_members m JOIN public.stores s ON s.id = m.store_id AND s.deleted_at IS NULL
    WHERE m.status = 'rejected' AND n.store_id = m.store_id AND n.dedupe_key = 'membership_request:' || m.id::text
      AND n.message IS DISTINCT FROM '매장 참여 요청을 거절했어요.';
  -- 거절 상태 행은 BEFORE UPDATE 트리거가 이름·휴대폰·이메일을 비운다(같은 값을 다시 쓰는 UPDATE로 트리거만 부른다).
  UPDATE public.store_members m SET status = m.status
    WHERE m.status = 'rejected' AND (m.applicant_name IS NOT NULL OR m.phone IS NOT NULL OR m.user_email IS NOT NULL)
      AND EXISTS (SELECT 1 FROM public.stores s WHERE s.id = m.store_id AND s.deleted_at IS NULL);
  GET DIAGNOSTICS v_members = ROW_COUNT;
  RAISE NOTICE 'QA-20261204-JOIN-REJECTED-PURGE: profiles deleted=%, members cleared=%, skipped in deleted stores=%', v_profiles, v_members, v_skipped;
END $$;

COMMIT;
