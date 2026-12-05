-- 목적: 매장 게시판(공지·매장 변경·건의·자유)과 댓글, 사진, 읽음, 게시판 알림을 만든다.
-- 정책 문서: docs/intent/매장-게시판과-푸시.md(사용자 확정 2026-12-05), docs/intent/점장-권한.md(서버가 기준, 화면은 숨기기만).
-- 바꾸는 것:
--   1) 새 표: boards(범위 칸 scope — 지금은 'store'만), board_posts, board_photos, board_post_reads, board_comments.
--      다섯 표 모두 RLS를 켜고 클라이언트 역할 권한을 주지 않는다. 읽기·쓰기는 아래 SECURITY DEFINER RPC로만 한다.
--   2) 사진 버킷 board-photos(비공개, 10MB, jpeg). 경로 <set_id>/<photo_id>.jpg는 서버(reserve_board_photos)가 정한다.
--      읽기는 그 사진 묶음을 쓰는 글을 볼 수 있는 사람만, 쓰기는 자리를 잡은 본인이 글에 붙이기 전까지만.
--   3) notifications: 칸 recipient_user_id·board_post_id·board_comment_id·push_claimed_at 추가, category에 'board' 추가.
--      게시판 알림은 받는 사람마다 한 줄씩 만들고(읽음이 사람마다 따로), 받는 사람 본인만 본다(RESTRICTIVE 정책).
--      클라이언트는 게시판 알림을 만들거나 지우지 못하고 is_read만 바꾼다(트리거).
--   4) notification_user_settings.setting_key에 board_notice·board_suggest·board_change·board_comment 추가.
--      꺼 둔 사람에게는 알림 줄을 만들지 않는다(앱 알림·푸시 둘 다 안 감).
--   5) auth.users 삭제 전 트리거: 탈퇴한 사람의 글·댓글 이름을 '탈퇴한 사용자'로 바꾸고 작성자 연결을 끊는다(글은 남는다).
-- 바꾸지 않는 것: 기존 알림 줄·정책·가드 트리거(guard_attendance_notification_write), 권한 함수(is_store_member 등), 다른 버킷.
-- 권한 요약(모두 RPC 안에서 판정):
--   - 읽기: 그 매장의 사장 또는 현재 멤버(퇴사자·대기 계정·삭제 대기 매장은 BOARD_ACCESS_DENIED).
--   - 공지 쓰기: 사장·점장만. 공지는 받는 사람(모두/직원만/파트타이머만)과 사장·점장·글쓴이만 본다.
--   - '사장·점장만 보기' 건의: 글쓴이와 사장·점장만 본다. 숨긴 글·댓글: 글쓴이와 사장·점장만 본다.
--   - 고치기·지우기: 글쓴이 본인, 글쓴이가 매장을 떠났거나 탈퇴했으면 사장. 숨기기·되돌리기: 사장·점장.
--   - 댓글: 원글을 볼 수 있는 사람만. 숨긴 글·댓글 허용을 끈 공지에는 새 댓글을 달 수 없다.
-- 오류(고정 코드): BOARD_ACCESS_DENIED·BOARD_FORBIDDEN(42501), BOARD_POST_NOT_FOUND·BOARD_COMMENT_NOT_FOUND(P0002),
--   BOARD_INVALID·BOARD_COMMENTS_CLOSED·BOARD_PHOTO_LIMIT(22023).
-- 잠금: notifications에 칸·제약·FK·정책·트리거를 더하면서 짧은 ACCESS EXCLUSIVE 잠금, auth.users에 트리거 추가.
--   5초 안에 못 잡으면 멈춘다(다시 실행하면 된다). 자료 변경·백필 없음.
-- 선행 파일: 20260910_notifications, 20261021_member_request_notifications(category 제약), 20261117150000_role_model_core(store_managers),
--   20261204130000_notify_clean_permissions(notification_user_settings), 20261204233000_resigned_member_access(is_current_store_member).
-- 적용 순서: 이 파일 → 20261205151000_push_tokens.sql. 앱·Edge Function(board-push) 배포보다 먼저 적용한다.
-- 재실행: 표·색인은 IF NOT EXISTS, 함수는 CREATE OR REPLACE, 정책·트리거·제약은 DROP IF EXISTS 뒤 다시 만든다.
-- 되돌리기: 새 보정 파일로 notifications의 새 칸·정책·트리거와 board_* 표, 버킷 정책을 지운다(글이 있으면 함께 사라진다).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. 표 ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.boards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- 지금은 매장 게시판만. 나중에 업장 간 공유(커뮤니티)를 더할 때 값을 늘린다.
  scope text NOT NULL DEFAULT 'store' CHECK (scope IN ('store')),
  store_id uuid REFERENCES public.stores(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT boards_store_scope CHECK (scope <> 'store' OR store_id IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS boards_store_unique ON public.boards (store_id) WHERE scope = 'store';

CREATE TABLE IF NOT EXISTS public.board_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id uuid NOT NULL REFERENCES public.boards(id) ON DELETE CASCADE,
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('notice', 'change', 'suggest', 'free')),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 60),
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 4000),
  -- 탈퇴하면 NULL(이름은 트리거가 '탈퇴한 사용자'로 바꾼다). 퇴사는 그대로 둔다.
  author_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  author_name text NOT NULL,
  author_role text NOT NULL CHECK (author_role IN ('owner', 'manager', 'employee', 'part_timer')),
  audience text NOT NULL DEFAULT 'all' CHECK (audience IN ('all', 'staff', 'part_timer')),
  is_pinned boolean NOT NULL DEFAULT false,
  must_confirm boolean NOT NULL DEFAULT false,
  admin_only boolean NOT NULL DEFAULT false,
  allow_comments boolean NOT NULL DEFAULT true,
  -- 한 번의 올리기(여러 매장 공지 포함)를 묶는다. 앱이 만든 요청 ID라서 응답을 못 받고 다시 보내도 글이 두 번 생기지 않는다.
  batch_id uuid NOT NULL,
  photo_set_id uuid,
  hidden_at timestamptz,
  hidden_by uuid,
  deleted_at timestamptz,
  edited_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT board_posts_batch_store UNIQUE (batch_id, store_id),
  CONSTRAINT board_posts_notice_options CHECK (kind = 'notice' OR (audience = 'all' AND NOT is_pinned AND NOT must_confirm AND allow_comments)),
  CONSTRAINT board_posts_admin_only_suggest CHECK (kind = 'suggest' OR NOT admin_only)
);
CREATE INDEX IF NOT EXISTS board_posts_store_recent ON public.board_posts (store_id, created_at DESC, id DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS board_posts_photo_set ON public.board_posts (photo_set_id) WHERE photo_set_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS board_posts_author ON public.board_posts (author_id) WHERE author_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.board_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  set_id uuid NOT NULL,
  position smallint NOT NULL CHECK (position BETWEEN 0 AND 9),
  -- pending: 자리만 잡음(올리는 중) → ready: 글에 붙음 → removed: 글이 지워져 파일을 치울 차례
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready', 'removed')),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  removed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT board_photos_set_position UNIQUE (set_id, position)
);
CREATE INDEX IF NOT EXISTS board_photos_pending_owner ON public.board_photos (created_by, created_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS board_photos_creator ON public.board_photos (created_by) WHERE created_by IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.board_post_reads (
  post_id uuid NOT NULL REFERENCES public.board_posts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  read_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  PRIMARY KEY (post_id, user_id)
);
CREATE INDEX IF NOT EXISTS board_post_reads_user ON public.board_post_reads (user_id);

CREATE TABLE IF NOT EXISTS public.board_comments (
  -- 앱이 만든 ID(요청 ID). 응답을 못 받고 다시 보내도 댓글이 두 번 생기지 않는다.
  id uuid PRIMARY KEY,
  post_id uuid NOT NULL REFERENCES public.board_posts(id) ON DELETE CASCADE,
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  -- 대댓글은 한 단계: 답글의 parent_id는 늘 맨 위 댓글이다. 답글에 다시 답하면 mention_*에 상대를 적는다.
  parent_id uuid REFERENCES public.board_comments(id) ON DELETE CASCADE,
  mention_user_id uuid,
  mention_name text,
  author_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  author_name text NOT NULL,
  author_role text NOT NULL CHECK (author_role IN ('owner', 'manager', 'employee', 'part_timer')),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
  hidden_at timestamptz,
  hidden_by uuid,
  deleted_at timestamptz,
  edited_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS board_comments_post ON public.board_comments (post_id, created_at, id);
CREATE INDEX IF NOT EXISTS board_comments_parent ON public.board_comments (parent_id) WHERE parent_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS board_comments_author ON public.board_comments (author_id) WHERE author_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS board_comments_mention ON public.board_comments (mention_user_id) WHERE mention_user_id IS NOT NULL;

ALTER TABLE public.boards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.board_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.board_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.board_post_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.board_comments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.boards, public.board_posts, public.board_photos, public.board_post_reads, public.board_comments
  FROM PUBLIC, anon, authenticated;

-- ── 2. 알림 표 넓히기 ──────────────────────────────────────────────────
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS recipient_user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS board_post_id uuid REFERENCES public.board_posts(id) ON DELETE CASCADE;
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS board_comment_id uuid REFERENCES public.board_comments(id) ON DELETE CASCADE;
-- 푸시 발송 함수가 가져간 시각. NULL이면 아직 휴대폰 알림을 보내지 않은 줄이다.
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS push_claimed_at timestamptz;
CREATE INDEX IF NOT EXISTS notifications_board_recipient ON public.notifications (recipient_user_id, store_id) WHERE category = 'board';
CREATE INDEX IF NOT EXISTS notifications_board_post ON public.notifications (board_post_id) WHERE board_post_id IS NOT NULL;
-- 계정이 지워질 때(ON DELETE CASCADE) 받는 사람으로 바로 찾는다.
CREATE INDEX IF NOT EXISTS notifications_recipient ON public.notifications (recipient_user_id) WHERE recipient_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS notifications_board_comment ON public.notifications (board_comment_id) WHERE board_comment_id IS NOT NULL;

ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_category_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_category_check
  CHECK (category IN ('attendance', 'stock', 'sales', 'members', 'board'));
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_board_shape;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_board_shape CHECK (
  (category = 'board' AND recipient_user_id IS NOT NULL AND board_post_id IS NOT NULL)
  OR (category <> 'board' AND recipient_user_id IS NULL AND board_post_id IS NULL AND board_comment_id IS NULL AND push_claimed_at IS NULL));

-- 게시판 알림은 받는 사람 본인만 읽고 '읽음'으로 바꾼다. 다른 종류는 지금 정책 그대로다.
DROP POLICY IF EXISTS board_notification_recipient_gate ON public.notifications;
CREATE POLICY board_notification_recipient_gate ON public.notifications AS RESTRICTIVE FOR ALL
  USING (category <> 'board' OR recipient_user_id = (SELECT auth.uid()))
  WITH CHECK (category <> 'board' OR recipient_user_id = (SELECT auth.uid()));

-- 클라이언트는 게시판 알림을 만들거나 지우지 못하고, is_read 말고는 고치지 못한다(서버 RPC만 만든다).
CREATE OR REPLACE FUNCTION public.guard_board_notification_write() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    IF TG_OP = 'DELETE' THEN
      IF OLD.category = 'board' THEN RAISE EXCEPTION 'NOTIFICATION_SERVER_OWNED' USING ERRCODE = '42501'; END IF;
    ELSIF TG_OP = 'INSERT' THEN
      IF NEW.category = 'board' OR NEW.recipient_user_id IS NOT NULL OR NEW.board_post_id IS NOT NULL
        OR NEW.board_comment_id IS NOT NULL OR NEW.push_claimed_at IS NOT NULL THEN
        RAISE EXCEPTION 'NOTIFICATION_SERVER_OWNED' USING ERRCODE = '42501'; END IF;
    ELSIF OLD.category = 'board' OR NEW.category = 'board' OR NEW.recipient_user_id IS NOT NULL OR NEW.board_post_id IS NOT NULL
      OR NEW.board_comment_id IS NOT NULL OR NEW.push_claimed_at IS NOT NULL THEN
      IF to_jsonb(NEW) - 'is_read' IS DISTINCT FROM to_jsonb(OLD) - 'is_read' THEN
        RAISE EXCEPTION 'NOTIFICATION_SERVER_OWNED' USING ERRCODE = '42501'; END IF;
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_board_notification_write() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS guard_board_notification_write ON public.notifications;
CREATE TRIGGER guard_board_notification_write BEFORE INSERT OR UPDATE OR DELETE ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.guard_board_notification_write();

ALTER TABLE public.notification_user_settings DROP CONSTRAINT IF EXISTS notification_user_settings_setting_key_check;
ALTER TABLE public.notification_user_settings ADD CONSTRAINT notification_user_settings_setting_key_check
  CHECK (setting_key IN ('stock_low', 'attendance', 'member_requests', 'board_notice', 'board_suggest', 'board_change', 'board_comment'));

-- ── 3. 안쪽 판정 함수(private, 클라이언트가 직접 부르지 못한다) ──────────────────
-- 이 매장에서의 역할. 사장 → 점장 → 파트타이머 → 직원. 매장 사람이 아니면(퇴사·대기·삭제 대기 매장) NULL.
CREATE OR REPLACE FUNCTION private.board_role_of(p_store_id uuid, p_user_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT CASE
    WHEN p_user_id IS NULL THEN NULL
    WHEN EXISTS (SELECT 1 FROM public.stores s WHERE s.id = p_store_id AND s.owner_id = p_user_id AND s.deleted_at IS NULL) THEN 'owner'
    WHEN NOT private.is_current_store_member(p_store_id, p_user_id) THEN NULL
    WHEN EXISTS (SELECT 1 FROM private.store_managers sm JOIN public.employees e ON e.id = sm.employee_id AND e.is_active
                 WHERE sm.store_id = p_store_id AND sm.user_id = p_user_id) THEN 'manager'
    WHEN EXISTS (SELECT 1 FROM public.employees e WHERE e.store_id = p_store_id AND e.user_id = p_user_id AND e.is_active
                 AND e.employment_type = 'part_time') THEN 'part_timer'
    ELSE 'employee' END;
$$;

-- 글·댓글에 남길 이름: 직원 이름 → 참여 신청 이름 → 계정 이름.
CREATE OR REPLACE FUNCTION private.board_display_name(p_store_id uuid, p_user_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT COALESCE(
    (SELECT NULLIF(btrim(e.name), '') FROM public.employees e WHERE e.store_id = p_store_id AND e.user_id = p_user_id
      ORDER BY e.is_active DESC, e.created_at DESC LIMIT 1),
    (SELECT NULLIF(btrim(m.applicant_name), '') FROM public.store_members m WHERE m.store_id = p_store_id AND m.user_id = p_user_id LIMIT 1),
    (SELECT NULLIF(btrim(COALESCE(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name')), '') FROM auth.users u WHERE u.id = p_user_id),
    '이름 없음');
$$;

-- 지금 이 매장에 있는 사람들(사장 + 현재 멤버).
CREATE OR REPLACE FUNCTION private.board_store_people(p_store_id uuid)
RETURNS TABLE(user_id uuid, name text, role text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  WITH ids AS (
    SELECT s.owner_id AS user_id FROM public.stores s WHERE s.id = p_store_id AND s.deleted_at IS NULL
    UNION
    SELECT m.user_id FROM public.store_members m WHERE m.store_id = p_store_id AND m.status = 'approved')
  SELECT i.user_id, private.board_display_name(p_store_id, i.user_id), r.role
  FROM ids i CROSS JOIN LATERAL (SELECT private.board_role_of(p_store_id, i.user_id) AS role) r
  WHERE i.user_id IS NOT NULL AND r.role IS NOT NULL;
$$;

-- 호출자의 역할을 돌려주고, 매장 사람이 아니면 멈춘다.
CREATE OR REPLACE FUNCTION private.board_require_role(p_store_id uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_role text;
BEGIN
  v_role := private.board_role_of(p_store_id, auth.uid());
  IF v_role IS NULL THEN RAISE EXCEPTION 'BOARD_ACCESS_DENIED' USING ERRCODE = '42501'; END IF;
  RETURN v_role;
END $$;

-- 이 사람이 이 글을 볼 수 있는지. p_role은 그 매장에서의 역할(NULL이면 못 본다).
CREATE OR REPLACE FUNCTION private.board_post_visible(p public.board_posts, p_uid uuid, p_role text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT COALESCE(
    p_uid IS NOT NULL AND p_role IS NOT NULL AND p.deleted_at IS NULL
    AND (p.hidden_at IS NULL OR COALESCE(p.author_id = p_uid, false) OR p_role IN ('owner', 'manager'))
    AND (NOT p.admin_only OR COALESCE(p.author_id = p_uid, false) OR p_role IN ('owner', 'manager'))
    AND (p.kind <> 'notice' OR p.audience = 'all' OR p_role IN ('owner', 'manager') OR COALESCE(p.author_id = p_uid, false)
      OR (p.audience = 'staff' AND p_role = 'employee') OR (p.audience = 'part_timer' AND p_role = 'part_timer')),
    false);
$$;

-- 공지를 받는 사람인지(글쓴이는 빼고, 받는 사람 범위에 든 역할만). '확인했어요'와 읽은 사람 현황의 기준.
CREATE OR REPLACE FUNCTION private.board_post_is_recipient(p public.board_posts, p_uid uuid, p_role text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT COALESCE(
    p_uid IS NOT NULL AND p_role IS NOT NULL AND p.kind = 'notice' AND p.author_id IS DISTINCT FROM p_uid
    AND (p.audience = 'all' OR (p.audience = 'staff' AND p_role = 'employee') OR (p.audience = 'part_timer' AND p_role = 'part_timer')),
    false);
$$;

-- 고치기·지우기 권한: 글쓴이 본인. 글쓴이가 매장을 떠났거나 탈퇴했으면 사장.
CREATE OR REPLACE FUNCTION private.board_can_remove(p_store_id uuid, p_author_id uuid, p_uid uuid, p_role text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT COALESCE(p_role IS NOT NULL AND (
    COALESCE(p_author_id = p_uid, false)
    OR (p_role = 'owner' AND (p_author_id IS NULL OR private.board_role_of(p_store_id, p_author_id) IS NULL))), false);
$$;

CREATE OR REPLACE FUNCTION private.board_pref_enabled(p_store_id uuid, p_user_id uuid, p_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT NOT EXISTS (SELECT 1 FROM public.notification_user_settings s
    WHERE s.store_id = p_store_id AND s.user_id = p_user_id AND s.setting_key = p_key AND NOT s.enabled);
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
    'comment_count', (SELECT count(*) FROM public.board_comments c WHERE c.post_id = p.id AND c.deleted_at IS NULL AND c.hidden_at IS NULL))
  FROM (SELECT 1) one LEFT JOIN public.board_post_reads r ON r.post_id = p.id AND r.user_id = p_uid;
$$;

-- 댓글 묶음. 지운 댓글·남이 못 보는 숨긴 댓글은 답글이 있을 때만 자리 표시(본문 없이)로 남는다.
CREATE OR REPLACE FUNCTION private.board_comments_json(p public.board_posts, p_uid uuid, p_role text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  WITH c AS (
    SELECT c.id, c.parent_id, c.created_at, c.deleted_at,
      (c.deleted_at IS NULL AND (c.hidden_at IS NULL OR COALESCE(c.author_id = p_uid, false) OR p_role IN ('owner', 'manager'))) AS shown,
      jsonb_build_object(
        'id', c.id, 'state', 'visible', 'author_id', c.author_id, 'author_name', c.author_name, 'author_role', c.author_role,
        'body', c.body, 'mention_name', c.mention_name, 'created_at', c.created_at, 'edited_at', c.edited_at,
        'hidden', c.hidden_at IS NOT NULL, 'is_mine', COALESCE(c.author_id = p_uid, false),
        'can_edit', x.can_rm, 'can_delete', x.can_rm,
        'can_hide', p_role IN ('owner', 'manager')) AS j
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

-- 글이 올라왔을 때 받는 사람마다 알림 한 줄. 꺼 둔 사람과 글쓴이는 뺀다. 자유 글은 알림이 없다.
CREATE OR REPLACE FUNCTION private.board_notify_post(p public.board_posts) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_key text; v_type text; v_title text;
BEGIN
  IF p.kind = 'free' THEN RETURN; END IF;
  v_key := CASE p.kind WHEN 'notice' THEN 'board_notice' WHEN 'suggest' THEN 'board_suggest' ELSE 'board_change' END;
  v_type := v_key;
  v_title := CASE WHEN p.kind = 'notice' AND p.must_confirm THEN '꼭 확인할 공지가 올라왔어요'
    WHEN p.kind = 'notice' THEN '새 공지가 올라왔어요'
    WHEN p.kind = 'suggest' THEN '새 건의가 올라왔어요'
    ELSE '매장에서 바뀐 것이 있어요' END;
  INSERT INTO public.notifications (store_id, category, type, title, message, dedupe_key, recipient_user_id, board_post_id)
  SELECT p.store_id, 'board', v_type, v_title, p.title, 'board:post:' || p.id::text || ':' || sp.user_id::text, sp.user_id, p.id
  FROM private.board_store_people(p.store_id) sp
  WHERE sp.user_id IS DISTINCT FROM p.author_id
    AND CASE p.kind
      WHEN 'notice' THEN private.board_post_is_recipient(p, sp.user_id, sp.role)
      WHEN 'suggest' THEN sp.role IN ('owner', 'manager')
      ELSE true END
    AND private.board_pref_enabled(p.store_id, sp.user_id, v_key)
  ON CONFLICT (store_id, dedupe_key) DO NOTHING;
END $$;

-- 글이 숨겨지거나 받는 사람이 바뀌어 더는 볼 수 없게 된 사람의 알림을 치운다.
CREATE OR REPLACE FUNCTION private.board_prune_notifications(p public.board_posts) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  DELETE FROM public.notifications n
  WHERE n.category = 'board' AND n.board_post_id = p.id
    AND NOT private.board_post_visible(p, n.recipient_user_id, private.board_role_of(p.store_id, n.recipient_user_id));
$$;

REVOKE ALL ON FUNCTION private.board_role_of(uuid, uuid), private.board_display_name(uuid, uuid), private.board_store_people(uuid),
  private.board_require_role(uuid), private.board_post_visible(public.board_posts, uuid, text),
  private.board_post_is_recipient(public.board_posts, uuid, text), private.board_can_remove(uuid, uuid, uuid, text),
  private.board_pref_enabled(uuid, uuid, text), private.board_post_json(public.board_posts, uuid, text),
  private.board_comments_json(public.board_posts, uuid, text), private.board_notify_post(public.board_posts),
  private.board_prune_notifications(public.board_posts)
  FROM PUBLIC, anon, authenticated, service_role;

-- ── 4. 읽기 RPC ───────────────────────────────────────────────────────
-- 목록: 고정 공지(맨 위, 첫 쪽에만) + 최근 글. p_before는 앞 쪽 마지막 글의 created_at.
CREATE OR REPLACE FUNCTION public.list_board_posts(p_store_id uuid, p_kind text DEFAULT NULL, p_before timestamptz DEFAULT NULL, p_limit integer DEFAULT 30)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_uid uuid := auth.uid(); v_role text; v_limit integer; v_pinned jsonb; v_posts jsonb; v_more boolean;
BEGIN
  v_role := private.board_require_role(p_store_id);
  IF p_kind IS NOT NULL AND p_kind NOT IN ('notice', 'change', 'suggest', 'free') THEN
    RAISE EXCEPTION 'BOARD_INVALID' USING ERRCODE = '22023'; END IF;
  v_limit := LEAST(GREATEST(COALESCE(p_limit, 30), 1), 50);

  SELECT COALESCE(jsonb_agg(private.board_post_json(p, v_uid, v_role) ORDER BY p.created_at DESC, p.id DESC), '[]'::jsonb) INTO v_pinned
  FROM public.board_posts p
  WHERE p.store_id = p_store_id AND p.deleted_at IS NULL AND p.is_pinned AND p.hidden_at IS NULL AND p_before IS NULL
    AND (p_kind IS NULL OR p_kind = 'notice') AND private.board_post_visible(p, v_uid, v_role);

  WITH page AS (
    SELECT p, row_number() OVER (ORDER BY p.created_at DESC, p.id DESC) AS rn
    FROM public.board_posts p
    WHERE p.store_id = p_store_id AND p.deleted_at IS NULL AND NOT (p.is_pinned AND p.hidden_at IS NULL)
      AND (p_kind IS NULL OR p.kind = p_kind) AND (p_before IS NULL OR p.created_at < p_before)
      AND private.board_post_visible(p, v_uid, v_role)
    ORDER BY p.created_at DESC, p.id DESC LIMIT v_limit + 1)
  SELECT COALESCE(jsonb_agg(private.board_post_json(page.p, v_uid, v_role) ORDER BY page.rn) FILTER (WHERE page.rn <= v_limit), '[]'::jsonb),
    COALESCE(bool_or(page.rn > v_limit), false)
  INTO v_posts, v_more FROM page;

  RETURN jsonb_build_object('pinned', v_pinned, 'posts', v_posts, 'has_more', v_more, 'role', v_role);
END $$;

-- 홈 카드·더보기 타일용: 안 읽은 새 글 수(최근 30일, 내 글 제외)와 아직 확인하지 않은 '꼭 확인' 공지.
CREATE OR REPLACE FUNCTION public.get_board_summary(p_store_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_uid uuid := auth.uid(); v_role text; v_unread integer; v_must jsonb;
BEGIN
  v_role := private.board_require_role(p_store_id);
  SELECT count(*) INTO v_unread FROM public.board_posts p
  WHERE p.store_id = p_store_id AND p.deleted_at IS NULL AND p.created_at > now() - interval '30 days' AND p.hidden_at IS NULL
    AND p.author_id IS DISTINCT FROM v_uid AND private.board_post_visible(p, v_uid, v_role)
    AND NOT EXISTS (SELECT 1 FROM public.board_post_reads r WHERE r.post_id = p.id AND r.user_id = v_uid);
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'created_at', p.created_at) ORDER BY p.created_at DESC), '[]'::jsonb)
  INTO v_must FROM public.board_posts p
  WHERE p.store_id = p_store_id AND p.deleted_at IS NULL AND p.must_confirm AND p.hidden_at IS NULL
    AND private.board_post_visible(p, v_uid, v_role) AND private.board_post_is_recipient(p, v_uid, v_role)
    AND NOT EXISTS (SELECT 1 FROM public.board_post_reads r WHERE r.post_id = p.id AND r.user_id = v_uid AND r.confirmed_at IS NOT NULL);
  RETURN jsonb_build_object('unread_count', v_unread, 'must_confirm', v_must);
END $$;

-- 글 한 건(본문·사진·댓글 포함). 열면 읽음으로 남기고, 이 글에서 온 내 알림도 읽음으로 바꾼다.
-- 볼 수 없는 글과 없는 글은 같은 오류를 낸다(있는지 알려 주지 않는다).
CREATE OR REPLACE FUNCTION public.get_board_post(p_post_id uuid, p_mark_read boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_uid uuid := auth.uid(); p public.board_posts; v_role text; v_admin boolean; v_readers jsonb := NULL;
BEGIN
  SELECT * INTO p FROM public.board_posts WHERE id = p_post_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'BOARD_POST_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  v_role := private.board_role_of(p.store_id, v_uid);
  IF NOT private.board_post_visible(p, v_uid, v_role) THEN RAISE EXCEPTION 'BOARD_POST_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  v_admin := v_role IN ('owner', 'manager');

  IF COALESCE(p_mark_read, true) THEN
    IF p.author_id IS DISTINCT FROM v_uid THEN
      INSERT INTO public.board_post_reads (post_id, user_id) VALUES (p.id, v_uid) ON CONFLICT DO NOTHING;
    END IF;
    UPDATE public.notifications SET is_read = true
    WHERE category = 'board' AND board_post_id = p.id AND recipient_user_id = v_uid AND NOT is_read;
  END IF;

  IF p.kind = 'notice' AND v_admin THEN
    SELECT jsonb_build_object('total', count(*), 'read', count(r.post_id), 'confirmed', count(r.confirmed_at)) INTO v_readers
    FROM private.board_store_people(p.store_id) sp
    LEFT JOIN public.board_post_reads r ON r.post_id = p.id AND r.user_id = sp.user_id
    WHERE private.board_post_is_recipient(p, sp.user_id, sp.role);
  END IF;

  RETURN private.board_post_json(p, v_uid, v_role) || jsonb_build_object(
    'body', p.body,
    'photos', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', ph.id, 'path', ph.set_id::text || '/' || ph.id::text || '.jpg') ORDER BY ph.position), '[]'::jsonb)
      FROM public.board_photos ph WHERE ph.set_id = p.photo_set_id AND ph.status = 'ready'),
    'comments', private.board_comments_json(p, v_uid, v_role),
    'can_edit', private.board_can_remove(p.store_id, p.author_id, v_uid, v_role) AND (p.kind <> 'notice' OR v_role IN ('owner', 'manager')),
    'can_delete', private.board_can_remove(p.store_id, p.author_id, v_uid, v_role),
    'can_hide', v_admin,
    'can_comment', p.allow_comments AND p.hidden_at IS NULL,
    'readers', v_readers, 'role', v_role);
END $$;

-- 공지를 받은 사람과 읽음·확인 시각. 사장·점장만.
CREATE OR REPLACE FUNCTION public.get_board_post_readers(p_post_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_uid uuid := auth.uid(); p public.board_posts; v_role text;
BEGIN
  SELECT * INTO p FROM public.board_posts WHERE id = p_post_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'BOARD_POST_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  v_role := private.board_role_of(p.store_id, v_uid);
  IF NOT private.board_post_visible(p, v_uid, v_role) THEN RAISE EXCEPTION 'BOARD_POST_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  IF v_role NOT IN ('owner', 'manager') OR p.kind <> 'notice' THEN RAISE EXCEPTION 'BOARD_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT COALESCE(jsonb_agg(jsonb_build_object('user_id', sp.user_id, 'name', sp.name, 'role', sp.role,
      'read_at', r.read_at, 'confirmed_at', r.confirmed_at) ORDER BY sp.name, sp.user_id), '[]'::jsonb)
    FROM private.board_store_people(p.store_id) sp
    LEFT JOIN public.board_post_reads r ON r.post_id = p.id AND r.user_id = sp.user_id
    WHERE private.board_post_is_recipient(p, sp.user_id, sp.role));
END $$;

-- ── 5. 글 쓰기 RPC ─────────────────────────────────────────────────────
-- '확인했어요'. 받는 사람만 누를 수 있고, 여러 번 눌러도 처음 시각이 남는다.
CREATE OR REPLACE FUNCTION public.confirm_board_post(p_post_id uuid)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_uid uuid := auth.uid(); p public.board_posts; v_role text; v_at timestamptz;
BEGIN
  SELECT * INTO p FROM public.board_posts WHERE id = p_post_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'BOARD_POST_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  v_role := private.board_role_of(p.store_id, v_uid);
  IF NOT private.board_post_visible(p, v_uid, v_role) THEN RAISE EXCEPTION 'BOARD_POST_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  IF NOT p.must_confirm OR NOT private.board_post_is_recipient(p, v_uid, v_role) THEN
    RAISE EXCEPTION 'BOARD_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.board_post_reads (post_id, user_id, confirmed_at) VALUES (p.id, v_uid, now())
  ON CONFLICT (post_id, user_id) DO UPDATE SET confirmed_at = COALESCE(public.board_post_reads.confirmed_at, excluded.confirmed_at)
  RETURNING confirmed_at INTO v_at;
  RETURN v_at;
END $$;

-- 사진 자리 잡기: 올릴 경로를 서버가 정해 돌려준다. 글 하나에 10장까지.
CREATE OR REPLACE FUNCTION public.reserve_board_photos(p_store_id uuid, p_count integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_uid uuid := auth.uid(); v_set uuid := gen_random_uuid(); v_photos jsonb;
BEGIN
  PERFORM private.board_require_role(p_store_id);
  IF p_count IS NULL OR p_count < 1 OR p_count > 10 THEN RAISE EXCEPTION 'BOARD_PHOTO_LIMIT' USING ERRCODE = '22023'; END IF;
  -- 붙이지 않은 자리를 끝없이 잡지 못하게 한다.
  IF (SELECT count(*) FROM public.board_photos ph WHERE ph.created_by = v_uid AND ph.status = 'pending'
        AND ph.created_at > now() - interval '1 hour') + p_count > 60 THEN
    RAISE EXCEPTION 'BOARD_PHOTO_LIMIT' USING ERRCODE = '22023'; END IF;
  WITH ins AS (
    INSERT INTO public.board_photos (set_id, position, created_by)
    SELECT v_set, g - 1, v_uid FROM generate_series(1, p_count) g RETURNING id, position)
  SELECT jsonb_agg(jsonb_build_object('id', ins.id, 'path', v_set::text || '/' || ins.id::text || '.jpg') ORDER BY ins.position)
  INTO v_photos FROM ins;
  RETURN jsonb_build_object('set_id', v_set, 'photos', v_photos);
END $$;

-- 글 올리기. 공지는 여러 매장에 한 번에(매장마다 글 한 건, 전부 되거나 전부 안 되거나), 그 밖의 글은 매장 한 곳에만.
-- p_request_id가 같은 요청이 다시 오면 처음 만든 글을 그대로 돌려준다(알림도 다시 만들지 않는다).
CREATE OR REPLACE FUNCTION public.create_board_posts(
  p_request_id uuid, p_store_ids uuid[], p_kind text, p_title text, p_body text,
  p_audience text DEFAULT 'all', p_is_pinned boolean DEFAULT false, p_must_confirm boolean DEFAULT false,
  p_admin_only boolean DEFAULT false, p_allow_comments boolean DEFAULT true, p_photo_set_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_uid uuid := auth.uid(); v_ids uuid[]; v_store uuid; v_role text; v_board uuid; v_post public.board_posts;
  v_title text := btrim(COALESCE(p_title, '')); v_body text := btrim(COALESCE(p_body, '')); v_notice boolean := p_kind = 'notice';
  v_stores uuid[]; v_out jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'BOARD_ACCESS_DENIED' USING ERRCODE = '42501'; END IF;
  IF p_request_id IS NULL OR p_kind IS NULL OR p_kind NOT IN ('notice', 'change', 'suggest', 'free')
    OR char_length(v_title) NOT BETWEEN 1 AND 60 OR char_length(v_body) > 4000
    OR COALESCE(p_audience, 'all') NOT IN ('all', 'staff', 'part_timer') THEN
    RAISE EXCEPTION 'BOARD_INVALID' USING ERRCODE = '22023'; END IF;
  SELECT array_agg(DISTINCT s) INTO v_stores FROM unnest(p_store_ids) s WHERE s IS NOT NULL;
  IF v_stores IS NULL OR cardinality(v_stores) > 20 OR (NOT v_notice AND cardinality(v_stores) <> 1) THEN
    RAISE EXCEPTION 'BOARD_INVALID' USING ERRCODE = '22023'; END IF;

  -- 같은 요청이 다시 온 경우(응답 유실 뒤 재시도). 겹쳐 온 요청은 줄을 세워, 뒤에 온 쪽이 앞의 결과를 그대로 받게 한다.
  PERFORM pg_advisory_xact_lock(hashtextextended('board_post:' || p_request_id::text, 0));
  SELECT array_agg(bp.id) INTO v_ids FROM public.board_posts bp WHERE bp.batch_id = p_request_id;
  IF v_ids IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.board_posts bp WHERE bp.batch_id = p_request_id AND bp.author_id IS DISTINCT FROM v_uid) THEN
      RAISE EXCEPTION 'BOARD_INVALID' USING ERRCODE = '22023'; END IF;
    RETURN jsonb_build_object('post_ids', to_jsonb(v_ids), 'reused', true);
  END IF;

  -- 권한을 먼저 모든 매장에서 확인한다(하나라도 안 되면 아무 글도 만들지 않는다).
  FOREACH v_store IN ARRAY v_stores LOOP
    v_role := private.board_require_role(v_store);
    IF v_notice AND v_role NOT IN ('owner', 'manager') THEN RAISE EXCEPTION 'BOARD_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  END LOOP;

  -- 사진 묶음: 내가 자리를 잡았고 아직 어느 글에도 붙지 않은 것만. 실제로 올라온 파일만 붙이고 나머지 자리는 지운다.
  IF p_photo_set_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.board_photos ph WHERE ph.set_id = p_photo_set_id)
      OR EXISTS (SELECT 1 FROM public.board_photos ph WHERE ph.set_id = p_photo_set_id
        AND (ph.created_by IS DISTINCT FROM v_uid OR ph.status <> 'pending'))
      OR EXISTS (SELECT 1 FROM public.board_posts bp WHERE bp.photo_set_id = p_photo_set_id) THEN
      RAISE EXCEPTION 'BOARD_INVALID' USING ERRCODE = '22023'; END IF;
    DELETE FROM public.board_photos ph WHERE ph.set_id = p_photo_set_id AND NOT EXISTS (
      SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'board-photos' AND o.name = ph.set_id::text || '/' || ph.id::text || '.jpg');
    UPDATE public.board_photos ph SET status = 'ready' WHERE ph.set_id = p_photo_set_id;
  END IF;

  FOREACH v_store IN ARRAY v_stores LOOP
    v_role := private.board_role_of(v_store, v_uid);
    INSERT INTO public.boards (scope, store_id) VALUES ('store', v_store) ON CONFLICT (store_id) WHERE scope = 'store' DO NOTHING;
    SELECT b.id INTO v_board FROM public.boards b WHERE b.scope = 'store' AND b.store_id = v_store;
    INSERT INTO public.board_posts (board_id, store_id, kind, title, body, author_id, author_name, author_role,
      audience, is_pinned, must_confirm, admin_only, allow_comments, batch_id, photo_set_id)
    VALUES (v_board, v_store, p_kind, v_title, v_body, v_uid, private.board_display_name(v_store, v_uid), v_role,
      CASE WHEN v_notice THEN COALESCE(p_audience, 'all') ELSE 'all' END,
      v_notice AND COALESCE(p_is_pinned, false), v_notice AND COALESCE(p_must_confirm, false),
      p_kind = 'suggest' AND COALESCE(p_admin_only, false),
      NOT v_notice OR COALESCE(p_allow_comments, true), p_request_id, p_photo_set_id)
    RETURNING * INTO v_post;
    PERFORM private.board_notify_post(v_post);
    v_out := v_out || to_jsonb(v_post.id);
  END LOOP;
  RETURN jsonb_build_object('post_ids', v_out, 'reused', false);
END $$;

-- 글 고치기: 글쓴이 본인, 글쓴이가 매장을 떠났거나 탈퇴했으면 사장. 종류와 사진은 바꾸지 않는다.
-- 남의 글을 고치는 사장은 건의의 '사장·점장만 보기'를 바꾸지 못한다(떠난 사람이 비공개로 쓴 글이 공개되지 않게).
-- 받는 사람이 좁아지면 못 보게 된 사람의 알림을 치운다.
CREATE OR REPLACE FUNCTION public.update_board_post(
  p_post_id uuid, p_title text, p_body text, p_audience text DEFAULT 'all', p_is_pinned boolean DEFAULT false,
  p_must_confirm boolean DEFAULT false, p_admin_only boolean DEFAULT false, p_allow_comments boolean DEFAULT true)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_uid uuid := auth.uid(); p public.board_posts; v_role text;
  v_title text := btrim(COALESCE(p_title, '')); v_body text := btrim(COALESCE(p_body, '')); v_notice boolean;
BEGIN
  -- 글 한 건의 지우기·숨기기·고치기와 댓글 쓰기를 줄 세운다(행 잠금 대신 써서 탈퇴 처리와 서로 기다리지 않게 한다).
  PERFORM pg_advisory_xact_lock(hashtextextended('board_post_row:' || p_post_id::text, 0));
  SELECT * INTO p FROM public.board_posts WHERE id = p_post_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BOARD_POST_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  v_role := private.board_role_of(p.store_id, v_uid);
  IF NOT private.board_post_visible(p, v_uid, v_role) THEN RAISE EXCEPTION 'BOARD_POST_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  IF NOT private.board_can_remove(p.store_id, p.author_id, v_uid, v_role) THEN RAISE EXCEPTION 'BOARD_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  v_notice := p.kind = 'notice';
  -- 점장에서 내려온 사람은 예전 공지를 더 고치지 못한다(공지는 사장·점장만 쓴다).
  IF v_notice AND v_role NOT IN ('owner', 'manager') THEN RAISE EXCEPTION 'BOARD_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  IF char_length(v_title) NOT BETWEEN 1 AND 60 OR char_length(v_body) > 4000
    OR COALESCE(p_audience, 'all') NOT IN ('all', 'staff', 'part_timer') THEN
    RAISE EXCEPTION 'BOARD_INVALID' USING ERRCODE = '22023'; END IF;
  UPDATE public.board_posts SET title = v_title, body = v_body,
    audience = CASE WHEN v_notice THEN COALESCE(p_audience, 'all') ELSE 'all' END,
    is_pinned = v_notice AND COALESCE(p_is_pinned, false), must_confirm = v_notice AND COALESCE(p_must_confirm, false),
    admin_only = CASE WHEN author_id IS NOT DISTINCT FROM v_uid THEN (kind = 'suggest' AND COALESCE(p_admin_only, false)) ELSE admin_only END,
    allow_comments = NOT v_notice OR COALESCE(p_allow_comments, true), edited_at = now()
  WHERE id = p.id RETURNING * INTO p;
  PERFORM private.board_prune_notifications(p);
END $$;

-- 글 지우기: 줄은 남기고 숨긴다(deleted_at). 이 사진 묶음을 쓰는 다른 글이 없으면 사진을 치울 차례로 표시하고 경로를 돌려준다.
CREATE OR REPLACE FUNCTION public.delete_board_post(p_post_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_uid uuid := auth.uid(); p public.board_posts; v_role text; v_paths jsonb := '[]'::jsonb;
BEGIN
  -- 글 한 건의 지우기·숨기기·고치기와 댓글 쓰기를 줄 세운다(행 잠금 대신 써서 탈퇴 처리와 서로 기다리지 않게 한다).
  PERFORM pg_advisory_xact_lock(hashtextextended('board_post_row:' || p_post_id::text, 0));
  SELECT * INTO p FROM public.board_posts WHERE id = p_post_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BOARD_POST_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  v_role := private.board_role_of(p.store_id, v_uid);
  IF NOT private.board_post_visible(p, v_uid, v_role) THEN RAISE EXCEPTION 'BOARD_POST_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  IF NOT private.board_can_remove(p.store_id, p.author_id, v_uid, v_role) THEN RAISE EXCEPTION 'BOARD_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  UPDATE public.board_posts SET deleted_at = now() WHERE id = p.id;
  DELETE FROM public.notifications n WHERE n.category = 'board' AND n.board_post_id = p.id;
  IF p.photo_set_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.board_posts o WHERE o.photo_set_id = p.photo_set_id AND o.deleted_at IS NULL) THEN
    WITH gone AS (
      UPDATE public.board_photos ph SET status = 'removed', removed_by = v_uid
      WHERE ph.set_id = p.photo_set_id AND ph.status = 'ready' RETURNING ph.set_id, ph.id)
    SELECT COALESCE(jsonb_agg(gone.set_id::text || '/' || gone.id::text || '.jpg'), '[]'::jsonb) INTO v_paths FROM gone;
  END IF;
  RETURN jsonb_build_object('photo_paths', v_paths);
END $$;

-- 숨기기·되돌리기: 사장·점장. 숨기면 글쓴이와 사장·점장만 본다.
CREATE OR REPLACE FUNCTION public.set_board_post_hidden(p_post_id uuid, p_hidden boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_uid uuid := auth.uid(); p public.board_posts; v_role text;
BEGIN
  -- 글 한 건의 지우기·숨기기·고치기와 댓글 쓰기를 줄 세운다(행 잠금 대신 써서 탈퇴 처리와 서로 기다리지 않게 한다).
  PERFORM pg_advisory_xact_lock(hashtextextended('board_post_row:' || p_post_id::text, 0));
  SELECT * INTO p FROM public.board_posts WHERE id = p_post_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BOARD_POST_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  v_role := private.board_role_of(p.store_id, v_uid);
  IF NOT private.board_post_visible(p, v_uid, v_role) THEN RAISE EXCEPTION 'BOARD_POST_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  IF v_role NOT IN ('owner', 'manager') OR p_hidden IS NULL THEN RAISE EXCEPTION 'BOARD_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  UPDATE public.board_posts SET hidden_at = CASE WHEN p_hidden THEN COALESCE(hidden_at, now()) END,
    hidden_by = CASE WHEN p_hidden THEN COALESCE(hidden_by, v_uid) END
  WHERE id = p.id RETURNING * INTO p;
  IF p_hidden THEN PERFORM private.board_prune_notifications(p); END IF;
END $$;

-- ── 6. 댓글 RPC ───────────────────────────────────────────────────────
-- 댓글·답글 달기. p_id는 앱이 만든 ID(재시도해도 한 번만 생긴다). 알림은 한 건마다:
-- 맨 위 댓글 → 글쓴이, 답글 → 답한 그 댓글을 쓴 사람. 본인·꺼 둔 사람·그 글을 못 보는 사람은 뺀다.
CREATE OR REPLACE FUNCTION public.create_board_comment(p_id uuid, p_post_id uuid, p_body text, p_reply_to uuid DEFAULT NULL)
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
    SELECT * INTO t FROM public.board_comments WHERE id = p_reply_to AND post_id = p.id AND deleted_at IS NULL;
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
  RETURN jsonb_build_object('id', c.id, 'reused', false);
END $$;

-- 댓글 한 건과 그 글을 권한 확인까지 해서 가져온다(댓글 고치기·지우기·숨기기가 같이 쓴다).
CREATE OR REPLACE FUNCTION private.board_comment_for_write(p_comment_id uuid, OUT c public.board_comments, OUT p public.board_posts, OUT v_role text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
BEGIN
  SELECT * INTO c FROM public.board_comments WHERE id = p_comment_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BOARD_COMMENT_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO p FROM public.board_posts WHERE id = c.post_id;
  v_role := private.board_role_of(p.store_id, auth.uid());
  IF NOT private.board_post_visible(p, auth.uid(), v_role) THEN RAISE EXCEPTION 'BOARD_COMMENT_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
END $$;
REVOKE ALL ON FUNCTION private.board_comment_for_write(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.update_board_comment(p_comment_id uuid, p_body text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE w record; v_body text := btrim(COALESCE(p_body, ''));
BEGIN
  SELECT * INTO w FROM private.board_comment_for_write(p_comment_id);
  IF NOT private.board_can_remove((w.p).store_id, (w.c).author_id, auth.uid(), w.v_role) THEN
    RAISE EXCEPTION 'BOARD_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  IF char_length(v_body) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'BOARD_INVALID' USING ERRCODE = '22023'; END IF;
  UPDATE public.board_comments SET body = v_body, edited_at = now() WHERE id = p_comment_id;
END $$;

CREATE OR REPLACE FUNCTION public.delete_board_comment(p_comment_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE w record;
BEGIN
  SELECT * INTO w FROM private.board_comment_for_write(p_comment_id);
  IF NOT private.board_can_remove((w.p).store_id, (w.c).author_id, auth.uid(), w.v_role) THEN
    RAISE EXCEPTION 'BOARD_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  UPDATE public.board_comments SET deleted_at = now() WHERE id = p_comment_id;
  DELETE FROM public.notifications n WHERE n.category = 'board' AND n.board_comment_id = p_comment_id;
END $$;

CREATE OR REPLACE FUNCTION public.set_board_comment_hidden(p_comment_id uuid, p_hidden boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE w record;
BEGIN
  SELECT * INTO w FROM private.board_comment_for_write(p_comment_id);
  IF w.v_role NOT IN ('owner', 'manager') OR p_hidden IS NULL THEN RAISE EXCEPTION 'BOARD_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  UPDATE public.board_comments SET hidden_at = CASE WHEN p_hidden THEN COALESCE(hidden_at, now()) END,
    hidden_by = CASE WHEN p_hidden THEN COALESCE(hidden_by, auth.uid()) END
  WHERE id = p_comment_id;
  IF p_hidden THEN DELETE FROM public.notifications n WHERE n.category = 'board' AND n.board_comment_id = p_comment_id; END IF;
END $$;

REVOKE ALL ON FUNCTION public.list_board_posts(uuid, text, timestamptz, integer), public.get_board_summary(uuid),
  public.get_board_post(uuid, boolean), public.get_board_post_readers(uuid), public.confirm_board_post(uuid),
  public.reserve_board_photos(uuid, integer),
  public.create_board_posts(uuid, uuid[], text, text, text, text, boolean, boolean, boolean, boolean, uuid),
  public.update_board_post(uuid, text, text, text, boolean, boolean, boolean, boolean), public.delete_board_post(uuid),
  public.set_board_post_hidden(uuid, boolean), public.create_board_comment(uuid, uuid, text, uuid),
  public.update_board_comment(uuid, text), public.delete_board_comment(uuid), public.set_board_comment_hidden(uuid, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.list_board_posts(uuid, text, timestamptz, integer), public.get_board_summary(uuid),
  public.get_board_post(uuid, boolean), public.get_board_post_readers(uuid), public.confirm_board_post(uuid),
  public.reserve_board_photos(uuid, integer),
  public.create_board_posts(uuid, uuid[], text, text, text, text, boolean, boolean, boolean, boolean, uuid),
  public.update_board_post(uuid, text, text, text, boolean, boolean, boolean, boolean), public.delete_board_post(uuid),
  public.set_board_post_hidden(uuid, boolean), public.create_board_comment(uuid, uuid, text, uuid),
  public.update_board_comment(uuid, text), public.delete_board_comment(uuid), public.set_board_comment_hidden(uuid, boolean)
  TO authenticated;

-- ── 7. 사진 버킷 ──────────────────────────────────────────────────────
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  VALUES ('board-photos', 'board-photos', false, 10485760, ARRAY['image/jpeg'])
  ON CONFLICT (id) DO NOTHING;

-- 경로 <set_id>/<photo_id>.jpg가 실제 사진 줄과 맞을 때만.
--   read  : 올리는 중인 내 사진, 치울 차례인 내 사진, 또는 이 묶음을 쓰는 글을 내가 볼 수 있을 때
--   write : 내가 자리를 잡았고 아직 글에 붙지 않은 사진
--   remove: 올리다 그만둔 내 사진, 또는 내가 글을 지워 치울 차례가 된 사진
CREATE OR REPLACE FUNCTION public.board_photo_object_access(object_name text, mode text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT CASE WHEN object_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'
    THEN EXISTS (
      SELECT 1 FROM public.board_photos ph
      WHERE ph.set_id = split_part(object_name, '/', 1)::uuid
        AND ph.id = split_part(split_part(object_name, '/', 2), '.', 1)::uuid
        AND CASE mode
          WHEN 'write' THEN ph.status = 'pending' AND ph.created_by = auth.uid()
          WHEN 'remove' THEN (ph.status = 'pending' AND ph.created_by = auth.uid()) OR (ph.status = 'removed' AND ph.removed_by = auth.uid())
          WHEN 'read' THEN (ph.status = 'pending' AND ph.created_by = auth.uid()) OR (ph.status = 'removed' AND ph.removed_by = auth.uid())
            OR (ph.status = 'ready' AND EXISTS (
              SELECT 1 FROM public.board_posts p WHERE p.photo_set_id = ph.set_id
                AND private.board_post_visible(p, auth.uid(), private.board_role_of(p.store_id, auth.uid()))))
          ELSE false END)
    ELSE false END;
$$;
REVOKE ALL ON FUNCTION public.board_photo_object_access(text, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.board_photo_object_access(text, text) TO authenticated;

DROP POLICY IF EXISTS board_photo_read ON storage.objects;
CREATE POLICY board_photo_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'board-photos' AND public.board_photo_object_access(name, 'read'));
DROP POLICY IF EXISTS board_photo_insert ON storage.objects;
CREATE POLICY board_photo_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'board-photos' AND public.board_photo_object_access(name, 'write'));
DROP POLICY IF EXISTS board_photo_update ON storage.objects;
CREATE POLICY board_photo_update ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'board-photos' AND public.board_photo_object_access(name, 'write'))
  WITH CHECK (bucket_id = 'board-photos' AND public.board_photo_object_access(name, 'write'));
DROP POLICY IF EXISTS board_photo_delete ON storage.objects;
CREATE POLICY board_photo_delete ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'board-photos' AND public.board_photo_object_access(name, 'remove'));
-- 다른 버킷의 넓은 허용 정책이 이 비공개 버킷을 열지 못하게 막는다.
DROP POLICY IF EXISTS board_photo_anon_gate ON storage.objects;
CREATE POLICY board_photo_anon_gate ON storage.objects AS RESTRICTIVE FOR ALL TO anon
  USING (bucket_id <> 'board-photos') WITH CHECK (bucket_id <> 'board-photos');
DROP POLICY IF EXISTS board_photo_read_gate ON storage.objects;
CREATE POLICY board_photo_read_gate ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
  USING (bucket_id <> 'board-photos' OR public.board_photo_object_access(name, 'read'));
DROP POLICY IF EXISTS board_photo_insert_gate ON storage.objects;
CREATE POLICY board_photo_insert_gate ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (bucket_id <> 'board-photos' OR public.board_photo_object_access(name, 'write'));
DROP POLICY IF EXISTS board_photo_update_gate ON storage.objects;
CREATE POLICY board_photo_update_gate ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (bucket_id <> 'board-photos' OR public.board_photo_object_access(name, 'write'))
  WITH CHECK (bucket_id <> 'board-photos' OR public.board_photo_object_access(name, 'write'));
DROP POLICY IF EXISTS board_photo_delete_gate ON storage.objects;
CREATE POLICY board_photo_delete_gate ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
  USING (bucket_id <> 'board-photos' OR public.board_photo_object_access(name, 'remove'));

-- ── 8. 탈퇴 ──────────────────────────────────────────────────────────
-- 글과 댓글은 남기고 이름만 바꾼다. 작성자 연결이 끊기면 고치기·지우기 권한은 사장에게 넘어간다(board_can_remove).
CREATE OR REPLACE FUNCTION public.board_account_deletion() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE public.board_posts SET author_name = '탈퇴한 사용자', author_id = NULL WHERE author_id = OLD.id;
  UPDATE public.board_comments SET author_name = '탈퇴한 사용자', author_id = NULL WHERE author_id = OLD.id;
  UPDATE public.board_comments SET mention_name = '탈퇴한 사용자', mention_user_id = NULL WHERE mention_user_id = OLD.id;
  RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION public.board_account_deletion() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS board_account_deletion ON auth.users;
CREATE TRIGGER board_account_deletion BEFORE DELETE ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.board_account_deletion();

NOTIFY pgrst, 'reload schema';
COMMIT;
