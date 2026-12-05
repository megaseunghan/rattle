-- 목적: 휴대폰 푸시 알림용 기기 토큰을 저장하고, 게시판 알림을 푸시로 내보낼 때 쓰는 서버 전용 RPC를 만든다.
-- 정책 문서: docs/intent/매장-게시판과-푸시.md(사용자 확정 2026-12-05).
-- 바꾸는 것:
--   1) 새 표 push_tokens(기기 토큰 → 계정). RLS를 켜고 클라이언트 역할 권한을 주지 않는다.
--      매장폰은 로그인하지 않는 기기라 토큰을 등록할 길이 없다(register_push_token은 로그인 계정만 부른다).
--   2) register_push_token / unregister_push_token: 로그인한 본인 기기 토큰만 등록·해제한다.
--      같은 기기에서 다른 계정으로 로그인하면 토큰 주인이 그 계정으로 바뀐다.
--   3) claim_board_push / prune_push_tokens: service_role(Edge Function board-push)만 부른다.
--      claim_board_push는 방금 글·댓글을 쓴 사람(p_actor)의 알림 줄만, 한 번만 가져간다(push_claimed_at).
--      그래서 앱이 발송 함수를 여러 번 불러도 같은 알림이 두 번 가지 않고, 남의 글로 푸시를 일으킬 수 없다.
--      토큰은 클라이언트에 돌려주지 않는다.
-- 발송 방식 선택: 글·댓글 저장 RPC가 끝난 뒤 앱이 Edge Function을 부른다(트리거 + pg_net 아님).
--   - 이유: Vault 비밀·pg_net 전제 없이 적용할 수 있고, 발송 실패가 글 저장 트랜잭션과 완전히 떨어져 있다.
--   - 약점: 저장 직후 앱이 꺼지면 그 글의 푸시는 가지 않는다(앱 안 알림·배지는 그대로 있다).
--     push_claimed_at IS NULL인 줄을 주기적으로 쓸어 보내는 작업을 나중에 더할 수 있게 칸을 남겼다.
-- 권한: 탈퇴하면 토큰은 계정과 함께 지워진다(ON DELETE CASCADE). 로그아웃은 앱이 unregister_push_token을 부른다.
-- 오류(고정 코드): PUSH_AUTH_REQUIRED(42501), PUSH_TOKEN_INVALID(22023).
-- 잠금: 새 표·함수만 만든다. 자료 변경 없음.
-- 선행 파일: 20261205150000_store_board.sql(notifications.push_claimed_at, board_posts, board_comments).
-- 적용 순서: 20261205150000 → 이 파일 → Edge Function board-push 배포.
-- 재실행: 표·색인은 IF NOT EXISTS, 함수는 CREATE OR REPLACE.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.push_tokens (
  token text PRIMARY KEY CHECK (token ~ '^Expo(nent)?PushToken\[[A-Za-z0-9_:-]{1,180}\]$'),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('ios', 'android')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS push_tokens_user ON public.push_tokens (user_id, updated_at DESC);
ALTER TABLE public.push_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_tokens FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.register_push_token(p_token text, p_platform text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'PUSH_AUTH_REQUIRED' USING ERRCODE = '42501'; END IF;
  IF p_token IS NULL OR p_token !~ '^Expo(nent)?PushToken\[[A-Za-z0-9_:-]{1,180}\]$' OR p_platform IS NULL OR p_platform NOT IN ('ios', 'android') THEN
    RAISE EXCEPTION 'PUSH_TOKEN_INVALID' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.push_tokens (token, user_id, platform) VALUES (p_token, v_uid, p_platform)
  ON CONFLICT (token) DO UPDATE SET user_id = excluded.user_id, platform = excluded.platform, updated_at = now();
  -- 한 계정에 기기 10대까지만 남긴다(오래 안 쓴 것부터 지운다).
  DELETE FROM public.push_tokens t WHERE t.user_id = v_uid AND t.token NOT IN (
    SELECT k.token FROM public.push_tokens k WHERE k.user_id = v_uid ORDER BY k.updated_at DESC, k.token LIMIT 10);
END $$;

CREATE OR REPLACE FUNCTION public.unregister_push_token(p_token text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'PUSH_AUTH_REQUIRED' USING ERRCODE = '42501'; END IF;
  DELETE FROM public.push_tokens WHERE token = p_token AND user_id = auth.uid();
END $$;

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
              AND bp.deleted_at IS NULL AND bp.hidden_at IS NULL))
        OR (p_comment_id IS NOT NULL AND n.board_comment_id = p_comment_id
            AND EXISTS (SELECT 1 FROM public.board_comments bc JOIN public.board_posts bp ON bp.id = bc.post_id
              WHERE bc.id = n.board_comment_id AND bc.author_id = p_actor AND bc.deleted_at IS NULL AND bc.hidden_at IS NULL
                AND bp.deleted_at IS NULL AND bp.hidden_at IS NULL)))
    RETURNING n.id, n.store_id, n.recipient_user_id, n.title, n.message, n.board_post_id, n.board_comment_id, n.type)
  SELECT c.id, t.token, c.title, c.message, c.store_id, s.name, c.board_post_id, c.board_comment_id, c.type
  FROM claimed c
  JOIN public.push_tokens t ON t.user_id = c.recipient_user_id
  JOIN public.stores s ON s.id = c.store_id;
$$;

-- 더는 받지 못하는 기기(앱 삭제 등)의 토큰을 치운다.
CREATE OR REPLACE FUNCTION public.prune_push_tokens(p_tokens text[])
RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH gone AS (DELETE FROM public.push_tokens WHERE token = ANY (p_tokens) RETURNING 1)
  SELECT count(*)::integer FROM gone;
$$;

REVOKE ALL ON FUNCTION public.register_push_token(text, text), public.unregister_push_token(text),
  public.claim_board_push(uuid, uuid[], uuid), public.prune_push_tokens(text[])
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.register_push_token(text, text), public.unregister_push_token(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_board_push(uuid, uuid[], uuid), public.prune_push_tokens(text[]) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
