-- 목적: 계정마다 대표 이미지(프로필 사진) 1장을 두고, 로그인한 Rattle 사용자에게 보여 준다.
-- 정책 문서: docs/intent/매장-게시판과-푸시.md 「대표 이미지」 절(사용자 확정 2026-12-05).
-- 바꾸는 것:
--   1) 새 표 user_avatars(user_id → auth.users ON DELETE CASCADE, version, updated_at). 행이 있으면 사진이 있는 것이다.
--      RLS를 켜고 정책을 두지 않으며 클라이언트 역할 권한을 주지 않는다. 읽기·쓰기는 아래 RPC로만 한다.
--   2) 사진 버킷 avatars(비공개, 1MiB, jpeg). 경로는 버킷 맨 위 <user_id>.jpg(소문자 uuid).
--      읽기는 로그인한 사용자 누구나, 올리기·덮어쓰기·지우기는 본인 경로만. 로그인하지 않으면 읽기·쓰기 모두 막는다.
--      읽기는 사진을 한 장씩 여는 작업(서명 주소·직접 받기)과 본인 올리기·지우기에만 연다. 버킷 전체 목록 조회·복사·옮기기로는
--      읽지 못한다(가입만 한 사람이 모든 사용자 ID와 사진을 한꺼번에 훑지 못하게). 방식은 transaction-evidence의
--      evidence_storage_operation(20261119141000)과 같다: storage.allow_any_operation(text[])이 있어야 한다.
--   3) RPC: set_my_avatar()(내 파일이 있어야 새 버전을 준다), clear_my_avatar(), get_user_avatars(uuid[]).
--      글·댓글에는 사진을 적지 않는다. 앱은 버전으로 새 사진을 바로 받는다.
--      버전은 전체에서 한 번만 쓰는 번호(user_avatar_version_seq)다. 사진을 지웠다 다시 올려도 예전 번호로 돌아가지 않는다
--      (앱이 '사용자+버전'으로 기기에 사진을 저장해 두므로, 번호가 겹치면 지운 사진이 다시 보인다).
--   4) 나중에 이 버킷에서 서명된 올리기 주소·이어 올리기(TUS)·이미지 변환·S3 받기를 쓰려면 avatar_read_gate 목록에 그 작업을 넣어야 한다.
-- 탈퇴: user_avatars 행은 계정과 함께 지워진다(CASCADE). 파일은 Edge Function delete-account가 계정 삭제 전에 지운다.
--   퇴사는 사진을 건드리지 않는다.
-- 바꾸지 않는 것: 다른 버킷과 그 정책(board-photos·recipe-photos·transaction-evidence), 기존 표.
--   다른 버킷의 RESTRICTIVE 정책은 모두 'bucket_id <> <그 버킷> OR …' 꼴이라 avatars를 막지 않는다(확인함).
-- 오류(고정 코드): AUTH_REQUIRED(42501), AVATAR_FILE_MISSING(P0002), AVATAR_INVALID(22023).
-- 잠금: 새 표·함수·버킷·storage.objects 정책만 만든다. storage.objects에 정책을 더하면서 짧은 잠금. 자료 변경·백필 없음.
-- 선행 파일: 20261205151000_push_tokens.sql(그 앞 20261205150000_store_board.sql의 버킷 정책 방식).
-- 적용 순서: 20261205150000 → 20261205151000 → 이 파일 → Edge Function delete-account 배포(avatars 버킷이 있어야 탈퇴가 된다)
--   → 앱 업데이트(함수보다 앱이 먼저 나가면 그사이 탈퇴한 사람의 사진 파일이 남는다).
-- 재실행: 표·번호(sequence)는 IF NOT EXISTS, 함수는 CREATE OR REPLACE, 정책은 DROP IF EXISTS 뒤 다시 만든다. 버킷 설정은 다시 맞춘다.
-- 되돌리기: 새 보정 파일로 avatars 정책·RPC·user_avatars 표(버전 번호 user_avatar_version_seq는 표와 함께 지워진다)를 지운다
--   (버킷 파일은 Storage API로 먼저 지운다).
-- DB 이전·복구: user_avatars를 다른 DB로 옮기거나 예전 시점으로 되돌릴 때는 버전 번호도 가장 큰 version 뒤로 맞춘다(setval).
--   번호가 되감기면 같은 사람이 예전 번호를 다시 받아, 기기에 저장된 예전 사진이 보일 수 있다.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. 표 ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.user_avatars (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  version integer NOT NULL CHECK (version > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.user_avatars ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_avatars FROM PUBLIC, anon, authenticated, service_role;
-- 탈퇴 함수(delete-account)가 사진 파일을 지운 뒤 기록도 지운다. 서버 역할에는 읽기·지우기만 둔다.
GRANT SELECT, DELETE ON public.user_avatars TO service_role;
-- 버전 번호. 누구의 사진이든 한 번 쓴 번호는 다시 쓰지 않는다.
CREATE SEQUENCE IF NOT EXISTS public.user_avatar_version_seq AS integer;
ALTER SEQUENCE public.user_avatar_version_seq OWNED BY public.user_avatars.version;
REVOKE ALL ON SEQUENCE public.user_avatar_version_seq FROM PUBLIC, anon, authenticated, service_role;

-- ── 2. RPC ───────────────────────────────────────────────────────────
-- 방금 올린 내 사진을 쓰기로 한다. 저장소에 내 파일이 있어야 하고, 부를 때마다 새 버전 번호를 준다.
CREATE OR REPLACE FUNCTION public.set_my_avatar()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_version integer;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'avatars' AND o.name = v_uid::text || '.jpg') THEN
    RAISE EXCEPTION 'AVATAR_FILE_MISSING' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.user_avatars AS a (user_id, version, updated_at)
  VALUES (v_uid, nextval('public.user_avatar_version_seq')::integer, now())
  ON CONFLICT (user_id) DO UPDATE SET version = EXCLUDED.version, updated_at = now()
  RETURNING a.version INTO v_version;
  RETURN v_version;
END $$;

-- 내 사진을 쓰지 않기로 한다(파일은 앱이 Storage API로 먼저 지운다). 행이 없어도 성공.
CREATE OR REPLACE FUNCTION public.clear_my_avatar()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501'; END IF;
  DELETE FROM public.user_avatars WHERE user_id = v_uid;
END $$;

-- 사진이 있는 사람의 버전만 돌려준다. 로그인한 사용자 누구나 부를 수 있고, 한 번에 200명까지.
CREATE OR REPLACE FUNCTION public.get_user_avatars(p_user_ids uuid[])
RETURNS TABLE(user_id uuid, version integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501'; END IF;
  IF p_user_ids IS NULL OR cardinality(p_user_ids) = 0 THEN RETURN; END IF;
  IF cardinality(p_user_ids) > 200 THEN RAISE EXCEPTION 'AVATAR_INVALID' USING ERRCODE = '22023'; END IF;
  RETURN QUERY
    SELECT a.user_id, a.version FROM public.user_avatars a
    WHERE a.user_id = ANY (p_user_ids)
    ORDER BY a.user_id;
END $$;

REVOKE ALL ON FUNCTION public.set_my_avatar(), public.clear_my_avatar(), public.get_user_avatars(uuid[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_my_avatar(), public.clear_my_avatar(), public.get_user_avatars(uuid[])
  TO authenticated;

-- ── 3. 사진 버킷 ──────────────────────────────────────────────────────
-- 같은 이름의 버킷이 이미 있어도 비공개·1MiB·jpeg로 맞춘다.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  VALUES ('avatars', 'avatars', false, 1048576, ARRAY['image/jpeg'])
  ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 1048576, allowed_mime_types = ARRAY['image/jpeg'];

DROP POLICY IF EXISTS avatar_read ON storage.objects;
CREATE POLICY avatar_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'avatars');
DROP POLICY IF EXISTS avatar_insert ON storage.objects;
CREATE POLICY avatar_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'avatars' AND name = (select auth.uid())::text || '.jpg');
DROP POLICY IF EXISTS avatar_update ON storage.objects;
CREATE POLICY avatar_update ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'avatars' AND name = (select auth.uid())::text || '.jpg')
  WITH CHECK (bucket_id = 'avatars' AND name = (select auth.uid())::text || '.jpg');
DROP POLICY IF EXISTS avatar_delete ON storage.objects;
CREATE POLICY avatar_delete ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'avatars' AND name = (select auth.uid())::text || '.jpg');
-- 다른 버킷의 넓은 허용 정책이 이 버킷을 로그인하지 않은 사람에게 열거나, 남의 경로 쓰기를 허용하지 못하게 막는다.
DROP POLICY IF EXISTS avatar_anon_gate ON storage.objects;
CREATE POLICY avatar_anon_gate ON storage.objects AS RESTRICTIVE FOR ALL TO anon
  USING (bucket_id <> 'avatars') WITH CHECK (bucket_id <> 'avatars');
-- 사진을 여는 작업과 본인 올리기·지우기에만 읽기를 연다(목록 조회·복사·옮기기는 빠진다). 작업 이름은 'storage.' 접두어 없이 적는다.
DROP POLICY IF EXISTS avatar_read_gate ON storage.objects;
CREATE POLICY avatar_read_gate ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
  USING (bucket_id <> 'avatars' OR storage.allow_any_operation(ARRAY[
    'object.sign', 'object.sign_many', 'object.get_authenticated', 'object.info_authenticated',
    'object.get_authenticated_info', 'object.head_authenticated_info',
    'object.upload', 'object.upload_update', 'object.delete', 'object.delete_many']));
DROP POLICY IF EXISTS avatar_insert_gate ON storage.objects;
CREATE POLICY avatar_insert_gate ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (bucket_id <> 'avatars' OR name = (select auth.uid())::text || '.jpg');
DROP POLICY IF EXISTS avatar_update_gate ON storage.objects;
CREATE POLICY avatar_update_gate ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (bucket_id <> 'avatars' OR name = (select auth.uid())::text || '.jpg')
  WITH CHECK (bucket_id <> 'avatars' OR name = (select auth.uid())::text || '.jpg');
DROP POLICY IF EXISTS avatar_delete_gate ON storage.objects;
CREATE POLICY avatar_delete_gate ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
  USING (bucket_id <> 'avatars' OR name = (select auth.uid())::text || '.jpg');

NOTIFY pgrst, 'reload schema';
COMMIT;
