-- 목적: 매장 게시판 2차 — 댓글 @태그(A)와 신고하기·운영자 조치(B)를 더한다.
-- 정책 문서: docs/intent/매장-게시판과-푸시.md(사용자 확정 2026-12-05), 이용약관 제5조의2(게시물 신고와 조치).
-- 바꾸는 것:
--   1) @태그: 새 표 board_comment_mentions(댓글마다 태그된 사람·이름·본문 안 '@' 글자 위치).
--      create_board_comment·update_board_comment에 p_mentions(jsonb, 기본 NULL)를 더한다(예전 4칸·2칸 함수는 지우고 새 시그니처만 둔다.
--      기본값 덕에 예전 앱의 이름 붙은 호출도 그대로 된다). 서버가 태그 대상이 그 글을 볼 수 있는지·본문 자리가 맞는지 다시 확인하고,
--      맞지 않는 태그는 조용히 뺀다. 한 댓글에 10명까지(넘으면 BOARD_MENTION_LIMIT). 새로 태그된 사람에게만 알림 board_mention 한 줄
--      ('댓글' 설정을 끈 사람과 이미 댓글·답글 알림을 받는 사람은 빼서 한 사람에게 하나만). get_board_post의 댓글 JSON에 mentions를 더한다.
--      태그 후보 목록 RPC list_board_mention_candidates. board_comments.body 길이 제약을 1~1000 → 1~1100으로 넓힌다
--      (RPC는 계속 1000자까지만 받는다. 탈퇴 때 '@이름'을 '@탈퇴한 사용자'로 바꾸며 늘어난 본문이 제약에 막혀 탈퇴가 멈추지 않게).
--   2) 신고: 새 표 board_reports, RPC report_board_content(사장·점장에게 알림 board_report, 푸시 없음).
--      사장·점장이 숨기거나 글쓴이가 지우면 열린 신고가 저절로 닫힌다(트리거). 사장·점장이 숨김을 되돌리면 그 숨김으로 닫힌
--      신고(store_hidden)가 다시 열린다(지웠거나 운영자가 숨긴 글·댓글, 같은 사람의 열린 신고가 이미 있으면 다시 열지 않는다).
--   3) 운영자 조치: board_posts·board_comments에 moderated_at·moderation_note. 운영자가 숨긴 글·댓글은 글쓴이·사장·점장을 포함해
--      아무에게도 안 보이고 사장·점장이 되돌릴 수 없다. 운영자 도구(private.board_report_queue, board_moderate, board_moderation_restore,
--      board_set_write_block, board_clear_write_block, purge_board_reports)는 SQL 편집기에서만 부른다(supabase/operations/board-moderation.sql).
--      board_moderate(p_all_stores => true)는 여러 매장에 한 번에 올린 공지(같은 batch_id)를 모두 숨기거나 지운다.
--   4) 쓰기 막기: 새 표 board_write_blocks(계정 단위, 모든 매장 게시판). 막힌 계정이 글·댓글을 쓰거나 제목·본문을 고치면
--      BOARD_WRITE_BLOCKED(트리거). 지우기·숨기기·탈퇴 처리·서버 작업은 막지 않는다. 앱 안내용 RPC get_board_write_block.
--   5) 1차 함수 다시 정의(본문은 1차 그대로, 표시한 줄만 더함):
--      private.board_post_visible(운영자 숨김 제외), private.board_post_json(댓글 수에서 운영자 숨김 제외),
--      private.board_comments_json(운영자 숨김 자리 표시·mentions), private.board_comment_for_write(운영자 숨김 제외),
--      public.create_board_comment(p_mentions·답글 대상 운영자 숨김 제외), public.update_board_comment(p_mentions),
--      public.board_account_deletion(태그 이름 바꾸기),
--      public.claim_board_push(20261205151000 — 운영자가 숨긴 글·댓글의 알림은 푸시로 가져가지 않음. 댓글 ID로 태그 알림도 같이 가져간다).
--      update_board_comment는 create_board_comment와 같은 글 단위 공유 잠금을 먼저 잡는다(운영자 조치와 줄 세우기).
-- 바꾸지 않는 것: 다른 1차 RPC(목록·상세·글 쓰기·고치기·지우기·숨기기·사진), 권한 함수(is_store_member 등), 알림 표 정책·가드,
--   기존 글·댓글·알림 자료(백필 없음).
-- 주의: 이 파일을 적용한 뒤 20261205150000·20261205151000을 다시 실행하지 않는다(예전 시그니처 함수가 되살아나 PostgREST가 고르지 못하고,
--   보이기 규칙이 예전으로 돌아간다).
-- 권한 요약:
--   - 새 표 셋은 RLS를 켜고 클라이언트 역할 권한을 주지 않는다(정책 없음, RPC로만).
--   - 새 RPC(list_board_mention_candidates, report_board_content, get_board_write_block)와 바꾼 댓글 RPC는 authenticated만 실행한다.
--   - 태그 후보·신고는 그 글을 볼 수 있는 사람만(못 보면 BOARD_POST_NOT_FOUND). 본인 글·댓글은 신고할 수 없다.
--   - private 함수·뷰·트리거 함수는 PUBLIC·anon·authenticated·service_role 모두 실행할 수 없다.
-- 오류(고정 코드): 기존 BOARD_* 그대로 + BOARD_MENTION_LIMIT·BOARD_REPORT_LIMIT(22023), BOARD_WRITE_BLOCKED(42501),
--   운영자 도구 BOARD_MODERATION_INVALID(22023).
-- 잠금: board_posts·board_comments에 칸 추가(기본값 없는 NULL 칸이라 표를 다시 쓰지 않음)·트리거 추가, board_comments 본문 제약 교체
--   (제약 확인을 위해 표를 한 번 읽는다 — 게시판이 막 생겨 작다)에서 짧은 ACCESS EXCLUSIVE 잠금. 5초 안에 못 잡으면 멈춘다(다시 실행하면 된다).
-- 선행 파일: 20261205150000_store_board.sql, 20261205151000_push_tokens.sql.
-- 적용 순서: 이 파일 → 20261206202000_photo_cleanup.sql → 20261206203000_board_cleanup_schedule.sql. 앱 배포보다 먼저 적용한다
--   (예전 앱은 새 칸을 보내지 않으므로 이 파일만 먼저 적용돼도 그대로 동작한다).
-- 재실행: 표·색인은 IF NOT EXISTS, 칸은 ADD COLUMN IF NOT EXISTS, 함수는 CREATE OR REPLACE(시그니처가 바뀌는 두 함수는 예전 시그니처를
--   DROP IF EXISTS 뒤 생성), 트리거·제약은 DROP IF EXISTS 뒤 다시 만든다.
-- 되돌리기: 새 보정 파일로 1차 본문의 함수(4칸 create_board_comment·2칸 update_board_comment 포함)를 다시 만들고, 새 트리거·표·칸을 지운다
--   (신고 기록·태그·쓰기 제한 자료가 함께 사라진다). 본문 길이 제약은 넓힌 채 두어도 된다.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. 칸·표 ──────────────────────────────────────────────────────────
-- 운영자 숨김(아무에게도 안 보임, 사장·점장이 되돌릴 수 없음). 메모는 운영자 기록이고 앱에 내보내지 않는다.
ALTER TABLE public.board_posts ADD COLUMN IF NOT EXISTS moderated_at timestamptz;
ALTER TABLE public.board_posts ADD COLUMN IF NOT EXISTS moderation_note text;
ALTER TABLE public.board_comments ADD COLUMN IF NOT EXISTS moderated_at timestamptz;
ALTER TABLE public.board_comments ADD COLUMN IF NOT EXISTS moderation_note text;

-- 댓글 본문 제약 1~1000 → 1~1100. 이름이 다를 수 있어 body 길이 CHECK를 찾아 지운 뒤 다시 건다.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT con.conname FROM pg_constraint con
    WHERE con.conrelid = 'public.board_comments'::regclass AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ~ 'char_length\(body\)' LOOP
    EXECUTE format('ALTER TABLE public.board_comments DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;
ALTER TABLE public.board_comments ADD CONSTRAINT board_comments_body_check CHECK (char_length(body) BETWEEN 1 AND 1100);

CREATE TABLE IF NOT EXISTS public.board_comment_mentions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  comment_id uuid NOT NULL REFERENCES public.board_comments(id) ON DELETE CASCADE,
  -- 탈퇴하면 NULL(트리거 board_account_deletion이 먼저 이름·본문을 바꾼다).
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  -- 본문에 '@name'으로 들어 있는 그 이름.
  name text NOT NULL,
  -- 본문 안 '@' 위치(0부터, 글자 단위). NULL = 고치면서 뺀 태그(다시 태그해도 알림을 또 보내지 않으려고 줄만 남긴다).
  start_pos integer CHECK (start_pos >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT board_comment_mentions_comment_user UNIQUE (comment_id, user_id)
);
CREATE INDEX IF NOT EXISTS board_comment_mentions_user ON public.board_comment_mentions (user_id) WHERE user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.board_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  post_id uuid NOT NULL REFERENCES public.board_posts(id) ON DELETE CASCADE,
  -- NULL이면 글 신고.
  comment_id uuid REFERENCES public.board_comments(id) ON DELETE CASCADE,
  reporter_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reason text NOT NULL CHECK (reason IN ('abuse', 'privacy', 'spam', 'other')),
  detail text NOT NULL DEFAULT '' CHECK (char_length(detail) <= 300),
  target_author_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  -- 신고 당시 글 제목+본문 또는 댓글 본문(신고 뒤 고쳐도 운영자가 원래 내용을 본다).
  target_snapshot text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  resolution text CHECK (resolution IN ('store_hidden', 'content_deleted', 'operator_hidden', 'operator_deleted', 'dismissed')),
  resolved_at timestamptz,
  resolution_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT board_reports_status_shape CHECK (
    (status = 'open' AND resolved_at IS NULL AND resolution IS NULL)
    OR (status = 'resolved' AND resolved_at IS NOT NULL AND resolution IS NOT NULL))
);
-- 같은 사람·같은 대상의 열린 신고는 하나.
CREATE UNIQUE INDEX IF NOT EXISTS board_reports_open_once ON public.board_reports
  (reporter_id, post_id, COALESCE(comment_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS board_reports_status_created ON public.board_reports (status, created_at);
CREATE INDEX IF NOT EXISTS board_reports_resolved ON public.board_reports (resolved_at) WHERE status = 'resolved';
CREATE INDEX IF NOT EXISTS board_reports_target_author ON public.board_reports (target_author_id);
CREATE INDEX IF NOT EXISTS board_reports_reporter ON public.board_reports (reporter_id);
CREATE INDEX IF NOT EXISTS board_reports_comment ON public.board_reports (comment_id);
-- 글이 지워지거나 숨겨질 때 열린 신고를 닫는 트리거가 글 ID로 찾는다.
CREATE INDEX IF NOT EXISTS board_reports_post ON public.board_reports (post_id);

-- 계정 단위(모든 매장 게시판) 쓰기 제한. blocked_until NULL = 풀 때까지.
CREATE TABLE IF NOT EXISTS public.board_write_blocks (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  blocked_until timestamptz,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.board_comment_mentions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.board_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.board_write_blocks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.board_comment_mentions, public.board_reports, public.board_write_blocks FROM PUBLIC, anon, authenticated;

-- ── 2. 보이기 규칙(1차 함수 다시 정의 — 본문은 1차 그대로, '2차:' 표시 줄만 더함) ─────────────
-- 이 사람이 이 글을 볼 수 있는지. p_role은 그 매장에서의 역할(NULL이면 못 본다).
CREATE OR REPLACE FUNCTION private.board_post_visible(p public.board_posts, p_uid uuid, p_role text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT COALESCE(
    p_uid IS NOT NULL AND p_role IS NOT NULL AND p.deleted_at IS NULL
    -- 2차: 운영자가 숨긴 글은 글쓴이·사장·점장을 포함해 아무도 못 본다.
    AND p.moderated_at IS NULL
    AND (p.hidden_at IS NULL OR COALESCE(p.author_id = p_uid, false) OR p_role IN ('owner', 'manager'))
    AND (NOT p.admin_only OR COALESCE(p.author_id = p_uid, false) OR p_role IN ('owner', 'manager'))
    AND (p.kind <> 'notice' OR p.audience = 'all' OR p_role IN ('owner', 'manager') OR COALESCE(p.author_id = p_uid, false)
      OR (p.audience = 'staff' AND p_role = 'employee') OR (p.audience = 'part_timer' AND p_role = 'part_timer')),
    false);
$$;

-- 글 한 줄을 목록·상세가 같이 쓰는 모양으로 만든다(본문·사진·댓글은 상세에서 따로 붙인다).
CREATE OR REPLACE FUNCTION private.board_post_json(p public.board_posts, p_uid uuid, p_role text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT jsonb_build_object(
    'id', p.id, 'store_id', p.store_id, 'kind', p.kind, 'title', p.title,
    'author_id', p.author_id, 'author_name', p.author_name, 'author_role', p.author_role,
    'audience', p.audience, 'is_pinned', p.is_pinned, 'must_confirm', p.must_confirm, 'admin_only', p.admin_only,
    'allow_comments', p.allow_comments, 'hidden', p.hidden_at IS NOT NULL, 'created_at', p.created_at, 'edited_at', p.edited_at,
    'is_mine', COALESCE(p.author_id = p_uid, false),
    'is_read', COALESCE(p.author_id = p_uid, false) OR r.post_id IS NOT NULL,
    'confirmed_at', r.confirmed_at,
    'needs_confirm', p.must_confirm AND r.confirmed_at IS NULL AND private.board_post_is_recipient(p, p_uid, p_role),
    'photo_count', (SELECT count(*) FROM public.board_photos ph WHERE ph.set_id = p.photo_set_id AND ph.status = 'ready'),
    'first_photo_path', (SELECT ph.set_id::text || '/' || ph.id::text || '.jpg' FROM public.board_photos ph
      WHERE ph.set_id = p.photo_set_id AND ph.status = 'ready' ORDER BY ph.position LIMIT 1),
    -- 2차: 운영자가 숨긴 댓글은 세지 않는다.
    'comment_count', (SELECT count(*) FROM public.board_comments c WHERE c.post_id = p.id AND c.deleted_at IS NULL AND c.hidden_at IS NULL
      AND c.moderated_at IS NULL))
  FROM (SELECT 1) one LEFT JOIN public.board_post_reads r ON r.post_id = p.id AND r.user_id = p_uid;
$$;

-- 댓글 묶음. 지운 댓글·남이 못 보는 숨긴 댓글은 답글이 있을 때만 자리 표시(본문 없이)로 남는다.
CREATE OR REPLACE FUNCTION private.board_comments_json(p public.board_posts, p_uid uuid, p_role text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  WITH c AS (
    SELECT c.id, c.parent_id, c.created_at, c.deleted_at,
      -- 2차: 운영자가 숨긴 댓글은 아무에게도 본문을 보이지 않는다(답글이 있으면 'hidden' 자리 표시).
      (c.deleted_at IS NULL AND c.moderated_at IS NULL
        AND (c.hidden_at IS NULL OR COALESCE(c.author_id = p_uid, false) OR p_role IN ('owner', 'manager'))) AS shown,
      jsonb_build_object(
        'id', c.id, 'state', 'visible', 'author_id', c.author_id, 'author_name', c.author_name, 'author_role', c.author_role,
        'body', c.body, 'mention_name', c.mention_name, 'created_at', c.created_at, 'edited_at', c.edited_at,
        'hidden', c.hidden_at IS NOT NULL, 'is_mine', COALESCE(c.author_id = p_uid, false),
        'can_edit', x.can_rm, 'can_delete', x.can_rm,
        'can_hide', p_role IN ('owner', 'manager'),
        -- 2차: 본문 안 @태그(글자 위치 오름차순). 탈퇴한 사람은 user_id NULL·이름 '탈퇴한 사용자'.
        'mentions', (SELECT COALESCE(jsonb_agg(jsonb_build_object('user_id', m.user_id, 'name', m.name, 'start', m.start_pos)
            ORDER BY m.start_pos, m.id), '[]'::jsonb)
          FROM public.board_comment_mentions m WHERE m.comment_id = c.id AND m.start_pos IS NOT NULL)) AS j
    FROM public.board_comments c
    -- 권한 판정은 댓글마다 한 번만 한다(OFFSET 0: 식이 두 번 펼쳐지지 않게).
    CROSS JOIN LATERAL (SELECT private.board_can_remove(p.store_id, c.author_id, p_uid, p_role) AS can_rm OFFSET 0) x
    WHERE c.post_id = p.id),
  replies AS (
    SELECT c.parent_id, jsonb_agg(c.j ORDER BY c.created_at, c.id) AS items
    FROM c WHERE c.parent_id IS NOT NULL AND c.shown GROUP BY c.parent_id)
  SELECT COALESCE(jsonb_agg(
    CASE WHEN t.shown THEN t.j || jsonb_build_object('replies', COALESCE(r.items, '[]'::jsonb))
      ELSE jsonb_build_object('id', t.id, 'state', CASE WHEN t.deleted_at IS NOT NULL THEN 'deleted' ELSE 'hidden' END,
        'created_at', t.created_at, 'replies', r.items) END
    ORDER BY t.created_at, t.id), '[]'::jsonb)
  FROM c t LEFT JOIN replies r ON r.parent_id = t.id
  WHERE t.parent_id IS NULL AND (t.shown OR r.items IS NOT NULL);
$$;

-- 댓글 한 건과 그 글을 권한 확인까지 해서 가져온다(댓글 고치기·지우기·숨기기가 같이 쓴다).
CREATE OR REPLACE FUNCTION private.board_comment_for_write(p_comment_id uuid, OUT c public.board_comments, OUT p public.board_posts, OUT v_role text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
BEGIN
  -- 2차: 운영자가 숨긴 댓글은 고치기·지우기·숨기기를 할 수 없다(없는 댓글과 같은 오류).
  SELECT * INTO c FROM public.board_comments WHERE id = p_comment_id AND deleted_at IS NULL AND moderated_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BOARD_COMMENT_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO p FROM public.board_posts WHERE id = c.post_id;
  v_role := private.board_role_of(p.store_id, auth.uid());
  IF NOT private.board_post_visible(p, auth.uid(), v_role) THEN RAISE EXCEPTION 'BOARD_COMMENT_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
END $$;

-- ── 3. 쓰기 막기 ────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION private.board_write_blocked(p_uid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p_uid IS NOT NULL AND EXISTS (SELECT 1 FROM public.board_write_blocks b
    WHERE b.user_id = p_uid AND (b.blocked_until IS NULL OR b.blocked_until > now()));
$$;

-- 막힌 계정이 글·댓글을 쓰거나 제목·본문을 고치면 멈춘다. 서버 작업(auth.uid() NULL)과 다른 트리거 안에서 생긴 고치기
-- (탈퇴 처리가 본문의 '@이름'을 바꾸는 것)는 막지 않는다. 지우기·숨기기는 이 트리거가 걸리는 칸이 아니라서 그대로 된다.
CREATE OR REPLACE FUNCTION public.guard_board_write_block() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NOT NULL AND pg_trigger_depth() <= 1 AND private.board_write_blocked(v_uid) THEN
    RAISE EXCEPTION 'BOARD_WRITE_BLOCKED' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS guard_board_write_block_insert ON public.board_posts;
CREATE TRIGGER guard_board_write_block_insert BEFORE INSERT ON public.board_posts
  FOR EACH ROW EXECUTE FUNCTION public.guard_board_write_block();
DROP TRIGGER IF EXISTS guard_board_write_block_update ON public.board_posts;
CREATE TRIGGER guard_board_write_block_update BEFORE UPDATE OF title, body ON public.board_posts
  FOR EACH ROW WHEN (OLD.title IS DISTINCT FROM NEW.title OR OLD.body IS DISTINCT FROM NEW.body)
  EXECUTE FUNCTION public.guard_board_write_block();
DROP TRIGGER IF EXISTS guard_board_write_block_insert ON public.board_comments;
CREATE TRIGGER guard_board_write_block_insert BEFORE INSERT ON public.board_comments
  FOR EACH ROW EXECUTE FUNCTION public.guard_board_write_block();
DROP TRIGGER IF EXISTS guard_board_write_block_update ON public.board_comments;
CREATE TRIGGER guard_board_write_block_update BEFORE UPDATE OF body ON public.board_comments
  FOR EACH ROW WHEN (OLD.body IS DISTINCT FROM NEW.body)
  EXECUTE FUNCTION public.guard_board_write_block();

-- 앱 안내용: 호출한 본인이 지금 막혀 있는지와 기한.
CREATE OR REPLACE FUNCTION public.get_board_write_block()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT jsonb_build_object('blocked', b.user_id IS NOT NULL, 'until', b.blocked_until)
  FROM (SELECT 1) one
  LEFT JOIN public.board_write_blocks b ON b.user_id = auth.uid() AND (b.blocked_until IS NULL OR b.blocked_until > now());
$$;

-- ── 4. @태그 ──────────────────────────────────────────────────────────
-- 댓글 c(이미 저장된 줄)의 태그를 받아들인다. p_mentions = [{ user_id, start }], start는 btrim한 본문에서 '@'의 0부터 세는 글자 위치.
-- 맞지 않는 태그(형식·본인·같은 사람·겹침·그 글을 못 보는 사람·본문 자리 불일치)는 조용히 뺀다. 새로 태그된 사람에게만 알림.
CREATE OR REPLACE FUNCTION private.board_apply_mentions(c public.board_comments, p public.board_posts, p_mentions jsonb, p_is_new boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_actor uuid := auth.uid(); r record; v_role text; v_name text; v_len integer; v_end integer := 0;
  v_ids uuid[] := '{}'; v_names text[] := '{}'; v_starts integer[] := '{}'; v_roles text[] := '{}';
  v_target uuid; v_existed boolean; i integer; v_people text[];
BEGIN
  IF p_mentions IS NULL THEN
    -- 본문만 고친 경우: 자리가 더는 '@이름'이 아닌 태그만 뺀다(알림 없음).
    IF NOT p_is_new THEN
      UPDATE public.board_comment_mentions bm SET start_pos = NULL
      WHERE bm.comment_id = c.id AND bm.start_pos IS NOT NULL
        AND substr(c.body, bm.start_pos + 1, char_length(bm.name) + 1) IS DISTINCT FROM '@' || bm.name;
    END IF;
    RETURN;
  END IF;
  IF jsonb_typeof(p_mentions) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'BOARD_INVALID' USING ERRCODE = '22023'; END IF;
  IF jsonb_array_length(p_mentions) > 30 THEN RAISE EXCEPTION 'BOARD_INVALID' USING ERRCODE = '22023'; END IF;
  -- 쓰기가 막힌 계정은 본문을 그대로 두고 태그만 바꿔 알림을 보내지 못한다(본문을 바꾸면 트리거가 먼저 막는다).
  IF v_actor IS NOT NULL AND private.board_write_blocked(v_actor) THEN
    RAISE EXCEPTION 'BOARD_WRITE_BLOCKED' USING ERRCODE = '42501'; END IF;
  -- 이름 앞부분만 맞는 태그를 가려내려고 지금 매장 사람 이름을 한 번만 읽는다.
  SELECT array_agg(sp.name) INTO v_people FROM private.board_store_people(p.store_id) sp;

  FOR r IN
    SELECT (x.v->>'user_id')::uuid AS uid, (x.v->>'start')::integer AS st
    FROM jsonb_array_elements(p_mentions) WITH ORDINALITY AS x(v, ord)
    WHERE jsonb_typeof(x.v) = 'object' AND jsonb_typeof(x.v->'user_id') = 'string'
      AND (x.v->>'user_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND jsonb_typeof(x.v->'start') = 'number' AND (x.v->>'start') ~ '^[0-9]{1,6}$'
    ORDER BY 2, x.ord
  LOOP
    -- 본인(부른 사람·댓글 쓴 사람)과 이미 받아들인 사람, 앞 태그와 겹치는 자리는 뺀다.
    CONTINUE WHEN r.uid IS NOT DISTINCT FROM v_actor OR r.uid IS NOT DISTINCT FROM c.author_id OR r.uid = ANY (v_ids) OR r.st < v_end;
    v_role := private.board_role_of(p.store_id, r.uid);
    CONTINUE WHEN NOT private.board_post_visible(p, r.uid, v_role);
    v_name := private.board_display_name(p.store_id, r.uid);
    v_len := char_length(v_name) + 1;
    CONTINUE WHEN substr(c.body, r.st + 1, v_len) IS DISTINCT FROM '@' || v_name;
    -- 그 자리가 더 긴 이름을 가진 다른 매장 사람의 '@이름'이면 뺀다('@직원-part2'의 '직원-part'). '@김민님'처럼 조사가 붙은 건 받아들인다.
    CONTINUE WHEN EXISTS (SELECT 1 FROM unnest(v_people) AS n(nm)
      WHERE char_length(n.nm) > char_length(v_name) AND substr(c.body, r.st + 1, char_length(n.nm) + 1) = '@' || n.nm);
    v_ids := v_ids || r.uid; v_names := v_names || v_name; v_starts := v_starts || r.st; v_roles := v_roles || v_role;
    v_end := r.st + v_len;
  END LOOP;
  IF cardinality(v_ids) > 10 THEN RAISE EXCEPTION 'BOARD_MENTION_LIMIT' USING ERRCODE = '22023'; END IF;

  IF NOT p_is_new THEN
    UPDATE public.board_comment_mentions bm SET start_pos = NULL WHERE bm.comment_id = c.id;
    DELETE FROM public.board_comment_mentions bm WHERE bm.comment_id = c.id AND bm.user_id IS NULL;
  END IF;

  -- 이 댓글로 이미 댓글·답글 알림을 받는 사람(맨 위 댓글 → 글쓴이, 답글 → 답한 그 댓글을 쓴 사람)은 태그 알림을 따로 보내지 않는다.
  v_target := CASE WHEN c.parent_id IS NULL THEN p.author_id
    WHEN c.mention_name IS NOT NULL THEN c.mention_user_id
    ELSE (SELECT pc.author_id FROM public.board_comments pc WHERE pc.id = c.parent_id) END;

  FOR i IN 1 .. cardinality(v_ids) LOOP
    v_existed := EXISTS (SELECT 1 FROM public.board_comment_mentions bm WHERE bm.comment_id = c.id AND bm.user_id = v_ids[i]);
    INSERT INTO public.board_comment_mentions (comment_id, user_id, name, start_pos)
    VALUES (c.id, v_ids[i], v_names[i], v_starts[i])
    ON CONFLICT (comment_id, user_id) DO UPDATE SET start_pos = excluded.start_pos, name = excluded.name;
    -- 댓글 쓴 사람이 아닌 사람(떠난 사람의 댓글을 고치는 사장)이 넣은 태그는 저장만 한다(알림 제목이 떠난 사람 이름으로 나가지 않게).
    IF NOT v_existed AND v_actor IS NOT DISTINCT FROM c.author_id AND v_ids[i] IS DISTINCT FROM v_target
      AND private.board_pref_enabled(p.store_id, v_ids[i], 'board_comment')
      -- 숨긴 댓글은 사장·점장만 본다(그 밖의 사람에게는 알림을 만들지 않는다).
      AND (c.hidden_at IS NULL OR v_roles[i] IN ('owner', 'manager')) THEN
      INSERT INTO public.notifications (store_id, category, type, title, message, dedupe_key, recipient_user_id, board_post_id, board_comment_id)
      VALUES (p.store_id, 'board', 'board_mention', c.author_name || '님이 댓글에서 회원님을 불렀어요', left(c.body, 80),
        'board:mention:' || c.id::text || ':' || v_ids[i]::text, v_ids[i], p.id, c.id)
      ON CONFLICT (store_id, dedupe_key) DO NOTHING;
    END IF;
  END LOOP;
END $$;

-- 태그 후보: 그 글을 볼 수 있는 지금 매장 사람(호출자 본인 제외), 이름순.
CREATE OR REPLACE FUNCTION public.list_board_mention_candidates(p_post_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_uid uuid := auth.uid(); p public.board_posts; v_role text;
BEGIN
  SELECT * INTO p FROM public.board_posts WHERE id = p_post_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'BOARD_POST_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  v_role := private.board_role_of(p.store_id, v_uid);
  IF NOT private.board_post_visible(p, v_uid, v_role) THEN RAISE EXCEPTION 'BOARD_POST_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  RETURN (SELECT COALESCE(jsonb_agg(jsonb_build_object('user_id', sp.user_id, 'name', sp.name, 'role', sp.role) ORDER BY sp.name, sp.user_id), '[]'::jsonb)
    FROM private.board_store_people(p.store_id) sp
    WHERE sp.user_id IS DISTINCT FROM v_uid AND private.board_post_visible(p, sp.user_id, sp.role));
END $$;

-- ── 5. 댓글 RPC(1차 함수 다시 정의 — 시그니처가 바뀌어 예전 것을 지운다) ─────────────────
DROP FUNCTION IF EXISTS public.create_board_comment(uuid, uuid, text, uuid);
DROP FUNCTION IF EXISTS public.update_board_comment(uuid, text);

-- 댓글·답글 달기. p_id는 앱이 만든 ID(재시도해도 한 번만 생긴다). 알림은 한 건마다:
-- 맨 위 댓글 → 글쓴이, 답글 → 답한 그 댓글을 쓴 사람. 본인·꺼 둔 사람·그 글을 못 보는 사람은 뺀다.
-- 2차: p_mentions(@태그)를 받아 태그된 사람에게 알림(board_apply_mentions).
CREATE OR REPLACE FUNCTION public.create_board_comment(p_id uuid, p_post_id uuid, p_body text, p_reply_to uuid DEFAULT NULL, p_mentions jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_uid uuid := auth.uid(); p public.board_posts; v_role text; v_body text := btrim(COALESCE(p_body, ''));
  t public.board_comments; c public.board_comments; v_target uuid; v_name text;
BEGIN
  -- 댓글을 쓰는 동안 글이 지워지거나 숨겨지지 않게 잡아 둔다(지운 글로 알림·푸시가 나가지 않게).
  -- 행을 잠그지 않고 글 단위 잠금을 함께 쓰는 쪽으로 잡는다: 행 잠금은 탈퇴 처리(글쓴이 비우기)와 서로 기다리게 된다.
  PERFORM pg_advisory_xact_lock_shared(hashtextextended('board_post_row:' || p_post_id::text, 0));
  SELECT * INTO p FROM public.board_posts WHERE id = p_post_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'BOARD_POST_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  v_role := private.board_role_of(p.store_id, v_uid);
  IF NOT private.board_post_visible(p, v_uid, v_role) THEN RAISE EXCEPTION 'BOARD_POST_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  IF p_id IS NULL OR char_length(v_body) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'BOARD_INVALID' USING ERRCODE = '22023'; END IF;

  -- 같은 댓글 ID가 겹쳐 오면 줄을 세운다(재시도와 첫 요청이 동시에 닿는 경우).
  PERFORM pg_advisory_xact_lock(hashtextextended('board_comment:' || p_id::text, 0));
  SELECT * INTO c FROM public.board_comments WHERE id = p_id;
  IF FOUND THEN
    IF c.author_id IS DISTINCT FROM v_uid OR c.post_id <> p.id THEN RAISE EXCEPTION 'BOARD_INVALID' USING ERRCODE = '22023'; END IF;
    RETURN jsonb_build_object('id', c.id, 'reused', true);
  END IF;
  IF NOT p.allow_comments OR p.hidden_at IS NOT NULL THEN RAISE EXCEPTION 'BOARD_COMMENTS_CLOSED' USING ERRCODE = '22023'; END IF;

  IF p_reply_to IS NOT NULL THEN
    -- 2차: 운영자가 숨긴 댓글에는 답글을 달 수 없다.
    SELECT * INTO t FROM public.board_comments WHERE id = p_reply_to AND post_id = p.id AND deleted_at IS NULL AND moderated_at IS NULL;
    IF NOT FOUND OR (t.hidden_at IS NOT NULL AND t.author_id IS DISTINCT FROM v_uid AND v_role NOT IN ('owner', 'manager')) THEN
      RAISE EXCEPTION 'BOARD_COMMENT_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  END IF;

  v_name := private.board_display_name(p.store_id, v_uid);
  INSERT INTO public.board_comments (id, post_id, store_id, parent_id, mention_user_id, mention_name, author_id, author_name, author_role, body)
  VALUES (p_id, p.id, p.store_id, COALESCE(t.parent_id, t.id),
    CASE WHEN t.parent_id IS NOT NULL THEN t.author_id END, CASE WHEN t.parent_id IS NOT NULL THEN t.author_name END,
    v_uid, v_name, v_role, v_body)
  RETURNING * INTO c;

  v_target := CASE WHEN p_reply_to IS NOT NULL THEN t.author_id ELSE p.author_id END;
  IF v_target IS NOT NULL AND v_target <> v_uid
    AND private.board_post_visible(p, v_target, private.board_role_of(p.store_id, v_target))
    AND private.board_pref_enabled(p.store_id, v_target, 'board_comment') THEN
    INSERT INTO public.notifications (store_id, category, type, title, message, dedupe_key, recipient_user_id, board_post_id, board_comment_id)
    VALUES (p.store_id, 'board', CASE WHEN p_reply_to IS NOT NULL THEN 'board_reply' ELSE 'board_comment' END,
      v_name || CASE WHEN p_reply_to IS NOT NULL THEN '님이 답글을 남겼어요' ELSE '님이 댓글을 남겼어요' END,
      left(v_body, 80), 'board:comment:' || c.id::text || ':' || v_target::text, v_target, p.id, c.id)
    ON CONFLICT (store_id, dedupe_key) DO NOTHING;
  END IF;
  -- 2차: @태그 저장·알림.
  PERFORM private.board_apply_mentions(c, p, p_mentions, true);
  RETURN jsonb_build_object('id', c.id, 'reused', false);
END $$;

-- 2차: p_mentions가 있으면 태그를 다시 맞추고(새로 태그된 사람에게만 알림), 없으면 자리가 어긋난 태그만 뺀다.
CREATE OR REPLACE FUNCTION public.update_board_comment(p_comment_id uuid, p_body text, p_mentions jsonb DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE w record; v_body text := btrim(COALESCE(p_body, '')); v_c public.board_comments; v_post uuid;
BEGIN
  -- 2차: create_board_comment와 같은 글 단위 공유 잠금(운영자 조치·글 숨기기와 줄 세워 숨긴 글로 태그 알림이 나가지 않게).
  -- 댓글이 없으면 잠금 없이 아래 board_comment_for_write가 BOARD_COMMENT_NOT_FOUND를 낸다.
  SELECT bc.post_id INTO v_post FROM public.board_comments bc WHERE bc.id = p_comment_id;
  IF v_post IS NOT NULL THEN PERFORM pg_advisory_xact_lock_shared(hashtextextended('board_post_row:' || v_post::text, 0)); END IF;
  SELECT * INTO w FROM private.board_comment_for_write(p_comment_id);
  IF NOT private.board_can_remove((w.p).store_id, (w.c).author_id, auth.uid(), w.v_role) THEN
    RAISE EXCEPTION 'BOARD_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  IF char_length(v_body) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'BOARD_INVALID' USING ERRCODE = '22023'; END IF;
  UPDATE public.board_comments SET body = v_body, edited_at = now() WHERE id = p_comment_id
  RETURNING * INTO v_c;
  -- 2차: @태그 다시 맞추기.
  PERFORM private.board_apply_mentions(v_c, w.p, p_mentions, false);
END $$;

-- ── 6. 신고 ──────────────────────────────────────────────────────────
-- 글(p_comment_id NULL) 또는 댓글 신고. 같은 사람이 같은 대상을 다시 신고하면 { reused: true }(아무것도 바꾸지 않음).
-- 그 매장 사장·점장(신고한 사람·신고당한 글쓴이 본인 제외)에게 알림 한 줄씩. 푸시는 보내지 않는다.
CREATE OR REPLACE FUNCTION public.report_board_content(p_post_id uuid, p_comment_id uuid, p_reason text, p_detail text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_uid uuid := auth.uid(); p public.board_posts; c public.board_comments; v_role text;
  v_detail text := btrim(COALESCE(p_detail, '')); v_author uuid; v_snapshot text; v_label text;
BEGIN
  SELECT * INTO p FROM public.board_posts WHERE id = p_post_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'BOARD_POST_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  v_role := private.board_role_of(p.store_id, v_uid);
  IF NOT private.board_post_visible(p, v_uid, v_role) THEN RAISE EXCEPTION 'BOARD_POST_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  IF p_comment_id IS NOT NULL THEN
    SELECT * INTO c FROM public.board_comments
    WHERE id = p_comment_id AND post_id = p.id AND deleted_at IS NULL AND moderated_at IS NULL;
    IF NOT FOUND OR (c.hidden_at IS NOT NULL AND c.author_id IS DISTINCT FROM v_uid AND v_role NOT IN ('owner', 'manager')) THEN
      RAISE EXCEPTION 'BOARD_COMMENT_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
    v_author := c.author_id; v_snapshot := c.body;
  ELSE
    v_author := p.author_id; v_snapshot := p.title || E'\n' || p.body;
  END IF;
  IF v_author IS NOT DISTINCT FROM v_uid THEN RAISE EXCEPTION 'BOARD_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  IF p_reason IS NULL OR p_reason NOT IN ('abuse', 'privacy', 'spam', 'other') OR char_length(v_detail) > 300 THEN
    RAISE EXCEPTION 'BOARD_INVALID' USING ERRCODE = '22023'; END IF;

  -- 한 사람의 신고를 줄 세운다(같은 대상 두 번·1시간 상한을 겹쳐 온 요청이 함께 넘지 않게).
  PERFORM pg_advisory_xact_lock(hashtextextended('board_report:' || v_uid::text, 0));
  IF EXISTS (SELECT 1 FROM public.board_reports br WHERE br.reporter_id = v_uid AND br.post_id = p.id
      AND br.comment_id IS NOT DISTINCT FROM c.id AND br.status = 'open') THEN
    RETURN jsonb_build_object('reused', true);
  END IF;
  IF (SELECT count(*) FROM public.board_reports br WHERE br.reporter_id = v_uid AND br.created_at > now() - interval '1 hour') >= 20 THEN
    RAISE EXCEPTION 'BOARD_REPORT_LIMIT' USING ERRCODE = '22023'; END IF;

  INSERT INTO public.board_reports (store_id, post_id, comment_id, reporter_id, reason, detail, target_author_id, target_snapshot)
  VALUES (p.store_id, p.id, c.id, v_uid, p_reason, v_detail, v_author, v_snapshot);

  v_label := CASE p_reason WHEN 'abuse' THEN '욕설·괴롭힘' WHEN 'privacy' THEN '개인정보 노출' WHEN 'spam' THEN '스팸·광고' ELSE '기타' END;
  -- 같은 대상에 여러 명이 신고해도 한 사람에게 한 줄(dedupe). 푸시를 보내지 않으려고 처음부터 '가져감'으로 둔다.
  INSERT INTO public.notifications (store_id, category, type, title, message, dedupe_key, recipient_user_id, board_post_id, board_comment_id, push_claimed_at)
  SELECT p.store_id, 'board', 'board_report',
    CASE WHEN c.id IS NULL THEN '글에 신고가 들어왔어요' ELSE '댓글에 신고가 들어왔어요' END,
    v_label || ' · ' || CASE WHEN c.id IS NULL THEN p.title ELSE left(c.body, 60) END,
    'board:report:' || COALESCE(c.id, p.id)::text || ':' || sp.user_id::text, sp.user_id, p.id, c.id, now()
  FROM private.board_store_people(p.store_id) sp
  WHERE sp.role IN ('owner', 'manager') AND sp.user_id IS DISTINCT FROM v_uid AND sp.user_id IS DISTINCT FROM v_author
  ON CONFLICT (store_id, dedupe_key) DO NOTHING;
  RETURN jsonb_build_object('reused', false);
END $$;

-- 사장·점장이 숨기거나 글쓴이(또는 운영자)가 지우면 열린 신고를 닫는다. 사장·점장이 숨김을 되돌리면 그 숨김으로 닫힌 신고를 다시 연다.
CREATE OR REPLACE FUNCTION public.board_reports_auto_resolve() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_post boolean := TG_TABLE_NAME = 'board_posts';
BEGIN
  IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
    -- 글을 지우면 그 글의 댓글 신고까지 닫는다.
    UPDATE public.board_reports SET status = 'resolved', resolution = 'content_deleted', resolved_at = now()
    WHERE status = 'open' AND CASE WHEN v_post THEN post_id = NEW.id ELSE comment_id = NEW.id END;
  END IF;
  IF OLD.hidden_at IS NULL AND NEW.hidden_at IS NOT NULL THEN
    UPDATE public.board_reports SET status = 'resolved', resolution = 'store_hidden', resolved_at = now()
    WHERE status = 'open' AND CASE WHEN v_post THEN post_id = NEW.id AND comment_id IS NULL ELSE comment_id = NEW.id END;
  END IF;
  -- 되돌리기: 지웠거나 운영자가 숨긴 대상은 다시 열지 않는다. 같은 사람·같은 대상의 열린 신고가 이미 있으면 그 사람 줄은 그대로 두고,
  -- 닫힌 줄이 여럿이면 가장 최근 것 하나만 연다(부분 유일 색인 board_reports_open_once 때문에 되돌리기가 실패하지 않게).
  IF OLD.hidden_at IS NOT NULL AND NEW.hidden_at IS NULL AND NEW.deleted_at IS NULL AND NEW.moderated_at IS NULL THEN
    UPDATE public.board_reports SET status = 'open', resolution = NULL, resolved_at = NULL, resolution_note = NULL
    WHERE id IN (
      SELECT DISTINCT ON (COALESCE(x.reporter_id::text, x.id::text)) x.id
      FROM public.board_reports x
      WHERE x.status = 'resolved' AND x.resolution = 'store_hidden'
        AND CASE WHEN v_post THEN x.post_id = NEW.id AND x.comment_id IS NULL ELSE x.comment_id = NEW.id END
        AND NOT EXISTS (SELECT 1 FROM public.board_reports o WHERE o.status = 'open' AND o.reporter_id = x.reporter_id
          AND o.post_id = x.post_id AND o.comment_id IS NOT DISTINCT FROM x.comment_id)
      ORDER BY COALESCE(x.reporter_id::text, x.id::text), x.created_at DESC, x.id DESC);
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS board_reports_auto_resolve ON public.board_posts;
CREATE TRIGGER board_reports_auto_resolve AFTER UPDATE OF deleted_at, hidden_at ON public.board_posts
  FOR EACH ROW WHEN ((OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL) OR (OLD.hidden_at IS NULL AND NEW.hidden_at IS NOT NULL)
    OR (OLD.hidden_at IS NOT NULL AND NEW.hidden_at IS NULL))
  EXECUTE FUNCTION public.board_reports_auto_resolve();
DROP TRIGGER IF EXISTS board_reports_auto_resolve ON public.board_comments;
CREATE TRIGGER board_reports_auto_resolve AFTER UPDATE OF deleted_at, hidden_at ON public.board_comments
  FOR EACH ROW WHEN ((OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL) OR (OLD.hidden_at IS NULL AND NEW.hidden_at IS NOT NULL)
    OR (OLD.hidden_at IS NOT NULL AND NEW.hidden_at IS NULL))
  EXECUTE FUNCTION public.board_reports_auto_resolve();

-- ── 7. 운영자 도구(SQL 편집기 전용, 어느 클라이언트·서버 역할도 부르지 못한다) ─────────────────
-- 열린 신고 목록. 사용법은 supabase/operations/board-moderation.sql 머리 주석.
CREATE OR REPLACE VIEW private.board_report_queue AS
  SELECT r.id AS report_id, r.created_at AS reported_at, s.name AS store_name, r.store_id, r.post_id, r.comment_id,
    r.reason, r.detail, CASE WHEN r.comment_id IS NULL THEN 'post' ELSE 'comment' END AS target_kind,
    r.target_snapshot,
    CASE WHEN r.comment_id IS NULL THEN bp.title || E'\n' || bp.body ELSE bc.body END AS current_content,
    (CASE WHEN r.comment_id IS NULL THEN bp.title || E'\n' || bp.body ELSE bc.body END) IS DISTINCT FROM r.target_snapshot AS edited_after_report,
    r.target_author_id,
    (SELECT count(*) FROM public.board_reports h WHERE h.target_author_id = r.target_author_id AND h.status = 'resolved'
      AND h.resolution IN ('store_hidden', 'content_deleted', 'operator_hidden', 'operator_deleted')) AS author_past_actions,
    (SELECT count(*) FROM public.board_reports o WHERE o.post_id = r.post_id AND o.comment_id IS NOT DISTINCT FROM r.comment_id) AS same_target_reports,
    -- 여러 매장에 한 번에 올린 공지는 같은 batch_id다. 지워지지 않은 같은 묶음 글 수(묶음 처리는 board_moderate의 p_all_stores).
    bp.batch_id,
    CASE WHEN bp.batch_id IS NULL THEN 1
      ELSE (SELECT count(*) FROM public.board_posts b WHERE b.batch_id = bp.batch_id AND b.deleted_at IS NULL) END AS same_batch_posts
  FROM public.board_reports r
  JOIN public.stores s ON s.id = r.store_id
  JOIN public.board_posts bp ON bp.id = r.post_id
  LEFT JOIN public.board_comments bc ON bc.id = r.comment_id
  WHERE r.status = 'open';

-- 신고 처리: hide(운영자 숨김) / delete(지움) / dismiss(조치 없음). 같은 대상의 열린 신고를 모두 먼저 닫는다.
-- p_all_stores: 글 신고의 hide·delete에서 true면 여러 매장에 한 번에 올린 같은 묶음(batch_id)의 지워지지 않은 글 전부에 같은 조치를 한다.
DROP FUNCTION IF EXISTS private.board_moderate(uuid, text, text);
CREATE OR REPLACE FUNCTION private.board_moderate(p_report_id uuid, p_action text, p_note text DEFAULT NULL, p_all_stores boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE r public.board_reports; v_resolution text; v_closed integer; v_changed integer := 0; v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_all boolean := COALESCE(p_all_stores, false); v_posts uuid[]; v_pid uuid;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('hide', 'delete', 'dismiss') THEN
    RAISE EXCEPTION 'BOARD_MODERATION_INVALID' USING ERRCODE = '22023'; END IF;
  SELECT * INTO r FROM public.board_reports WHERE id = p_report_id;
  IF NOT FOUND OR r.status <> 'open' THEN RAISE EXCEPTION 'BOARD_MODERATION_INVALID' USING ERRCODE = '22023'; END IF;
  IF v_all AND (r.comment_id IS NOT NULL OR p_action = 'dismiss') THEN RAISE EXCEPTION 'BOARD_MODERATION_INVALID' USING ERRCODE = '22023'; END IF;
  IF v_all THEN
    SELECT array_agg(b.id ORDER BY b.id) INTO v_posts FROM public.board_posts b
    WHERE b.batch_id = (SELECT bp.batch_id FROM public.board_posts bp WHERE bp.id = r.post_id) AND (b.deleted_at IS NULL OR b.id = r.post_id);
  ELSE
    v_posts := ARRAY[r.post_id];
  END IF;
  -- 1차와 같은 글 단위 잠금: 숨기는 동안 그 글에 새 댓글·알림이 생기지 않게. 묶음이면 글 ID 순서로 잡는다(교착 방지).
  FOREACH v_pid IN ARRAY v_posts LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('board_post_row:' || v_pid::text, 0));
  END LOOP;
  v_resolution := CASE p_action WHEN 'hide' THEN 'operator_hidden' WHEN 'delete' THEN 'operator_deleted' ELSE 'dismissed' END;
  UPDATE public.board_reports SET status = 'resolved', resolution = v_resolution, resolved_at = now(), resolution_note = v_note
  WHERE status = 'open' AND CASE WHEN r.comment_id IS NULL THEN post_id = ANY (v_posts) AND comment_id IS NULL
    ELSE post_id = r.post_id AND comment_id = r.comment_id END;
  GET DIAGNOSTICS v_closed = ROW_COUNT;
  IF p_action IN ('hide', 'delete') THEN
    IF r.comment_id IS NULL THEN
      UPDATE public.board_posts SET
        moderated_at = CASE WHEN p_action = 'hide' THEN COALESCE(moderated_at, now()) ELSE moderated_at END,
        moderation_note = CASE WHEN p_action = 'hide' THEN v_note ELSE moderation_note END,
        deleted_at = CASE WHEN p_action = 'delete' THEN COALESCE(deleted_at, now()) ELSE deleted_at END
      WHERE id = ANY (v_posts);
      GET DIAGNOSTICS v_changed = ROW_COUNT;
      DELETE FROM public.notifications n WHERE n.category = 'board' AND n.board_post_id = ANY (v_posts);
    ELSE
      UPDATE public.board_comments SET
        moderated_at = CASE WHEN p_action = 'hide' THEN COALESCE(moderated_at, now()) ELSE moderated_at END,
        moderation_note = CASE WHEN p_action = 'hide' THEN v_note ELSE moderation_note END,
        deleted_at = CASE WHEN p_action = 'delete' THEN COALESCE(deleted_at, now()) ELSE deleted_at END
      WHERE id = r.comment_id;
      DELETE FROM public.notifications n WHERE n.category = 'board' AND n.board_comment_id = r.comment_id;
    END IF;
  END IF;
  RETURN jsonb_build_object('report_id', r.id, 'action', p_action, 'resolution', v_resolution, 'closed_reports', v_closed,
    'post_id', r.post_id, 'comment_id', r.comment_id, 'posts_changed', v_changed);
END $$;

-- 운영자 숨김 풀기(지운 글·댓글은 되살리지 않는다). 지운 알림은 돌아오지 않는다.
CREATE OR REPLACE FUNCTION private.board_moderation_restore(p_post_id uuid, p_comment_id uuid)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, public, private, pg_temp AS $$
BEGIN
  IF p_comment_id IS NULL THEN
    UPDATE public.board_posts SET moderated_at = NULL WHERE id = p_post_id AND moderated_at IS NOT NULL;
  ELSE
    UPDATE public.board_comments SET moderated_at = NULL WHERE id = p_comment_id AND post_id = p_post_id AND moderated_at IS NOT NULL;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'BOARD_MODERATION_INVALID' USING ERRCODE = '22023'; END IF;
END $$;

-- 게시판 쓰기 제한 걸기(이미 있으면 기한·메모를 바꾼다). p_until NULL = 풀 때까지.
CREATE OR REPLACE FUNCTION private.board_set_write_block(p_user_id uuid, p_until timestamptz, p_note text)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, public, private, pg_temp AS $$
BEGIN
  IF p_user_id IS NULL OR (p_until IS NOT NULL AND p_until <= now())
    OR NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_user_id) THEN
    RAISE EXCEPTION 'BOARD_MODERATION_INVALID' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.board_write_blocks (user_id, blocked_until, note) VALUES (p_user_id, p_until, NULLIF(btrim(COALESCE(p_note, '')), ''))
  ON CONFLICT (user_id) DO UPDATE SET blocked_until = excluded.blocked_until, note = excluded.note;
END $$;

CREATE OR REPLACE FUNCTION private.board_clear_write_block(p_user_id uuid)
RETURNS void LANGUAGE sql SET search_path = pg_catalog, public, private, pg_temp AS $$
  DELETE FROM public.board_write_blocks WHERE user_id = p_user_id;
$$;

-- 파기: 처리가 끝난 지 1년 넘은 신고(p_limit건까지)와 기한이 끝난 지 1년 넘은 쓰기 제한 줄을 지운다. 돌려주는 값 = 지운 줄 수(둘 합).
-- 삭제 대기 매장의 신고는 건드리지 않는다(매장 파기가 함께 지운다). 예약 작업(cron, postgres 역할)이 부른다.
CREATE OR REPLACE FUNCTION private.purge_board_reports(p_limit integer DEFAULT 1000)
RETURNS integer LANGUAGE plpgsql SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_reports integer; v_blocks integer;
BEGIN
  WITH doomed AS (
    SELECT r.id FROM public.board_reports r JOIN public.stores s ON s.id = r.store_id AND s.deleted_at IS NULL
    WHERE r.status = 'resolved' AND r.resolved_at < now() - interval '1 year'
    ORDER BY r.resolved_at LIMIT LEAST(GREATEST(COALESCE(p_limit, 1000), 1), 10000)),
  gone AS (DELETE FROM public.board_reports r USING doomed d WHERE r.id = d.id RETURNING 1)
  SELECT count(*)::integer INTO v_reports FROM gone;
  DELETE FROM public.board_write_blocks b WHERE b.blocked_until IS NOT NULL AND b.blocked_until < now() - interval '1 year';
  GET DIAGNOSTICS v_blocks = ROW_COUNT;
  RETURN v_reports + v_blocks;
END $$;

-- ── 8. 탈퇴(1차 함수 다시 정의 — 앞 3줄은 1차 그대로) ─────────────────────────────
-- 글과 댓글은 남기고 이름만 바꾼다. 작성자 연결이 끊기면 고치기·지우기 권한은 사장에게 넘어간다(board_can_remove).
-- 2차: 탈퇴한 사람을 태그한 댓글은 본문의 '@이름'을 '@탈퇴한 사용자'로 바꾸고 뒤쪽 태그 위치를 민다. 이 부분은 어떤 오류가 나도
-- 탈퇴를 막지 않는다(실패하면 그 사람의 태그 줄만 지우고 넘어간다).
CREATE OR REPLACE FUNCTION public.board_account_deletion() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m record; v_body text; v_len integer; v_delta integer;
BEGIN
  UPDATE public.board_posts SET author_name = '탈퇴한 사용자', author_id = NULL WHERE author_id = OLD.id;
  UPDATE public.board_comments SET author_name = '탈퇴한 사용자', author_id = NULL WHERE author_id = OLD.id;
  UPDATE public.board_comments SET mention_name = '탈퇴한 사용자', mention_user_id = NULL WHERE mention_user_id = OLD.id;
  -- 2차: @태그.
  BEGIN
    FOR m IN SELECT bm.id, bm.comment_id, bm.name, bm.start_pos FROM public.board_comment_mentions bm
      WHERE bm.user_id = OLD.id AND bm.start_pos IS NOT NULL LOOP
      SELECT bc.body INTO v_body FROM public.board_comments bc WHERE bc.id = m.comment_id;
      v_len := char_length(m.name) + 1;
      IF v_body IS NOT NULL AND substr(v_body, m.start_pos + 1, v_len) = '@' || m.name THEN
        v_delta := char_length('@탈퇴한 사용자') - v_len;
        UPDATE public.board_comments SET body = overlay(body PLACING '@탈퇴한 사용자' FROM m.start_pos + 1 FOR v_len) WHERE id = m.comment_id;
        UPDATE public.board_comment_mentions SET start_pos = start_pos + v_delta
        WHERE comment_id = m.comment_id AND start_pos > m.start_pos;
        UPDATE public.board_comment_mentions SET user_id = NULL, name = '탈퇴한 사용자' WHERE id = m.id;
      ELSE
        DELETE FROM public.board_comment_mentions WHERE id = m.id;
      END IF;
    END LOOP;
    -- 고치면서 뺀 태그(start_pos NULL) 줄은 남길 까닭이 없다.
    DELETE FROM public.board_comment_mentions WHERE user_id = OLD.id;
  EXCEPTION WHEN OTHERS THEN
    BEGIN
      DELETE FROM public.board_comment_mentions WHERE user_id = OLD.id;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END;
  RETURN OLD;
END $$;

-- ── 9. 푸시 가져가기(20261205151000 함수 다시 정의 — 본문은 그대로, '2차:' 표시 줄만 더함) ─────────────────
-- 방금 올린 글(여러 매장 공지면 여러 건) 또는 댓글 한 건에서 생긴, 아직 푸시를 보내지 않은 알림 줄을 가져간다.
-- 쓴 사람 본인 것만, 만든 지 15분 안의 것만. 받는 사람의 기기 토큰마다 한 줄을 돌려준다(토큰이 없으면 줄이 없다).
CREATE OR REPLACE FUNCTION public.claim_board_push(p_actor uuid, p_post_ids uuid[], p_comment_id uuid)
RETURNS TABLE(notification_id uuid, token text, title text, body text, store_id uuid, store_name text, post_id uuid, comment_id uuid, kind text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH claimed AS (
    UPDATE public.notifications n SET push_claimed_at = now()
    WHERE n.category = 'board' AND n.push_claimed_at IS NULL AND n.created_at > now() - interval '15 minutes'
      AND p_actor IS NOT NULL
      AND ((p_comment_id IS NULL AND n.board_comment_id IS NULL AND cardinality(p_post_ids) BETWEEN 1 AND 20
            AND n.board_post_id = ANY (p_post_ids)
            AND EXISTS (SELECT 1 FROM public.board_posts bp WHERE bp.id = n.board_post_id AND bp.author_id = p_actor
              -- 2차: 운영자가 숨긴 글은 푸시로 내보내지 않는다.
              AND bp.deleted_at IS NULL AND bp.hidden_at IS NULL AND bp.moderated_at IS NULL))
        OR (p_comment_id IS NOT NULL AND n.board_comment_id = p_comment_id
            AND EXISTS (SELECT 1 FROM public.board_comments bc JOIN public.board_posts bp ON bp.id = bc.post_id
              WHERE bc.id = n.board_comment_id AND bc.author_id = p_actor AND bc.deleted_at IS NULL AND bc.hidden_at IS NULL
                -- 2차: 운영자가 숨긴 글·댓글은 푸시로 내보내지 않는다.
                AND bc.moderated_at IS NULL
                AND bp.deleted_at IS NULL AND bp.hidden_at IS NULL AND bp.moderated_at IS NULL)))
    RETURNING n.id, n.store_id, n.recipient_user_id, n.title, n.message, n.board_post_id, n.board_comment_id, n.type)
  SELECT c.id, t.token, c.title, c.message, c.store_id, s.name, c.board_post_id, c.board_comment_id, c.type
  FROM claimed c
  JOIN public.push_tokens t ON t.user_id = c.recipient_user_id
  JOIN public.stores s ON s.id = c.store_id;
$$;
REVOKE ALL ON FUNCTION public.claim_board_push(uuid, uuid[], uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_board_push(uuid, uuid[], uuid) TO service_role;

-- ── 10. 권한 ─────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION private.board_post_visible(public.board_posts, uuid, text), private.board_post_json(public.board_posts, uuid, text),
  private.board_comments_json(public.board_posts, uuid, text), private.board_comment_for_write(uuid),
  private.board_write_blocked(uuid), private.board_apply_mentions(public.board_comments, public.board_posts, jsonb, boolean),
  private.board_moderate(uuid, text, text, boolean), private.board_moderation_restore(uuid, uuid),
  private.board_set_write_block(uuid, timestamptz, text), private.board_clear_write_block(uuid), private.purge_board_reports(integer),
  public.guard_board_write_block(), public.board_reports_auto_resolve(), public.board_account_deletion()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON private.board_report_queue FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.list_board_mention_candidates(uuid), public.create_board_comment(uuid, uuid, text, uuid, jsonb),
  public.update_board_comment(uuid, text, jsonb), public.report_board_content(uuid, uuid, text, text), public.get_board_write_block()
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.list_board_mention_candidates(uuid), public.create_board_comment(uuid, uuid, text, uuid, jsonb),
  public.update_board_comment(uuid, text, jsonb), public.report_board_content(uuid, uuid, text, text), public.get_board_write_block()
  TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
