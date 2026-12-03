-- 점장 본인 급여·급여 조건을 서버에서도 막는다(사장이 작성·변경). 연락처·계좌는 점장이 직접 고친다.
-- 목적: 사장이 아닌 점장이 본인 직원 행의
--       · 급여 명세(payroll): 추가·수정·삭제·정산 완료, 정산 완료를 직접 '정산 전'으로 되돌리기
--       · 급여 조건 이력(employee_wage_history): 추가·수정·삭제
--       · 직원 정보(employees): 추가·삭제, 연락처·계좌(이름·휴대폰·은행·계좌번호) 밖의 모든 칸
--         (고용형태·시급·월급·비과세·입사일·수습·세금·주 근무시간·재직·계정 연결 등)
--       를 바꾸지 못하게 한다. 앱 화면(S05, PR #181)도 같은 기준으로 숨긴다.
-- 정책: docs/intent/점장-권한.md 「급여·직원」 표(사용자 확정 2026-12-03, PR #185) — 질문함 #1(연락처·계좌는 허용으로 바뀜)·#2·#23(직접 되돌리기 막기).
--       docs/intent/인건비-관리자-화면.md.
-- 선행: 20261117150000_role_model_core.sql(is_store_manager·is_store_owner), 20261117170000_manager_rpc_policy.sql(근태 본인 가드).
-- 허용 그대로: 사장, 점장이 다른 직원 행을 바꾸는 것, 로그인 없이 도는 서버 작업(auth.uid() 없음),
--       서버 함수(SECURITY DEFINER) 안에서 점장 본인 정산 완료만 푸는 수정(점장 QR 퇴근·근무 저장, 사장이 점장 정정 승인 등).
--       '서버 함수 안'은 그 문장을 실행한 역할(current_user)이 authenticated·anon이 아닌 것으로 본다.
--       그 역할은 트리거 a_manager_self_pay_caller(SECURITY INVOKER 함수 note_payroll_writer)가 행마다 트랜잭션 설정
--       rattle.payroll_writer에 적어 두고 가드가 읽는다(가드는 SECURITY DEFINER라 스스로는 호출한 역할을 알 수 없음).
--       앱·PostgREST는 이 설정을 가드보다 늦게 바꿀 수 없다. 새 SECURITY DEFINER 함수가 호출자가 고른 행의 정산만 푸는 일을 하면
--       그 함수는 점장 직접 되돌리기 우회로가 되므로, payroll을 고치는 함수를 추가할 때 이 가드를 다시 검토한다
--       (scripts/validate-manager-self-pay-guard-sql.mjs가 payroll 쓰기 문의 흔한 형태를 세어 목록이 바뀌면 실패한다. 동적 SQL은 못 셈).
--       참고: 파트타이머 점장이 출퇴근 기록 '다시 시도'(retry_attendance_work_record)를 누르면 서버 재계산이 정산 완료를 풀 수 있다.
--       모든 파트타이머에게 원래 있던 서버 자동 해제이며 권한 표의 '서버 자동 해제'로 본다.
--       월 근무시간 재제출(submit_work_minutes)도 정산을 풀지만 20261118120000에서 앱 실행 권한이 회수돼 지금은 누를 수 없다.
-- 적용 순서(중요): 앱 PR #181(인건비·직원 정보 화면 본인 줄)·#182(급여 마감 화면 본인 행 제외)가 production에 발행된 뒤 적용한다.
--       그 전 설치본의 '전체 정산 확정'은 점장 본인 행을 함께 보내 문장 전체가 거절되고, 직원 정보 화면은 본인 급여 조건 칸을 열어 둔다.
--       발행 뒤에도 앱을 다시 열지 않은 기기는 예전 화면을 쓰므로, 적용 전 점장이 지정된 매장 수를 읽기 전용으로 확인하고 해당 점장에게 앱을 다시 열도록 안내한다.
--       이 세 표에 가드보다 먼저 도는 BEFORE 트리거가 있거나 authenticated가 set_config를 쓸 수 없으면 아래 DO 블록이 적용을 멈춘다.
-- 자료: 기존 행을 바꾸지 않는다. 트리거·함수만 만든다. 재실행해도 같은 결과(CREATE OR REPLACE, DROP TRIGGER IF EXISTS).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 이 행이 '사장이 아닌 점장 본인' 행인지. 점장 판정은 role_model_core의 is_store_manager(사장은 점장이 될 수 없음)를 따른다.
CREATE OR REPLACE FUNCTION private.is_manager_self_row(p_store_id uuid, p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,private,pg_temp AS $$
 SELECT auth.uid() IS NOT NULL AND p_store_id IS NOT NULL AND p_user_id = auth.uid()
  AND public.is_store_manager(p_store_id) AND NOT public.is_store_owner(p_store_id);
$$;

-- 급여 수정 문장을 실행한 역할을 적어 둔다. SECURITY INVOKER라야 current_user가 앱 직접 요청(authenticated)인지
-- 서버 함수 안(함수 소유자)인지 드러난다. 다른 표·함수는 읽지 않는다.
CREATE OR REPLACE FUNCTION private.note_payroll_writer() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 PERFORM pg_catalog.set_config('rattle.payroll_writer', current_user::text, true);
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION private.guard_manager_self_pay() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,private,pg_temp AS $$
DECLARE r jsonb; owner_user uuid; owner_store uuid; writer text;
 -- 시스템이 채우는 열(revision·updated_at·updated_by)과 정산 열은 '정산 완료 풀기' 비교에서 뺀다.
 unsettle_keys CONSTANT text[] := ARRAY['is_settled','settled_at','revision','updated_at','updated_by'];
 -- 점장 본인이 직접 고칠 수 있는 직원 칸(연락처·계좌). account_last4는 account_number에서 만들어지는 생성 열.
 contact_keys CONSTANT text[] := ARRAY['name','phone','bank_name','account_number','account_last4','updated_at'];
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
   -- 본인 직원 행의 연락처·계좌만 바꾸는 수정은 허용한다(그 밖의 칸은 하나도 바뀌지 않아야 함).
   -- 계좌번호는 평문 숫자만 받는다. 'enc:v1:' 토큰을 직접 넣으면(위조·다른 직원 토큰 복사) 암호화 트리거가 그대로 통과시키므로 막는다.
   -- 바뀌지 않은 칸을 함께 보내도 통과하며, 그 뒤 값 보정 트리거(수습 비율 채우기 등)는 그대로 돈다.
   IF TG_TABLE_NAME='employees' AND TG_OP='UPDATE'
    AND (to_jsonb(NEW) - contact_keys) = (to_jsonb(OLD) - contact_keys)
    AND NOT (coalesce((to_jsonb(NEW)->>'account_number') LIKE 'enc:v1:%', false)
     AND (to_jsonb(NEW)->'account_number') IS DISTINCT FROM (to_jsonb(OLD)->'account_number')) THEN
    CONTINUE;
   END IF;
   -- 서버 함수가 정산 완료만 푸는 수정은 허용한다. 이미 정산 완료인 행에서만, 금액 등 다른 열은 그대로여야 한다.
   -- NEW.is_settled를 바로 쓰면 다른 표(employees)에서 열이 없어 실패하므로 jsonb로 읽는다.
   writer := coalesce(current_setting('rattle.payroll_writer', true), '');
   IF TG_TABLE_NAME='payroll' AND TG_OP='UPDATE' AND writer NOT IN ('', 'authenticated', 'anon')
    AND to_jsonb(OLD)->'is_settled'='true'::jsonb
    AND to_jsonb(NEW)->'is_settled'='false'::jsonb AND to_jsonb(NEW)->'settled_at'='null'::jsonb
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
-- 트리거는 이름의 바이트 순서로 돈다: a_manager_self_pay_caller(역할 기록) → a_manager_self_pay_guard(판정) → 기존 트리거(값을 고치는 prepare_payroll_work 등).
DO $$DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['employees','employee_wage_history','payroll'] LOOP
  EXECUTE format('DROP TRIGGER IF EXISTS a_manager_self_pay_guard ON public.%I',t);
  EXECUTE format('CREATE TRIGGER a_manager_self_pay_guard BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION private.guard_manager_self_pay()',t);
 END LOOP;
 DROP TRIGGER IF EXISTS a_manager_self_pay_caller ON public.payroll;
 CREATE TRIGGER a_manager_self_pay_caller BEFORE UPDATE ON public.payroll FOR EACH ROW EXECUTE FUNCTION private.note_payroll_writer();
END $$;

-- 멈춤 조건: 가드보다 먼저 도는 BEFORE 행 트리거가 있으면(정산 풀기·연락처 비교가 어긋남),
-- authenticated가 set_config를 쓸 수 없으면(앱의 급여 수정이 모두 실패함), SECURITY DEFINER 함수 소유자가
-- authenticated·anon이면(그 함수 안의 정산 풀기가 '직접 요청'으로 보여 막힘) 적용하지 않는다.
DO $$DECLARE bad text; BEGIN
 SELECT string_agg(c.relname||'.'||t.tgname, ', ') INTO bad FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
  JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relname IN ('employees','employee_wage_history','payroll') AND NOT t.tgisinternal
   AND (t.tgtype & 3)=3 AND t.tgname NOT IN ('a_manager_self_pay_caller','a_manager_self_pay_guard')
   AND t.tgname COLLATE "C" < 'a_manager_self_pay_guard' COLLATE "C";
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'MANAGER_SELF_PAY_GUARD_ORDER: %', bad; END IF;
 IF NOT has_function_privilege('authenticated', 'pg_catalog.set_config(text,text,boolean)', 'EXECUTE') THEN
  RAISE EXCEPTION 'MANAGER_SELF_PAY_GUARD_SET_CONFIG';
 END IF;
 SELECT string_agg(p.oid::regprocedure::text, ', ') INTO bad FROM pg_proc p
  WHERE p.prosecdef AND pg_get_userbyid(p.proowner) IN ('authenticated','anon');
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'MANAGER_SELF_PAY_GUARD_DEFINER_OWNER: %', bad; END IF;
END $$;

REVOKE ALL ON FUNCTION private.is_manager_self_row(uuid,uuid), private.guard_manager_self_pay(), private.note_payroll_writer()
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
