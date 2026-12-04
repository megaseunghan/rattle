-- 목적: 보유 기간 파기를 하루 한 번 돌린다(매일 18:37 UTC = 03:37 KST, 이용이 적은 새벽).
--   private.retention_settings.delete_enabled가 false(기본)인 동안에는 지우지 않고 대상 개수만 private.retention_purge_results에 남긴다.
--   실제 삭제를 켜는 것은 사용자 승인 뒤 운영자가 설정 한 줄로 한다(20261204220000 머리 주석 '켜고 끄기').
-- 정책 문서: 20261204220000_retention_purge.sql 머리 주석, 처리방침 초안 PR #207 4절.
-- 원격 Supabase 전용. pg_cron이 없는 로컬·PGlite에서는 건너뛴다(20261114121000_store_purge_schedule.sql과 같은 방식).
-- 선행 파일: 20261204220000_retention_purge.sql.
-- 재실행: 같은 이름이면 cron.schedule이 기존 예약을 갱신한다.
-- 되돌리기: SELECT cron.unschedule('rattle-retention-purge');
BEGIN;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
    RAISE NOTICE 'pg_cron unavailable: retention purge schedule skipped';
    RETURN;
  END IF;
  CREATE EXTENSION IF NOT EXISTS pg_cron;
  PERFORM cron.schedule('rattle-retention-purge', '37 18 * * *', 'SELECT private.run_retention_purge()');
END $$;
COMMIT;
