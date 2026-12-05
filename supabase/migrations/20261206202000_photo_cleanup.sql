-- 목적: 하루 한 번 남은 사진 파일을 지운다(게시판·FAQ 사진, 대표 이미지).
--   지운 글의 사진, 올리다 그만둔 사진, 매장 파기·글 파기 뒤 아무 글도 안 쓰는 사진, 주인 없는 대표 이미지.
-- 정책 문서: 개인정보 처리방침 보유 기간 '매장 게시판' 항목의 사진 삭제 약속,
--   docs/intent/매장-게시판과-푸시.md 「사진 파일 정리」(처리방침 약속).
-- 바꾸는 것:
--   1) 새 표 private.photo_cleanup_runs(실행 기록, 90일 뒤 지움)와 뷰 private.photo_cleanup_alerts(48시간 실행 없음·마지막 실행 실패).
--   2) private.photo_cleanup_sweep_rows(): 파일이 storage.objects에 이미 없는 사진 줄만 지운다
--      (board_photos/faq_photos의 removed, 24시간 넘은 pending, 아무 글·질문도 안 쓰는 ready(줄 만든 지 1시간 넘음)).
--      파일이 아직 있으면 줄을 남겨 다음 실행 때 다시 집는다. Edge Function의 결과를 믿지 않고 스스로 확인하므로
--      응답이 유실돼도 줄만 지워지고 파일이 남는 일이 없다.
--   3) public.claim_photo_cleanup(p_limit): 먼저 sweep, 그다음 지울 파일(버킷·경로)을 1~500개(기본 200) 돌려준다.
--      버킷마다 후보를 무작위로 상한까지 모으고, 합친 것에서 다시 무작위로 상한만큼 고른다(계속 실패하는 파일이
--      늘 앞자리를 차지해 다른 파일·다른 버킷이 밀리지 않게).
--      board-photos <set_id>/<photo_id>.jpg: ① 줄 removed ② 줄 pending 24시간 넘음 ③ 줄 ready인데 그 묶음을 쓰는
--        deleted_at IS NULL 글이 없음(줄 만든 지 1시간 넘음) ④ 맞는 줄이 없고 파일이 24시간 넘음.
--      faq-photos <photo_id>.jpg(public.faq_photos가 있을 때만): ① removed ② pending 24시간 ③ ready인데 어느
--        faq_items.photo_ids에도 없음(1시간) ④ 줄 없는 파일 24시간.
--      avatars <user_id>.jpg: user_avatars에 맞는 줄이 없고 파일이 24시간 넘음.
--      파일 이름은 1차 정규식과 같은 모양(소문자 uuid)일 때만 본다. 모양이 다른 파일은 건드리지 않는다.
--      파일 나이는 created_at과 updated_at 중 늦은 쪽(덮어 올린 지 얼마 안 된 파일을 집지 않게).
--   4) public.finish_photo_cleanup(...): sweep 다시 + 실행 기록 한 줄 + 90일 넘은 기록 삭제.
--   5) private.dispatch_photo_cleanup(): 기존 Vault 값(evidence_project_url·evidence_purge_token)으로 서명해
--      Edge Function photo-cleanup을 부른다. 서명 앞말 'photo-cleanup:'이 달라 증빙 파기 토큰과 서로 못 쓴다. 새 비밀 없음.
-- 바꾸지 않는 것: 기존 표·함수·버킷 정책. 글 판정에 board_posts.moderated_at(20261206200000)을 보지 않는다
--   (운영자·사장·점장이 숨긴 글은 deleted_at이 NULL이라 사진이 남는다). storage.objects를 SQL로 직접 지우지 않는다
--   (파일 삭제는 Edge Function이 Storage API로 한다). transaction-evidence·recipe-photos 등 다른 버킷은 보지 않는다.
-- 권한: claim_photo_cleanup·finish_photo_cleanup은 SECURITY DEFINER(search_path 고정), service_role만 실행.
--   private의 표·뷰·함수는 PUBLIC·anon·authenticated·service_role 모두 회수(소유자와 cron만 쓴다).
-- 잠금: 새 표·함수·뷰만 만든다. 기존 표 구조 변경·백필 없음. 실행 때 sweep이 사진 줄을 지우며 그 줄만 잠근다.
-- 선행 파일: 20261119141000_evidence_cleanup_purchase_rpc.sql(private.evidence_purge_config, Vault 값),
--   20261205150000_store_board.sql(board_photos·board_posts), 20261205160000_profile_avatars.sql(user_avatars).
--   FAQ 20261205180000_store_faq.sql은 있으면 같이 처리하고, 없으면 건너뛴다(나중에 적용돼도 이 파일을 다시 돌릴 필요 없음).
-- 적용 순서: 20261206200000 → 이 파일 → 20261206203000(예약) → Edge Function photo-cleanup 배포(--no-verify-jwt).
-- 재실행: 표·색인은 IF NOT EXISTS, 함수·뷰는 CREATE OR REPLACE, 권한은 다시 맞춘다. 두 번 실행해도 같다.
-- 되돌리기: 예약(cron.unschedule('rattle-photo-cleanup'))을 먼저 끄고, 새 보정 파일로 이 파일의 함수·뷰·표를 지운다.
--   지운 파일은 되돌릴 수 없다.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. 실행 기록 ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS private.photo_cleanup_runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ran_at timestamptz NOT NULL DEFAULT now(),
  claimed integer NOT NULL DEFAULT 0,
  removed integer NOT NULL DEFAULT 0,
  failed integer NOT NULL DEFAULT 0,
  rows_swept integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS photo_cleanup_runs_ran_at ON private.photo_cleanup_runs (ran_at);
REVOKE ALL ON private.photo_cleanup_runs FROM PUBLIC, anon, authenticated, service_role;

-- ── 2. 파일이 없어진 사진 줄 정리 ─────────────────────────────────────
-- 파일이 아직 있는 줄은 남긴다(다음 실행이 다시 집는다).
CREATE OR REPLACE FUNCTION private.photo_cleanup_sweep_rows() RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_board integer := 0; v_faq integer := 0;
BEGIN
  DELETE FROM public.board_photos ph
  WHERE (ph.status = 'removed'
      OR (ph.status = 'pending' AND ph.created_at < now() - interval '24 hours')
      OR (ph.status = 'ready' AND ph.created_at < now() - interval '1 hour'
          AND NOT EXISTS (SELECT 1 FROM public.board_posts p WHERE p.photo_set_id = ph.set_id AND p.deleted_at IS NULL)))
    AND NOT EXISTS (SELECT 1 FROM storage.objects o
      WHERE o.bucket_id = 'board-photos' AND o.name = ph.set_id::text || '/' || ph.id::text || '.jpg');
  GET DIAGNOSTICS v_board = ROW_COUNT;

  -- FAQ 표는 #220 전에는 없다. plpgsql은 실행할 때 문장을 계획하므로 표가 없으면 이 문장은 읽히지 않는다.
  IF to_regclass('public.faq_photos') IS NOT NULL AND to_regclass('public.faq_items') IS NOT NULL THEN
    DELETE FROM public.faq_photos ph
    WHERE (ph.status = 'removed'
        OR (ph.status = 'pending' AND ph.created_at < now() - interval '24 hours')
        OR (ph.status = 'ready' AND ph.created_at < now() - interval '1 hour'
            AND NOT EXISTS (SELECT 1 FROM public.faq_items i WHERE i.photo_ids @> ARRAY[ph.id])))
      AND NOT EXISTS (SELECT 1 FROM storage.objects o
        WHERE o.bucket_id = 'faq-photos' AND o.name = ph.id::text || '.jpg');
    GET DIAGNOSTICS v_faq = ROW_COUNT;
  END IF;
  RETURN v_board + v_faq;
END $$;

-- ── 3. 지울 파일 고르기(Edge Function photo-cleanup이 부른다) ──────────
-- 이름 모양이 맞을 때만 uuid로 바꾼다(CASE 안에서만 캐스팅해 이상한 이름에서 오류가 나지 않게 한다).
-- 버킷마다 후보를 무작위로 상한까지 모은 뒤, 합친 것에서 다시 무작위로 상한만큼 돌려준다.
-- 늘 같은 순서로 집으면 계속 실패하는 파일이 앞자리를 차지해 뒤쪽 파일·다른 버킷이 영영 안 지워질 수 있어서다.
-- 두 배열은 같은 정렬(버킷 안에서 유일한 경로)로 모아 짝이 어긋나지 않는다.
CREATE OR REPLACE FUNCTION public.claim_photo_cleanup(p_limit integer DEFAULT 200)
RETURNS TABLE(bucket_id text, path text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 200), 1), 500);
  v_buckets text[] := '{}';
  v_paths text[] := '{}';
BEGIN
  PERFORM private.photo_cleanup_sweep_rows();

  -- 대표 이미지: 맞는 user_avatars 줄이 없고 24시간 넘은 파일.
  SELECT v_buckets || COALESCE(array_agg(x.b ORDER BY x.p), '{}'), v_paths || COALESCE(array_agg(x.p ORDER BY x.p), '{}')
  INTO v_buckets, v_paths
  FROM (
    SELECT f.bucket_id::text AS b, f.name::text AS p
    FROM (
      SELECT o.bucket_id, o.name, GREATEST(o.created_at, o.updated_at) AS file_at,
        CASE WHEN o.name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'
          THEN split_part(o.name, '.', 1)::uuid END AS owner_id
      FROM storage.objects o WHERE o.bucket_id = 'avatars') f
    WHERE f.owner_id IS NOT NULL AND f.file_at < now() - interval '24 hours'
      AND NOT EXISTS (SELECT 1 FROM public.user_avatars a WHERE a.user_id = f.owner_id)
    ORDER BY random() LIMIT v_limit) x;

  -- 게시판 사진.
  SELECT v_buckets || COALESCE(array_agg(x.b ORDER BY x.p), '{}'), v_paths || COALESCE(array_agg(x.p ORDER BY x.p), '{}')
  INTO v_buckets, v_paths
  FROM (
    SELECT f.bucket_id::text AS b, f.name::text AS p
    FROM (
      SELECT o.bucket_id, o.name, GREATEST(o.created_at, o.updated_at) AS file_at,
        CASE WHEN o.name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'
          THEN split_part(o.name, '/', 1)::uuid END AS set_id,
        CASE WHEN o.name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'
          THEN split_part(split_part(o.name, '/', 2), '.', 1)::uuid END AS photo_id
      FROM storage.objects o WHERE o.bucket_id = 'board-photos') f
    LEFT JOIN public.board_photos ph ON ph.id = f.photo_id AND ph.set_id = f.set_id
    WHERE f.photo_id IS NOT NULL AND (
         (ph.id IS NULL AND f.file_at < now() - interval '24 hours')
      OR ph.status = 'removed'
      OR (ph.status = 'pending' AND ph.created_at < now() - interval '24 hours')
      OR (ph.status = 'ready' AND ph.created_at < now() - interval '1 hour'
          AND NOT EXISTS (SELECT 1 FROM public.board_posts p WHERE p.photo_set_id = ph.set_id AND p.deleted_at IS NULL)))
    ORDER BY random() LIMIT v_limit) x;

  -- FAQ 사진(표가 있을 때만).
  IF to_regclass('public.faq_photos') IS NOT NULL AND to_regclass('public.faq_items') IS NOT NULL THEN
    SELECT v_buckets || COALESCE(array_agg(x.b ORDER BY x.p), '{}'), v_paths || COALESCE(array_agg(x.p ORDER BY x.p), '{}')
    INTO v_buckets, v_paths
    FROM (
      SELECT f.bucket_id::text AS b, f.name::text AS p
      FROM (
        SELECT o.bucket_id, o.name, GREATEST(o.created_at, o.updated_at) AS file_at,
          CASE WHEN o.name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'
            THEN split_part(o.name, '.', 1)::uuid END AS photo_id
        FROM storage.objects o WHERE o.bucket_id = 'faq-photos') f
      LEFT JOIN public.faq_photos ph ON ph.id = f.photo_id
      WHERE f.photo_id IS NOT NULL AND (
           (ph.id IS NULL AND f.file_at < now() - interval '24 hours')
        OR ph.status = 'removed'
        OR (ph.status = 'pending' AND ph.created_at < now() - interval '24 hours')
        OR (ph.status = 'ready' AND ph.created_at < now() - interval '1 hour'
            AND NOT EXISTS (SELECT 1 FROM public.faq_items i WHERE i.photo_ids @> ARRAY[ph.id])))
      ORDER BY random() LIMIT v_limit) x;
  END IF;

  RETURN QUERY
    SELECT t.b, t.p FROM unnest(v_buckets, v_paths) AS t(b, p)
    ORDER BY random() LIMIT v_limit;
END $$;

-- ── 4. 실행 마무리 ───────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.finish_photo_cleanup(p_claimed integer, p_removed integer, p_failed integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_swept integer;
BEGIN
  v_swept := private.photo_cleanup_sweep_rows();
  INSERT INTO private.photo_cleanup_runs (claimed, removed, failed, rows_swept)
  VALUES (GREATEST(COALESCE(p_claimed, 0), 0), GREATEST(COALESCE(p_removed, 0), 0), GREATEST(COALESCE(p_failed, 0), 0), v_swept);
  DELETE FROM private.photo_cleanup_runs WHERE ran_at < now() - interval '90 days';
END $$;

-- ── 5. 예약 작업이 부르는 발송 ────────────────────────────────────────
-- 증빙 파기와 같은 Vault 값을 쓴다. 서명 앞말이 달라 두 토큰은 서로의 함수에서 통하지 않는다.
CREATE OR REPLACE FUNCTION private.dispatch_photo_cleanup() RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE config record; issued text; signature text;
BEGIN
  SELECT * INTO config FROM private.evidence_purge_config();
  issued := floor(extract(epoch FROM clock_timestamp()))::bigint::text;
  signature := encode(extensions.hmac('photo-cleanup:' || issued, config.signing_secret, 'sha256'), 'hex');
  PERFORM net.http_post(url := config.project_url || '/functions/v1/photo-cleanup',
    headers := jsonb_build_object('x-photo-cleanup-token', issued || '.' || signature),
    body := '{}'::jsonb, timeout_milliseconds := 60000);
END $$;

-- ── 6. 점검 뷰 ───────────────────────────────────────────────────────
CREATE OR REPLACE VIEW private.photo_cleanup_alerts WITH (security_invoker = true) AS
  SELECT 'no_recent_run'::text AS issue, (SELECT max(r.ran_at) FROM private.photo_cleanup_runs r) AS since, NULL::integer AS failed
  WHERE NOT EXISTS (SELECT 1 FROM private.photo_cleanup_runs r WHERE r.ran_at > now() - interval '48 hours')
  UNION ALL
  SELECT 'last_run_failed'::text, last.ran_at, last.failed
  FROM (SELECT r.ran_at, r.failed FROM private.photo_cleanup_runs r ORDER BY r.ran_at DESC, r.id DESC LIMIT 1) last
  WHERE last.failed > 0;
REVOKE ALL ON private.photo_cleanup_alerts FROM PUBLIC, anon, authenticated, service_role;

-- ── 7. 권한 ──────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION private.photo_cleanup_sweep_rows(), private.dispatch_photo_cleanup()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.claim_photo_cleanup(integer), public.finish_photo_cleanup(integer, integer, integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_photo_cleanup(integer), public.finish_photo_cleanup(integer, integer, integer)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
