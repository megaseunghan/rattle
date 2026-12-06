-- 목적: 게시판 신고를 운영자(서비스 관리자)가 처리한다. SQL 편집기에서만 실행한다(앱·클라이언트·서버 역할은 이 함수들을 부르지 못한다).
-- 하는 일(v_task 하나만):
--   moderate — 신고 한 건을 처리한다. v_action 'hide'(글·댓글을 운영자 숨김: 글쓴이·사장·점장 포함 아무에게도 안 보이고 사장·점장이 되돌릴 수 없음),
--              'delete'(지움), 'dismiss'(조치 없이 닫음). 같은 대상의 열린 신고를 모두 함께 닫고, hide·delete면 그 글·댓글에서 나온 게시판 알림을 지운다.
--              v_all_stores true: 여러 매장에 한 번에 올린 공지(목록 뷰의 batch_id·same_batch_posts가 2 이상)를 묶음 전체에 같은 조치를 한다
--              (그 글들의 열린 글 신고도 함께 닫는다). 글 신고의 hide·delete에서만 쓸 수 있다(댓글 신고·dismiss에 주면 BOARD_MODERATION_INVALID).
--   restore  — 운영자 숨김을 푼다(v_post_id, 댓글이면 v_comment_id도). 지운 글·댓글과 지운 알림은 되살리지 않는다.
--   block    — 그 계정의 게시판 쓰기(모든 매장 글·댓글 쓰기와 제목·본문 고치기)를 막는다. v_until NULL이면 풀 때까지. 이미 있으면 기한·메모를 바꾼다.
--   unblock  — 쓰기 제한을 푼다.
-- 건드리지 않는 것: 매장·멤버·권한, 다른 신고, 사진 파일(지운 글의 사진은 사진 정리 장치가 치운다), 신고한 사람에게 보내는 알림(없음).
-- 정책 문서: 이용약관 제5조의2(게시물 신고와 조치), docs/intent/매장-게시판과-푸시.md.
-- 실행 ID: OPS-YYYYMMDD-BOARD-<번호> (운영 조치. QA 실행이 아니다). 실행할 때마다 새 번호를 쓰고, 처리 기록에 실행 ID·신고 ID·조치·사유를 남긴다.
-- 선행 파일: supabase/migrations/20261206200000_board_mentions_reports.sql (없으면 BOARD_MODERATION_MIGRATION_MISSING으로 멈춘다).
-- 쓰는 법: 아래 DO 블록 맨 위 입력 변수만 채우고 통째로 실행한다. 고치지 않고 그대로 실행하면 BOARD_MODERATION_INPUT_REQUIRED로 멈추고
--   아무것도 바뀌지 않는다. 이 파일에 실제 신고·사용자 ID를 적어 커밋하지 않는다(편집기에서만 채운다).
-- 재실행: moderate는 이미 닫힌 신고면 BOARD_MODERATION_INVALID로 멈춘다(두 번 처리되지 않는다). restore는 이미 풀렸으면 같은 오류로 멈춘다.
--   block·unblock은 같은 결과로 다시 끝난다.
-- 오류: BOARD_MODERATION_INPUT_REQUIRED(입력 빠짐), BOARD_MODERATION_MIGRATION_MISSING(선행 파일 미적용),
--   BOARD_MODERATION_INVALID(없는·닫힌 신고, 잘못된 조치, 없는 계정, 지난 기한).
--
-- 실행 전 읽기(바꾸지 않음):
--   SELECT * FROM private.board_report_queue ORDER BY reported_at;
--   SELECT user_id, blocked_until, note, created_at FROM public.board_write_blocks ORDER BY created_at DESC;
BEGIN;

SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

DO $$
DECLARE
  v_run_id text := NULL;      -- 예: 'OPS-20261206-BOARD-1'
  v_task text := NULL;        -- 'moderate'|'restore'|'block'|'unblock'
  -- moderate
  v_report_id uuid := NULL;   -- private.board_report_queue의 report_id
  v_action text := NULL;      -- 'hide'|'delete'|'dismiss'
  v_all_stores boolean := false; -- true: 같은 묶음(여러 매장 공지)의 모든 매장 글에 같은 조치(글 신고의 hide·delete만)
  -- moderate·block: 운영자 기록(앱에 보이지 않음). 비우면 멈춘다.
  v_note text := NULL;
  -- restore
  v_post_id uuid := NULL;
  v_comment_id uuid := NULL;  -- 글이면 NULL
  -- block·unblock
  v_user_id uuid := NULL;
  v_until timestamptz := NULL; -- block: NULL이면 풀 때까지
  v_result jsonb;
BEGIN
  IF v_run_id IS NULL OR v_run_id !~ '^OPS-[0-9]{8}-BOARD-[0-9]+$'
    OR v_task IS NULL OR v_task NOT IN ('moderate', 'restore', 'block', 'unblock')
    OR (v_task = 'moderate' AND (v_report_id IS NULL OR v_action IS NULL OR v_all_stores IS NULL OR NULLIF(btrim(v_note), '') IS NULL))
    OR (v_task = 'restore' AND v_post_id IS NULL)
    OR (v_task = 'block' AND (v_user_id IS NULL OR NULLIF(btrim(v_note), '') IS NULL))
    OR (v_task = 'unblock' AND v_user_id IS NULL) THEN
    RAISE EXCEPTION 'BOARD_MODERATION_INPUT_REQUIRED';
  END IF;
  IF to_regprocedure('private.board_moderate(uuid,text,text,boolean)') IS NULL
    OR to_regprocedure('private.board_moderation_restore(uuid,uuid)') IS NULL
    OR to_regprocedure('private.board_set_write_block(uuid,timestamptz,text)') IS NULL
    OR to_regprocedure('private.board_clear_write_block(uuid)') IS NULL THEN
    RAISE EXCEPTION 'BOARD_MODERATION_MIGRATION_MISSING';
  END IF;

  IF v_task = 'moderate' THEN
    v_result := private.board_moderate(v_report_id, v_action, v_run_id || ' ' || btrim(v_note), v_all_stores);
  ELSIF v_task = 'restore' THEN
    PERFORM private.board_moderation_restore(v_post_id, v_comment_id);
    v_result := jsonb_build_object('post_id', v_post_id, 'comment_id', v_comment_id, 'restored', true);
  ELSIF v_task = 'block' THEN
    PERFORM private.board_set_write_block(v_user_id, v_until, v_run_id || ' ' || btrim(v_note));
    v_result := jsonb_build_object('user_id', v_user_id, 'blocked_until', v_until, 'blocked', true);
  ELSE
    v_result := jsonb_build_object('user_id', v_user_id,
      'had_block', EXISTS (SELECT 1 FROM public.board_write_blocks b WHERE b.user_id = v_user_id));
    PERFORM private.board_clear_write_block(v_user_id);
  END IF;
  RAISE NOTICE '%: % %', v_run_id, v_task, v_result;
END $$;

COMMIT;
