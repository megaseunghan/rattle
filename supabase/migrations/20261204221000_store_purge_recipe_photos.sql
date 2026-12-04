-- 목적: 매장 파기 때 레시피 완성 사진(recipe-photos 버킷의 <store_id>/... 파일)도 지운다(2026-12-04, 처리방침 초안 PR #207 '공개 전 구현 필요').
--   지금은 증빙(transaction-evidence)만 지우고 매장 기록을 파기해, 레시피 사진 파일이 주인 없이 남는다.
-- 방식: 증빙과 같다. Storage 파일은 SQL로 지울 수 없으므로(Storage API만 가능) evidence-purge Edge Function이 가져가 지우고 결과를 돌려준다.
--   1) public.claim_expired_store_file_paths(): 파기 기한이 지난 매장의 레시피 사진 경로를 한 번에 최대 100개 빌려준다(5분 임대).
--   2) public.record_store_file_purge_result(): 경로별 삭제 확인을 적는다. 확인된 삭제는 늦게 온 실패로 덮어쓰지 않는다.
--   3) public.purge_expired_deleted_stores(): 레시피 사진 파일이 남아 있거나 확인 안 된 시도가 있으면 그 매장 파기를 다음 날로 미룬다.
-- 정책 문서: docs/privacy-policy.html 4절 '매장 삭제'(PR #207). 이 파기는 이미 동작 중인 매장 파기의 일부라
--   보유 기간 스위치(private.retention_settings.delete_enabled)와 묶지 않는다(삭제 신청 + 7일 복구 기간이 지난 매장만 대상).
-- 선행 파일: 20261119141000_evidence_cleanup_purchase_rpc.sql(purge_expired_deleted_stores 직전 정의 — 본문을 그대로 옮기고 두 줄의 대기 조건만 더했다),
--   20261202171000_stock_check_recipe_details.sql(recipe-photos 버킷, 경로 모양 <store_id>/<recipe_id>/<uuid>.jpg).
-- 적용·배포 순서: 이 SQL을 먼저 적용하고, 그다음 supabase/functions/evidence-purge를 다시 배포한다.
--   사이 기간에는 레시피 사진이 있는 매장만 파기가 미뤄진다(자료가 더 오래 남는 쪽으로 안전). 증빙 삭제는 그대로 돈다.
-- 잠금: 새 표·함수만 만들고 파기 함수 정의를 바꾼다.
-- 재실행: 표 IF NOT EXISTS, 함수 CREATE OR REPLACE.
-- 되돌리기: 20261119141000의 purge_expired_deleted_stores 본문을 다시 적용하면 대기 조건이 빠진다(이미 지운 파일은 되돌릴 수 없음).
BEGIN;

CREATE TABLE IF NOT EXISTS private.store_file_purge_attempts (
  bucket_id text NOT NULL CHECK (bucket_id IN ('recipe-photos')),
  path text NOT NULL,
  store_id uuid NOT NULL,
  object_id uuid NOT NULL,
  first_attempted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  attempted_at timestamptz NOT NULL,
  outcome text NOT NULL DEFAULT 'unknown' CHECK (outcome IN ('unknown', 'failed', 'confirmed')),
  PRIMARY KEY (bucket_id, path)
);
CREATE INDEX IF NOT EXISTS store_file_purge_unresolved ON private.store_file_purge_attempts(store_id, attempted_at)
  WHERE outcome <> 'confirmed';
REVOKE ALL ON private.store_file_purge_attempts FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.claim_expired_store_file_paths() RETURNS TABLE(bucket_id text, path text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
 WITH locked AS MATERIALIZED (
   SELECT s.id, s.purge_after FROM public.stores s
   WHERE s.deleted_at IS NOT NULL AND s.purge_after <= clock_timestamp()
   ORDER BY s.id FOR UPDATE SKIP LOCKED
 ), candidates AS (
   SELECT o.bucket_id, o.name AS path, d.id AS store_id, o.id AS object_id, d.purge_after AS eligible_at
   FROM storage.objects o JOIN locked d ON d.id::text = split_part(o.name, '/', 1)
   WHERE o.bucket_id = 'recipe-photos'
     AND NOT EXISTS (SELECT 1 FROM private.store_file_purge_attempts a WHERE a.bucket_id = o.bucket_id AND a.path = o.name)
   UNION ALL
   -- 5분 임대로 같은 경로를 두 번 빌려주지 않는다. 확인 안 된 경로는 다음 실행에서 다시 시도한다.
   SELECT a.bucket_id, a.path, a.store_id, a.object_id, a.attempted_at + interval '5 minutes' FROM private.store_file_purge_attempts a
   JOIN locked d ON d.id = a.store_id
   WHERE a.outcome <> 'confirmed' AND a.attempted_at <= clock_timestamp() - interval '5 minutes'
 ), batch AS (
   SELECT bucket_id, path, store_id, object_id FROM candidates ORDER BY eligible_at, path LIMIT 100
 )
 INSERT INTO private.store_file_purge_attempts(bucket_id, path, store_id, object_id, attempted_at)
 SELECT bucket_id, path, store_id, object_id, clock_timestamp() FROM batch
 ON CONFLICT (bucket_id, path) DO UPDATE SET attempted_at = excluded.attempted_at
 RETURNING store_file_purge_attempts.bucket_id, store_file_purge_attempts.path;
$$;

CREATE OR REPLACE FUNCTION public.record_store_file_purge_result(p_bucket text, p_path text, p_outcome text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_outcome NOT IN ('unknown', 'failed', 'confirmed') THEN RAISE EXCEPTION 'STORE_FILE_PURGE_OUTCOME_INVALID'; END IF;
  UPDATE private.store_file_purge_attempts SET outcome = p_outcome
  WHERE bucket_id = p_bucket AND path = p_path AND outcome <> 'confirmed';
END $$;
REVOKE ALL ON FUNCTION public.claim_expired_store_file_paths(), public.record_store_file_purge_result(text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_expired_store_file_paths(), public.record_store_file_purge_result(text, text, text)
  TO service_role;

CREATE OR REPLACE FUNCTION public.purge_expired_deleted_stores()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE target uuid; purged integer := 0;
BEGIN
  PERFORM set_config('rattle.store_purge', 'on', true);
  FOR target IN
    SELECT id FROM public.stores WHERE deleted_at IS NOT NULL AND purge_after <= clock_timestamp()
    ORDER BY id FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      -- Wait for physical deletion through the Storage API, even after a failed batch.
      IF EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id='transaction-evidence'
                 AND name LIKE target::text || '/%') THEN CONTINUE; END IF;
      IF EXISTS (SELECT 1 FROM private.evidence_purge_attempts
                 WHERE store_id=target AND outcome <> 'confirmed') THEN CONTINUE; END IF;
      -- 레시피 사진 파일도 Storage API로 지워진 것이 확인될 때까지 기다린다(20261204221000).
      IF EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id='recipe-photos'
                 AND name LIKE target::text || '/%') THEN CONTINUE; END IF;
      IF EXISTS (SELECT 1 FROM private.store_file_purge_attempts
                 WHERE store_id=target AND outcome <> 'confirmed') THEN CONTINUE; END IF;
      DELETE FROM public.transaction_evidence WHERE store_id=target;
      DELETE FROM public.recurring_fixed_expense_versions v
        USING public.recurring_fixed_expenses r WHERE v.rule_id = r.id AND r.store_id = target;
      DELETE FROM public.recurring_fixed_expenses WHERE store_id = target;
      DELETE FROM public.payroll WHERE store_id = target;
      DELETE FROM public.payroll_work_submissions WHERE store_id = target;
      DELETE FROM public.payroll_daily_work_history WHERE store_id = target;
      DELETE FROM public.payroll_daily_work WHERE store_id = target;
      DELETE FROM public.stores WHERE id = target AND deleted_at IS NOT NULL AND purge_after <= clock_timestamp();
      purged := purged + 1;
    EXCEPTION WHEN OTHERS THEN
      -- 한 매장 실패가 다른 매장 파기를 막지 않게 하고, 다음 실행에서 다시 시도한다.
      INSERT INTO public.store_purge_failures(store_id, sqlstate, message) VALUES (target, SQLSTATE, SQLERRM);
      RAISE WARNING 'STORE_PURGE_FAILED store=% sqlstate=% message=%', target, SQLSTATE, SQLERRM;
    END;
  END LOOP;
  PERFORM set_config('rattle.store_purge', 'off', true);
  RETURN purged;
END;
$$;
REVOKE ALL ON FUNCTION public.purge_expired_deleted_stores() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_expired_deleted_stores() TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
