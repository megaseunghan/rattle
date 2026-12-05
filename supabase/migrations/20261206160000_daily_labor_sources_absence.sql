-- 목적: 일별 인건비 RPC(get_daily_labor_sources)의 저장된 월 명세 줄(payrolls, source_kind='saved_payroll')에
--   유급 승인 결근 금액(paid_absence_pay)과 확인한 주휴수당(weekly_rest_pay)을 함께 돌려준다.
--   앱 lib/services/dailyLaborSeries.ts가 이 두 값을 그 달 말일에 얹어 일별 인건비 합계가 명세 세전과 같게 한다.
--   돌려주는 칸만 더한다. 기존 칸·금액·권한(is_store_admin)·공유 범위·일별 근무 투영 줄(approved_daily_projection)은 그대로다.
-- 정책 문서: docs/intent/결원-대타-주휴-인건비.md 「손익 반영」.
-- 선행 파일: 20261127122000_payroll_v2_labor_read_models.sql(함수 본문), 20261127130000_probation_rate.sql(본문 한 곳 치환),
--   20261206130000_rest_days_weekly_rest.sql(payroll.paid_absence_pay·weekly_rest_pay 열).
-- 방식: 20261127130000과 같은 md5 가드 + 한 곳 치환. 지금 본문(20261127122000 본문에 130000 치환을 한 것)의 md5가
--   예상값과 다르면 PAYROLL_LABOR_SOURCES_BASE_CHANGED로 멈춘다. 본문 전체를 다시 쓰지 않으므로 다른 부분이 바뀔 위험이 없고,
--   누가 먼저 본문을 바꿨으면 덮어쓰지 않고 멈춘다. get_financial_summaries_v2는 건드리지 않는다(명세 gross를 이미 쓴다).
-- 바꾸는 것: 'applied_hourly_wage',p.applied_hourly_wage,'work_source',p.work_source,'source_kind','saved_payroll'
--   → 같은 줄에 'paid_absence_pay',p.paid_absence_pay,'weekly_rest_pay',p.weekly_rest_pay 추가(주휴 미확인 = null 그대로).
-- 잠금: CREATE OR REPLACE FUNCTION만(표 잠금 없음).
-- 재실행: 본문 md5가 바꾼 뒤 값(3a3ef037…)이면 아무것도 하지 않고 지나간다(권한 고정만 다시 한다).
--   바꾸기 전 값도 바꾼 뒤 값도 아니면 PAYROLL_LABOR_SOURCES_BASE_CHANGED로 멈춘다. 적용 순서: 100000 → 110000 → 120000 → 130000 → 140000 → 150000 → 160000.
BEGIN;
SET LOCAL lock_timeout = '5s';


DO $swap$
DECLARE cur text; def text; old_part text; new_part text;
BEGIN
  IF to_regprocedure('public.get_daily_labor_sources(uuid,text)') IS NULL
    OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'payroll' AND column_name = 'paid_absence_pay')
    OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'payroll' AND column_name = 'weekly_rest_pay') THEN
    RAISE EXCEPTION 'PAYROLL_LABOR_SOURCES_BASE_CHANGED';
  END IF;
  cur := md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.get_daily_labor_sources(uuid,text)'::regprocedure));
  -- 이미 이 파일로 바꾼 본문이면 아무것도 하지 않는다(다시 실행해도 안전).
  IF cur = '3a3ef037e276a751914cad9224a2f24c' THEN RETURN; END IF;
  IF cur <> 'a1991c6fcb9524c488f4eb81b11b0e1a' THEN RAISE EXCEPTION 'PAYROLL_LABOR_SOURCES_BASE_CHANGED'; END IF;
  def := pg_get_functiondef('public.get_daily_labor_sources(uuid,text)'::regprocedure);
  old_part := '''applied_hourly_wage'',p.applied_hourly_wage,''work_source'',p.work_source,''source_kind'',''saved_payroll'')';
  new_part := '''applied_hourly_wage'',p.applied_hourly_wage,''work_source'',p.work_source,''source_kind'',''saved_payroll'','
    || '''paid_absence_pay'',p.paid_absence_pay,''weekly_rest_pay'',p.weekly_rest_pay)';
  IF (length(def) - length(replace(def, old_part, ''))) / length(old_part) <> 1 THEN RAISE EXCEPTION 'PAYROLL_LABOR_SOURCES_BASE_CHANGED'; END IF;
  EXECUTE replace(def, old_part, new_part);
END $swap$;

-- CREATE OR REPLACE는 권한을 유지하지만, 원래 정의와 같게 다시 고정한다(20261124150000: authenticated만).
REVOKE ALL ON FUNCTION public.get_daily_labor_sources(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_daily_labor_sources(uuid, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
