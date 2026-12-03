-- 목적: 20261202235000_rls_store_ids_initplan.sql이 바꾼 public 정책 식을 바꾸기 전 식으로 되돌린다.
-- 정책 문서: docs/intent/DB-속도-개선-RLS.md
-- 실행 ID: QA-20261202-RLS-STOREIDS-ROLLBACK (문제가 생겼을 때만, 사용자 승인 후 SQL 편집기에서 실행)
-- 범위: private.rls_store_ids_policy_backup에 기록된 정책만. 자료(행)는 바꾸지 않는다.
--       되돌린 정책의 백업 행은 지우고(다시 적용하면 새로 기록됨), 원래 함수에 단 설명을 비운다.
--       rls 스키마의 목록 함수·보호용 뷰(rls.permission_function_guard)와 백업 표는 남겨 둔다(정책이 더는 부르지 않으면 영향 없음,
--       뷰는 원래 함수 삭제를 계속 막는데 되돌린 정책도 원래 함수를 직접 참조하므로 보호 수준은 적용 전과 같다).
--       백업된 정책이 그 사이 삭제되었으면 멈춘다(손으로 확인).
-- 막혔을 때(수동 절차, 사용자 승인 후):
--   - 일부 정책이 그 사이 바뀌어 멈추면, 그 정책을 손으로 확인하고 해당 백업 행만 지운 뒤 다시 실행한다.
--   - 잠금 대기(lock_timeout)로 계속 실패하면 사용이 적은 때 다시 하거나, 이 파일의 lock_timeout을 잠시 늘려 실행한다.
-- 안전장치: 마이그레이션 뒤 다른 마이그레이션이 같은 정책을 다시 고쳤다면(현재 식이 기록된 '바꾼 뒤 식'과 다르면)
--           아무것도 바꾸지 않고 RLS_STORE_IDS_ROLLBACK_POLICY_CHANGED로 멈춘다. 그 정책은 손으로 확인한다.
-- 재실행: 되돌린 뒤에는 백업이 비어 RLS_STORE_IDS_BACKUP_EMPTY로 멈춘다(두 번 실행해도 바뀌는 것 없음).
BEGIN;

SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';
-- 마이그레이션과 같은 search_path로 정책 식을 읽고 다시 쓴다(이름이 모두 스키마까지 적힌 모양).
SET LOCAL search_path = pg_catalog;

DO $$
DECLARE
  b record;
  cur record;
  stmt text;
  changed text := '';
BEGIN
  IF to_regclass('private.rls_store_ids_policy_backup') IS NULL THEN
    RAISE EXCEPTION 'RLS_STORE_IDS_BACKUP_MISSING';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM private.rls_store_ids_policy_backup) THEN
    RAISE EXCEPTION 'RLS_STORE_IDS_BACKUP_EMPTY';
  END IF;

  FOR b IN SELECT * FROM private.rls_store_ids_policy_backup ORDER BY schemaname, tablename, policyname LOOP
    SELECT qual, with_check INTO cur FROM pg_policies
    WHERE schemaname = b.schemaname AND tablename = b.tablename AND policyname = b.policyname;
    IF NOT FOUND OR cur.qual IS DISTINCT FROM b.new_qual OR cur.with_check IS DISTINCT FROM b.new_with_check THEN
      changed := changed || format('%s.%s ', b.tablename, b.policyname);
    END IF;
  END LOOP;
  IF changed <> '' THEN
    RAISE EXCEPTION 'RLS_STORE_IDS_ROLLBACK_POLICY_CHANGED: %', changed;
  END IF;

  FOR b IN SELECT * FROM private.rls_store_ids_policy_backup ORDER BY schemaname, tablename, policyname LOOP
    stmt := format('ALTER POLICY %I ON %I.%I', b.policyname, b.schemaname, b.tablename);
    IF b.old_qual IS NOT NULL THEN stmt := stmt || format(' USING (%s)', b.old_qual); END IF;
    IF b.old_with_check IS NOT NULL THEN stmt := stmt || format(' WITH CHECK (%s)', b.old_with_check); END IF;
    EXECUTE stmt;
  END LOOP;

  DELETE FROM private.rls_store_ids_policy_backup;
  -- 마이그레이션이 단 설명만 비운다(그 뒤 다른 마이그레이션이 바꾼 설명은 남긴다).
  FOR b IN SELECT f::regprocedure AS fn FROM unnest(ARRAY['public.is_store_member(uuid)', 'public.user_has_store_access(uuid)',
      'public.is_store_admin(uuid)', 'public.can_read_store_financials(uuid)', 'public.can_read_employee(uuid,uuid)']) AS f LOOP
    IF obj_description(b.fn, 'pg_proc') LIKE '정책에서는 rls.%' THEN
      EXECUTE format('COMMENT ON FUNCTION %s IS NULL', b.fn);
    END IF;
  END LOOP;
END $$;

COMMIT;
