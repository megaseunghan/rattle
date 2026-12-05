-- 목적: 게시판 정리 작업 두 개를 매일 돌린다.
--   rattle-photo-cleanup      매일 03:47 UTC(= 12:47 KST): private.dispatch_photo_cleanup() → Edge Function photo-cleanup.
--                             매장 파기(03:17 UTC)·증빙 파기(03:27 UTC) 뒤라 그날 파기된 매장의 사진도 같이 치운다.
--   rattle-board-report-purge 매일 18:52 UTC(= 다음 날 03:52 KST): private.purge_board_reports() — 처리 끝난 지 1년 넘은 신고 정리.
-- 정책 문서: 개인정보 처리방침 보유 기간 '매장 게시판' 항목, docs/intent/매장-게시판과-푸시.md 「사진 파일 정리」.
-- 원격 Supabase 전용. 로컬·CI(PGlite)에서는 돌리지 않는다(검사는 문자열로만 한다).
--   pg_cron(cron.schedule)이 없으면 NOTICE를 남기고 통째로 건너뛴다. 확장을 새로 켜지 않는다.
--   작업마다 전제가 없으면 그 작업만 NOTICE를 남기고 건너뛴다(예외를 내지 않는다):
--     rattle-photo-cleanup: net.http_post, extensions.hmac, private.evidence_purge_config, private.dispatch_photo_cleanup
--     rattle-board-report-purge: private.purge_board_reports(integer)(20261206200000)
--   건너뛰었으면 전제를 갖춘 뒤 이 파일을 다시 실행한다.
-- 바꾸는 것: cron.job에 위 두 작업(같은 이름이면 시각·명령을 다시 맞춘다). 바꾸지 않는 것: 다른 예약 작업, 표·함수.
-- 권한: 작업은 이 파일을 실행한 역할(postgres)로 돈다. 두 함수는 모든 클라이언트 역할에서 회수돼 있다.
-- 잠금: cron.job 한 줄씩만 쓴다.
-- 선행 파일: 20261206200000_board_mentions_reports.sql, 20261206202000_photo_cleanup.sql,
--   20261119141000_evidence_cleanup_purchase_rpc.sql(Vault evidence_project_url·evidence_purge_token).
-- 적용 순서: 20261206200000 → 20261206202000 → 이 파일 → Edge Function photo-cleanup 배포(--no-verify-jwt).
--   함수 배포 전에 첫 예약 시각이 오면 그날 요청은 404로 끝나고 다음 날 다시 돈다(지워지는 것 없음).
-- 재실행: cron.schedule은 같은 이름이면 갱신한다. 두 번 실행해도 같다.
-- 되돌리기: SELECT cron.unschedule('rattle-photo-cleanup'); SELECT cron.unschedule('rattle-board-report-purge');
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $schedule$
BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NULL THEN
    RAISE NOTICE 'pg_cron unavailable: board cleanup schedule skipped';
    RETURN;
  END IF;

  IF to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') IS NULL
     OR to_regprocedure('extensions.hmac(text,text,text)') IS NULL
     OR to_regprocedure('private.evidence_purge_config()') IS NULL
     OR to_regprocedure('private.dispatch_photo_cleanup()') IS NULL THEN
    RAISE NOTICE 'photo cleanup prerequisites missing: rattle-photo-cleanup skipped';
  ELSE
    PERFORM cron.schedule('rattle-photo-cleanup', '47 3 * * *', 'SELECT private.dispatch_photo_cleanup()');
  END IF;

  IF to_regprocedure('private.purge_board_reports(integer)') IS NULL THEN
    RAISE NOTICE 'private.purge_board_reports missing: rattle-board-report-purge skipped';
  ELSE
    PERFORM cron.schedule('rattle-board-report-purge', '52 18 * * *', 'SELECT private.purge_board_reports()');
  END IF;
END $schedule$;
COMMIT;
