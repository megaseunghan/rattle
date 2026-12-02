-- S07 재고·레시피 화면(확정 시안 v2, 2026-11-30).
-- 정책: docs/intent/재고-레시피-화면.md 「정한 것」·「자료 설계」.
-- 선행: 20261101011000_part_time_catalog_write_guards.sql(파트타이머 수량만 트리거·레시피 쓰기 가드),
--       20261114120000_store_soft_delete.sql(is_store_member), 20261114025150_transaction_evidence.sql(비공개 버킷 가드 방식).
-- 1) 재고 분류마다 '다 확인했어요' 기록(매장·분류당 한 줄). 클라이언트는 읽기만, 쓰기는 함수로만.
-- 2) 레시피 완성 사진 경로·잔/그릇 설명·만드는 법 단계 칸.
-- 3) 레시피 사진 비공개 저장소: 보기는 매장 멤버, 올리기·지우기는 정규직 이상(can_manage_recipes).
-- 재실행: 테이블·칸·버킷은 IF NOT EXISTS/ON CONFLICT, 정책은 DROP IF EXISTS 후 다시 만든다.
BEGIN;

-- ── 1. 분류 확인 기록 ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.ingredient_category_checks (
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  category text NOT NULL CHECK (char_length(btrim(category)) BETWEEN 1 AND 40),
  checked_at timestamptz NOT NULL DEFAULT now(),
  checked_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  checked_by_name text CHECK (checked_by_name IS NULL OR char_length(checked_by_name) <= 60),
  PRIMARY KEY (store_id, category)
);
ALTER TABLE public.ingredient_category_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ingredient_category_checks FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.ingredient_category_checks TO authenticated;
DROP POLICY IF EXISTS ingredient_category_checks_member_read ON public.ingredient_category_checks;
CREATE POLICY ingredient_category_checks_member_read ON public.ingredient_category_checks
  FOR SELECT TO authenticated USING (public.is_store_member(store_id));

-- 바뀐 품목 수량을 저장하고 확인을 남긴다(한 트랜잭션). p_counts: [{"id": uuid, "current_stock": number}] — 바뀐 품목만.
-- 수량 쓰기는 ingredients 트리거(파트타이머는 수량만)를 그대로 거친다.
CREATE OR REPLACE FUNCTION public.confirm_ingredient_category_check(p_store_id uuid, p_category text, p_counts jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_category text := btrim(coalesce(p_category, ''));
  v_count integer;
  v_matched integer;
  v_name text;
  v_row public.ingredient_category_checks;
BEGIN
  IF v_uid IS NULL OR p_store_id IS NULL OR NOT public.is_store_member(p_store_id) THEN
    RAISE EXCEPTION 'STOCK_CHECK_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF char_length(v_category) NOT BETWEEN 1 AND 40 THEN
    RAISE EXCEPTION 'STOCK_CHECK_INVALID' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ingredients WHERE store_id = p_store_id AND category = v_category)
     AND NOT EXISTS (SELECT 1 FROM public.store_taxonomies WHERE store_id = p_store_id AND domain = 'ingredient'
                       AND is_active AND name = v_category) THEN
    RAISE EXCEPTION 'STOCK_CHECK_STALE' USING ERRCODE = '22023';
  END IF;
  IF p_counts IS NULL OR jsonb_typeof(p_counts) <> 'array' OR jsonb_array_length(p_counts) > 500 THEN
    RAISE EXCEPTION 'STOCK_CHECK_INVALID' USING ERRCODE = '22023';
  END IF;
  v_count := jsonb_array_length(p_counts);
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_counts) e
    WHERE jsonb_typeof(e) <> 'object' OR jsonb_typeof(e->'current_stock') <> 'number'
       OR (e->>'id') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
       OR (e->>'current_stock')::numeric < 0 OR (e->>'current_stock')::numeric > 1000000000
  ) OR (SELECT count(DISTINCT e->>'id') FROM jsonb_array_elements(p_counts) e) <> v_count THEN
    RAISE EXCEPTION 'STOCK_CHECK_INVALID' USING ERRCODE = '22023';
  END IF;
  IF v_count > 0 THEN
    -- 다른 분류로 옮겨졌거나 지워진 품목이 섞이면 아무것도 저장하지 않는다.
    SELECT count(*) INTO v_matched FROM public.ingredients i
      JOIN jsonb_array_elements(p_counts) e ON i.id = (e->>'id')::uuid
      WHERE i.store_id = p_store_id AND i.category = v_category;
    IF v_matched <> v_count THEN
      RAISE EXCEPTION 'STOCK_CHECK_STALE' USING ERRCODE = '22023';
    END IF;
    UPDATE public.ingredients i SET current_stock = (e->>'current_stock')::numeric, updated_at = now()
      FROM jsonb_array_elements(p_counts) e
      WHERE i.id = (e->>'id')::uuid AND i.store_id = p_store_id AND i.category = v_category;
    -- 확인과 갱신 사이에 다른 거래가 분류를 바꿨으면(READ COMMITTED 재검사로 건너뜀) 전부 되돌린다.
    GET DIAGNOSTICS v_matched = ROW_COUNT;
    IF v_matched <> v_count THEN
      RAISE EXCEPTION 'STOCK_CHECK_STALE' USING ERRCODE = '22023';
    END IF;
  END IF;
  SELECT left(coalesce(
      (SELECT e.name FROM public.employees e WHERE e.store_id = p_store_id AND e.user_id = v_uid ORDER BY e.is_active DESC LIMIT 1),
      (SELECT m.applicant_name FROM public.store_members m WHERE m.store_id = p_store_id AND m.user_id = v_uid AND m.status = 'approved' LIMIT 1),
      (SELECT u.raw_user_meta_data->>'full_name' FROM auth.users u WHERE u.id = v_uid)
    ), 60) INTO v_name;
  INSERT INTO public.ingredient_category_checks AS c (store_id, category, checked_at, checked_by, checked_by_name)
    VALUES (p_store_id, v_category, now(), v_uid, nullif(btrim(v_name), ''))
    ON CONFLICT (store_id, category) DO UPDATE
      SET checked_at = excluded.checked_at, checked_by = excluded.checked_by, checked_by_name = excluded.checked_by_name
    RETURNING c.* INTO v_row;
  RETURN jsonb_build_object('category', v_row.category, 'checked_at', v_row.checked_at, 'checked_by_name', v_row.checked_by_name);
END $$;
REVOKE ALL ON FUNCTION public.confirm_ingredient_category_check(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_ingredient_category_check(uuid, text, jsonb) TO authenticated;

-- ── 2. 레시피 사진·잔 설명·만드는 법 ─────────────────────────────────
CREATE OR REPLACE FUNCTION public.recipe_steps_ok(p_steps text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT coalesce(cardinality(p_steps), 0) <= 20
     AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p_steps, '{}'::text[])) s
                     WHERE s IS NULL OR char_length(btrim(s)) = 0 OR char_length(s) > 300)
$$;
REVOKE ALL ON FUNCTION public.recipe_steps_ok(text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.recipe_steps_ok(text[]) TO authenticated;

ALTER TABLE public.recipes ADD COLUMN IF NOT EXISTS photo_path text;
ALTER TABLE public.recipes ADD COLUMN IF NOT EXISTS serving_note text;
ALTER TABLE public.recipes ADD COLUMN IF NOT EXISTS steps text[] NOT NULL DEFAULT '{}'::text[];
ALTER TABLE public.recipes DROP CONSTRAINT IF EXISTS recipes_serving_note_len;
ALTER TABLE public.recipes ADD CONSTRAINT recipes_serving_note_len
  CHECK (serving_note IS NULL OR char_length(serving_note) <= 80);
ALTER TABLE public.recipes DROP CONSTRAINT IF EXISTS recipes_steps_ok;
ALTER TABLE public.recipes ADD CONSTRAINT recipes_steps_ok CHECK (public.recipe_steps_ok(steps));
-- 사진은 이 레시피 폴더 안의 jpg 하나만 가리킨다: <store_id>/<recipe_id>/<uuid>.jpg
ALTER TABLE public.recipes DROP CONSTRAINT IF EXISTS recipes_photo_path_shape;
ALTER TABLE public.recipes ADD CONSTRAINT recipes_photo_path_shape CHECK (
  photo_path IS NULL OR photo_path ~ ('^' || store_id::text || '/' || id::text
    || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'));

-- ── 3. 레시피 사진 저장소 ────────────────────────────────────────────
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  VALUES ('recipe-photos', 'recipe-photos', false, 5242880, ARRAY['image/jpeg'])
  ON CONFLICT (id) DO NOTHING;

-- 경로의 매장·레시피가 실제로 이어져 있을 때만. 보기는 매장 멤버, 쓰기는 정규직 이상.
CREATE OR REPLACE FUNCTION public.recipe_photo_object_access(object_name text, w boolean DEFAULT false)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT object_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'
    AND EXISTS (
      SELECT 1 FROM public.recipes r
      WHERE r.id = split_part(object_name, '/', 2)::uuid
        AND r.store_id = split_part(object_name, '/', 1)::uuid
        AND CASE WHEN w THEN public.can_manage_recipes(r.store_id) ELSE public.is_store_member(r.store_id) END)
$$;
REVOKE ALL ON FUNCTION public.recipe_photo_object_access(text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.recipe_photo_object_access(text, boolean) TO authenticated;

-- 지우기: 레시피 줄을 먼저 지운 뒤 사진을 정리할 수 있게, 줄이 없어도 그 매장 레시피 관리자는 지울 수 있다
-- (DELETE는 행을 볼 수 있어야 해서 읽기 정책에도 함께 쓴다).
-- (사진을 먼저 지우면 레시피 삭제가 실패했을 때 사진만 사라진다.)
CREATE OR REPLACE FUNCTION public.recipe_photo_object_removable(object_name text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT object_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'
    AND public.can_manage_recipes(split_part(object_name, '/', 1)::uuid)
    AND NOT EXISTS (
      SELECT 1 FROM public.recipes r
      WHERE r.id = split_part(object_name, '/', 2)::uuid AND r.store_id <> split_part(object_name, '/', 1)::uuid)
$$;
REVOKE ALL ON FUNCTION public.recipe_photo_object_removable(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.recipe_photo_object_removable(text) TO authenticated;

DROP POLICY IF EXISTS recipe_photo_read ON storage.objects;
CREATE POLICY recipe_photo_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'recipe-photos' AND (public.recipe_photo_object_access(name, false) OR public.recipe_photo_object_removable(name)));
DROP POLICY IF EXISTS recipe_photo_insert ON storage.objects;
CREATE POLICY recipe_photo_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'recipe-photos' AND public.recipe_photo_object_access(name, true));
DROP POLICY IF EXISTS recipe_photo_update ON storage.objects;
CREATE POLICY recipe_photo_update ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'recipe-photos' AND public.recipe_photo_object_access(name, true))
  WITH CHECK (bucket_id = 'recipe-photos' AND public.recipe_photo_object_access(name, true));
DROP POLICY IF EXISTS recipe_photo_delete ON storage.objects;
CREATE POLICY recipe_photo_delete ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'recipe-photos' AND public.recipe_photo_object_removable(name));
-- 기존의 넓은 허용 정책이 이 비공개 버킷을 열지 못하게 막는다.
DROP POLICY IF EXISTS recipe_photo_anon_gate ON storage.objects;
CREATE POLICY recipe_photo_anon_gate ON storage.objects AS RESTRICTIVE FOR ALL TO anon
  USING (bucket_id <> 'recipe-photos') WITH CHECK (bucket_id <> 'recipe-photos');
DROP POLICY IF EXISTS recipe_photo_read_gate ON storage.objects;
CREATE POLICY recipe_photo_read_gate ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
  USING (bucket_id <> 'recipe-photos' OR public.recipe_photo_object_access(name, false) OR public.recipe_photo_object_removable(name));
DROP POLICY IF EXISTS recipe_photo_insert_gate ON storage.objects;
CREATE POLICY recipe_photo_insert_gate ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (bucket_id <> 'recipe-photos' OR public.recipe_photo_object_access(name, true));
DROP POLICY IF EXISTS recipe_photo_update_gate ON storage.objects;
CREATE POLICY recipe_photo_update_gate ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (bucket_id <> 'recipe-photos' OR public.recipe_photo_object_access(name, true))
  WITH CHECK (bucket_id <> 'recipe-photos' OR public.recipe_photo_object_access(name, true));
DROP POLICY IF EXISTS recipe_photo_delete_gate ON storage.objects;
CREATE POLICY recipe_photo_delete_gate ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
  USING (bucket_id <> 'recipe-photos' OR public.recipe_photo_object_removable(name));

COMMIT;
