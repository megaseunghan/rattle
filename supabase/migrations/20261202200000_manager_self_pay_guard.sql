-- 점장 본인 급여·직원 정보를 서버에서도 막는다(사장이 작성·변경).
-- 목적: 사장이 아닌 점장이 본인 직원 행의 급여 명세(payroll), 급여 조건 이력(employee_wage_history),
--       직원 정보(employees: 이름·휴대폰·계좌·급여·세금·수습·입사일 등 전부)를 추가·수정·삭제하지 못하게 한다.
--       앱 화면(S05, PR #181)은 이미 막고 있고, 이 파일은 앱을 거치지 않는 쓰기와 SECURITY DEFINER 함수 안 쓰기까지 막는다.
-- 정책: 사용자 결정 2026-12-02(노션 질문함 S05 #1·#2 '막기') — 본인 이름·휴대폰·계좌도 막기, 본인 정산 완료도 막기.
--       docs/intent/인건비-관리자-화면.md, 처리안은 노션 S05 화면 검토 페이지 '처리안 · 점장 본인 급여를 서버에서도 막기'.
-- 선행: 20261117150000_role_model_core.sql(is_store_manager·is_store_owner), 20261117170000_manager_rpc_policy.sql(근태 본인 가드).
-- 허용 그대로: 사장, 점장이 다른 직원 행을 바꾸는 것, 로그인 없이 도는 서버 작업(auth.uid() 없음),
--       본인 근무 제출·출퇴근 정정 때 서버 함수가 정산 완료만 푸는 수정(is_settled→false, settled_at→NULL).
--       정산 완료 풀기는 이미 정산 완료인 행에서만 허용하며, 점장이 직접 보내도 통과한다(금액은 못 바꿈. QR 정정 요청으로도 풀 수 있는 것과 같은 수준).
-- 적용 순서(중요): 앱 PR #181(인건비 화면 본인 줄 잠금)·#182(급여 마감 화면 본인 행 제외)가 production에 발행된 뒤 적용한다.
--       그 전 설치본의 '전체 정산 확정'은 점장 본인 행을 함께 보내 문장 전체가 거절된다.
--       발행 뒤에도 앱을 다시 열지 않은 기기는 예전 화면을 쓰므로, 적용 전 점장이 지정된 매장 수를 읽기 전용으로 확인하고 해당 점장에게 앱을 다시 열도록 안내한다.
--       이 세 표에 가드보다 먼저 도는 BEFORE 트리거가 있으면 아래 DO 블록이 적용을 멈춘다(정산 풀기 비교가 어긋나지 않게).
-- 자료: 기존 행을 바꾸지 않는다. 트리거·함수만 만든다. 재실행해도 같은 결과(CREATE OR REPLACE, DROP TRIGGER IF EXISTS).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 이 행이 '사장이 아닌 점장 본인' 행인지. 점장 판정은 role_model_core의 is_store_manager(사장은 점장이 될 수 없음)를 따른다.
CREATE OR REPLACE FUNCTION private.is_manager_self_row(p_store_id uuid, p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,private,pg_temp AS $$
 SELECT auth.uid() IS NOT NULL AND p_store_id IS NOT NULL AND p_user_id = auth.uid()
  AND public.is_store_manager(p_store_id) AND NOT public.is_store_owner(p_store_id);
$$;

CREATE OR REPLACE FUNCTION private.guard_manager_self_pay() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,private,pg_temp AS $$
DECLARE r jsonb; owner_user uuid; owner_store uuid;
 -- 시스템이 채우는 열(revision·updated_at·updated_by)과 정산 열은 '정산 완료 풀기' 비교에서 뺀다.
 unsettle_keys CONSTANT text[] := ARRAY['is_settled','settled_at','revision','updated_at','updated_by'];
BEGIN
 -- 로그인 없는 서버 작업(cron·서비스 키)은 판정할 필요가 없다.
 IF auth.uid() IS NULL THEN
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
 END IF;
 FOR r IN SELECT x FROM unnest(ARRAY[
  CASE WHEN TG_OP<>'INSERT' THEN to_jsonb(OLD) END,
  CASE WHEN TG_OP<>'DELETE' THEN to_jsonb(NEW) END]) x WHERE x IS NOT NULL LOOP
  IF TG_TABLE_NAME='employees' THEN
   owner_user := (r->>'user_id')::uuid; owner_store := (r->>'store_id')::uuid;
  ELSE
   -- 직원 ID로만 찾는다(행의 store_id와 직원 매장이 달라도 빠져나가지 않게). 판정은 직원이 속한 매장 기준.
   owner_user := NULL; owner_store := NULL;
   SELECT e.user_id, e.store_id INTO owner_user, owner_store FROM public.employees e WHERE e.id=(r->>'employee_id')::uuid;
  END IF;
  IF private.is_manager_self_row(owner_store, owner_user)
   OR (TG_TABLE_NAME<>'employees' AND owner_user=auth.uid() AND private.is_manager_self_row((r->>'store_id')::uuid, owner_user)) THEN
   -- 본인 근무 제출·정정 때 서버가 정산 완료만 푸는 수정은 허용한다(그 밖의 열은 하나도 바뀌지 않아야 함).
   -- NEW.is_settled를 바로 쓰면 다른 표(employees)에서 열이 없어 실패하므로 jsonb로 읽는다.
   IF TG_TABLE_NAME='payroll' AND TG_OP='UPDATE' AND to_jsonb(OLD)->'is_settled'='true'::jsonb
    AND to_jsonb(NEW)->'is_settled'='false'::jsonb
    AND to_jsonb(NEW)->'settled_at'='null'::jsonb
    AND (to_jsonb(NEW) - unsettle_keys) = (to_jsonb(OLD) - unsettle_keys) THEN
    CONTINUE;
   END IF;
   RAISE EXCEPTION 'PAYROLL_OWNER_REQUIRED' USING ERRCODE='42501';
  END IF;
 END LOOP;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;

-- 잠금 순서는 employees → employee_wage_history → payroll(급여 조건 변경 함수가 쓰는 순서와 맞춤).
-- 이름 앞 'a_'는 같은 표의 다른 BEFORE 트리거(값을 고치는 prepare_payroll_work 등)보다 먼저 돌게 하려는 것(트리거는 이름순).
DO $$DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['employees','employee_wage_history','payroll'] LOOP
  EXECUTE format('DROP TRIGGER IF EXISTS a_manager_self_pay_guard ON public.%I',t);
  EXECUTE format('CREATE TRIGGER a_manager_self_pay_guard BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION private.guard_manager_self_pay()',t);
 END LOOP;
END $$;

-- 가드보다 이름이 앞서 먼저 도는 BEFORE 행 트리거가 있으면 멈춘다(트리거는 이름의 바이트 순서로 실행).
DO $$DECLARE bad text; BEGIN
 SELECT string_agg(c.relname||'.'||t.tgname, ', ') INTO bad FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
  JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relname IN ('employees','employee_wage_history','payroll') AND NOT t.tgisinternal
   AND (t.tgtype & 3)=3 AND t.tgname COLLATE "C" < 'a_manager_self_pay_guard' COLLATE "C";
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'MANAGER_SELF_PAY_GUARD_ORDER: %', bad; END IF;
END $$;

REVOKE ALL ON FUNCTION private.is_manager_self_row(uuid,uuid), private.guard_manager_self_pay() FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
