-- 권한 표 ④: 청소 체크리스트 항목 편집은 사장·점장·정규직만, 알림 설정은 사람마다 본인 것만.
-- 정책 문서: docs/intent/점장-권한.md(체크리스트 항목 편집 파트 ○→✕, 알림 설정 직원·파트 ✕→○),
--           docs/intent/알림-청소-내정보-시작-화면.md(S21 사람별 설정, 질문함 #32).
-- 선행 파일: 20260908_cleaning_checklist.sql(cleaning_items·RLS), 20261201150000_manual_sales_write_roles.sql(can_write_store_sales),
--           20260910_notifications.sql(notifications·notification_settings), 20261202235000_rls_store_ids_initplan.sql(rls.member_store_ids).
-- 적용 순서: 위 선행 파일 뒤, 이 파일 하나. Edge Function 배포와 묶이지 않는다.
--
-- 1) cleaning_items 쓰기(추가·고치기·지우기·순서)를 can_write_store_sales(사장·점장·재직 정규직)로 좁힌다.
--    기존 FOR ALL 정책(매장 멤버)은 그대로 두고 RESTRICTIVE 정책을 더한다. 읽기와 체크 기록(cleaning_logs)은 바꾸지 않는다.
-- 2) notification_user_settings: 사람마다 받을 알림을 켜고 끈다. 본인 행만 읽고 쓴다. 행이 없으면 앱이 '켜짐'으로 본다.
--    기존 매장 단위 notification_settings는 지우지 않는다(앱이 더 읽지 않는다).
--
-- 자료 변경 없음. 기존 청소 항목은 그대로 남고, 파트타이머가 앞으로 고치기·지우기만 막힌다.
-- 잠금: CREATE/DROP POLICY가 cleaning_items에, 새 표의 FK가 stores·auth.users에 짧은 잠금을 잡는다. 5초 안에 못 잡으면 멈춘다(다시 실행하면 된다).
-- 재실행: 테이블은 IF NOT EXISTS, 정책은 DROP POLICY IF EXISTS 뒤 다시 만든다.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1) 청소 항목 쓰기 권한 --------------------------------------------------------------
DROP POLICY IF EXISTS cleaning_items_write_roles_insert ON public.cleaning_items;
DROP POLICY IF EXISTS cleaning_items_write_roles_update ON public.cleaning_items;
DROP POLICY IF EXISTS cleaning_items_write_roles_delete ON public.cleaning_items;
CREATE POLICY cleaning_items_write_roles_insert ON public.cleaning_items AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (public.can_write_store_sales(store_id));
CREATE POLICY cleaning_items_write_roles_update ON public.cleaning_items AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (public.can_write_store_sales(store_id)) WITH CHECK (public.can_write_store_sales(store_id));
CREATE POLICY cleaning_items_write_roles_delete ON public.cleaning_items AS RESTRICTIVE FOR DELETE TO authenticated
  USING (public.can_write_store_sales(store_id));

-- 2) 사람별 알림 설정 ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notification_user_settings (
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  setting_key text NOT NULL CHECK (setting_key IN ('stock_low', 'attendance', 'member_requests')),
  enabled boolean NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (store_id, user_id, setting_key)
);
CREATE INDEX IF NOT EXISTS notification_user_settings_user_idx ON public.notification_user_settings (user_id);

ALTER TABLE public.notification_user_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.notification_user_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.notification_user_settings TO authenticated;

DROP POLICY IF EXISTS notification_user_settings_select_own ON public.notification_user_settings;
DROP POLICY IF EXISTS notification_user_settings_insert_own ON public.notification_user_settings;
DROP POLICY IF EXISTS notification_user_settings_update_own ON public.notification_user_settings;
DROP POLICY IF EXISTS notification_user_settings_delete_own ON public.notification_user_settings;
CREATE POLICY notification_user_settings_select_own ON public.notification_user_settings FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
CREATE POLICY notification_user_settings_insert_own ON public.notification_user_settings FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) AND COALESCE(store_id = ANY ((SELECT rls.member_store_ids())::uuid[]), false));
CREATE POLICY notification_user_settings_update_own ON public.notification_user_settings FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()) AND COALESCE(store_id = ANY ((SELECT rls.member_store_ids())::uuid[]), false));
CREATE POLICY notification_user_settings_delete_own ON public.notification_user_settings FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()));

COMMIT;
