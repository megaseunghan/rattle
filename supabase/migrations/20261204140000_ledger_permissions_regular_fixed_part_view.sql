-- 목적: 권한 표 ③ 매입·비용을 확정 표대로 맞춘다(사용자 확정 2026-12-03, docs/intent/점장-권한.md 「매출·매입·재고·레시피」).
--   (1) 정규직(재직·승인, 손익 공유 매장)도 고정비를 적는다: 이번 달 고정비 행, 매달 나가는 고정비 규칙(저장·목록), 지난달 고정비 옮기기.
--       기준은 매입·비용 쓰기와 같다(can_write_store_sales = 사장·점장·재직 정규직, 그리고 손익 공유).
--   (2) 정규직도 비용·매달 나가는 고정비에 증빙 사진을 올리고 지운다(지금은 매입만). 읽기는 손익 공유 범위 그대로.
--   (3) 손익을 공유받은 파트타이머도 이번 달 매달 나가는 고정비 발생분을 읽는다(비용 합계가 사람마다 달라지지 않게). 규칙 목록·쓰기는 주지 않는다.
--   파트타이머의 매입·비용 쓰기 차단(ledger_write_roles_*, 20261202130000)과 원가 숨김(20261202190000)은 그대로 둔다.
-- 정책 문서: docs/intent/점장-권한.md, docs/intent/세부-화면-개편과-매입비용-권한.md.
-- 선행 파일(적용 순서): 20261105120000_expense_occurrence_dates.sql(validate_expense_occurrence),
--   20261105130000_recurring_fixed_expenses.sql(save_recurring_fixed_expense·get_recurring_fixed_expenses·copy_fixed_expenses_with_dates),
--   20261119140000_evidence_review_fixes.sql(evidence_target_access), 20261201150000_manual_sales_write_roles.sql(can_write_store_sales),
--   20261202120000_fixed_expense_schedule_reader.sql(can_read_fixed_expense_schedule), 20261202130000_ledger_write_roles.sql,
--   20261202235000_rls_store_ids_initplan.sql(expenses 정책을 rls.*_store_ids() 모양으로 바꾼 뒤 상태를 전제).
--   이 파일 다음: 없음. 원격 적용은 별도 승인 필요.
-- 배포 순서: 이 SQL을 먼저 적용하고 앱을 발행한다(앱이 먼저 나가면 정규직 고정비 쓰기·파트타이머 고정비 읽기가 서버에서 거절된다).
-- 되돌림 주의: supabase/operations/rollback-rls-store-ids-initplan.sql은 expenses_* 정책 식이 바뀐 것을 보고
--   RLS_STORE_IDS_ROLLBACK_POLICY_CHANGED로 멈춘다. 그 백업 행을 손으로 되돌리면 고정비 관리자 전용 조건이 되살아나므로,
--   되돌려야 하면 이 파일의 ALTER POLICY를 먼저 반대로 적용한 뒤 그 스크립트를 실행한다.
-- 방식: 함수는 선행 파일 본문을 그대로 옮기고 권한 확인 줄만 바꾼다(계산·반환·잠금은 같음). 비용 표 정책은 ALTER POLICY로
--   고정비 관리자 조건만 뗀다(역할·이름 유지). 고정비를 포함한 비용 쓰기는 이미 RESTRICTIVE ledger_write_roles_*(can_write_store_sales)와
--   financial_sharing_gate가 막고, 트리거가 한 번 더 확인한다.
-- 관리자 전용으로 남기는 것: get_effective_expense_rows·get_daily_expense_series(관리자 집계 경로), 규칙·버전 표 직접 읽기.
-- 거절 오류: 고정비 쓰기 거절은 'LEDGER_WRITE_DENIED'(42501)로 바꾼다(매입·비용 쓰기 거절과 같은 코드). 앱은 버튼을 숨기므로 평소엔 보이지 않는다.
-- 자료 변경 없음. 잠금: 함수 교체와 expenses ALTER POLICY가 짧게 잠금을 잡는다. 5초 안에 못 잡으면 멈춘다(다시 실행하면 된다).
-- 재실행: CREATE OR REPLACE·ALTER POLICY·REVOKE/GRANT라 여러 번 적용해도 같은 결과다.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── (1) 고정비 쓰기 기준 ───────────────────────────────────────────
-- 사장·점장, 또는 손익 공유가 허용된 같은 매장의 재직·승인 정규직.
CREATE OR REPLACE FUNCTION public.can_write_fixed_expenses(p_store_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT coalesce(public.can_write_store_sales(p_store_id), false) AND coalesce(public.can_read_store_financials(p_store_id), false);
$$;
-- 판정 함수는 서버 함수 안에서만 쓴다(클라이언트가 매장 ID로 떠보지 못하게).
REVOKE ALL ON FUNCTION public.can_write_fixed_expenses(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.assert_fixed_expense_write(p_store_id uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
BEGIN
  IF NOT public.can_write_fixed_expenses(p_store_id) THEN RAISE EXCEPTION 'LEDGER_WRITE_DENIED' USING ERRCODE = '42501'; END IF;
END $$;
-- copy_fixed_expenses_with_dates(SECURITY INVOKER)가 부르므로 authenticated 실행은 연다(이전 assert_store_finance_access와 같은 노출).
REVOKE ALL ON FUNCTION public.assert_fixed_expense_write(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assert_fixed_expense_write(uuid) TO authenticated;

-- 비용 표: 고정비 관리자 조건을 뗀다. 쓰기 역할·손익 공유는 RESTRICTIVE 정책이 계속 본다.
ALTER POLICY expenses_insert ON public.expenses WITH CHECK (COALESCE(store_id = ANY ((SELECT rls.member_store_ids())::uuid[]), false));
ALTER POLICY expenses_update ON public.expenses USING (COALESCE(store_id = ANY ((SELECT rls.member_store_ids())::uuid[]), false)) WITH CHECK (COALESCE(store_id = ANY ((SELECT rls.member_store_ids())::uuid[]), false));
ALTER POLICY expenses_delete ON public.expenses USING (COALESCE(store_id = ANY ((SELECT rls.member_store_ids())::uuid[]), false));

-- 비용 검증 트리거: 고정비 줄의 관리자 확인을 쓰기 역할 확인으로 바꾼다(나머지 검증은 20261105120000 그대로).
CREATE OR REPLACE FUNCTION public.validate_expense_occurrence() RETURNS trigger
LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF NEW.store_id IS DISTINCT FROM OLD.store_id THEN RAISE EXCEPTION 'EXPENSE_STORE_IMMUTABLE'; END IF;
    IF OLD.occurred_on IS NOT NULL AND NEW.occurred_on IS NULL THEN RAISE EXCEPTION 'EXPENSE_DATE_REQUIRED'; END IF;
    IF OLD.occurred_on IS NULL AND NEW.occurred_on IS NULL AND NEW.year_month IS DISTINCT FROM OLD.year_month THEN
      RAISE EXCEPTION 'EXPENSE_DATE_REQUIRED';
    END IF;
  END IF;
  -- Older installed clients still submit monthly rows. Preserve as undated legacy; never invent a date.
  -- The new date-aware app validates its required occurrence date before writing.
  IF NEW.occurred_on IS NULL AND (NEW.year_month IS NULL OR NEW.year_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' OR left(NEW.year_month,4)='0000') THEN RAISE EXCEPTION 'INVALID_YEAR_MONTH'; END IF;
  IF NEW.occurred_on IS NOT NULL THEN
    IF NOT isfinite(NEW.occurred_on) OR NEW.occurred_on < DATE '0001-01-01' OR NEW.occurred_on > DATE '9999-12-31' THEN
      RAISE EXCEPTION 'EXPENSE_DATE_INVALID';
    END IF;
    NEW.year_month := to_char(NEW.occurred_on, 'YYYY-MM');
  END IF;
  IF NEW.category NOT IN ('고정비','마케팅','시설보수','공과금') OR NEW.category IS NULL
    OR NEW.name IS NULL OR btrim(NEW.name)='' OR NEW.amount IS NULL OR NEW.amount <= 0
    OR NEW.amount::text IN ('NaN','Infinity','-Infinity') THEN
    RAISE EXCEPTION 'EXPENSE_INPUT_INVALID';
  END IF;
  IF NEW.category='고정비' THEN PERFORM pg_advisory_xact_lock(hashtextextended(NEW.store_id::text, 305)); END IF;
  -- 고정비 쓰기는 매입·비용 쓰기와 같은 기준(사장·점장·재직 정규직). 손익 공유 여부는 RLS(financial_sharing_gate)가 본다.
  IF NEW.category='고정비' AND NOT public.can_write_store_sales(NEW.store_id) THEN RAISE EXCEPTION 'LEDGER_WRITE_DENIED' USING ERRCODE='42501'; END IF;
  IF TG_OP='UPDATE' THEN
    IF OLD.category='고정비' AND NOT public.can_write_store_sales(OLD.store_id) THEN RAISE EXCEPTION 'LEDGER_WRITE_DENIED' USING ERRCODE='42501'; END IF;
  END IF;
  RETURN NEW;
END $$;

-- 매달 나가는 고정비 저장·목록, 지난달 고정비 옮기기: 권한 확인 줄만 바꾼다(본문은 20261105130000 그대로).
CREATE OR REPLACE FUNCTION public.save_recurring_fixed_expense(
  p_rule_id uuid,p_store_id uuid,p_effective_month text,p_name text,p_amount numeric,
  p_payment_day integer,p_active boolean,p_end_month text DEFAULT NULL,
  p_source_expense_id uuid DEFAULT NULL,p_expected_revision integer DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r public.recurring_fixed_expenses%ROWTYPE; v public.recurring_fixed_expense_versions%ROWTYPE;
  this_month text := to_char(timezone('Asia/Seoul',now()),'YYYY-MM');
  next_month text := to_char(date_trunc('month',timezone('Asia/Seoul',now()))+interval '1 month','YYYY-MM');
  source_month text;
BEGIN
  PERFORM public.assert_fixed_expense_write(p_store_id);
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'FINANCE_ADMIN_REQUIRED'; END IF;
  PERFORM public.validate_recurring_expense_month(p_effective_month);
  IF p_end_month IS NOT NULL THEN PERFORM public.validate_recurring_expense_month(p_end_month); END IF;
  IF p_rule_id IS NULL OR p_name IS NULL OR btrim(p_name)='' OR p_amount IS NULL OR p_amount<=0
    OR p_amount::text IN ('NaN','Infinity','-Infinity') OR p_payment_day IS NULL OR p_payment_day NOT BETWEEN 1 AND 31
    OR p_active IS NULL OR (p_end_month IS NOT NULL AND p_end_month<p_effective_month) THEN RAISE EXCEPTION 'RECURRING_EXPENSE_INVALID'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_store_id::text,305));
  SELECT * INTO r FROM public.recurring_fixed_expenses WHERE id=p_rule_id FOR UPDATE;
  IF FOUND THEN
    IF r.store_id<>p_store_id OR r.source_expense_id IS DISTINCT FROM p_source_expense_id THEN RAISE EXCEPTION 'RECURRING_EXPENSE_IDENTITY_CHANGED'; END IF;
    IF p_source_expense_id IS NOT NULL THEN
      SELECT e.year_month INTO source_month FROM public.expenses e WHERE e.id=p_source_expense_id AND e.store_id=p_store_id AND e.category='고정비' FOR UPDATE;
      IF NOT FOUND OR source_month>=p_effective_month THEN RAISE EXCEPTION 'RECURRING_EXPENSE_SOURCE_INVALID'; END IF;
    END IF;
    -- An identical request after a lost response is a no-op, even when another
    -- admin subsequently appended a later version. It never reinstates old data.
    SELECT * INTO v FROM public.recurring_fixed_expense_versions x WHERE x.rule_id=p_rule_id
      AND x.effective_month=p_effective_month AND x.name=btrim(p_name) AND x.amount=p_amount
      AND x.payment_day=p_payment_day AND x.active=p_active AND x.end_month IS NOT DISTINCT FROM p_end_month
      AND ((x.revision=1 AND p_expected_revision IS NULL) OR x.revision=p_expected_revision+1)
      ORDER BY x.revision DESC LIMIT 1;
    IF FOUND THEN RETURN p_rule_id; END IF;
    IF p_expected_revision IS DISTINCT FROM r.latest_revision THEN RAISE EXCEPTION 'RECURRING_EXPENSE_VERSION_CONFLICT'; END IF;
    IF p_effective_month<next_month THEN RAISE EXCEPTION 'RECURRING_EXPENSE_FUTURE_CHANGE_REQUIRED'; END IF;
    UPDATE public.recurring_fixed_expenses SET latest_revision=latest_revision+1 WHERE id=p_rule_id RETURNING * INTO r;
  ELSE
    IF p_expected_revision IS NOT NULL THEN RAISE EXCEPTION 'RECURRING_EXPENSE_VERSION_CONFLICT'; END IF;
    IF p_effective_month<this_month THEN RAISE EXCEPTION 'RECURRING_EXPENSE_NO_BACKDATE'; END IF;
    IF p_source_expense_id IS NOT NULL THEN
      IF EXISTS(SELECT 1 FROM public.recurring_fixed_expenses x WHERE x.source_expense_id=p_source_expense_id) THEN RAISE EXCEPTION 'RECURRING_EXPENSE_SOURCE_CONFLICT'; END IF;
      SELECT e.year_month INTO source_month FROM public.expenses e
        WHERE e.id=p_source_expense_id AND e.store_id=p_store_id AND e.category='고정비' FOR UPDATE;
      IF NOT FOUND OR source_month>=p_effective_month THEN RAISE EXCEPTION 'RECURRING_EXPENSE_SOURCE_INVALID'; END IF;
    END IF;
    INSERT INTO public.recurring_fixed_expenses(id,store_id,source_expense_id) VALUES(p_rule_id,p_store_id,p_source_expense_id) RETURNING * INTO r;
  END IF;
  INSERT INTO public.recurring_fixed_expense_versions(rule_id,revision,effective_month,name,amount,payment_day,active,end_month)
    VALUES(p_rule_id,r.latest_revision,p_effective_month,btrim(p_name),p_amount,p_payment_day,p_active,p_end_month);
  RETURN p_rule_id;
END $$;
CREATE OR REPLACE FUNCTION public.get_recurring_fixed_expenses(p_store_id uuid,p_year_month text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE result jsonb; month_start date; month_days integer; today_kst date:=timezone('Asia/Seoul',now())::date;
BEGIN
  PERFORM public.assert_fixed_expense_write(p_store_id);
  PERFORM public.validate_recurring_expense_month(p_year_month);
  month_start := (p_year_month||'-01')::date;
  month_days := extract(day FROM month_start+interval '1 month - 1 day');
  WITH rules AS (
    SELECT r.*, (SELECT min(v.effective_month) FROM recurring_fixed_expense_versions v WHERE v.rule_id=r.id) start_month,
      (SELECT to_jsonb(v) FROM recurring_fixed_expense_versions v WHERE v.rule_id=r.id ORDER BY v.revision DESC LIMIT 1) latest,
      (SELECT to_jsonb(v) FROM recurring_fixed_expense_versions v WHERE v.rule_id=r.id AND v.effective_month<=p_year_month
        ORDER BY v.revision DESC LIMIT 1) current
    FROM recurring_fixed_expenses r WHERE r.store_id=p_store_id
  ), projected AS (
    SELECT r.*, month_start+(least((r.current->>'payment_day')::integer,month_days)-1) occurred_on
    FROM rules r WHERE (r.current->>'active')::boolean
      AND (r.current->>'end_month' IS NULL OR r.current->>'end_month'>=p_year_month)
  ) SELECT jsonb_build_object(
    'rules',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'source_expense_id',source_expense_id,'latest_revision',latest_revision,'latest',latest,'current',current) ORDER BY created_at,id) FROM rules),'[]'::jsonb),
    'adoptedSourceIds',coalesce((SELECT jsonb_agg(source_expense_id ORDER BY source_expense_id) FROM rules WHERE source_expense_id IS NOT NULL AND start_month<=p_year_month),'[]'::jsonb),
    'occurrences',coalesce((SELECT jsonb_agg(jsonb_build_object('id','recurring:'||id::text||':'||p_year_month,'rule_id',id,'year_month',p_year_month,
      'name',current->>'name','amount',(current->>'amount')::numeric,'payment_day',(current->>'payment_day')::integer,'occurred_on',occurred_on,
      'status',CASE WHEN occurred_on>today_kst THEN 'scheduled' ELSE 'due' END) ORDER BY occurred_on NULLS LAST,id) FROM projected),'[]'::jsonb)
  ) INTO result;
  RETURN result;
END $$;
CREATE OR REPLACE FUNCTION public.copy_fixed_expenses_with_dates(p_store_id uuid,p_year_month text,p_dates jsonb) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE source_month text; source_count integer; recurring jsonb; source_ids text[];
BEGIN
  PERFORM public.assert_fixed_expense_write(p_store_id);
  PERFORM public.validate_recurring_expense_month(p_year_month);
  PERFORM pg_advisory_xact_lock(hashtextextended(p_store_id::text,305));
  IF EXISTS(SELECT 1 FROM expenses WHERE store_id=p_store_id AND category='고정비' AND year_month=p_year_month) THEN RAISE EXCEPTION 'FIXED_EXPENSES_ALREADY_EXIST'; END IF;
  recurring:=public.get_recurring_fixed_expenses(p_store_id,p_year_month);
  SELECT max(year_month) INTO source_month FROM expenses WHERE store_id=p_store_id AND category='고정비' AND year_month<p_year_month;
  PERFORM 1 FROM expenses WHERE store_id=p_store_id AND category='고정비' AND year_month=source_month ORDER BY id FOR UPDATE;
  SELECT array_agg(e.id::text ORDER BY e.id::text) INTO source_ids FROM expenses e WHERE e.store_id=p_store_id AND e.category='고정비' AND e.year_month=source_month
    AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(recurring->'adoptedSourceIds') a WHERE a.value=e.id::text);
  source_count:=coalesce(cardinality(source_ids),0);
  IF source_count=0 OR jsonb_typeof(p_dates) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'FIXED_COPY_INVALID'; END IF;
  IF jsonb_array_length(p_dates)<>source_count OR (SELECT count(DISTINCT x->>'id') FROM jsonb_array_elements(p_dates) x)<>source_count
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_dates) x WHERE NOT coalesce(x->>'id'=ANY(source_ids),false)
      OR x->>'occurred_on' IS NULL OR x->>'occurred_on' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      OR to_char((x->>'occurred_on')::date,'YYYY-MM')<>p_year_month) THEN RAISE EXCEPTION 'FIXED_COPY_INVALID'; END IF;
  INSERT INTO expenses(store_id,year_month,category,name,amount,occurred_on)
    SELECT p_store_id,p_year_month,e.category,e.name,e.amount,(x->>'occurred_on')::date FROM jsonb_array_elements(p_dates) x
      JOIN expenses e ON e.id::text=x->>'id' AND e.store_id=p_store_id;
END $$;

-- ── (2) 증빙 사진: 비용은 쓰기 역할, 매달 나가는 고정비는 쓰기 역할(올리기·지우기)·발생분 읽기 범위(보기) ──
-- 본문은 20261119140000 그대로이고 비용·반복 고정비 줄만 바꾼다. 매입 줄은 그대로다.
CREATE OR REPLACE FUNCTION public.evidence_target_access(sid uuid,p uuid,e uuid,r uuid,m text,w boolean DEFAULT false)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT auth.uid() IS NOT NULL AND public.can_read_store_financials(sid) AND
 EXISTS (SELECT 1 FROM public.stores WHERE id=sid AND deleted_at IS NULL) AND
 CASE WHEN p IS NOT NULL AND e IS NULL AND r IS NULL AND m IS NULL THEN
   EXISTS(SELECT 1 FROM public.purchases WHERE id=p AND store_id=sid) AND
   (NOT w OR public.is_store_admin(sid) OR EXISTS(
     SELECT 1 FROM public.employees employee JOIN public.store_members member
       ON member.store_id=employee.store_id AND member.user_id=employee.user_id
     WHERE employee.store_id=sid AND employee.user_id=auth.uid() AND employee.is_active
       AND employee.employment_type='regular' AND member.status='approved'))
 WHEN e IS NOT NULL AND p IS NULL AND r IS NULL AND m IS NULL THEN
   EXISTS(SELECT 1 FROM public.expenses WHERE id=e AND store_id=sid) AND (NOT w OR public.can_write_store_sales(sid))
 WHEN r IS NOT NULL AND p IS NULL AND e IS NULL AND m ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
   EXISTS(SELECT 1 FROM public.recurring_fixed_expenses WHERE id=r AND store_id=sid) AND
   CASE WHEN w THEN public.can_write_store_sales(sid) ELSE public.can_read_fixed_expense_schedule(sid) END
 ELSE false END
$$;

-- ── (3) 매달 나가는 고정비 발생분 읽기: 손익을 공유받은 재직·승인 파트타이머까지 ──
-- 본문은 20261202120000 그대로이고 정규직 조건(employment_type='regular')만 뗀다. 손익 공유 범위는 can_read_store_financials가 본다.
CREATE OR REPLACE FUNCTION public.can_read_fixed_expense_schedule(p_store_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT auth.uid() IS NOT NULL AND (public.is_store_admin(p_store_id) OR (
    coalesce(public.can_read_store_financials(p_store_id), false) AND EXISTS (
      SELECT 1 FROM public.stores s
      JOIN public.store_members m ON m.store_id = s.id AND m.user_id = auth.uid() AND m.status = 'approved'
      JOIN public.employees e ON e.store_id = s.id AND e.user_id = auth.uid() AND e.is_active
      WHERE s.id = p_store_id AND s.deleted_at IS NULL)));
$$;
REVOKE ALL ON FUNCTION public.can_read_fixed_expense_schedule(uuid) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
