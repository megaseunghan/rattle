-- 목적: 개인정보 접근 기록(묶음 1-9, 개인정보 검토 #1 HIGH, 2026-12-04).
--   누가(actor_id·actor_role)·언제(occurred_at)·어느 매장(store_id)·무엇을(action·target_kind·target_id·target_count·scope) 봤는지 남긴다.
--   근거: 「개인정보의 안전성 확보조치 기준」(고시 제2026-9호) 제8조 접속기록 보관(조문 최신 여부·적용 범위는 전문가 확인 필요).
-- 기록하는 곳:
--   1) 계좌번호 전체 보기 — public.reveal_account_number 안에서 서버가 직접 넣는다(권한 확인을 통과한 경우만).
--      INSERT를 하려면 STABLE이면 안 되므로 VOLATILE로 바꾼다(앱은 supabase.rpc POST로 부르므로 호출 방식은 같다).
--   2) 급여·근무 CSV 내보내기 — public.log_personal_info_access(action='payroll_csv_export')를 앱이 파일을 만들기 전에 부른다.
--      CSV는 앱이 이미 받은 행으로 기기에서 만들기 때문에 서버가 내보내기 순간을 알 수 없다. 그래서 앱이 부르고,
--      기록에 실패하면 앱은 파일을 만들지 않는다(fail closed, lib/services/payrollExport.ts).
--   3) 직원·신청자 연락처 화면 열람 — 같은 함수(action='staff_contact_view')를 앱이 화면을 열 때 부른다.
--      연락처는 RLS가 걸린 표 SELECT로 읽혀서 DB 안에서 '읽음'을 기록할 방법이 없다(pgaudit 없음). 읽기 경로를 RPC로
--      옮기려면 직원 조회 전부를 바꿔야 해서 이번 범위 밖이다. 이 기록은 앱 요청을 흉내 내 건너뛸 수 있다는 한계가 있다.
-- 권한: 표는 클라이언트가 넣거나 고치거나 지울 수 없다(authenticated에는 SELECT만, anon 없음). 넣기는 SECURITY DEFINER 함수만.
--   읽기는 그 매장 사장님만(is_store_owner). 점장·직원·파트타이머는 못 읽는다. 기록 보기 화면은 이번에 만들지 않는다.
-- 보관: 보관 기간 정책은 미정이다. retain_until 칸만 두고(NULL = 미정) 지우는 예약 작업은 만들지 않는다.
--   매장이 파기돼도 기록은 남도록 stores·auth.users 외래키를 두지 않는다(기록 자체가 사고 확인용이라서).
-- 개인정보 최소화: 기록에는 계좌번호·연락처 값 자체를 넣지 않는다. 대상은 id와 개수만 적는다.
-- 근거 문서: docs/private/fable-review/privacy-report.md #1(로컬), 노션 '검토 5종 결과와 고칠 것' 묶음 1-9.
-- 선행 파일: 20261127125000_account_number_encryption.sql(reveal_account_number 원본 — 권한 판정은 그대로 옮겼다).
-- 적용 순서: 20261204160000 다음, 20261204162000 앞(서로 의존은 없다).
-- 잠금: 새 표·함수만 만든다. reveal_account_number 교체는 함수 정의만 바뀐다.
-- 재실행: 표·색인 IF NOT EXISTS, 정책 DROP IF EXISTS 후 생성, 함수 CREATE OR REPLACE.
BEGIN;

CREATE TABLE IF NOT EXISTS public.personal_info_access_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  store_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  actor_role text NOT NULL CHECK (actor_role IN ('owner', 'manager', 'self')),
  action text NOT NULL CHECK (action IN ('account_number_reveal', 'payroll_csv_export', 'staff_contact_view')),
  target_kind text NOT NULL CHECK (target_kind IN ('employee', 'daily_laborer', 'join_profile', 'store_members', 'payroll')),
  target_id uuid,
  target_count integer CHECK (target_count IS NULL OR target_count BETWEEN 0 AND 1000000),
  scope text CHECK (scope IS NULL OR scope ~ '^(all|[0-9]{4}-(0[1-9]|1[0-2]))$'),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  retain_until date
);
COMMENT ON TABLE public.personal_info_access_logs IS
  '개인정보 접근 기록(20261204161000). 클라이언트는 쓰기·고치기·지우기 불가, 읽기는 매장 사장님만. 값 자체는 적지 않는다';
COMMENT ON COLUMN public.personal_info_access_logs.retain_until IS '보관 기한. 정책 미정(NULL). 정해지면 이 칸과 삭제 예약 작업을 함께 정한다';
CREATE INDEX IF NOT EXISTS personal_info_access_logs_store_time ON public.personal_info_access_logs (store_id, occurred_at DESC);

ALTER TABLE public.personal_info_access_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.personal_info_access_logs FROM PUBLIC, anon, authenticated;
-- 번호 시퀀스도 클라이언트 권한을 회수한다(Supabase 기본 권한이 새 시퀀스를 anon·authenticated에 연다). 넣기는 정의자 함수만 한다.
REVOKE ALL ON SEQUENCE public.personal_info_access_logs_id_seq FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.personal_info_access_logs TO authenticated;
DROP POLICY IF EXISTS personal_info_access_logs_owner_read ON public.personal_info_access_logs;
CREATE POLICY personal_info_access_logs_owner_read ON public.personal_info_access_logs FOR SELECT TO authenticated
  USING (public.is_store_owner(store_id));

-- 내부용: 현재 로그인한 사람을 행위자로 한 줄 넣는다. 권한 확인은 부르는 쪽이 먼저 한다.
CREATE OR REPLACE FUNCTION private.write_personal_info_access(p_store_id uuid, p_action text, p_target_kind text,
  p_target_id uuid, p_target_count integer, p_scope text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_actor uuid := auth.uid();
BEGIN
  IF v_actor IS NULL OR p_store_id IS NULL THEN RAISE EXCEPTION 'ACCESS_LOG_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.personal_info_access_logs(store_id, actor_id, actor_role, action, target_kind, target_id, target_count, scope)
  VALUES (p_store_id, v_actor,
    CASE WHEN public.is_store_owner(p_store_id) THEN 'owner' WHEN public.is_store_admin(p_store_id) THEN 'manager' ELSE 'self' END,
    p_action, p_target_kind, p_target_id, p_target_count, p_scope);
END $$;
REVOKE ALL ON FUNCTION private.write_personal_info_access(uuid, text, text, uuid, integer, text) FROM PUBLIC, anon, authenticated;

-- 1) 계좌번호 전체 보기: 원본(20261127125000)의 권한 판정을 그대로 두고, 통과하면 기록을 넣은 뒤 돌려준다.
CREATE OR REPLACE FUNCTION public.reveal_account_number(p_kind text, p_id uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_store uuid; v_owner uuid; v_token text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'ACCOUNT_NUMBER_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  IF p_kind = 'employee' THEN
    SELECT store_id, user_id, account_number INTO v_store, v_owner, v_token FROM public.employees WHERE id = p_id;
  ELSIF p_kind = 'daily_laborer' THEN
    SELECT store_id, NULL::uuid, account_number INTO v_store, v_owner, v_token FROM public.daily_laborers WHERE id = p_id;
  ELSIF p_kind = 'join_profile' THEN
    SELECT store_id, applicant_user_id, account_number INTO v_store, v_owner, v_token FROM public.store_join_profiles WHERE member_id = p_id;
  ELSE
    RAISE EXCEPTION 'ACCOUNT_NUMBER_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF v_store IS NULL OR NOT (coalesce(public.is_store_admin(v_store), false) OR v_owner IS NOT DISTINCT FROM auth.uid() AND v_owner IS NOT NULL) THEN
    RAISE EXCEPTION 'ACCOUNT_NUMBER_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  PERFORM private.write_personal_info_access(v_store, 'account_number_reveal', p_kind, p_id, 1, NULL);
  RETURN private.reveal_account_token(v_token);
END $$;
REVOKE ALL ON FUNCTION public.reveal_account_number(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reveal_account_number(text, uuid) TO authenticated;

-- 2)·3) 앱이 부르는 기록: CSV 내보내기와 연락처 화면 열람만 받는다. 계좌 보기는 서버만 적으므로 여기서 받지 않는다.
--   사장·점장만 부를 수 있고, 대상 id가 있으면 그 매장 것인지 확인한다(남의 매장 id로 기록을 어지럽히지 못하게).
CREATE OR REPLACE FUNCTION public.log_personal_info_access(p_store_id uuid, p_action text, p_target_kind text,
  p_target_id uuid DEFAULT NULL, p_target_count integer DEFAULT NULL, p_scope text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF auth.uid() IS NULL OR p_store_id IS NULL OR NOT coalesce(public.is_store_admin(p_store_id), false) THEN
    RAISE EXCEPTION 'ACCESS_LOG_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF NOT ((p_action = 'payroll_csv_export' AND p_target_kind = 'payroll' AND p_target_id IS NULL)
    OR (p_action = 'staff_contact_view' AND p_target_kind IN ('employee', 'daily_laborer', 'store_members'))) THEN
    RAISE EXCEPTION 'ACCESS_LOG_INVALID' USING ERRCODE = '22023';
  END IF;
  IF p_target_id IS NOT NULL AND NOT (
    (p_target_kind = 'employee' AND EXISTS (SELECT 1 FROM public.employees e WHERE e.id = p_target_id AND e.store_id = p_store_id))
    OR (p_target_kind = 'daily_laborer' AND EXISTS (SELECT 1 FROM public.daily_laborers d WHERE d.id = p_target_id AND d.store_id = p_store_id))
    OR (p_target_kind = 'store_members' AND EXISTS (SELECT 1 FROM public.store_members m WHERE m.id = p_target_id AND m.store_id = p_store_id))) THEN
    RAISE EXCEPTION 'ACCESS_LOG_INVALID' USING ERRCODE = '22023';
  END IF;
  BEGIN
    PERFORM private.write_personal_info_access(p_store_id, p_action, p_target_kind, p_target_id, p_target_count, p_scope);
  EXCEPTION WHEN check_violation THEN RAISE EXCEPTION 'ACCESS_LOG_INVALID' USING ERRCODE = '22023';
  END;
END $$;
REVOKE ALL ON FUNCTION public.log_personal_info_access(uuid, text, text, uuid, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.log_personal_info_access(uuid, text, text, uuid, integer, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
