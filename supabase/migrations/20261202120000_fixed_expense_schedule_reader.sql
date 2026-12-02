-- 목적: 매달 나가는 고정비(반복 고정비 규칙)의 이번 달 발생분을 정규직도 '읽기만' 할 수 있게 한다.
--   지금은 get_recurring_fixed_expenses가 사장·점장(is_store_admin)만 허용해, 정규직의 비용 합계에서 반복 고정비가 빠져
--   사람마다 합계가 달랐다. 고치기(save_recurring_fixed_expense)와 규칙 목록·버전 표는 그대로 관리자만이다.
-- 정책 문서: docs/intent/매입-비용-달력-화면.md(대상: 정규직도 고정비가 포함된 합계를 읽기만),
--   Notion 「화면 검토 결과 › S06 매입 목록」 확정 · 2026-11-30(정규직도 고정비 합계 보기, 읽기만).
-- 선행 파일: 20261105130000_recurring_fixed_expenses.sql(규칙·버전 표, get_recurring_fixed_expenses 계산식),
--   20261023123000_store_setup_financial_sharing.sql(can_read_store_financials), 20261114120000_store_soft_delete.sql(stores.deleted_at),
--   20261117150000_role_model_core.sql(is_store_admin = 사장 또는 점장).
-- 허용: 사장·점장, 또는 손익 공유가 허용된(can_read_store_financials) 같은 매장의 승인·재직 정규직. 파트타이머·대기·퇴사·다른 매장·지운 매장은 거절.
--   파트타이머 정책은 아직 정하지 않아 이번에 넓히지 않는다.
-- 반환: get_recurring_fixed_expenses와 같은 계산식의 adoptedSourceIds·occurrences만(규칙 목록 rules는 빼서 편집용 정보는 주지 않는다).
--   계산식이 바뀌면 두 함수를 함께 고친다(scripts/validate-fixed-expense-schedule-sql.mjs가 두 결과가 같은지 검사).
-- 자료 변경 없음. 표·정책은 건드리지 않고 함수 두 개만 더한다. 잠금은 함수 생성뿐이라 짧다.
-- 재실행: CREATE OR REPLACE + REVOKE/GRANT라 여러 번 적용해도 같은 결과다.
BEGIN;

CREATE OR REPLACE FUNCTION public.can_read_fixed_expense_schedule(p_store_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT auth.uid() IS NOT NULL AND (public.is_store_admin(p_store_id) OR (
    coalesce(public.can_read_store_financials(p_store_id), false) AND EXISTS (
      SELECT 1 FROM public.stores s
      JOIN public.store_members m ON m.store_id = s.id AND m.user_id = auth.uid() AND m.status = 'approved'
      JOIN public.employees e ON e.store_id = s.id AND e.user_id = auth.uid() AND e.is_active AND e.employment_type = 'regular'
      WHERE s.id = p_store_id AND s.deleted_at IS NULL)));
$$;
-- 판정 함수는 아래 SECURITY DEFINER 함수 안에서만 쓴다. 클라이언트가 아무 매장 ID로 권한 여부를 떠보지 못하게 실행 권한을 주지 않는다.
REVOKE ALL ON FUNCTION public.can_read_fixed_expense_schedule(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_fixed_expense_schedule(p_store_id uuid, p_year_month text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE result jsonb; month_start date; month_days integer; today_kst date := timezone('Asia/Seoul', now())::date;
BEGIN
  IF NOT public.can_read_fixed_expense_schedule(p_store_id) THEN
    RAISE EXCEPTION 'FIXED_EXPENSE_READ_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  PERFORM public.validate_recurring_expense_month(p_year_month);
  month_start := (p_year_month || '-01')::date;
  month_days := extract(day FROM month_start + interval '1 month - 1 day');
  -- 아래 계산은 get_recurring_fixed_expenses(20261105130000)의 rules·projected와 같다.
  WITH rules AS (
    SELECT r.*, (SELECT min(v.effective_month) FROM public.recurring_fixed_expense_versions v WHERE v.rule_id = r.id) start_month,
      (SELECT to_jsonb(v) FROM public.recurring_fixed_expense_versions v WHERE v.rule_id = r.id AND v.effective_month <= p_year_month
        ORDER BY v.revision DESC LIMIT 1) current
    FROM public.recurring_fixed_expenses r WHERE r.store_id = p_store_id
  ), projected AS (
    SELECT r.*, month_start + (least((r.current->>'payment_day')::integer, month_days) - 1) occurred_on
    FROM rules r WHERE (r.current->>'active')::boolean
      AND (r.current->>'end_month' IS NULL OR r.current->>'end_month' >= p_year_month)
  ) SELECT jsonb_build_object(
    'adoptedSourceIds', coalesce((SELECT jsonb_agg(source_expense_id ORDER BY source_expense_id) FROM rules
      WHERE source_expense_id IS NOT NULL AND start_month <= p_year_month), '[]'::jsonb),
    'occurrences', coalesce((SELECT jsonb_agg(jsonb_build_object('id', 'recurring:' || id::text || ':' || p_year_month, 'rule_id', id,
      'year_month', p_year_month, 'name', current->>'name', 'amount', (current->>'amount')::numeric,
      'payment_day', (current->>'payment_day')::integer, 'occurred_on', occurred_on,
      'status', CASE WHEN occurred_on > today_kst THEN 'scheduled' ELSE 'due' END) ORDER BY occurred_on NULLS LAST, id) FROM projected), '[]'::jsonb)
  ) INTO result;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.get_fixed_expense_schedule(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_fixed_expense_schedule(uuid, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
