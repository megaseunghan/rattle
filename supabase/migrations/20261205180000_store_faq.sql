-- 목적: 매장 FAQ(자주 묻는 질문) — 주제, 질문·답, 사진, 순서, 여러 매장 올리기, 다른 매장에서 가져오기.
-- 정책 문서: docs/intent/FAQ.md(사용자 확정 2026-12-05), docs/intent/점장-권한.md(서버가 기준, 화면은 숨기기만).
-- 바꾸는 것:
--   1) 새 표: faq_topics(매장별 주제·순서), faq_items(질문·답·사진 목록·순서), faq_photos(사진 자리·상태).
--      세 표 모두 RLS를 켜고 클라이언트 역할 권한을 주지 않는다. 읽기·쓰기는 아래 SECURITY DEFINER RPC로만 한다.
--   2) 사진 버킷 faq-photos(비공개, 10MB, jpeg). 경로 <photo_id>.jpg는 서버(reserve_faq_photos)가 정한다.
--      여러 매장에 올리거나 가져온 질문은 같은 사진을 함께 쓴다(복사본은 글만 따로). 읽기는 그 사진을 쓰는 질문의
--      매장 사람만, 쓰기는 자리를 잡은 본인이 질문에 붙이기 전까지만. 어느 질문도 쓰지 않게 된 사진만 치운다.
--   3) auth.users 삭제 전 트리거: 탈퇴한 사람이 마지막으로 고친 질문의 이름을 '탈퇴한 사용자'로 바꾼다(질문은 남는다).
-- 바꾸지 않는 것: 게시판 표·함수(private.board_role_of·board_display_name은 읽기만 한다), 알림(FAQ는 알림 없음), 다른 버킷.
-- 권한 요약(모두 RPC 안에서 판정, 게시판과 같은 역할 기준 private.board_role_of):
--   - 보기: 그 매장의 사장 또는 현재 멤버(퇴사자·대기 계정·삭제 대기 매장은 FAQ_ACCESS_DENIED).
--   - 쓰기·고치기·지우기·주제·순서: 사장·점장(누가 썼든). 정규직·파트타이머는 FAQ_FORBIDDEN.
--   - 여러 매장 올리기: 고른 매장 모두에서 사장·점장이어야 한다(하나라도 아니면 전부 거절, 아무것도 만들지 않는다).
--   - 가져오기: 가져올 매장과 받을 매장 모두에서 사장·점장. 전부 되거나 전부 안 된다.
-- 오류(고정 코드): FAQ_ACCESS_DENIED·FAQ_FORBIDDEN(42501), FAQ_NOT_FOUND(P0002),
--   FAQ_INVALID·FAQ_PHOTO_LIMIT·FAQ_LIMIT·FAQ_TOPIC_NOT_EMPTY·FAQ_TOPIC_DUPLICATE·FAQ_STALE(22023).
-- 잠금: 새 표만 만들고 auth.users에 트리거 하나를 더한다. 5초 안에 못 잡으면 멈춘다(다시 실행하면 된다). 자료 변경·백필 없음.
-- 선행 파일: 20261204233000_resigned_member_access(is_current_store_member), 20261205150000_store_board(board_role_of·board_display_name).
-- 적용 순서: 20261205150000_store_board.sql 뒤 → 이 파일. 앱 배포보다 먼저 적용한다.
-- 재실행: 표·색인은 IF NOT EXISTS, 함수는 CREATE OR REPLACE, 정책·트리거는 DROP IF EXISTS 뒤 다시 만든다.
-- 되돌리기: 새 보정 파일로 faq_* 표와 함수, faq-photos 버킷 정책, faq_account_deletion 트리거를 지운다(질문이 있으면 함께 사라진다).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. 표 ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.faq_topics (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 20 AND name = btrim(name)),
  position integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT faq_topics_store_name UNIQUE (store_id, name)
);

CREATE TABLE IF NOT EXISTS public.faq_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  -- 주제는 질문이 남아 있으면 지우지 못한다(delete_faq_topic). 매장이 지워지면 주제·질문이 한 문장 안에서 함께 사라지므로
  -- 즉시 검사하는 RESTRICT 대신 문장 끝에 검사하는 기본값(NO ACTION)을 쓴다.
  topic_id uuid NOT NULL REFERENCES public.faq_topics(id),
  question text NOT NULL CHECK (char_length(question) BETWEEN 1 AND 100),
  answer text NOT NULL CHECK (char_length(answer) BETWEEN 1 AND 4000),
  position integer NOT NULL DEFAULT 0,
  -- 사진 순서대로. 같은 사진을 여러 매장의 복사본이 함께 쓸 수 있다.
  photo_ids uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(photo_ids) <= 5),
  -- 한 번의 올리기·가져오기를 묶는다. 앱이 만든 요청 ID라서 응답을 못 받고 다시 보내도 두 번 생기지 않는다.
  batch_id uuid NOT NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS faq_items_topic ON public.faq_items (topic_id, position);
CREATE INDEX IF NOT EXISTS faq_items_store ON public.faq_items (store_id);
CREATE INDEX IF NOT EXISTS faq_items_batch ON public.faq_items (batch_id);
CREATE INDEX IF NOT EXISTS faq_items_photos ON public.faq_items USING gin (photo_ids);
CREATE INDEX IF NOT EXISTS faq_items_created_by ON public.faq_items (created_by) WHERE created_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS faq_items_updated_by ON public.faq_items (updated_by) WHERE updated_by IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.faq_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- pending: 자리만 잡음(올리는 중) → ready: 질문에 붙음 → removed: 어느 질문도 안 써서 파일을 치울 차례
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready', 'removed')),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  removed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS faq_photos_pending_owner ON public.faq_photos (created_by, created_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS faq_photos_creator ON public.faq_photos (created_by) WHERE created_by IS NOT NULL;

ALTER TABLE public.faq_topics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.faq_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.faq_photos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.faq_topics, public.faq_items, public.faq_photos FROM PUBLIC, anon, authenticated;

-- ── 2. 안쪽 함수(private, 클라이언트가 직접 부르지 못한다) ──────────────────
-- 호출자가 이 매장 사람인지 확인하고 역할을 돌려준다.
CREATE OR REPLACE FUNCTION private.faq_require_reader(p_store_id uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_role text;
BEGIN
  v_role := private.board_role_of(p_store_id, auth.uid());
  IF v_role IS NULL THEN RAISE EXCEPTION 'FAQ_ACCESS_DENIED' USING ERRCODE = '42501'; END IF;
  RETURN v_role;
END $$;

-- 호출자가 이 매장의 사장·점장인지 확인한다.
CREATE OR REPLACE FUNCTION private.faq_require_editor(p_store_id uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_role text;
BEGIN
  v_role := private.faq_require_reader(p_store_id);
  IF v_role NOT IN ('owner', 'manager') THEN RAISE EXCEPTION 'FAQ_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  RETURN v_role;
END $$;

-- 매장 단위로 쓰기를 줄 세운다(순서·주제 이름이 겹쳐 꼬이지 않게). 여러 매장은 정렬한 순서로 잡아 서로 기다리지 않게 한다.
CREATE OR REPLACE FUNCTION private.faq_lock_stores(p_store_ids uuid[]) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_store uuid;
BEGIN
  FOR v_store IN SELECT DISTINCT s FROM unnest(p_store_ids) s WHERE s IS NOT NULL ORDER BY s LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('faq_store:' || v_store::text, 0));
  END LOOP;
END $$;

-- 이름으로 주제를 찾고, 없으면 맨 뒤에 만든다. 호출 전에 매장 잠금을 잡아야 한다.
CREATE OR REPLACE FUNCTION private.faq_topic_for(p_store_id uuid, p_name text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_name text := btrim(COALESCE(p_name, '')); v_id uuid;
BEGIN
  IF char_length(v_name) NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'FAQ_INVALID' USING ERRCODE = '22023'; END IF;
  SELECT t.id INTO v_id FROM public.faq_topics t WHERE t.store_id = p_store_id AND t.name = v_name;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  IF (SELECT count(*) FROM public.faq_topics t WHERE t.store_id = p_store_id) >= 30 THEN
    RAISE EXCEPTION 'FAQ_LIMIT' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.faq_topics (store_id, name, position)
  VALUES (p_store_id, v_name, COALESCE((SELECT max(t.position) + 1 FROM public.faq_topics t WHERE t.store_id = p_store_id), 0))
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- 질문 하나를 앱이 쓰는 모양으로.
CREATE OR REPLACE FUNCTION private.faq_item_json(i public.faq_items) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', i.id, 'topic_id', i.topic_id, 'question', i.question, 'answer', i.answer,
    'photos', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', u.x, 'path', u.x::text || '.jpg') ORDER BY u.o)
      FROM unnest(i.photo_ids) WITH ORDINALITY u(x, o)), '[]'::jsonb),
    'created_at', i.created_at, 'updated_at', i.updated_at, 'updated_by_name', i.updated_by_name);
$$;

-- 질문에 붙일 사진 목록을 정한다.
--   p_keep: 이미 이 질문이 쓰던 사진(그대로 둬도 된다). 나머지는 내가 자리를 잡았고 아직 아무 데도 안 붙은 사진이어야 한다.
--   실제로 올라오지 않은 새 자리는 빼고 지운다. 새로 붙는 사진은 ready로 바꾼다. 순서는 p_ids 순서.
CREATE OR REPLACE FUNCTION private.faq_attach_photos(p_ids uuid[], p_keep uuid[]) RETURNS uuid[]
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_uid uuid := auth.uid(); v_ids uuid[]; v_new uuid[]; v_out uuid[];
BEGIN
  SELECT COALESCE(array_agg(d.x ORDER BY d.o), '{}') INTO v_ids FROM (
    SELECT DISTINCT ON (u.x) u.x, u.o FROM unnest(COALESCE(p_ids, '{}')) WITH ORDINALITY u(x, o) WHERE u.x IS NOT NULL ORDER BY u.x, u.o) d;
  IF cardinality(v_ids) > 5 THEN RAISE EXCEPTION 'FAQ_PHOTO_LIMIT' USING ERRCODE = '22023'; END IF;
  SELECT COALESCE(array_agg(x), '{}') INTO v_new FROM unnest(v_ids) x WHERE NOT (x = ANY (COALESCE(p_keep, '{}')));
  IF EXISTS (SELECT 1 FROM unnest(v_new) x WHERE NOT EXISTS (
      SELECT 1 FROM public.faq_photos ph WHERE ph.id = x AND ph.status = 'pending' AND ph.created_by = v_uid)) THEN
    RAISE EXCEPTION 'FAQ_INVALID' USING ERRCODE = '22023'; END IF;
  -- 올리다 만 자리는 질문에 붙이지 않고 지운다.
  DELETE FROM public.faq_photos ph WHERE ph.id = ANY (v_new) AND NOT EXISTS (
    SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'faq-photos' AND o.name = ph.id::text || '.jpg');
  UPDATE public.faq_photos ph SET status = 'ready' WHERE ph.id = ANY (v_new);
  SELECT COALESCE(array_agg(x ORDER BY o), '{}') INTO v_out FROM unnest(v_ids) WITH ORDINALITY u(x, o)
  WHERE x = ANY (COALESCE(p_keep, '{}')) OR EXISTS (SELECT 1 FROM public.faq_photos ph WHERE ph.id = x AND ph.status = 'ready');
  RETURN v_out;
END $$;

-- 더 이상 어느 질문도 쓰지 않는 사진을 치울 차례로 표시하고, 앱이 지울 파일 경로를 돌려준다.
-- 복사본끼리 같은 사진을 쓰므로, 다른 매장에서 같은 사진을 쓰는 질문을 동시에 지우면 서로 상대 질문이 아직 있다고 보고
-- 아무도 치우지 않을 수 있다. 사진 줄을 먼저 id 순으로 잠가 줄을 세우면, 뒤에 온 쪽은 앞 트랜잭션이 끝난 뒤
-- 다음 문장(UPDATE)에서 새로 본 상태로 다시 판단한다(READ COMMITTED는 문장마다 새로 본다).
CREATE OR REPLACE FUNCTION private.faq_release_photos(p_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_paths jsonb;
BEGIN
  PERFORM 1 FROM public.faq_photos ph WHERE ph.id = ANY (COALESCE(p_ids, '{}')) ORDER BY ph.id FOR UPDATE;
  WITH gone AS (
    UPDATE public.faq_photos ph SET status = 'removed', removed_by = auth.uid()
    WHERE ph.id = ANY (COALESCE(p_ids, '{}')) AND ph.status = 'ready'
      AND NOT EXISTS (SELECT 1 FROM public.faq_items i WHERE i.photo_ids @> ARRAY[ph.id])
    RETURNING ph.id)
  SELECT COALESCE(jsonb_agg(gone.id::text || '.jpg'), '[]'::jsonb) INTO v_paths FROM gone;
  RETURN v_paths;
END $$;

REVOKE ALL ON FUNCTION private.faq_require_reader(uuid), private.faq_require_editor(uuid), private.faq_lock_stores(uuid[]),
  private.faq_topic_for(uuid, text), private.faq_item_json(public.faq_items), private.faq_attach_photos(uuid[], uuid[]),
  private.faq_release_photos(uuid[])
  FROM PUBLIC, anon, authenticated, service_role;

-- ── 3. 읽기 RPC ───────────────────────────────────────────────────────
-- 매장 FAQ 전체: 역할, 쓰기 가능 여부, 주제(순서대로, 질문 없는 주제 포함)와 그 안 질문. 찾기는 앱에서 한다.
CREATE OR REPLACE FUNCTION public.list_faq(p_store_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_role text;
BEGIN
  v_role := private.faq_require_reader(p_store_id);
  RETURN jsonb_build_object('role', v_role, 'can_edit', v_role IN ('owner', 'manager'),
    'topics', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name,
        'items', COALESCE((SELECT jsonb_agg(private.faq_item_json(i) ORDER BY i.position, i.created_at, i.id)
          FROM public.faq_items i WHERE i.topic_id = t.id), '[]'::jsonb)) ORDER BY t.position, t.created_at, t.id)
      FROM public.faq_topics t WHERE t.store_id = p_store_id), '[]'::jsonb));
END $$;

-- 가져올 수 있는 다른 매장: 호출자가 사장·점장인 매장 중 질문이 있는 곳(지금 매장 제외).
-- 호출자와 이어진 매장(소유·멤버 줄)만 먼저 추린 뒤 그 매장들의 질문만 센다(전체 질문 표를 훑지 않는다).
-- 점장 판정도 현재 멤버를 요구하므로(board_role_of) 멤버 줄이 없는 매장은 후보가 될 수 없다.
CREATE OR REPLACE FUNCTION public.list_faq_import_sources(p_store_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_uid uuid := auth.uid();
BEGIN
  PERFORM private.faq_require_editor(p_store_id);
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object('store_id', s.id, 'name', s.name, 'count', c.n) ORDER BY s.name, s.id)
    FROM public.stores s
    CROSS JOIN LATERAL (SELECT count(*)::int AS n FROM public.faq_items i WHERE i.store_id = s.id) c
    WHERE s.id <> p_store_id AND s.deleted_at IS NULL AND c.n > 0
      AND (s.owner_id = v_uid OR EXISTS (SELECT 1 FROM public.store_members m WHERE m.store_id = s.id AND m.user_id = v_uid))
      AND private.board_role_of(s.id, v_uid) IN ('owner', 'manager')), '[]'::jsonb);
END $$;

-- ── 4. 쓰기 RPC ───────────────────────────────────────────────────────
-- 사진 자리 잡기(사장·점장). 경로는 <photo_id>.jpg.
CREATE OR REPLACE FUNCTION public.reserve_faq_photos(p_store_id uuid, p_count integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_uid uuid := auth.uid(); v_photos jsonb;
BEGIN
  PERFORM private.faq_require_editor(p_store_id);
  IF p_count IS NULL OR p_count < 1 OR p_count > 5 THEN RAISE EXCEPTION 'FAQ_PHOTO_LIMIT' USING ERRCODE = '22023'; END IF;
  -- 붙이지 않은 자리를 끝없이 잡지 못하게 한다.
  IF (SELECT count(*) FROM public.faq_photos ph WHERE ph.created_by = v_uid AND ph.status = 'pending'
        AND ph.created_at > now() - interval '1 hour') + p_count > 60 THEN
    RAISE EXCEPTION 'FAQ_PHOTO_LIMIT' USING ERRCODE = '22023'; END IF;
  WITH ins AS (
    INSERT INTO public.faq_photos (created_by) SELECT v_uid FROM generate_series(1, p_count) RETURNING id, created_at)
  SELECT jsonb_agg(jsonb_build_object('id', ins.id, 'path', ins.id::text || '.jpg')) INTO v_photos FROM ins;
  RETURN jsonb_build_object('photos', v_photos);
END $$;

-- 질문 쓰기. 고른 매장마다 한 건씩(복사본) 만든다. 전부 되거나 전부 안 된다.
-- 주제는 이름으로 찾고 없으면 그 매장에 새로 만든다. p_request_id가 같은 요청이 다시 오면 처음 만든 것을 돌려준다.
CREATE OR REPLACE FUNCTION public.create_faq_items(
  p_request_id uuid, p_store_ids uuid[], p_topic_name text, p_question text, p_answer text, p_photo_ids uuid[] DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_uid uuid := auth.uid(); v_stores uuid[]; v_store uuid; v_ids uuid[]; v_topic uuid; v_photos uuid[]; v_id uuid;
  v_q text := btrim(COALESCE(p_question, '')); v_a text := btrim(COALESCE(p_answer, '')); v_out jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'FAQ_ACCESS_DENIED' USING ERRCODE = '42501'; END IF;
  IF p_request_id IS NULL OR char_length(v_q) NOT BETWEEN 1 AND 100 OR char_length(v_a) NOT BETWEEN 1 AND 4000
    OR char_length(btrim(COALESCE(p_topic_name, ''))) NOT BETWEEN 1 AND 20 THEN
    RAISE EXCEPTION 'FAQ_INVALID' USING ERRCODE = '22023'; END IF;
  SELECT array_agg(DISTINCT s) INTO v_stores FROM unnest(p_store_ids) s WHERE s IS NOT NULL;
  IF v_stores IS NULL OR cardinality(v_stores) > 20 THEN RAISE EXCEPTION 'FAQ_INVALID' USING ERRCODE = '22023'; END IF;

  -- 같은 요청이 다시 온 경우(응답 유실 뒤 재시도). 겹쳐 온 요청은 줄을 세워, 뒤에 온 쪽이 앞의 결과를 받게 한다.
  PERFORM pg_advisory_xact_lock(hashtextextended('faq_batch:' || p_request_id::text, 0));
  SELECT array_agg(i.id ORDER BY i.store_id) INTO v_ids FROM public.faq_items i WHERE i.batch_id = p_request_id;
  IF v_ids IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.faq_items i WHERE i.batch_id = p_request_id AND i.created_by IS DISTINCT FROM v_uid) THEN
      RAISE EXCEPTION 'FAQ_INVALID' USING ERRCODE = '22023'; END IF;
    RETURN jsonb_build_object('item_ids', to_jsonb(v_ids), 'reused', true);
  END IF;

  -- 권한을 먼저 모든 매장에서 확인한다(하나라도 안 되면 아무것도 만들지 않는다).
  FOREACH v_store IN ARRAY v_stores LOOP PERFORM private.faq_require_editor(v_store); END LOOP;
  PERFORM private.faq_lock_stores(v_stores);
  IF EXISTS (SELECT 1 FROM public.faq_items i WHERE i.store_id = ANY (v_stores) GROUP BY i.store_id HAVING count(*) >= 300) THEN
    RAISE EXCEPTION 'FAQ_LIMIT' USING ERRCODE = '22023'; END IF;
  v_photos := private.faq_attach_photos(p_photo_ids, '{}');

  FOREACH v_store IN ARRAY v_stores LOOP
    v_topic := private.faq_topic_for(v_store, p_topic_name);
    INSERT INTO public.faq_items (store_id, topic_id, question, answer, position, photo_ids, batch_id,
      created_by, updated_by, updated_by_name)
    VALUES (v_store, v_topic, v_q, v_a,
      COALESCE((SELECT max(i.position) + 1 FROM public.faq_items i WHERE i.topic_id = v_topic), 0),
      v_photos, p_request_id, v_uid, v_uid, private.board_display_name(v_store, v_uid))
    RETURNING id INTO v_id;
    v_out := v_out || to_jsonb(v_id);
  END LOOP;
  RETURN jsonb_build_object('item_ids', v_out, 'reused', false);
END $$;

-- 질문 고치기(사장·점장, 누가 썼든). 이 매장 질문만 바뀐다(다른 매장 복사본은 그대로).
-- p_photo_ids: 남길 사진 + 새로 올린 사진(순서대로). 빠진 사진 중 어느 질문도 안 쓰는 것의 경로를 돌려준다(앱이 파일을 지운다).
CREATE OR REPLACE FUNCTION public.update_faq_item(
  p_item_id uuid, p_topic_name text, p_question text, p_answer text, p_photo_ids uuid[] DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_uid uuid := auth.uid(); v_store uuid; i public.faq_items; v_topic uuid; v_photos uuid[];
  v_q text := btrim(COALESCE(p_question, '')); v_a text := btrim(COALESCE(p_answer, ''));
BEGIN
  SELECT x.store_id INTO v_store FROM public.faq_items x WHERE x.id = p_item_id;
  IF v_store IS NULL THEN RAISE EXCEPTION 'FAQ_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  PERFORM private.faq_require_editor(v_store);
  IF char_length(v_q) NOT BETWEEN 1 AND 100 OR char_length(v_a) NOT BETWEEN 1 AND 4000 THEN
    RAISE EXCEPTION 'FAQ_INVALID' USING ERRCODE = '22023'; END IF;
  PERFORM private.faq_lock_stores(ARRAY[v_store]);
  SELECT * INTO i FROM public.faq_items x WHERE x.id = p_item_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'FAQ_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  v_topic := private.faq_topic_for(v_store, p_topic_name);
  v_photos := private.faq_attach_photos(p_photo_ids, i.photo_ids);
  UPDATE public.faq_items x SET question = v_q, answer = v_a, topic_id = v_topic, photo_ids = v_photos,
    position = CASE WHEN v_topic = i.topic_id THEN i.position
      ELSE COALESCE((SELECT max(y.position) + 1 FROM public.faq_items y WHERE y.topic_id = v_topic), 0) END,
    updated_by = v_uid, updated_by_name = private.board_display_name(v_store, v_uid), updated_at = now()
  WHERE x.id = i.id;
  RETURN jsonb_build_object('photo_paths', private.faq_release_photos(
    ARRAY(SELECT x FROM unnest(i.photo_ids) x WHERE NOT (x = ANY (v_photos)))));
END $$;

-- 질문 지우기(사장·점장). 어느 질문도 안 쓰게 된 사진의 경로를 돌려준다.
CREATE OR REPLACE FUNCTION public.delete_faq_item(p_item_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_store uuid; v_photos uuid[];
BEGIN
  SELECT x.store_id INTO v_store FROM public.faq_items x WHERE x.id = p_item_id;
  IF v_store IS NULL THEN RAISE EXCEPTION 'FAQ_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  PERFORM private.faq_require_editor(v_store);
  PERFORM private.faq_lock_stores(ARRAY[v_store]);
  DELETE FROM public.faq_items x WHERE x.id = p_item_id RETURNING x.photo_ids INTO v_photos;
  IF NOT FOUND THEN RAISE EXCEPTION 'FAQ_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  RETURN jsonb_build_object('photo_paths', private.faq_release_photos(v_photos));
END $$;

-- 주제 순서. 매장의 주제를 빠짐없이 한 번씩 보내야 한다(다른 기기에서 바뀌었으면 FAQ_STALE).
CREATE OR REPLACE FUNCTION public.reorder_faq_topics(p_store_id uuid, p_topic_ids uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
BEGIN
  PERFORM private.faq_require_editor(p_store_id);
  PERFORM private.faq_lock_stores(ARRAY[p_store_id]);
  IF p_topic_ids IS NULL OR cardinality(p_topic_ids) <> (SELECT count(DISTINCT x) FROM unnest(p_topic_ids) x)
    OR ARRAY(SELECT x FROM unnest(p_topic_ids) x ORDER BY x) IS DISTINCT FROM
       ARRAY(SELECT t.id FROM public.faq_topics t WHERE t.store_id = p_store_id ORDER BY t.id) THEN
    RAISE EXCEPTION 'FAQ_STALE' USING ERRCODE = '22023'; END IF;
  UPDATE public.faq_topics t SET position = u.o - 1
  FROM unnest(p_topic_ids) WITH ORDINALITY u(x, o) WHERE t.id = u.x AND t.position IS DISTINCT FROM u.o - 1;
END $$;

-- 주제 안 질문 순서. 그 주제의 질문을 빠짐없이 한 번씩 보내야 한다.
CREATE OR REPLACE FUNCTION public.reorder_faq_items(p_topic_id uuid, p_item_ids uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_store uuid;
BEGIN
  SELECT t.store_id INTO v_store FROM public.faq_topics t WHERE t.id = p_topic_id;
  IF v_store IS NULL THEN RAISE EXCEPTION 'FAQ_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  PERFORM private.faq_require_editor(v_store);
  PERFORM private.faq_lock_stores(ARRAY[v_store]);
  IF p_item_ids IS NULL OR cardinality(p_item_ids) <> (SELECT count(DISTINCT x) FROM unnest(p_item_ids) x)
    OR ARRAY(SELECT x FROM unnest(p_item_ids) x ORDER BY x) IS DISTINCT FROM
       ARRAY(SELECT i.id FROM public.faq_items i WHERE i.topic_id = p_topic_id ORDER BY i.id) THEN
    RAISE EXCEPTION 'FAQ_STALE' USING ERRCODE = '22023'; END IF;
  UPDATE public.faq_items i SET position = u.o - 1
  FROM unnest(p_item_ids) WITH ORDINALITY u(x, o) WHERE i.id = u.x AND i.position IS DISTINCT FROM u.o - 1;
END $$;

-- 주제 이름 바꾸기. 같은 이름의 주제가 이미 있으면 FAQ_TOPIC_DUPLICATE.
CREATE OR REPLACE FUNCTION public.rename_faq_topic(p_topic_id uuid, p_name text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_store uuid; v_name text := btrim(COALESCE(p_name, ''));
BEGIN
  SELECT t.store_id INTO v_store FROM public.faq_topics t WHERE t.id = p_topic_id;
  IF v_store IS NULL THEN RAISE EXCEPTION 'FAQ_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  PERFORM private.faq_require_editor(v_store);
  IF char_length(v_name) NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'FAQ_INVALID' USING ERRCODE = '22023'; END IF;
  PERFORM private.faq_lock_stores(ARRAY[v_store]);
  IF EXISTS (SELECT 1 FROM public.faq_topics t WHERE t.store_id = v_store AND t.name = v_name AND t.id <> p_topic_id) THEN
    RAISE EXCEPTION 'FAQ_TOPIC_DUPLICATE' USING ERRCODE = '22023'; END IF;
  UPDATE public.faq_topics t SET name = v_name WHERE t.id = p_topic_id;
END $$;

-- 주제 지우기. 질문이 남아 있으면 FAQ_TOPIC_NOT_EMPTY.
CREATE OR REPLACE FUNCTION public.delete_faq_topic(p_topic_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_store uuid;
BEGIN
  SELECT t.store_id INTO v_store FROM public.faq_topics t WHERE t.id = p_topic_id;
  IF v_store IS NULL THEN RAISE EXCEPTION 'FAQ_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  PERFORM private.faq_require_editor(v_store);
  PERFORM private.faq_lock_stores(ARRAY[v_store]);
  IF EXISTS (SELECT 1 FROM public.faq_items i WHERE i.topic_id = p_topic_id) THEN
    RAISE EXCEPTION 'FAQ_TOPIC_NOT_EMPTY' USING ERRCODE = '22023'; END IF;
  DELETE FROM public.faq_topics t WHERE t.id = p_topic_id;
END $$;

-- 다른 매장에서 가져오기. 고른 질문을 받을 매장에 복사한다(사진은 함께 쓴다). 전부 되거나 전부 안 된다.
-- 받을 매장의 같은 주제에 같은 질문이 이미 있으면 건너뛴다(두 번 가져와도 겹치지 않게).
CREATE OR REPLACE FUNCTION public.import_faq_items(p_request_id uuid, p_from_store uuid, p_to_store uuid, p_item_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_uid uuid := auth.uid(); v_ids uuid[]; v_src record; v_topic uuid; v_id uuid; v_out jsonb := '[]'::jsonb;
  v_skipped integer := 0; v_name text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'FAQ_ACCESS_DENIED' USING ERRCODE = '42501'; END IF;
  SELECT array_agg(DISTINCT x) INTO v_ids FROM unnest(p_item_ids) x WHERE x IS NOT NULL;
  IF p_request_id IS NULL OR p_from_store IS NULL OR p_to_store IS NULL OR p_from_store = p_to_store
    OR v_ids IS NULL OR cardinality(v_ids) > 300 THEN
    RAISE EXCEPTION 'FAQ_INVALID' USING ERRCODE = '22023'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('faq_batch:' || p_request_id::text, 0));
  IF EXISTS (SELECT 1 FROM public.faq_items i WHERE i.batch_id = p_request_id) THEN
    IF EXISTS (SELECT 1 FROM public.faq_items i WHERE i.batch_id = p_request_id
        AND (i.created_by IS DISTINCT FROM v_uid OR i.store_id <> p_to_store)) THEN
      RAISE EXCEPTION 'FAQ_INVALID' USING ERRCODE = '22023'; END IF;
    RETURN jsonb_build_object('item_ids', (SELECT jsonb_agg(i.id ORDER BY i.position) FROM public.faq_items i
      WHERE i.batch_id = p_request_id), 'skipped', 0, 'reused', true);
  END IF;

  PERFORM private.faq_require_editor(p_from_store);
  PERFORM private.faq_require_editor(p_to_store);
  PERFORM private.faq_lock_stores(ARRAY[p_from_store, p_to_store]);
  IF (SELECT count(*) FROM public.faq_items i WHERE i.id = ANY (v_ids) AND i.store_id = p_from_store) <> cardinality(v_ids) THEN
    RAISE EXCEPTION 'FAQ_STALE' USING ERRCODE = '22023'; END IF;
  IF (SELECT count(*) FROM public.faq_items i WHERE i.store_id = p_to_store) + cardinality(v_ids) > 300 THEN
    RAISE EXCEPTION 'FAQ_LIMIT' USING ERRCODE = '22023'; END IF;

  -- 원래 매장의 주제 순서·질문 순서대로 붙인다.
  FOR v_src IN
    SELECT i.*, t.name AS topic_name FROM public.faq_items i JOIN public.faq_topics t ON t.id = i.topic_id
    WHERE i.id = ANY (v_ids) ORDER BY t.position, t.created_at, t.id, i.position, i.created_at, i.id
  LOOP
    v_name := v_src.topic_name;
    IF EXISTS (SELECT 1 FROM public.faq_items i JOIN public.faq_topics t ON t.id = i.topic_id
        WHERE i.store_id = p_to_store AND t.name = v_name AND i.question = v_src.question) THEN
      v_skipped := v_skipped + 1; CONTINUE; END IF;
    v_topic := private.faq_topic_for(p_to_store, v_name);
    INSERT INTO public.faq_items (store_id, topic_id, question, answer, position, photo_ids, batch_id,
      created_by, updated_by, updated_by_name)
    VALUES (p_to_store, v_topic, v_src.question, v_src.answer,
      COALESCE((SELECT max(i.position) + 1 FROM public.faq_items i WHERE i.topic_id = v_topic), 0),
      v_src.photo_ids, p_request_id, v_uid, v_uid, private.board_display_name(p_to_store, v_uid))
    RETURNING id INTO v_id;
    v_out := v_out || to_jsonb(v_id);
  END LOOP;
  RETURN jsonb_build_object('item_ids', v_out, 'skipped', v_skipped, 'reused', false);
END $$;

REVOKE ALL ON FUNCTION public.list_faq(uuid), public.list_faq_import_sources(uuid), public.reserve_faq_photos(uuid, integer),
  public.create_faq_items(uuid, uuid[], text, text, text, uuid[]), public.update_faq_item(uuid, text, text, text, uuid[]),
  public.delete_faq_item(uuid), public.reorder_faq_topics(uuid, uuid[]), public.reorder_faq_items(uuid, uuid[]),
  public.rename_faq_topic(uuid, text), public.delete_faq_topic(uuid), public.import_faq_items(uuid, uuid, uuid, uuid[])
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.list_faq(uuid), public.list_faq_import_sources(uuid), public.reserve_faq_photos(uuid, integer),
  public.create_faq_items(uuid, uuid[], text, text, text, uuid[]), public.update_faq_item(uuid, text, text, text, uuid[]),
  public.delete_faq_item(uuid), public.reorder_faq_topics(uuid, uuid[]), public.reorder_faq_items(uuid, uuid[]),
  public.rename_faq_topic(uuid, text), public.delete_faq_topic(uuid), public.import_faq_items(uuid, uuid, uuid, uuid[])
  TO authenticated;

-- ── 5. 사진 버킷 ──────────────────────────────────────────────────────
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  VALUES ('faq-photos', 'faq-photos', false, 10485760, ARRAY['image/jpeg'])
  ON CONFLICT (id) DO NOTHING;

-- 경로 <photo_id>.jpg가 실제 사진 줄과 맞을 때만.
--   read  : 올리는 중인 내 사진, 치울 차례인 내 사진, 또는 이 사진을 쓰는 질문의 매장 사람
--   write : 내가 자리를 잡았고 아직 질문에 붙지 않은 사진
--   remove: 올리다 그만둔 내 사진, 또는 내가 치울 차례로 만든 사진
CREATE OR REPLACE FUNCTION public.faq_photo_object_access(object_name text, mode text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT CASE WHEN object_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'
    THEN EXISTS (
      SELECT 1 FROM public.faq_photos ph
      WHERE ph.id = split_part(object_name, '.', 1)::uuid
        AND CASE mode
          WHEN 'write' THEN ph.status = 'pending' AND ph.created_by = auth.uid()
          WHEN 'remove' THEN (ph.status = 'pending' AND ph.created_by = auth.uid()) OR (ph.status = 'removed' AND ph.removed_by = auth.uid())
          WHEN 'read' THEN (ph.status = 'pending' AND ph.created_by = auth.uid()) OR (ph.status = 'removed' AND ph.removed_by = auth.uid())
            OR (ph.status = 'ready' AND EXISTS (
              SELECT 1 FROM public.faq_items i WHERE i.photo_ids @> ARRAY[ph.id]
                AND private.board_role_of(i.store_id, auth.uid()) IS NOT NULL))
          ELSE false END)
    ELSE false END;
$$;
REVOKE ALL ON FUNCTION public.faq_photo_object_access(text, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.faq_photo_object_access(text, text) TO authenticated;

DROP POLICY IF EXISTS faq_photo_read ON storage.objects;
CREATE POLICY faq_photo_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'faq-photos' AND public.faq_photo_object_access(name, 'read'));
DROP POLICY IF EXISTS faq_photo_insert ON storage.objects;
CREATE POLICY faq_photo_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'faq-photos' AND public.faq_photo_object_access(name, 'write'));
DROP POLICY IF EXISTS faq_photo_update ON storage.objects;
CREATE POLICY faq_photo_update ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'faq-photos' AND public.faq_photo_object_access(name, 'write'))
  WITH CHECK (bucket_id = 'faq-photos' AND public.faq_photo_object_access(name, 'write'));
DROP POLICY IF EXISTS faq_photo_delete ON storage.objects;
CREATE POLICY faq_photo_delete ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'faq-photos' AND public.faq_photo_object_access(name, 'remove'));
-- 다른 버킷의 넓은 허용 정책이 이 비공개 버킷을 열지 못하게 막는다.
DROP POLICY IF EXISTS faq_photo_anon_gate ON storage.objects;
CREATE POLICY faq_photo_anon_gate ON storage.objects AS RESTRICTIVE FOR ALL TO anon
  USING (bucket_id <> 'faq-photos') WITH CHECK (bucket_id <> 'faq-photos');
DROP POLICY IF EXISTS faq_photo_read_gate ON storage.objects;
CREATE POLICY faq_photo_read_gate ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
  USING (bucket_id <> 'faq-photos' OR public.faq_photo_object_access(name, 'read'));
DROP POLICY IF EXISTS faq_photo_insert_gate ON storage.objects;
CREATE POLICY faq_photo_insert_gate ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (bucket_id <> 'faq-photos' OR public.faq_photo_object_access(name, 'write'));
DROP POLICY IF EXISTS faq_photo_update_gate ON storage.objects;
CREATE POLICY faq_photo_update_gate ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (bucket_id <> 'faq-photos' OR public.faq_photo_object_access(name, 'write'))
  WITH CHECK (bucket_id <> 'faq-photos' OR public.faq_photo_object_access(name, 'write'));
DROP POLICY IF EXISTS faq_photo_delete_gate ON storage.objects;
CREATE POLICY faq_photo_delete_gate ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
  USING (bucket_id <> 'faq-photos' OR public.faq_photo_object_access(name, 'remove'));

-- ── 6. 탈퇴 ──────────────────────────────────────────────────────────
-- 질문은 매장 공용 안내라 남긴다. 마지막으로 고친 사람 이름만 바꾼다(연결은 FK가 NULL로 끊는다).
CREATE OR REPLACE FUNCTION public.faq_account_deletion() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE public.faq_items SET updated_by_name = '탈퇴한 사용자' WHERE updated_by = OLD.id;
  RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION public.faq_account_deletion() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS faq_account_deletion ON auth.users;
CREATE TRIGGER faq_account_deletion BEFORE DELETE ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.faq_account_deletion();

NOTIFY pgrst, 'reload schema';
COMMIT;
