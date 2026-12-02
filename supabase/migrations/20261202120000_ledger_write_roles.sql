-- 목적: 손익을 공유받은 파트타이머가 서버를 직접 불러 매입·비용을 쓰지 못하게 한다.
--   매입(purchases·purchase_items)·비용(expenses) 쓰기는 매출과 같은 기준(사장·점장·재직 정규직, can_write_store_sales).
--   읽기는 그대로(손익 공유 범위). 앱도 같은 기준이다(파트타이머 매입·비용 바로가기·경로 차단, isBlockedFinancialRoute).
-- 정책 문서: 사용자 결정 2026-12-02(파트타이머 매출은 손익 공유를 따르고 보기만, 매입·비용은 열지 않음, 서버에서도 막기) —
--   DESIGN.md 「사용자 결정(2026-11-30, 2026-12-02 고침)」, PR #170.
-- 선행 파일: 20261201150000_manual_sales_write_roles.sql(can_write_store_sales),
--   20261023123000_store_setup_financial_sharing.sql(financial_sharing_gate, 함수 가드 주입 방식),
--   20261120121000_purchase_entry_modes.sql(create_purchase_entry, update_purchase_item_amount; delete_purchase_entry는 INVOKER라 아래 RLS를 탄다),
--   20261120120000_purchase_explicit_category_amounts.sql(create_purchase_with_amounts),
--   20261119141000_evidence_cleanup_purchase_rpc.sql(create_purchase_with_evidence; create_purchase_with_items는 이 함수를 부른다).
-- 범위 밖: POS 주문(toss_orders·POS 일괄 저장 함수) 쓰기는 손익을 볼 수 있는 멤버에게 열린 기존 설계
--   (scripts/validate-pos-visibility-compatibility-sql.mjs)라 이번에 바꾸지 않는다.
-- 방식:
--   1) 테이블 쓰기(INSERT·UPDATE·DELETE)에 RESTRICTIVE 정책을 더한다. 기존 허용과 AND로 묶여 좁히기만 한다. SELECT에는 걸지 않는다.
--   2) RLS를 우회하는 SECURITY DEFINER 매입 등록 함수는 본문 맨 앞에 가드를 넣는다(계산 본문·반환형·권한·기본 인자는 그대로).
--      가드에 표식 주석이 있어 다시 실행해도 두 번 넣지 않는다. 대상 함수가 없거나 모양이 다르면 멈춘다.
--      넣은 뒤(또는 이미 있을 때)에는 본문(prosrc)에서 표식 앞이 주석·문자열 없이 본문 BEGIN으로 끝나는지 확인한다.
--      선언부 주석 안의 'begin'에 가드가 들어가 꺼진 채 지나가는 일을 막는다(원격 정의가 파일과 다를 수 있음).
--      가드는 본문 첫 줄이라 함수 안의 매장 잠금(FOR SHARE)보다 먼저 확인한다. 그 사이 역할이 바뀌는 경합은 받아들인다.
--   3) update_purchase_item_amount(sql 래퍼)는 같은 서명의 plpgsql로 바꿔 품목 매장 기준 가드를 넣는다.
--      손익을 볼 수 있지만 쓸 수 없는 사람만 막고, 품목이 없거나 손익을 못 보는 경우는 원래처럼 내부 함수가 응답한다(품목 존재 여부를 드러내지 않음).
-- 자료 변경 없음. 기존 파트타이머 입력 행도 그대로 남는다(앞으로 고치기·지우기만 막힘).
-- service_role이 테이블에 직접 쓰는 경로는 RLS를 타지 않는다. 등록 함수는 사용자 JWT(auth.uid()) 없이 부르면 이전 가드처럼 거절된다(서버에서 부르는 곳 없음).
-- 이후 마이그레이션이 위 함수들을 다시 정의하면 can_write_store_sales 확인을 유지해야 한다(scripts/validate-ledger-write-sql.mjs가 검사).
-- 잠금: CREATE/DROP POLICY와 CREATE OR REPLACE FUNCTION이 짧게 잠금을 잡는다. 5초 안에 못 잡으면 멈춘다(다시 실행하면 된다).
-- 재실행: 정책은 DROP POLICY IF EXISTS 뒤 다시 만들고, 가드는 표식이 있으면 건너뛴다.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $policy$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['purchases','purchase_items','expenses'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS ledger_write_roles_insert ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS ledger_write_roles_update ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS ledger_write_roles_delete ON public.%I', t);
    EXECUTE format('CREATE POLICY ledger_write_roles_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (public.can_write_store_sales(store_id))', t);
    EXECUTE format('CREATE POLICY ledger_write_roles_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING (public.can_write_store_sales(store_id)) WITH CHECK (public.can_write_store_sales(store_id))', t);
    EXECUTE format('CREATE POLICY ledger_write_roles_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING (public.can_write_store_sales(store_id))', t);
  END LOOP;
END $policy$;

DO $guards$
DECLARE
  target text;
  fn record;
  found_count integer;
  definition text;
  body_source text;
  body_prefix text;
  marker constant text := '/* ledger_write_roles_guard */';
  guard constant text := 'IF NOT public.can_write_store_sales(p_store_id) THEN RAISE EXCEPTION ''LEDGER_WRITE_DENIED'' USING ERRCODE=''42501''; END IF;';
BEGIN
  FOREACH target IN ARRAY ARRAY['create_purchase_entry','create_purchase_with_amounts','create_purchase_with_evidence'] LOOP
    found_count := 0;
    FOR fn IN SELECT p.oid, p.prosecdef, 'p_store_id' = ANY(coalesce(p.proargnames, ARRAY[]::text[])) AS has_store_arg
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = target LOOP
      found_count := found_count + 1;
      IF NOT fn.prosecdef OR NOT fn.has_store_arg THEN
        RAISE EXCEPTION 'Unexpected purchase write function shape: %', target;
      END IF;
      definition := pg_get_functiondef(fn.oid);
      IF position(marker IN definition) = 0 THEN
        IF definition !~* E'\\mBEGIN\\M' THEN RAISE EXCEPTION 'Unexpected purchase write function shape: %', target; END IF;
        definition := regexp_replace(definition, E'\\mBEGIN\\M', 'BEGIN ' || marker || ' ' || guard, 'i');
        EXECUTE definition;
      END IF;
      SELECT p.prosrc INTO body_source FROM pg_proc p WHERE p.oid = fn.oid;
      body_prefix := split_part(body_source, marker, 1);
      -- 표식 앞은 [<<라벨>>] [DECLARE 단순 선언] BEGIN 뿐이어야 한다(주석·문자열·따옴표 식별자 안에 들어가면 멈춤).
      -- 바깥 예외 처리기가 가드의 RAISE를 삼키지 못하게 EXCEPTION WHEN이 있으면 멈춘다. 표식 바로 뒤가 가드 문장인지도 본다.
      IF body_prefix !~* E'^\\s*(<<\\w+>>\\s*)?(DECLARE\\M[^''"$/-]*)?\\mBEGIN\\s*$'
        OR body_source ~* E'\\mEXCEPTION\\s+WHEN\\M'
        OR ltrim(split_part(body_source, marker, 2)) NOT LIKE guard || '%' THEN
        RAISE EXCEPTION 'Purchase write guard is not at body start: %', target;
      END IF;
    END LOOP;
    IF found_count = 0 THEN RAISE EXCEPTION 'Missing purchase write function: %', target; END IF;
  END LOOP;
END $guards$;

-- 품목 금액 수정: 손익은 보지만 쓰기 권한이 없으면 막는다. 나머지 응답은 내부 함수(private.edit_purchase_item) 그대로.
CREATE OR REPLACE FUNCTION public.update_purchase_item_amount(p_item_id uuid, p_quantity numeric, p_amount numeric, p_expected_version bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.purchase_items WHERE id = p_item_id
    AND public.can_read_store_financials(store_id) AND NOT public.can_write_store_sales(store_id)) THEN
    RAISE EXCEPTION 'LEDGER_WRITE_DENIED' USING ERRCODE = '42501';
  END IF;
  PERFORM private.edit_purchase_item(p_item_id, p_quantity, p_amount, p_expected_version);
END;
$$;
REVOKE ALL ON FUNCTION public.update_purchase_item_amount(uuid, numeric, numeric, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_purchase_item_amount(uuid, numeric, numeric, bigint) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
