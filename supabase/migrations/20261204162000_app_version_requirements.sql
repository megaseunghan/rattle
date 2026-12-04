-- 목적: 서버가 '이 앱 빌드는 스토어 업데이트가 필요해요'를 알려 주는 최소 버전 장치(묶음 1-11, 아키텍처 검토 A7, 2026-12-04).
-- 무엇을 비교하나: 플랫폼별 최소 runtimeVersion(min_runtime_version).
--   - runtimeVersion은 네이티브 빌드에 박혀 있는 값이다(app.json "runtimeVersion", 지금 '1.1.0-sdk57').
--     EAS Update(OTA)는 JS·이미지만 바꾸고 runtimeVersion이 같은 빌드에만 내려간다. 그래서 OTA로는 이 값이 바뀌지 않고,
--     이 값이 낮은 빌드는 스토어에서 새 네이티브 빌드를 받아야만 올라간다 → '스토어 업데이트 필요' 판단 기준으로 맞다.
--   - 앱 표시 버전(app.json version)은 OTA 번들 안에도 들어 있어 설치된 네이티브 빌드를 가리키지 않는다. 네이티브 버전을
--     직접 읽으려면 expo-application(네이티브 모듈)이 필요해 새 빌드가 필요하므로 이번에는 runtimeVersion만 쓴다.
--   - JS만 바뀐 비호환은 OTA로 고친다(같은 runtime의 모든 설치본이 받는다). 이 표는 네이티브가 너무 오래된 빌드를 막는 데만 쓴다.
-- 비교 규칙(앱 lib/services/appVersion.ts): 'X.Y.Z' 또는 'X.Y.Z-sdkN'을 숫자로 비교한다. 해석이 안 되면 막지 않는다.
-- 조회: get_app_version_requirement(p_platform)를 로그인 전에도 부를 수 있게 anon·authenticated에 연다.
--   돌려주는 값은 공개돼도 되는 정보(최소 버전·스토어 주소)뿐이다. 표 자체는 클라이언트가 읽거나 쓰지 못한다.
-- 지금 값: 현재 production 빌드(iOS·Android 모두 runtime '1.1.0-sdk57')와 같게 둬서 아무 빌드도 막지 않는다
--   (같으면 통과, 낮을 때만 안내). 값을 올리는 것은 새 빌드가 스토어에 올라간 뒤 운영자가 SQL로 한다(앱 배포와 별도 승인).
-- 근거 문서: docs/private/fable-review/architecture-report.md A7(로컬), 노션 '검토 5종 결과와 고칠 것' 묶음 1-11.
-- 선행 파일: 없음. 적용 순서: B 세션 마지막(20261204161000 다음). 앱은 함수가 없거나 실패해도 막지 않으므로 순서는 자유롭다.
-- 재실행: 표 IF NOT EXISTS, 기본값은 행이 없을 때만 넣는다(ON CONFLICT DO NOTHING — 운영자가 올린 값을 되돌리지 않는다).
BEGIN;

CREATE TABLE IF NOT EXISTS public.app_version_requirements (
  platform text PRIMARY KEY CHECK (platform IN ('ios', 'android')),
  min_runtime_version text NOT NULL CHECK (min_runtime_version ~ '^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}(-sdk[0-9]{1,4})?$'),
  store_url text NOT NULL CHECK (store_url ~ '^https://(apps\.apple\.com|play\.google\.com)/'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.app_version_requirements IS
  '플랫폼별 최소 runtimeVersion. 이보다 낮은 네이티브 빌드는 스토어 업데이트 안내를 본다(20261204162000). 조회는 get_app_version_requirement';
ALTER TABLE public.app_version_requirements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_version_requirements FROM PUBLIC, anon, authenticated;

INSERT INTO public.app_version_requirements(platform, min_runtime_version, store_url) VALUES
  ('ios', '1.1.0-sdk57', 'https://apps.apple.com/app/id6825832614'),
  ('android', '1.1.0-sdk57', 'https://play.google.com/store/apps/details?id=com.seunghan.rattle')
ON CONFLICT (platform) DO NOTHING;

CREATE OR REPLACE FUNCTION public.get_app_version_requirement(p_platform text)
RETURNS TABLE(min_runtime_version text, store_url text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT r.min_runtime_version, r.store_url FROM public.app_version_requirements r WHERE r.platform = p_platform;
$$;
REVOKE ALL ON FUNCTION public.get_app_version_requirement(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_app_version_requirement(text) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
