-- 목적: 급여 마감 때 '쉰 날'(근무표에 있었는데 기록이 없는 날)을 묻고 답을 남기며, 파트타이머 주휴수당을 서버가 주(월~일) 단위로
--   계산해 사장·점장이 확인(더하기)한 뒤에만 명세 세전에 넣는다. 유급 승인 결근 금액과 정규직 퇴사 일할·하루치 공제(스냅샷 2판)도
--   명세 금액 검증에 넣는다. 사용자 확정 2026-12-05.
-- 정책 문서: docs/intent/결원-대타-주휴-인건비.md(「쉰 날」「매장이 쉰 날」「주휴수당」「정규직 공제」「정규직 퇴사」「수습」
--   「마감 뒤 정정」「적용 시작」「권한」), docs/intent/점장-권한.md(쉰 날 답·주휴 확인은 사장 또는 본인이 아닌 점장).
-- 선행 파일: 20261206100000_schedule_history_and_day_exceptions.sql(schedule_on·kst_today·absence_rules_start·
--   schedule_day_exceptions·public_holidays), 20261206110000_shift_cover.sql(대타 예외 줄), 20261206120000_break_rules.sql
--   (store_break_rules·break_minutes·refresh_attendance_daily_work·set_daily_break_waived),
--   20261027011000_daily_work_snapshots.sql(apply_daily_payroll·validate_daily_payroll_snapshot·daily_work_month_snapshot 유일 정의),
--   20261027010000_wage_effective_baselines.sql(regular_snapshot_gross·validate_regular_snapshot 유일 정의),
--   20261018_part_time_minutes_settlement.sql(prepare_payroll_work 최신 정의 — 바꾸지 않음),
--   20261117170000_manager_rpc_policy.sql(can_manage_employee_attendance), 20261127130000_probation_rate.sql(수습 비율).
-- 바꾸는 것:
--   1) employees: probation_contract_1y·probation_simple_labor(수습 조건 두 질문, NULL=답 안 함)·resigned_on(마지막 근무일).
--      직원 수정 길(RLS·트리거)은 그대로다. 점장 본인 직원 행은 기존 가드가 연락처·계좌 밖의 칸을 막으므로 이 칸도 사장만 바꾼다.
--      다시 채용(is_active false→true)하면 resigned_on을 비운다(BEFORE UPDATE OF is_active 트리거).
--   2) payroll: weekly_rest_pay(NULL=아직 안 더함, 0원과 다르다)·weekly_rest_snapshot(더할 때의 서버 주별 계산)·
--      weekly_rest_confirmed_by/_at·weekly_rest_edited·paid_absence_pay(기본 0)·absence_snapshot·first_settled_at·
--      settled_weekly_rest_pay(정산 완료로 바뀔 때마다 그때의 주휴, 없으면 0. 기존 줄은 백필하지 않음 = 하한 없음).
--      이 칸들은 서버 함수만 쓴다(앱 직접 쓰기 거절 PAYROLL_SERVER_OWNED). first_settled_at은 처음 정산 완료될 때 채우고 비우지 않는다.
--      백필: 지금 정산된 줄은 settled_at으로, 정산됐다가 풀린 줄은 급여 변경 이력(payroll_work_history, 20261016부터 남음)의
--      첫 정산 기록으로 채운다. 이력이 생기기 전에 정산했다가 풀린 달은 알 수 없어 비어 있다(이 백필 문장만 payroll 트리거를 잠시 끈다).
--   3) 파트타이머 명세 금액 검증: gross = 일별 근무 합계 + paid_absence_pay + coalesce(weekly_rest_pay, 0).
--      새 칸이 모두 0/NULL이면 예전과 같은 결과다. 일별 근무 금액 제약·daily_work_snapshot 모양은 그대로다.
--      검증할 때(정산 포함) absence_snapshot·paid_absence_pay가 지금 예외와 같아야 하고(아니면 DAILY_WORK_REVIEW_REQUIRED),
--      더한 주휴가 있으면 그 스냅샷이 지금 서버 계산과 같아야 한다(아니면 WEEKLY_REST_CHANGED — '다시 확인').
--   4) 정규직 스냅샷 2판(version 2): 퇴사일 뒤 날짜 없음, deducted 날짜 = 그 직원의 살아 있는 공제 예외 날짜.
--      regular_snapshot_gross는 deducted 날짜를 빼고 더한다(1판은 deducted가 없어 결과가 같다). 공제 예외가 있는 달에 1판을 쓰면 거절한다.
--   5) 쉰 날: private.rest_day_slot·rest_day_candidates, get_payroll_close_gaps, answer_rest_day, answer_store_closed_day.
--   6) 주휴: private.weekly_rest_for_period(유일한 계산), get_weekly_rest_estimates, confirm_weekly_rest.
--      일별 근무·쉰 날 답이 바뀌면 그 주가 걸린 달의 '더한 주휴'는 다시 확인해야 한다: 서버 계산이 달라지면 확인 전(confirmed=false)으로
--      보이고, 그 달 명세가 정산돼 있으면 정산을 푼다(정산만 푸는 서버 해제 — 금액 칸은 그대로라 점장 본인 행도 기존 가드 범위 안).
--   7) apply_daily_payroll: 유급 승인 결근 금액·absence_snapshot을 함께 저장한다. 더한 주휴가 지금 계산과 같고 앱이 그 금액을 포함한
--      세전을 보내면 유지하고, 주휴를 뺀 세전을 보내면 주휴 확인을 푼다.
--   8) set_daily_break_waived: '정산된 적 있음'을 first_settled_at 기준으로 본다(20261206120000의 TODO).
--   9) get_payroll_close_gaps의 needs_reapply(지금 정산하면 막히는 정산 전 명세)와 get_paid_absence_total(유급 결근 합계 미리 계산).
-- 바꾸지 않는 것: get_financial_summaries_v2·get_daily_labor_sources(주휴·유급 결근·공제는 명세 gross로 손익에 따라간다),
--   prepare_payroll_work, 점장 본인 급여 가드, daily_work_month_snapshot, 이미 작성된 월 명세 금액.
-- 적용 시작: 쉰 날·주휴·공제·유급 결근 계산은 private.absence_rules_start()(기본 2027-01-01) 이후 근무일만 본다.
--   주휴는 주의 일요일이 시작일 이후인 주부터(그 주의 시작일 전 날짜는 개근으로 본다).
-- 오류(고정 코드): PAYROLL_CLOSE_FORBIDDEN·REST_DAY_FORBIDDEN·WEEKLY_REST_FORBIDDEN·PAYROLL_SERVER_OWNED(42501),
--   REST_DAY_INVALID·WEEKLY_REST_INVALID·INVALID_YEAR_MONTH(22023), REST_DAY_NOT_CANDIDATE(P0002),
--   PAYROLL_SETTLED_REDUCTION·WEEKLY_REST_CHANGED(55000),
--   REGULAR_SNAPSHOT_DEDUCTION_MISMATCH·REGULAR_SNAPSHOT_EMPLOYMENT_END_MISMATCH(23514) + 기존 코드(DAILY_WORK_* 등).
--   PAYROLL_SETTLED_REDUCTION은 한 번이라도 정산된 달에서 주휴를 줄이거나 빼는 confirm_weekly_rest·apply_daily_payroll에도 난다.
-- 잠금: employees·payroll에 칸·검사 추가(짧은 ACCESS EXCLUSIVE). 백필은 payroll 트리거를 이 트랜잭션 안에서만 끈다. 5초 안에 못 잡으면 멈춘다.
-- 재실행: 칸 IF NOT EXISTS, 검사 이름 확인 뒤 추가, 함수 CREATE OR REPLACE, 트리거 DROP IF EXISTS 뒤 생성, 백필은 비어 있는 줄만.
-- 원격 적용은 별도 승인 필요. 적용 순서: 100000 → 110000 → 120000 → 이 파일 → 140000 → 150000 → 160000.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. 칸 ─────────────────────────────────────────────────────────────
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS probation_contract_1y boolean;
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS probation_simple_labor boolean;
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS resigned_on date;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employees_resigned_on_after_join' AND conrelid = 'public.employees'::regclass) THEN
    ALTER TABLE public.employees ADD CONSTRAINT employees_resigned_on_after_join
      CHECK (resigned_on IS NULL OR joined_at IS NULL OR resigned_on >= joined_at);
  END IF;
END $$;
COMMENT ON COLUMN public.employees.probation_contract_1y IS '수습 조건: 계약이 1년 이상인가(NULL=답 안 함)';
COMMENT ON COLUMN public.employees.probation_simple_labor IS '수습 조건: 설거지·주방 보조 같은 단순 업무만 하는가(NULL=답 안 함)';
COMMENT ON COLUMN public.employees.resigned_on IS '마지막 근무일(퇴사 처리 때 받음). 정규직 그 달은 이 날까지 날짜로 나눠 계산';

-- 다시 채용(is_active false → true)하면 마지막 근무일을 비운다. 남겨 두면 재입사 뒤 기록·정산이 그 날짜에 막힌다.
-- 비활성 상태에서 resigned_on만 넣거나 고치는 수정은 건드리지 않는다. BEFORE 트리거라 이름 순서상 점장 본인 행 판정(a_…) 뒤에 돌고,
-- 출퇴근 휴대폰 트리거(track_attendance_device_*·revoke_attendance_devices_on_resign)는 AFTER라 서로 영향이 없다.
CREATE OR REPLACE FUNCTION private.clear_resigned_on_rehire() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT OLD.is_active AND NEW.is_active THEN NEW.resigned_on := NULL; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.clear_resigned_on_rehire() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS employees_rehire_clear_resigned_on ON public.employees;
CREATE TRIGGER employees_rehire_clear_resigned_on BEFORE UPDATE OF is_active ON public.employees
  FOR EACH ROW EXECUTE FUNCTION private.clear_resigned_on_rehire();

ALTER TABLE public.payroll ADD COLUMN IF NOT EXISTS weekly_rest_pay numeric(12,0);
ALTER TABLE public.payroll ADD COLUMN IF NOT EXISTS weekly_rest_snapshot jsonb;
ALTER TABLE public.payroll ADD COLUMN IF NOT EXISTS weekly_rest_confirmed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.payroll ADD COLUMN IF NOT EXISTS weekly_rest_confirmed_at timestamptz;
ALTER TABLE public.payroll ADD COLUMN IF NOT EXISTS weekly_rest_edited boolean NOT NULL DEFAULT false;
ALTER TABLE public.payroll ADD COLUMN IF NOT EXISTS paid_absence_pay numeric(12,0) NOT NULL DEFAULT 0;
ALTER TABLE public.payroll ADD COLUMN IF NOT EXISTS absence_snapshot jsonb;
ALTER TABLE public.payroll ADD COLUMN IF NOT EXISTS first_settled_at timestamptz;
ALTER TABLE public.payroll ADD COLUMN IF NOT EXISTS settled_weekly_rest_pay numeric(12,0) CHECK (settled_weekly_rest_pay >= 0);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_absence_rest_shape' AND conrelid = 'public.payroll'::regclass) THEN
    ALTER TABLE public.payroll ADD CONSTRAINT payroll_absence_rest_shape CHECK (
      paid_absence_pay >= 0
      AND (weekly_rest_pay IS NULL OR weekly_rest_pay >= 0)
      AND (weekly_rest_pay IS NULL) = (weekly_rest_confirmed_at IS NULL)
      AND (weekly_rest_pay IS NULL) = (weekly_rest_snapshot IS NULL)
      AND (weekly_rest_pay IS NOT NULL OR NOT weekly_rest_edited)
      AND (weekly_rest_snapshot IS NULL OR jsonb_typeof(weekly_rest_snapshot) = 'array')
      AND (absence_snapshot IS NULL OR jsonb_typeof(absence_snapshot) = 'array'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS payroll_weekly_rest_confirmed_by ON public.payroll (weekly_rest_confirmed_by) WHERE weekly_rest_confirmed_by IS NOT NULL;
COMMENT ON COLUMN public.payroll.weekly_rest_pay IS '사장·점장이 확인해서 더한 주휴수당. NULL=아직 안 더함(0원과 다르다). gross에 들어 있다';
COMMENT ON COLUMN public.payroll.weekly_rest_snapshot IS '더할 때의 서버 주별 계산(week_start, week_end, promised_minutes, basis, reason, hourly_wage, amount)';
COMMENT ON COLUMN public.payroll.paid_absence_pay IS '유급으로 승인한 결근 금액(파트타이머). gross에 들어 있다';
COMMENT ON COLUMN public.payroll.absence_snapshot IS '명세를 만든 때의 그 달 날짜별 예외 복사(적용 시작일 이후만). 없으면 NULL';
COMMENT ON COLUMN public.payroll.first_settled_at IS '처음 정산 완료된 때. 정산이 풀려도 남는다(마감한 달 판정)';
COMMENT ON COLUMN public.payroll.settled_weekly_rest_pay IS '마지막으로 정산 완료될 때의 주휴(없으면 0). 주휴 하한 기준. NULL=이 칸이 생기기 전 정산(하한 없음)';

-- ── 2. 작은 도우미(private, 클라이언트가 직접 부르지 못한다) ────────────────
CREATE OR REPLACE FUNCTION private.week_monday(p_date date) RETURNS date
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT p_date - (extract(isodow FROM p_date)::integer - 1);
$$;

CREATE OR REPLACE FUNCTION private.month_bounds(p_year_month text, OUT month_from date, OUT month_to date)
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT (p_year_month || '-01')::date, ((p_year_month || '-01')::date + interval '1 month - 1 day')::date
  WHERE p_year_month ~ '^\d{4}-(0[1-9]|1[0-2])$';
$$;

-- 마지막 근무일: 재직 중(is_active)이면 resigned_on이 있어도 없는 것으로 본다(앱과 같은 규칙). 퇴사일을 보는 곳은 모두 이 함수를 쓴다.
CREATE OR REPLACE FUNCTION private.last_work_day(p_employee public.employees) RETURNS date
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p_employee.is_active THEN NULL ELSE p_employee.resigned_on END;
$$;

-- 그 날짜가 수습 기간 안인지(수습 트리거 private.apply_part_time_probation과 같은 판정).
CREATE OR REPLACE FUNCTION private.probation_factor_on(p_employee_id uuid, p_date date) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN e.is_probation AND e.probation_ends_on IS NOT NULL
      AND coalesce(e.probation_started_at::date, e.joined_at) IS NOT NULL
      AND p_date BETWEEN coalesce(e.probation_started_at::date, e.joined_at) AND e.probation_ends_on
    THEN coalesce(e.probation_rate, 0.9) ELSE 1 END
  FROM public.employees e WHERE e.id = p_employee_id;
$$;

-- 그날 시급(수습 반영). 고르는 순서는 일별 근무 자동 반영(refresh_attendance_daily_work)과 같다. 모르면 NULL.
CREATE OR REPLACE FUNCTION private.hourly_rate_on(p_employee_id uuid, p_date date) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE emp public.employees; rate numeric;
BEGIN
  SELECT * INTO emp FROM public.employees WHERE id = p_employee_id;
  IF emp.id IS NULL OR p_date IS NULL THEN RETURN NULL; END IF;
  SELECT h.hourly_wage INTO rate FROM public.employee_wage_history h WHERE h.employee_id = emp.id AND h.store_id = emp.store_id
    AND h.effective_date <= p_date ORDER BY h.effective_date DESC, h.created_at DESC, h.id DESC LIMIT 1;
  IF rate IS NULL THEN
    SELECT h.hourly_wage INTO rate FROM public.employee_wage_history h WHERE h.employee_id = emp.id AND h.store_id = emp.store_id
      ORDER BY h.effective_date, h.created_at DESC, h.id DESC LIMIT 1;
  END IF;
  IF rate IS NULL AND NOT EXISTS (SELECT 1 FROM public.employee_wage_history h WHERE h.employee_id = emp.id AND h.store_id = emp.store_id) THEN
    rate := emp.hourly_wage;
  END IF;
  IF rate IS NULL OR rate <= 0 OR rate >= 100000000 THEN RETURN NULL; END IF;
  RETURN round(rate * private.probation_factor_on(emp.id, p_date), 4);
END $$;

-- 그날 정규직 기본급(급여 조건 이력: 그날 이전 최신, 없으면 가장 이른 조건, 이력이 없으면 직원 정보). 앱 normalizeWageHistory와 같다.
CREATE OR REPLACE FUNCTION private.regular_base_on(p_employee_id uuid, p_date date) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE emp public.employees; base numeric;
BEGIN
  SELECT * INTO emp FROM public.employees WHERE id = p_employee_id;
  IF emp.id IS NULL OR p_date IS NULL THEN RETURN NULL; END IF;
  SELECT h.base_salary INTO base FROM public.employee_wage_history h WHERE h.employee_id = emp.id AND h.store_id = emp.store_id
    AND h.effective_date <= p_date ORDER BY h.effective_date DESC, h.created_at DESC, h.id DESC LIMIT 1;
  IF base IS NULL THEN
    SELECT h.base_salary INTO base FROM public.employee_wage_history h WHERE h.employee_id = emp.id AND h.store_id = emp.store_id
      ORDER BY h.effective_date, h.created_at DESC, h.id DESC LIMIT 1;
  END IF;
  IF base IS NULL AND NOT EXISTS (SELECT 1 FROM public.employee_wage_history h WHERE h.employee_id = emp.id AND h.store_id = emp.store_id) THEN
    base := emp.base_salary;
  END IF;
  IF base IS NULL OR base < 0 THEN RETURN NULL; END IF;
  RETURN base;
END $$;

-- 정규직 하루치 = 그날 기본급 × 수습 계수 ÷ 그 달 달력 일수, 원 단위 반올림(앱 regularDayDeduction과 같다. 2,600,000 ÷ 31 = 83,871).
CREATE OR REPLACE FUNCTION private.regular_day_deduction(p_employee_id uuid, p_date date) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT round(private.regular_base_on(p_employee_id, p_date) * private.probation_factor_on(p_employee_id, p_date)
    / extract(day FROM (date_trunc('month', p_date) + interval '1 month - 1 day'))::numeric);
$$;

-- 근무표 한 칸의 지급 분: 시작~끝(끝 ≤ 시작이면 다음 날 끝) − 그날 시급제 휴게 규칙(켜져 있을 때, 찍힌 분 기준과 같은 식).
CREATE OR REPLACE FUNCTION private.scheduled_paid_minutes(p_store_id uuid, p_date date, p_start time, p_end time) RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE raw integer; rule public.store_break_rules;
BEGIN
  IF p_start IS NULL OR p_end IS NULL OR p_start = p_end THEN RETURN 0; END IF;
  raw := (extract(epoch FROM (p_end - p_start)) / 60)::integer;
  IF p_end < p_start THEN raw := raw + 1440; END IF;
  SELECT r.* INTO rule FROM public.store_break_rules r WHERE r.store_id = p_store_id AND r.pay_type = 'hourly'
    AND r.effective_from <= p_date ORDER BY r.effective_from DESC LIMIT 1;
  IF rule.id IS NOT NULL AND rule.enabled THEN raw := raw - private.break_minutes(raw, 0, rule.min4_minutes, rule.min8_minutes); END IF;
  RETURN raw;
END $$;

-- 파트타이머 유급 승인 결근 하루 금액: 근무표 지급 분 × 그날 시급 ÷ 60(원 단위). 그날 승인된 일별 근무가 있으면 0(두 번 주지 않는다).
-- 정규직은 월급에 들어 있어 0. 시급을 모르면 NULL(0원으로 만들지 않는다).
CREATE OR REPLACE FUNCTION private.paid_absence_amount(p_employee_id uuid, p_date date, p_start time, p_end time) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE emp public.employees; rate numeric;
BEGIN
  SELECT * INTO emp FROM public.employees WHERE id = p_employee_id;
  IF emp.id IS NULL OR emp.employment_type <> 'part_time' THEN RETURN 0; END IF;
  IF EXISTS (SELECT 1 FROM public.payroll_daily_work w WHERE w.employee_id = emp.id AND w.work_date = p_date
      AND w.status = 'approved' AND w.worked_minutes > 0) THEN RETURN 0; END IF;
  rate := private.hourly_rate_on(emp.id, p_date);
  IF rate IS NULL THEN RETURN NULL; END IF;
  RETURN round(private.scheduled_paid_minutes(emp.store_id, p_date, p_start, p_end) * rate / 60);
END $$;

-- 명세에 복사할 그 달 예외(적용 시작일 이후, 살아 있는 줄). 키는 앱 AbsenceSnapshotEntry + paid_amount(유급 승인 결근 금액).
CREATE OR REPLACE FUNCTION private.payroll_absence_snapshot(p_employee_id uuid, p_year_month text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT jsonb_agg(jsonb_build_object('id', x.id, 'employee_id', x.employee_id, 'work_date', x.work_date, 'kind', x.kind,
      'is_paid', x.is_paid, 'deduct_pay', x.deduct_pay, 'deduct_amount', x.deduct_amount,
      'start_time', x.start_time, 'end_time', x.end_time,
      'paid_amount', CASE WHEN x.kind = 'absence_approved' AND x.is_paid
        THEN private.paid_absence_amount(x.employee_id, x.work_date, x.start_time, x.end_time) END)
    ORDER BY x.work_date, x.kind, x.id)
  FROM public.schedule_day_exceptions x
  WHERE x.employee_id = p_employee_id AND x.revoked_at IS NULL AND to_char(x.work_date, 'YYYY-MM') = p_year_month
    AND x.work_date >= private.absence_rules_start();
$$;

CREATE OR REPLACE FUNCTION private.paid_absence_total(p_snapshot jsonb) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(sum((x->>'paid_amount')::numeric), 0) FROM jsonb_array_elements(coalesce(p_snapshot, '[]'::jsonb)) x;
$$;

-- 그 직원·그 달 명세가 한 번이라도 정산된 적 있는지(first_settled_at, 백필 전 줄은 지금 정산 상태도 본다).
CREATE OR REPLACE FUNCTION private.payroll_settled_once(p_employee_id uuid, p_year_month text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.payroll p WHERE p.employee_id = p_employee_id AND p.year_month = p_year_month
    AND (p.first_settled_at IS NOT NULL OR p.is_settled OR p.settled_at IS NOT NULL));
$$;

-- 그 날짜가 든 주(월~일)의 주휴가 정산된 적 있는 명세에 걸려 있는지: 그 주 일요일이 든 달 명세가 한 번이라도 정산됐고,
-- 지금 더해 둔 주휴나 마지막 정산 때 주휴(settled_weekly_rest_pay)가 0보다 크다. 다시 넣기로 주휴 확인이 풀려도 참이다.
-- 그 주 주휴 계산을 낮출 수 있는 쓰기(무단결근 답·휴게 다시 빼기·마감 뒤 출퇴근 감액 판정)가 같이 쓴다.
-- 직전 4주 평균에 미치는 영향(다음 주들의 주휴)은 달 순서대로 정산한다는 전제로 보지 않는다.
CREATE OR REPLACE FUNCTION private.weekly_rest_month_locked(p_employee_id uuid, p_date date) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.payroll p WHERE p.employee_id = p_employee_id
    AND p.year_month = to_char(private.week_monday(p_date) + 6, 'YYYY-MM')
    AND greatest(coalesce(p.weekly_rest_pay, 0), coalesce(p.settled_weekly_rest_pay, 0)) > 0
    AND (p.first_settled_at IS NOT NULL OR p.is_settled OR p.settled_at IS NOT NULL));
$$;

-- ── 3. 쉰 날 판정 ─────────────────────────────────────────────────────
-- 답할 수 있는 칸(조건 1~5): 적용 시작일 이후·오늘 전, 입사일~마지막 근무일 안, 근무표 이력상 근무, 공휴일 아님,
-- 그날 출퇴근·일별 근무 기록 없음(반려된 일별 근무는 기록으로 보지 않음), 대타 예외(대타로 쉼·대타 근무) 없음.
-- 이미 단 답(결근·매장이 쉰 날)은 여기서 보지 않는다(답 바꾸기에 쓴다).
CREATE OR REPLACE FUNCTION private.rest_day_slot(p_employee_id uuid, p_date date, p_today date)
RETURNS TABLE(start_time time, end_time time)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT s.start_time, s.end_time
  FROM public.employees e
  CROSS JOIN LATERAL private.schedule_on(e.id, p_date) s
  WHERE e.id = p_employee_id AND p_date IS NOT NULL AND p_today IS NOT NULL
    AND p_date >= private.absence_rules_start() AND p_date < p_today
    AND (e.is_active OR e.resigned_on IS NOT NULL)
    AND p_date >= coalesce(e.joined_at, p_date) AND (private.last_work_day(e) IS NULL OR p_date <= private.last_work_day(e))
    AND s.is_working AND s.start_time IS NOT NULL AND s.end_time IS NOT NULL AND s.start_time <> s.end_time
    AND NOT EXISTS (SELECT 1 FROM public.public_holidays h WHERE h.holiday_date = p_date)
    AND NOT EXISTS (SELECT 1 FROM public.attendance_effective_punches p WHERE p.employee_id = e.id AND p.work_date = p_date)
    AND NOT EXISTS (SELECT 1 FROM public.payroll_daily_work w WHERE w.employee_id = e.id AND w.work_date = p_date AND w.status <> 'rejected')
    AND NOT EXISTS (SELECT 1 FROM public.schedule_day_exceptions x WHERE x.employee_id = e.id AND x.work_date = p_date
      AND x.revoked_at IS NULL AND x.kind IN ('cover_out', 'cover_in'));
$$;

-- 답 안 한 쉰 날 후보(조건 1~6). 6: 그 기간(p_from~p_to)에 출퇴근 또는 일별 근무 기록이 한 건 이상인 직원만(QR을 안 쓰는 직원 제외).
-- 정규직도 근무표가 있으면 대상이다. 오늘은 인자로 받는다(공개 함수는 한국 날짜 오늘).
CREATE OR REPLACE FUNCTION private.rest_day_candidates(p_store_id uuid, p_from date, p_to date, p_today date)
RETURNS TABLE(employee_id uuid, work_date date, start_time time, end_time time)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  WITH people AS (
    SELECT e.id FROM public.employees e
    WHERE e.store_id = p_store_id AND (e.is_active OR e.resigned_on IS NOT NULL)
      AND (EXISTS (SELECT 1 FROM public.attendance_effective_punches p WHERE p.employee_id = e.id AND p.work_date BETWEEN p_from AND p_to)
        OR EXISTS (SELECT 1 FROM public.payroll_daily_work w WHERE w.employee_id = e.id AND w.work_date BETWEEN p_from AND p_to
          AND w.status <> 'rejected')))
  SELECT pe.id, g.d, s.start_time, s.end_time
  FROM people pe
  CROSS JOIN LATERAL (SELECT x::date AS d FROM generate_series(greatest(p_from, private.absence_rules_start()),
    least(p_to, p_today - 1), interval '1 day') x) g
  CROSS JOIN LATERAL private.rest_day_slot(pe.id, g.d, p_today) s
  WHERE NOT EXISTS (SELECT 1 FROM public.schedule_day_exceptions x WHERE x.employee_id = pe.id AND x.work_date = g.d AND x.revoked_at IS NULL)
  ORDER BY g.d, pe.id;
$$;

-- ── 4. 주휴 계산(유일한 계산) ─────────────────────────────────────────
-- 대상: 파트타이머(시급제). 시급에 주휴를 포함한 직원은 주마다 included_in_wage·0원.
-- 주는 월~일, 일요일이 [기간 시작, 기간 끝]에 드는 주만 이 기간에서 계산한다(26~25일 기간으로 바꿔도 그대로).
-- 일요일이 적용 시작일 전이거나 오늘 이후(끝나지 않은 주), 입사 전·퇴사 뒤 주는 넣지 않는다.
-- 약속한 분: 근무표 이력(재직 날짜만, 휴게 규칙 반영, 대타 근무 제외·대타로 쉰 날 포함) → 직원 주 근무시간 → 실제 근무.
-- 약속이 900분(15시간) 미만이면 직전 4주(재직한 주만, 4주가 안 되면 그 주들) 실제 평균이 900분 이상일 때만 대상이고 그 평균으로 계산한다.
-- 이유 우선순위: included_in_wage → left_before_week_end(일요일 전 퇴사) → unexcused_absence(적용 시작일 이후 무단결근)
--   → no_work(실제 근무 0일) → under_15h → ok. 금액 = round(min(약속 분, 2400) × 그 주 마지막 근무일 적용 시급 ÷ 300).
CREATE OR REPLACE FUNCTION private.weekly_rest_for_period(p_employee_id uuid, p_period_start date, p_period_end date, p_today date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE emp public.employees; v_start date := private.absence_rules_start(); v_join date; ws date; we date; d date;
  promised integer; basis text; known boolean; s record; actual integer; work_days integer; prev_sum integer; prev_n integer;
  k integer; eligible boolean; wage numeric; reason text; amount numeric; result jsonb := '[]'::jsonb; v_end date;
BEGIN
  SELECT * INTO emp FROM public.employees WHERE id = p_employee_id;
  v_end := private.last_work_day(emp);
  IF emp.id IS NULL OR emp.employment_type <> 'part_time' OR p_period_start IS NULL OR p_period_end IS NULL OR p_today IS NULL
     OR p_period_end < p_period_start THEN RETURN '[]'::jsonb; END IF;
  v_join := coalesce(emp.joined_at, (emp.created_at AT TIME ZONE 'Asia/Seoul')::date);
  ws := private.week_monday(p_period_start);
  WHILE ws + 6 <= p_period_end LOOP
    we := ws + 6;
    IF we < v_start OR we >= p_today OR we < v_join OR (v_end IS NOT NULL AND v_end < ws) THEN
      ws := ws + 7; CONTINUE;
    END IF;
    SELECT coalesce(sum(w.worked_minutes), 0)::integer, count(*) FILTER (WHERE w.worked_minutes > 0)::integer INTO actual, work_days
      FROM public.payroll_daily_work w WHERE w.employee_id = emp.id AND w.status = 'approved' AND w.work_date BETWEEN ws AND we;
    promised := 0; known := true;
    FOR d IN SELECT g::date FROM generate_series(ws, we, interval '1 day') g LOOP
      IF d < v_join OR (v_end IS NOT NULL AND d > v_end) THEN CONTINUE; END IF;
      SELECT * INTO s FROM private.schedule_on(emp.id, d);
      IF NOT FOUND THEN known := false; EXIT; END IF;
      IF s.is_working THEN promised := promised + private.scheduled_paid_minutes(emp.store_id, d, s.start_time, s.end_time); END IF;
    END LOOP;
    IF known THEN basis := 'schedule';
    ELSIF coalesce(emp.weekly_minutes, 0) > 0 THEN basis := 'contract'; promised := emp.weekly_minutes;
    ELSE basis := 'actual'; promised := actual;
    END IF;
    eligible := promised >= 900;
    IF NOT eligible THEN
      prev_n := 0;
      FOR k IN 1..4 LOOP
        IF ws - 7 * k + 6 >= v_join THEN prev_n := prev_n + 1; END IF;
      END LOOP;
      SELECT coalesce(sum(w.worked_minutes), 0)::integer INTO prev_sum FROM public.payroll_daily_work w
        WHERE w.employee_id = emp.id AND w.status = 'approved' AND w.work_date BETWEEN ws - 28 AND ws - 1;
      IF prev_n > 0 AND round(prev_sum::numeric / prev_n) >= 900 THEN
        eligible := true; basis := 'actual'; promised := round(prev_sum::numeric / prev_n)::integer;
      END IF;
    END IF;
    SELECT w.applied_hourly_wage INTO wage FROM public.payroll_daily_work w WHERE w.employee_id = emp.id AND w.status = 'approved'
      AND w.worked_minutes > 0 AND w.work_date BETWEEN ws AND we ORDER BY w.work_date DESC LIMIT 1;
    IF NOT FOUND THEN wage := NULL; END IF;
    reason := CASE
      WHEN emp.weekly_rest_included IS TRUE THEN 'included_in_wage'
      WHEN v_end IS NOT NULL AND v_end < we THEN 'left_before_week_end'
      WHEN EXISTS (SELECT 1 FROM public.schedule_day_exceptions x WHERE x.employee_id = emp.id AND x.revoked_at IS NULL
        AND x.kind = 'absence_unexcused' AND x.work_date BETWEEN greatest(ws, v_start) AND we) THEN 'unexcused_absence'
      WHEN work_days = 0 THEN 'no_work'
      WHEN NOT eligible THEN 'under_15h'
      ELSE 'ok' END;
    amount := CASE WHEN reason = 'ok' AND wage IS NOT NULL THEN round(least(promised, 2400) * wage / 300) ELSE 0 END;
    result := result || jsonb_build_array(jsonb_build_object('week_start', ws, 'week_end', we, 'promised_minutes', promised,
      'basis', basis, 'reason', reason, 'hourly_wage', wage, 'amount', amount));
    ws := ws + 7;
  END LOOP;
  RETURN result;
END $$;

-- 명세에 더한 주휴가 지금 서버 계산과 같은지(더하지 않았으면 true).
CREATE OR REPLACE FUNCTION private.weekly_rest_is_current(p_payroll public.payroll, p_today date) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT p_payroll.weekly_rest_pay IS NULL OR p_payroll.weekly_rest_snapshot IS NOT DISTINCT FROM
    private.weekly_rest_for_period(p_payroll.employee_id, b.month_from, b.month_to, p_today)
  FROM private.month_bounds(p_payroll.year_month) b;
$$;

-- 정산한 달 주휴 하한 = least(마지막 정산 때 주휴, 지금 서버 계산 합계). 정산한 적 없거나 이 칸이 생기기 전 정산이면 0.
-- confirm_weekly_rest(줄이기·풀기)와 정산 막기(140000, 주휴 없이·낮게 다시 정산)가 같은 기준을 쓴다.
CREATE OR REPLACE FUNCTION private.weekly_rest_floor(p_payroll public.payroll, p_today date) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT CASE WHEN coalesce(p_payroll.settled_weekly_rest_pay, 0) <= 0 THEN 0
    ELSE least(p_payroll.settled_weekly_rest_pay, (SELECT coalesce(sum((w->>'amount')::numeric), 0)
      FROM private.month_bounds(p_payroll.year_month) b,
        jsonb_array_elements(private.weekly_rest_for_period(p_payroll.employee_id, b.month_from, b.month_to, p_today)) w)) END;
$$;

-- ── 5. 명세 검증·쓰기 ─────────────────────────────────────────────────
-- 파트타이머 명세를 지금 정산하면 DAILY_WORK_REVIEW_REQUIRED로 막히는지(= '월 급여에 다시 반영' 필요).
-- 아래 검증 트리거와 빠진 것 목록(needs_reapply)이 같은 함수를 쓴다. 주휴만 바뀐 것(WEEKLY_REST_CHANGED)은 넣지 않는다.
--   · 일별 명세 스냅샷이 없는데 그 달 일별 근무가 있음, 또는 스냅샷 ≠ 지금 일별 근무(빈 달·승인 전 줄 포함)
--   · 예외 복사(absence_snapshot)·유급 결근 금액(paid_absence_pay)이 지금 예외와 다름
CREATE OR REPLACE FUNCTION private.daily_payroll_needs_reapply(p public.payroll) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE expected jsonb; abs jsonb;
BEGIN
  IF p.daily_work_snapshot IS NULL THEN
    RETURN EXISTS (SELECT 1 FROM public.payroll_daily_work w WHERE w.employee_id = p.employee_id AND to_char(w.work_date, 'YYYY-MM') = p.year_month);
  END IF;
  expected := public.daily_work_month_snapshot(p.employee_id, p.year_month);
  IF expected = '[]'::jsonb OR p.daily_work_snapshot IS DISTINCT FROM expected
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(expected) x WHERE x->>'status' <> 'approved') THEN
    RETURN true;
  END IF;
  abs := private.payroll_absence_snapshot(p.employee_id, p.year_month);
  RETURN p.absence_snapshot IS DISTINCT FROM abs OR p.paid_absence_pay IS DISTINCT FROM private.paid_absence_total(abs);
END $$;

-- 파트타이머 명세 검증(20261027011000 유일 정의 바탕). 바뀐 점: gross 식에 paid_absence_pay·weekly_rest_pay를 더하고,
-- 바꾸지 않은 저장(정산 해제 등) 판정에 새 칸을 넣고, 전체 검증 때 예외 복사·유급 결근 금액·더한 주휴가 지금과 같은지 본다.
-- '다시 반영 필요' 판정은 private.daily_payroll_needs_reapply 한 곳에 둔다(예전 판정 두 줄 + 예외 복사 판정).
CREATE OR REPLACE FUNCTION public.validate_daily_payroll_snapshot() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE expected jsonb; total_minutes integer; total_gross numeric;
BEGIN
 IF NEW.daily_work_snapshot IS NULL THEN
   IF NEW.is_settled AND private.daily_payroll_needs_reapply(NEW) THEN RAISE EXCEPTION 'DAILY_WORK_REVIEW_REQUIRED'; END IF;
   IF TG_OP='UPDATE' AND OLD.daily_work_snapshot IS NOT NULL THEN RAISE EXCEPTION 'DAILY_PAYROLL_LEGACY_OVERWRITE'; END IF;
   RETURN NEW;
 END IF;
 -- Changing deductions or unsettled status must not reinterpret a historical source snapshot.
 IF TG_OP='UPDATE' AND NOT NEW.is_settled AND NEW.daily_work_snapshot=OLD.daily_work_snapshot AND NEW.gross=OLD.gross
 AND NEW.worked_minutes IS NOT DISTINCT FROM OLD.worked_minutes AND NEW.applied_hourly_wage IS NOT DISTINCT FROM OLD.applied_hourly_wage
 AND NEW.paid_absence_pay IS NOT DISTINCT FROM OLD.paid_absence_pay AND NEW.weekly_rest_pay IS NOT DISTINCT FROM OLD.weekly_rest_pay
 AND NEW.absence_snapshot IS NOT DISTINCT FROM OLD.absence_snapshot AND NEW.weekly_rest_snapshot IS NOT DISTINCT FROM OLD.weekly_rest_snapshot THEN RETURN NEW; END IF;
 PERFORM 1 FROM public.employees WHERE id=NEW.employee_id FOR UPDATE;
 IF private.daily_payroll_needs_reapply(NEW) THEN RAISE EXCEPTION 'DAILY_WORK_REVIEW_REQUIRED'; END IF;
 expected:=public.daily_work_month_snapshot(NEW.employee_id,NEW.year_month);
 SELECT sum((x->>'worked_minutes')::integer),sum((x->>'gross')::numeric) INTO total_minutes,total_gross FROM jsonb_array_elements(expected) x;
 IF NEW.worked_minutes IS DISTINCT FROM total_minutes OR NEW.gross IS DISTINCT FROM total_gross + NEW.paid_absence_pay + coalesce(NEW.weekly_rest_pay,0)
 OR NEW.applied_hourly_wage IS NOT NULL OR NEW.work_submission_id IS NOT NULL THEN RAISE EXCEPTION 'DAILY_PAYROLL_TOTAL_MISMATCH'; END IF;
 IF NOT private.weekly_rest_is_current(NEW,private.kst_today(now())) THEN RAISE EXCEPTION 'WEEKLY_REST_CHANGED' USING ERRCODE='55000'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.validate_daily_payroll_snapshot() FROM PUBLIC,anon,authenticated;

-- 일별 근무 합계를 월 명세에 반영(20261027011000 유일 정의 바탕). 바뀐 점: 유급 승인 결근 금액·예외 복사를 함께 저장하고
-- 세전 검증을 '일별 합계 + 유급 결근(+ 유지하는 주휴)'로 한다. 더한 주휴는 지금 계산과 같고 앱이 그 금액을 포함한 세전을 보낼 때만
-- 유지하고, 아니면 확인을 푼다(주휴는 confirm_weekly_rest로 다시 더한다). 단 주휴가 지금 계산과 같은데(바뀌지 않음) 빼려는 세전이고
-- 세전이 정확히 '일별 합계 + 유급 결근'이고 그 달이 한 번이라도 정산됐으면 PAYROLL_SETTLED_REDUCTION으로 막는다.
CREATE OR REPLACE FUNCTION public.apply_daily_payroll(p_employee_id uuid,p_year_month text,p_snapshot jsonb,p_calculated jsonb,p_revision integer DEFAULT NULL)
RETURNS public.payroll LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE e public.employees; prior public.payroll; saved public.payroll; calc public.payroll; expected jsonb; minutes integer; amount numeric; deductions numeric;
 abs jsonb; paid numeric; keep_rest boolean:=false; total numeric;
BEGIN
 SELECT * INTO e FROM public.employees WHERE id=p_employee_id FOR UPDATE;
 IF auth.uid() IS NULL OR e.id IS NULL OR e.employment_type<>'part_time' OR NOT public.is_store_admin(e.store_id) THEN RAISE EXCEPTION 'DAILY_WORK_FORBIDDEN'; END IF;
 IF p_year_month IS NULL OR p_year_month !~ '^\d{4}-(0[1-9]|1[0-2])$' OR p_year_month>to_char(now() AT TIME ZONE 'Asia/Seoul','YYYY-MM') THEN RAISE EXCEPTION 'DAILY_WORK_INVALID'; END IF;
 SELECT * INTO prior FROM public.payroll WHERE employee_id=e.id AND year_month=p_year_month FOR UPDATE;
 IF prior.revision IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'DAILY_PAYROLL_CHANGED'; END IF;
 expected:=public.daily_work_month_snapshot(e.id,p_year_month);
 IF expected='[]'::jsonb OR expected IS DISTINCT FROM p_snapshot OR EXISTS(SELECT 1 FROM jsonb_array_elements(expected) x WHERE x->>'status'<>'approved') THEN RAISE EXCEPTION 'DAILY_WORK_REVIEW_REQUIRED'; END IF;
 SELECT sum((x->>'worked_minutes')::integer),sum((x->>'gross')::numeric) INTO minutes,amount FROM jsonb_array_elements(expected) x;
 abs:=private.payroll_absence_snapshot(e.id,p_year_month);
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(abs,'[]'::jsonb)) x WHERE x->>'kind'='absence_approved' AND (x->>'is_paid')::boolean AND x->'paid_amount'='null'::jsonb) THEN RAISE EXCEPTION 'DAILY_WORK_RATE_REQUIRED'; END IF;
 paid:=private.paid_absence_total(abs);
 calc:=jsonb_populate_record(NULL::public.payroll,p_calculated);
 IF prior.weekly_rest_pay IS NOT NULL AND private.weekly_rest_is_current(prior,private.kst_today(now())) THEN
  IF calc.gross IS NOT DISTINCT FROM amount+paid+prior.weekly_rest_pay THEN keep_rest:=true;
  -- 지금 계산과 같은 주휴만 정확히 뺀 세전(일별 합계 + 유급 결근)은, 한 번이라도 정산된 달이면 급여를 줄이는 것이라 막는다
  -- (주휴가 바뀐 뒤면 풀린다). 그 밖의 불일치(유급 결근이 그사이 바뀜 등)는 아래에서 DAILY_PAYROLL_TOTAL_MISMATCH.
  ELSIF prior.weekly_rest_pay>0 AND calc.gross IS NOT DISTINCT FROM amount+paid AND private.payroll_settled_once(e.id,p_year_month) THEN
   RAISE EXCEPTION 'PAYROLL_SETTLED_REDUCTION' USING ERRCODE='55000';
  END IF;
 END IF;
 total:=amount+paid+CASE WHEN keep_rest THEN prior.weekly_rest_pay ELSE 0 END;
 IF calc.gross IS DISTINCT FROM total THEN RAISE EXCEPTION 'DAILY_PAYROLL_TOTAL_MISMATCH'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_each_text(jsonb_build_object('taxable',calc.taxable_base,'np',calc.national_pension,'hi',calc.health_insurance,'lt',calc.long_term_care,'ei',calc.employment_insurance,'it',calc.income_tax,'ltax',calc.local_income_tax,'wh',calc.withholding_tax,'net',calc.net_pay)) x WHERE x.value IS NULL OR x.value::numeric<0 OR x.value::numeric>=1000000000000 OR x.value::numeric<>trunc(x.value::numeric) OR x.value IN ('NaN','Infinity','-Infinity')) THEN RAISE EXCEPTION 'DAILY_PAYROLL_INVALID_DEDUCTIONS'; END IF;
 deductions:=calc.national_pension+calc.health_insurance+calc.long_term_care+calc.employment_insurance+calc.income_tax+calc.local_income_tax+calc.withholding_tax;
 IF calc.net_pay<>greatest(0,total-deductions) THEN RAISE EXCEPTION 'DAILY_PAYROLL_INVALID_DEDUCTIONS'; END IF;
 INSERT INTO public.payroll(store_id,employee_id,year_month,gross,taxable_base,national_pension,health_insurance,long_term_care,employment_insurance,income_tax,local_income_tax,withholding_tax,net_pay,worked_minutes,applied_hourly_wage,work_note,work_source,work_submission_id,daily_work_snapshot,calculation_version,paid_absence_pay,absence_snapshot,
  weekly_rest_pay,weekly_rest_snapshot,weekly_rest_confirmed_by,weekly_rest_confirmed_at,weekly_rest_edited)
 VALUES(e.store_id,e.id,p_year_month,total,calc.taxable_base,calc.national_pension,calc.health_insurance,calc.long_term_care,calc.employment_insurance,calc.income_tax,calc.local_income_tax,calc.withholding_tax,calc.net_pay,minutes,NULL,'일별 근무시간 합계','manual',NULL,expected,calc.calculation_version,paid,abs,
  -- 제안 줄(BEFORE INSERT 검증이 먼저 본다)에도 유지할 주휴를 넣어 세전 식이 맞게 한다. 새 줄이면 keep_rest는 false다.
  CASE WHEN keep_rest THEN prior.weekly_rest_pay END,CASE WHEN keep_rest THEN prior.weekly_rest_snapshot END,
  CASE WHEN keep_rest THEN prior.weekly_rest_confirmed_by END,CASE WHEN keep_rest THEN prior.weekly_rest_confirmed_at END,keep_rest AND prior.weekly_rest_edited)
 ON CONFLICT(employee_id,year_month) DO UPDATE SET gross=excluded.gross,taxable_base=excluded.taxable_base,national_pension=excluded.national_pension,health_insurance=excluded.health_insurance,long_term_care=excluded.long_term_care,employment_insurance=excluded.employment_insurance,income_tax=excluded.income_tax,local_income_tax=excluded.local_income_tax,withholding_tax=excluded.withholding_tax,net_pay=excluded.net_pay,worked_minutes=excluded.worked_minutes,applied_hourly_wage=NULL,work_note=excluded.work_note,work_source='manual',work_submission_id=NULL,daily_work_snapshot=excluded.daily_work_snapshot,calculation_version=excluded.calculation_version,is_settled=false,settled_at=NULL,
  paid_absence_pay=excluded.paid_absence_pay,absence_snapshot=excluded.absence_snapshot,
  weekly_rest_pay=excluded.weekly_rest_pay,weekly_rest_snapshot=excluded.weekly_rest_snapshot,
  weekly_rest_confirmed_by=excluded.weekly_rest_confirmed_by,weekly_rest_confirmed_at=excluded.weekly_rest_confirmed_at,
  weekly_rest_edited=excluded.weekly_rest_edited RETURNING * INTO saved;
 RETURN saved;
END $$;
REVOKE ALL ON FUNCTION public.apply_daily_payroll(uuid,text,jsonb,jsonb,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.apply_daily_payroll(uuid,text,jsonb,jsonb,integer) TO authenticated;

-- 정규직 스냅샷 세전(20261027010000 유일 정의 바탕): deducted 날짜는 기본급 하루치를 더하지 않는다(1판은 결과가 같다).
CREATE OR REPLACE FUNCTION public.regular_snapshot_gross(p_snapshot jsonb,p_through date DEFAULT NULL) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path=public AS $$
 SELECT round(coalesce(sum((d->>'base_salary')::numeric*(d->>'factor')::numeric/
 extract(day FROM ((p_snapshot->>'year_month')||'-01')::date+interval '1 month - 1 day')),0))
 FROM jsonb_array_elements(p_snapshot->'days') d WHERE (p_through IS NULL OR (d->>'date')::date<=p_through)
 AND coalesce(d->>'deducted','false')<>'true'
$$;
REVOKE ALL ON FUNCTION public.regular_snapshot_gross(jsonb,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.regular_snapshot_gross(jsonb,date) TO authenticated;

-- 정규직 스냅샷이 지금 직원·예외와 어긋나는지(빠진 것 목록의 needs_reapply와 검증 트리거가 같이 쓴다).
--   'employment_end': 마지막 근무일(private.last_work_day — 재직 중이면 없음) 뒤 날짜가 days에 있음(1판·2판 모두).
--   'deduction': deducted 날짜 ≠ 그 직원 그 달의 살아 있는 공제 예외(deduct_pay) 날짜. 맞으면 NULL.
CREATE OR REPLACE FUNCTION private.regular_snapshot_mismatch(p_employee_id uuid, p_year_month text, p_snapshot jsonb) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  WITH days AS (SELECT x FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_snapshot->'days') = 'array' THEN p_snapshot->'days' ELSE '[]'::jsonb END) x)
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM days JOIN public.employees e ON e.id = p_employee_id
      WHERE private.last_work_day(e) IS NOT NULL AND (days.x->>'date')::date > private.last_work_day(e)) THEN 'employment_end'
    WHEN (SELECT coalesce(array_agg((x->>'date')::date ORDER BY (x->>'date')::date), '{}') FROM days WHERE x->>'deducted' = 'true')
      IS DISTINCT FROM (SELECT coalesce(array_agg(w.work_date ORDER BY w.work_date), '{}') FROM public.schedule_day_exceptions w
        WHERE w.employee_id = p_employee_id AND w.revoked_at IS NULL AND w.deduct_pay AND to_char(w.work_date, 'YYYY-MM') = btrim(p_year_month))
      THEN 'deduction'
  END;
$$;

-- 정규직 스냅샷 검증(20261027010000 유일 정의 바탕). 1판 검사는 그대로다. 더한 것:
--   · 2판: employment_start(날짜), employment_end(없거나 그 달 날짜), employment_end 뒤 날짜 없음, deducted는 true만.
--   · 1판·2판 모두: 마지막 근무일(resigned_on) 뒤 날짜가 있으면 REGULAR_SNAPSHOT_EMPLOYMENT_END_MISMATCH,
--     공제 날짜 ≠ 그 달의 살아 있는 공제 예외(deduct_pay) 날짜면 REGULAR_SNAPSHOT_DEDUCTION_MISMATCH
--     (1판이라도 공제 예외가 있으면 거절해 예전 설치본이 공제를 빠뜨리고 저장하지 않게).
--   · 정산 완료로 바뀔 때는 스냅샷이 그대로여도 위 두 가지를 다시 본다(답·퇴사일이 바뀐 뒤 그대로 정산하지 않게).
--   · 예외·직원 행을 RLS와 무관하게 읽도록 SECURITY DEFINER(읽기만 한다).
CREATE OR REPLACE FUNCTION public.validate_regular_snapshot() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE d jsonb; seen date[]:='{}'; work_day date; v text; snap jsonb; snap_end date; mm text;
BEGIN
 IF TG_OP='UPDATE' AND OLD.regular_wage_snapshot IS NOT NULL AND NEW.regular_wage_snapshot IS NULL THEN RAISE EXCEPTION 'REGULAR_SNAPSHOT_LEGACY_OVERWRITE'; END IF;
 IF NEW.regular_wage_snapshot IS NULL THEN RETURN NEW; END IF;
 IF to_jsonb(NEW)->'daily_work_snapshot' IS NOT NULL AND to_jsonb(NEW)->'daily_work_snapshot'<>'null'::jsonb THEN RAISE EXCEPTION 'PAYROLL_SNAPSHOT_TYPE_CONFLICT'; END IF;
 snap:=NEW.regular_wage_snapshot; v:=snap->>'version';
 IF TG_OP='UPDATE' AND snap IS NOT DISTINCT FROM OLD.regular_wage_snapshot AND NEW.gross IS NOT DISTINCT FROM OLD.gross THEN
  IF NEW.is_settled AND NOT OLD.is_settled THEN
   mm:=private.regular_snapshot_mismatch(NEW.employee_id,NEW.year_month,snap);
   IF mm='employment_end' THEN RAISE EXCEPTION 'REGULAR_SNAPSHOT_EMPLOYMENT_END_MISMATCH' USING ERRCODE='23514'; END IF;
   IF mm='deduction' THEN RAISE EXCEPTION 'REGULAR_SNAPSHOT_DEDUCTION_MISMATCH' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
 END IF;
 IF v IS NULL OR v NOT IN ('1','2') OR snap->>'year_month' IS DISTINCT FROM btrim(NEW.year_month)
 OR jsonb_typeof(snap->'days') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'INVALID_REGULAR_SNAPSHOT'; END IF;
 IF v='2' THEN
  IF snap->>'employment_start' IS NULL OR (snap->>'employment_start') !~ '^\d{4}-\d{2}-\d{2}$'
  OR (snap ? 'employment_end' AND snap->'employment_end'<>'null'::jsonb AND ((snap->>'employment_end') !~ '^\d{4}-\d{2}-\d{2}$'
   OR to_char((snap->>'employment_end')::date,'YYYY-MM')<>btrim(NEW.year_month))) THEN RAISE EXCEPTION 'INVALID_REGULAR_SNAPSHOT'; END IF;
  snap_end:=CASE WHEN snap->'employment_end' IS NULL OR snap->'employment_end'='null'::jsonb THEN NULL ELSE (snap->>'employment_end')::date END;
 END IF;
 FOR d IN SELECT value FROM jsonb_array_elements(snap->'days') LOOP
   work_day:=(d->>'date')::date;
   IF work_day IS NULL OR to_char(work_day,'YYYY-MM')<>btrim(NEW.year_month) OR work_day=ANY(seen)
   OR (d->>'base_salary') IS NULL OR (d->>'non_taxable') IS NULL OR (d->>'non_taxable')::numeric<0 OR (d->>'non_taxable')::numeric::text IN ('NaN','Infinity','-Infinity') OR (d->>'factor') IS NULL OR (d->>'base_salary')::numeric<0 OR (d->>'factor')::numeric<0
   OR (d->>'base_salary')::numeric::text IN ('NaN','Infinity','-Infinity') OR (d->>'factor')::numeric::text IN ('NaN','Infinity','-Infinity') THEN RAISE EXCEPTION 'INVALID_REGULAR_SNAPSHOT'; END IF;
   IF v='2' AND ((d ? 'deducted' AND d->'deducted'<>'true'::jsonb) OR work_day>snap_end) THEN RAISE EXCEPTION 'INVALID_REGULAR_SNAPSHOT'; END IF;
   IF v='1' AND d ? 'deducted' THEN RAISE EXCEPTION 'INVALID_REGULAR_SNAPSHOT'; END IF;
   seen:=array_append(seen,work_day);
 END LOOP;
 mm:=private.regular_snapshot_mismatch(NEW.employee_id,NEW.year_month,snap);
 IF mm='employment_end' THEN RAISE EXCEPTION 'REGULAR_SNAPSHOT_EMPLOYMENT_END_MISMATCH' USING ERRCODE='23514'; END IF;
 IF mm='deduction' THEN RAISE EXCEPTION 'REGULAR_SNAPSHOT_DEDUCTION_MISMATCH' USING ERRCODE='23514'; END IF;
 IF public.regular_snapshot_gross(snap,NULL) IS DISTINCT FROM NEW.gross THEN RAISE EXCEPTION 'REGULAR_SNAPSHOT_GROSS_MISMATCH'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.validate_regular_snapshot() FROM PUBLIC,anon,authenticated;

-- 서버 칸은 앱이 직접 쓰지 못한다(서버 함수 안은 current_user가 함수 소유자라 통과). 바뀌지 않은 값을 함께 보내는 것은 허용.
CREATE OR REPLACE FUNCTION private.guard_payroll_server_columns() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.weekly_rest_pay IS NOT NULL OR NEW.weekly_rest_snapshot IS NOT NULL OR NEW.weekly_rest_confirmed_by IS NOT NULL
      OR NEW.weekly_rest_confirmed_at IS NOT NULL OR NEW.weekly_rest_edited OR NEW.paid_absence_pay <> 0
      OR NEW.absence_snapshot IS NOT NULL OR NEW.first_settled_at IS NOT NULL OR NEW.settled_weekly_rest_pay IS NOT NULL THEN
      RAISE EXCEPTION 'PAYROLL_SERVER_OWNED' USING ERRCODE = '42501';
    END IF;
  ELSIF NEW.weekly_rest_pay IS DISTINCT FROM OLD.weekly_rest_pay OR NEW.weekly_rest_snapshot IS DISTINCT FROM OLD.weekly_rest_snapshot
    OR NEW.weekly_rest_confirmed_by IS DISTINCT FROM OLD.weekly_rest_confirmed_by OR NEW.weekly_rest_confirmed_at IS DISTINCT FROM OLD.weekly_rest_confirmed_at
    OR NEW.weekly_rest_edited IS DISTINCT FROM OLD.weekly_rest_edited OR NEW.paid_absence_pay IS DISTINCT FROM OLD.paid_absence_pay
    OR NEW.absence_snapshot IS DISTINCT FROM OLD.absence_snapshot OR NEW.first_settled_at IS DISTINCT FROM OLD.first_settled_at
    OR NEW.settled_weekly_rest_pay IS DISTINCT FROM OLD.settled_weekly_rest_pay THEN
    RAISE EXCEPTION 'PAYROLL_SERVER_OWNED' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
-- 이름 순서: 점장 본인 급여 판정(a_…) 뒤, 값 보정(prepare_payroll_work) 앞.
DROP TRIGGER IF EXISTS b_payroll_server_columns ON public.payroll;
CREATE TRIGGER b_payroll_server_columns BEFORE INSERT OR UPDATE ON public.payroll
  FOR EACH ROW EXECUTE FUNCTION private.guard_payroll_server_columns();

-- 처음 정산한 때를 남기고(비우지 않음), 정산 완료로 바뀔 때의 주휴를 남기고, 정규직 스냅샷이 바뀌면 그 달 예외를 복사한다.
-- 이름이 z로 시작해 prepare_payroll_work 뒤에 돈다(여기서 바꾸는 칸 때문에 정산이 풀리지 않는다).
CREATE OR REPLACE FUNCTION private.fill_payroll_server_columns() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.first_settled_at := coalesce(OLD.first_settled_at,
      CASE WHEN OLD.is_settled OR OLD.settled_at IS NOT NULL THEN coalesce(OLD.settled_at, now()) END);
    NEW.settled_weekly_rest_pay := OLD.settled_weekly_rest_pay;
  ELSE
    NEW.first_settled_at := NULL;
    NEW.settled_weekly_rest_pay := NULL;
  END IF;
  IF NEW.is_settled AND NEW.first_settled_at IS NULL THEN NEW.first_settled_at := coalesce(NEW.settled_at, now()); END IF;
  -- 정산 완료로 바뀔 때마다 그때의 주휴를 남긴다(정산한 달 주휴 하한의 기준).
  IF NEW.is_settled AND (TG_OP = 'INSERT' OR NOT OLD.is_settled) THEN NEW.settled_weekly_rest_pay := coalesce(NEW.weekly_rest_pay, 0); END IF;
  IF NEW.regular_wage_snapshot IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.regular_wage_snapshot IS DISTINCT FROM OLD.regular_wage_snapshot) THEN
    NEW.absence_snapshot := private.payroll_absence_snapshot(NEW.employee_id, NEW.year_month);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS z_payroll_server_fill ON public.payroll;
CREATE TRIGGER z_payroll_server_fill BEFORE INSERT OR UPDATE ON public.payroll
  FOR EACH ROW EXECUTE FUNCTION private.fill_payroll_server_columns();

-- 백필: 지금 정산된 줄의 first_settled_at = settled_at, 풀린 줄은 급여 변경 이력의 첫 정산(이력 시작 전 것은 알 수 없음). 이 문장이 정산을 풀거나(prepare_payroll_work) 다른 검증을 돌리지 않게
-- 이 트랜잭션 안에서만 사용자 트리거를 끄고 다시 켠다(켜져 있던 것만). 다시 실행하면 비어 있는 줄만 채운다.
DO $$
DECLARE t text; enabled text[];
BEGIN
  SELECT coalesce(array_agg(tgname::text), '{}') INTO enabled FROM pg_trigger
    WHERE tgrelid = 'public.payroll'::regclass AND NOT tgisinternal AND tgenabled <> 'D';
  FOREACH t IN ARRAY enabled LOOP EXECUTE format('ALTER TABLE public.payroll DISABLE TRIGGER %I', t); END LOOP;
  UPDATE public.payroll SET first_settled_at = coalesce(settled_at, updated_at, now())
    WHERE first_settled_at IS NULL AND (is_settled OR settled_at IS NOT NULL);
  -- 정산됐다가 풀린 달: 급여 변경 이력(새 값이 정산 완료인 가장 이른 기록)으로 채운다. 같은 직원·같은 달이면 명세를 다시 만든 경우도 포함.
  IF to_regclass('public.payroll_work_history') IS NOT NULL THEN
    UPDATE public.payroll p SET first_settled_at = h.first_at
    FROM (SELECT hh.store_id, hh.employee_id, btrim(hh.year_month) AS year_month,
            min(coalesce((hh.new_record->>'settled_at')::timestamptz, hh.changed_at)) AS first_at
          FROM public.payroll_work_history hh
          WHERE hh.employee_id IS NOT NULL AND hh.new_record->>'is_settled' = 'true'
          GROUP BY hh.store_id, hh.employee_id, btrim(hh.year_month)) h
    WHERE p.first_settled_at IS NULL AND h.store_id = p.store_id AND h.employee_id = p.employee_id AND h.year_month = btrim(p.year_month);
  END IF;
  FOREACH t IN ARRAY enabled LOOP EXECUTE format('ALTER TABLE public.payroll ENABLE TRIGGER %I', t); END LOOP;
END $$;

-- 일별 근무·날짜별 예외가 바뀌면 영향받는 달의 정산을 푼다(정산만 푸는 서버 해제, 금액 칸은 그대로).
--   · 일별 근무: 그 주와 다음 4주(직전 4주 평균에 들어감)의 일요일이 든 달 중, 주휴를 더해 둔 명세만(그 날짜의 달은 기존 흐름이 푼다).
--   · 예외(적용 시작일 이후): 그 날짜의 달(파트타이머이거나 하루치 공제가 걸린 줄만) + 위와 같은 주휴 달.
--   · 직원 행이 이미 없으면(연쇄 삭제) 건너뛴다.
CREATE OR REPLACE FUNCTION private.absence_change_unsettle() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE r jsonb; d date; emp uuid; emp_type text; rest_months text[]; v_start date := private.absence_rules_start();
BEGIN
  -- 두 표가 같은 함수를 쓰므로 칸은 jsonb로 읽는다(일별 근무는 금액에 영향 주는 칸만 비교).
  IF TG_OP = 'UPDATE' AND (CASE WHEN TG_TABLE_NAME = 'payroll_daily_work'
      THEN jsonb_build_array(to_jsonb(NEW)->'work_date', to_jsonb(NEW)->'employee_id', to_jsonb(NEW)->'status',
        to_jsonb(NEW)->'worked_minutes', to_jsonb(NEW)->'applied_hourly_wage')
        = jsonb_build_array(to_jsonb(OLD)->'work_date', to_jsonb(OLD)->'employee_id', to_jsonb(OLD)->'status',
        to_jsonb(OLD)->'worked_minutes', to_jsonb(OLD)->'applied_hourly_wage')
      ELSE to_jsonb(NEW) = to_jsonb(OLD) END) THEN
    RETURN NULL;
  END IF;
  FOR r IN SELECT x FROM unnest(ARRAY[CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END,
    CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END]) x WHERE x IS NOT NULL LOOP
    d := (r->>'work_date')::date; emp := (r->>'employee_id')::uuid;
    IF d IS NULL OR emp IS NULL OR d + 34 < v_start THEN CONTINUE; END IF;
    -- 직원 행이 이미 지워졌으면(연쇄 삭제 중) 풀 명세도 없다.
    SELECT e.employment_type INTO emp_type FROM public.employees e WHERE e.id = emp;
    IF NOT FOUND THEN CONTINUE; END IF;
    SELECT array_agg(DISTINCT to_char(private.week_monday(d) + 6 + 7 * k, 'YYYY-MM')) INTO rest_months
      FROM generate_series(0, 4) k WHERE private.week_monday(d) + 6 + 7 * k >= v_start;
    UPDATE public.payroll p SET is_settled = false, settled_at = NULL
      WHERE p.employee_id = emp AND p.is_settled
        AND ((p.year_month = ANY (coalesce(rest_months, '{}')) AND p.weekly_rest_pay IS NOT NULL)
          -- 예외로 그 날짜의 달을 푸는 것은 금액이 바뀔 수 있는 경우만: 파트타이머(유급 결근·예외 복사), 또는 하루치 공제가 걸린 줄.
          -- 정규직의 대타·공제 없는 결근·매장 쉰 날은 월급이 그대로라 풀지 않는다(점장이 대타를 받아도 본인 명세가 풀리지 않게).
          OR (TG_TABLE_NAME = 'schedule_day_exceptions' AND d >= v_start AND p.year_month = to_char(d, 'YYYY-MM')
            AND (emp_type = 'part_time' OR coalesce((r->>'deduct_pay')::boolean, false))));
  END LOOP;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS z_absence_change_unsettle ON public.payroll_daily_work;
CREATE TRIGGER z_absence_change_unsettle AFTER INSERT OR UPDATE OR DELETE ON public.payroll_daily_work
  FOR EACH ROW EXECUTE FUNCTION private.absence_change_unsettle();
DROP TRIGGER IF EXISTS z_absence_change_unsettle ON public.schedule_day_exceptions;
CREATE TRIGGER z_absence_change_unsettle AFTER INSERT OR UPDATE OR DELETE ON public.schedule_day_exceptions
  FOR EACH ROW EXECUTE FUNCTION private.absence_change_unsettle();

-- ── 6. 쉰 날 RPC(안쪽 함수는 '오늘'을 인자로 받는다) ─────────────────────
CREATE OR REPLACE FUNCTION private.get_payroll_close_gaps_on(p_store_id uuid, p_year_month text, p_today date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE b record; result jsonb;
BEGIN
  IF auth.uid() IS NULL OR p_store_id IS NULL OR NOT coalesce(public.is_store_admin(p_store_id), false) THEN
    RAISE EXCEPTION 'PAYROLL_CLOSE_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO b FROM private.month_bounds(p_year_month);
  IF b.month_from IS NULL OR p_today IS NULL THEN RAISE EXCEPTION 'INVALID_YEAR_MONTH' USING ERRCODE = '22023'; END IF;
  WITH cand AS MATERIALIZED (SELECT * FROM private.rest_day_candidates(p_store_id, b.month_from, b.month_to, p_today))
  SELECT jsonb_build_object(
    'open_punches', (SELECT coalesce(jsonb_agg(jsonb_build_object('employee_id', o.employee_id, 'work_date', o.work_date,
        'clock_in_at', o.clock_in_at, 'punch_id', o.punch_id) ORDER BY o.work_date, o.employee_id, o.clock_in_at), '[]'::jsonb)
      FROM private.open_clock_ins(p_store_id, NULL, b.month_from, b.month_to, p_today) o),
    'rest_days', (SELECT coalesce(jsonb_agg(jsonb_build_object('employee_id', c.employee_id, 'work_date', c.work_date,
        'start_time', c.start_time, 'end_time', c.end_time) ORDER BY c.work_date, c.employee_id), '[]'::jsonb) FROM cand c),
    'store_closed_candidates', (SELECT coalesce(jsonb_agg(jsonb_build_object('work_date', g.work_date, 'employee_ids', g.ids)
        ORDER BY g.work_date), '[]'::jsonb)
      FROM (SELECT c.work_date, jsonb_agg(c.employee_id ORDER BY c.employee_id) ids FROM cand c
        WHERE NOT EXISTS (SELECT 1 FROM public.attendance_effective_punches p WHERE p.store_id = p_store_id AND p.work_date = c.work_date)
          AND NOT EXISTS (SELECT 1 FROM public.payroll_daily_work w WHERE w.store_id = p_store_id AND w.work_date = c.work_date AND w.status <> 'rejected')
        GROUP BY c.work_date) g),
    'answered', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'employee_id', x.employee_id, 'work_date', x.work_date,
        'kind', x.kind, 'is_paid', x.is_paid, 'deduct_pay', x.deduct_pay, 'deduct_amount', x.deduct_amount,
        'start_time', x.start_time, 'end_time', x.end_time,
        'paid_amount', CASE WHEN x.kind = 'absence_approved' AND x.is_paid
          THEN private.paid_absence_amount(x.employee_id, x.work_date, x.start_time, x.end_time) END)
        ORDER BY x.work_date, x.employee_id), '[]'::jsonb)
      FROM public.schedule_day_exceptions x JOIN public.employees e ON e.id = x.employee_id AND e.store_id = p_store_id
      WHERE x.revoked_at IS NULL AND x.kind IN ('absence_approved', 'absence_unexcused', 'store_closed')
        AND x.work_date BETWEEN b.month_from AND b.month_to),
    -- 정산 전 명세 중 지금 정산하면 막히는 것(검증 트리거와 같은 함수·같은 조건, 고용 형태를 따로 보지 않음).
    -- daily = '월 급여에 다시 반영'(일별 스냅샷 없는 예전 월 합계 명세도 그 달 일별 근무가 있으면 여기에 나온다),
    -- regular = 정규직 명세 다시 저장(공제 날짜·마지막 근무일이 지금과 다름). 주휴만 바뀐 것은 넣지 않는다.
    'needs_reapply', (SELECT coalesce(jsonb_agg(jsonb_build_object('employee_id', n.employee_id, 'payroll_id', n.id, 'kind', n.kind)
        ORDER BY n.employee_id, n.id), '[]'::jsonb)
      FROM (SELECT p.employee_id, p.id, CASE
          WHEN private.daily_payroll_needs_reapply(p) THEN 'daily'
          WHEN p.regular_wage_snapshot IS NOT NULL AND private.regular_snapshot_mismatch(p.employee_id, p.year_month, p.regular_wage_snapshot) IS NOT NULL THEN 'regular'
        END AS kind
        FROM public.payroll p JOIN public.employees e ON e.id = p.employee_id
        WHERE p.store_id = p_store_id AND p.year_month = p_year_month AND NOT p.is_settled) n
      WHERE n.kind IS NOT NULL))
  INTO result;
  RETURN result;
END $$;

-- 퇴근 없는 출근(파트타이머만): 그 기간·오늘 전 날짜의 유효한 출근 중 짝 퇴근이 없는 것. 정산 막기 트리거와 같은 기준.
-- 쉰 날 후보와 같이 적용 시작일(absence_rules_start) 이후 근무 날짜만 본다(시작 전 달의 오래된 출근이 마감을 막지 않게).
CREATE OR REPLACE FUNCTION private.open_clock_ins(p_store_id uuid, p_employee_id uuid, p_from date, p_to date, p_today date)
RETURNS TABLE(employee_id uuid, work_date date, clock_in_at timestamptz, punch_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT p.employee_id, p.work_date, p.punched_at, p.id
  FROM public.attendance_effective_punches p
  -- 대상: 근무 중인 직원, 또는 퇴사 처리했지만 마지막 근무일(resigned_on)이 있고 그날 이하인 출근(관리자가 퇴근을 넣을 수 있는 범위).
  -- resigned_on 없는 비활성 직원(예전에 뺀 사람)·마지막 근무일 뒤 출근은 고칠 길이 없으므로 묻지도 막지도 않는다.
  JOIN public.employees e ON e.id = p.employee_id AND e.employment_type = 'part_time'
    AND (e.is_active OR (private.last_work_day(e) IS NOT NULL AND p.work_date <= private.last_work_day(e)))
  CROSS JOIN LATERAL public.attendance_shift_partner(p.id) pr
  WHERE (p_store_id IS NULL OR p.store_id = p_store_id) AND (p_employee_id IS NULL OR p.employee_id = p_employee_id)
    AND p.kind = 'clock_in' AND p.work_date BETWEEN greatest(p_from, private.absence_rules_start()) AND least(p_to, p_today - 1)
    AND pr.kind IS DISTINCT FROM 'clock_out';
$$;

CREATE OR REPLACE FUNCTION private.answer_rest_day_on(p_employee_id uuid, p_work_date date, p_kind text, p_is_paid boolean,
  p_deduct boolean, p_today date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE uid uuid := auth.uid(); emp public.employees; old public.schedule_day_exceptions; saved public.schedule_day_exceptions;
  slot_start time; slot_end time; b record; v_paid boolean; v_deduct boolean := coalesce(p_deduct, false); v_amount numeric;
  old_paid numeric := 0; new_paid numeric := 0;
BEGIN
  IF uid IS NULL OR p_employee_id IS NULL THEN RAISE EXCEPTION 'REST_DAY_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  SELECT * INTO emp FROM public.employees WHERE id = p_employee_id;
  -- 사장, 또는 본인이 아닌 점장(점장 본인 것은 사장만).
  IF emp.id IS NULL OR NOT coalesce(public.can_manage_employee_attendance(emp.store_id, emp.id), false) THEN
    RAISE EXCEPTION 'REST_DAY_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF p_work_date IS NULL OR p_today IS NULL OR (p_kind IS NOT NULL AND p_kind NOT IN ('absence_approved', 'absence_unexcused'))
     OR (p_kind = 'absence_unexcused' AND p_is_paid IS TRUE) THEN
    RAISE EXCEPTION 'REST_DAY_INVALID' USING ERRCODE = '22023';
  END IF;
  -- 출퇴근 반영과 같은 순서로 잠근다: 직원 행 SHARE → 직원 advisory.
  PERFORM 1 FROM public.employees WHERE id = emp.id FOR SHARE;
  PERFORM pg_advisory_xact_lock(hashtextextended('attendance_punch:' || emp.id::text, 0));
  SELECT * INTO emp FROM public.employees WHERE id = emp.id;
  IF emp.id IS NULL OR NOT coalesce(public.can_manage_employee_attendance(emp.store_id, emp.id), false) THEN
    RAISE EXCEPTION 'REST_DAY_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO old FROM public.schedule_day_exceptions x WHERE x.employee_id = emp.id AND x.work_date = p_work_date
    AND x.revoked_at IS NULL AND x.kind IN ('absence_approved', 'absence_unexcused', 'store_closed') FOR UPDATE;
  IF p_kind IS NULL THEN
    IF old.id IS NULL THEN RETURN NULL; END IF;
  ELSE
    SELECT s.start_time, s.end_time INTO slot_start, slot_end FROM private.rest_day_slot(emp.id, p_work_date, p_today) s;
    IF slot_start IS NULL THEN RAISE EXCEPTION 'REST_DAY_NOT_CANDIDATE' USING ERRCODE = 'P0002'; END IF;
    IF old.id IS NULL THEN
      SELECT * INTO b FROM private.month_bounds(to_char(p_work_date, 'YYYY-MM'));
      IF NOT EXISTS (SELECT 1 FROM private.rest_day_candidates(emp.store_id, b.month_from, b.month_to, p_today) c
          WHERE c.employee_id = emp.id AND c.work_date = p_work_date) THEN
        RAISE EXCEPTION 'REST_DAY_NOT_CANDIDATE' USING ERRCODE = 'P0002';
      END IF;
    END IF;
    -- 승인한 결근 기본값: 파트타이머 무급, 정규직 유급. p_is_paid를 주면 그 값.
    v_paid := CASE WHEN p_kind = 'absence_approved' THEN coalesce(p_is_paid, emp.employment_type <> 'part_time') ELSE false END;
    -- 하루치 공제는 정규직의 무단결근 또는 무급 승인 결근에서만 뜻이 있다.
    IF v_deduct AND (emp.employment_type = 'part_time' OR v_paid) THEN RAISE EXCEPTION 'REST_DAY_INVALID' USING ERRCODE = '22023'; END IF;
    IF v_deduct THEN
      v_amount := private.regular_day_deduction(emp.id, p_work_date);
      IF v_amount IS NULL THEN RAISE EXCEPTION 'REST_DAY_INVALID' USING ERRCODE = '22023'; END IF;
    END IF;
    IF emp.employment_type = 'part_time' AND p_kind = 'absence_approved' AND v_paid THEN
      new_paid := private.paid_absence_amount(emp.id, p_work_date, slot_start, slot_end);
      IF new_paid IS NULL THEN RAISE EXCEPTION 'REST_DAY_INVALID' USING ERRCODE = '22023'; END IF;
    END IF;
    IF old.id IS NOT NULL AND old.kind = p_kind AND old.is_paid IS NOT DISTINCT FROM v_paid AND old.deduct_pay = v_deduct THEN
      RETURN jsonb_build_object('id', old.id, 'kind', old.kind, 'is_paid', old.is_paid, 'deduct_pay', old.deduct_pay,
        'deduct_amount', old.deduct_amount, 'paid_amount', CASE WHEN v_paid AND emp.employment_type = 'part_time' THEN new_paid END);
    END IF;
  END IF;
  -- 이미 정산된 적 있는 달의 급여가 줄어드는 답은 막는다(줄이는 길은 출퇴근 정정 + 직원 확인).
  IF old.id IS NOT NULL AND old.kind = 'absence_approved' AND old.is_paid AND emp.employment_type = 'part_time' THEN
    old_paid := coalesce(private.paid_absence_amount(emp.id, p_work_date, old.start_time, old.end_time), 0);
  END IF;
  IF (new_paid < old_paid OR (v_deduct AND NOT coalesce(old.deduct_pay, false)))
     AND private.payroll_settled_once(emp.id, to_char(p_work_date, 'YYYY-MM')) THEN
    RAISE EXCEPTION 'PAYROLL_SETTLED_REDUCTION' USING ERRCODE = '55000';
  END IF;
  -- 파트타이머 무단결근은 그 주 주휴를 없앤다: 그 주 일요일이 든 달 명세에 주휴(지금 또는 마지막 정산 때)가 있고
  -- 정산된 적 있으면 막는다(다시 넣기로 확인이 풀린 뒤에도).
  IF emp.employment_type = 'part_time' AND p_kind = 'absence_unexcused' AND old.kind IS DISTINCT FROM 'absence_unexcused'
     AND private.weekly_rest_month_locked(emp.id, p_work_date) THEN
    RAISE EXCEPTION 'PAYROLL_SETTLED_REDUCTION' USING ERRCODE = '55000';
  END IF;
  -- 답 바꾸기: 앞 줄을 취소하고 새 줄을 남긴다(기록 보존).
  IF old.id IS NOT NULL THEN
    UPDATE public.schedule_day_exceptions SET revoked_at = now(), revoked_by = uid WHERE id = old.id;
  END IF;
  IF p_kind IS NULL THEN RETURN NULL; END IF;
  INSERT INTO public.schedule_day_exceptions(store_id, employee_id, work_date, kind, is_paid, deduct_pay, deduct_amount,
    start_time, end_time, decided_by, decided_at)
  VALUES (emp.store_id, emp.id, p_work_date, p_kind, v_paid, v_deduct, v_amount, slot_start, slot_end, uid, now())
  RETURNING * INTO saved;
  RETURN jsonb_build_object('id', saved.id, 'kind', saved.kind, 'is_paid', saved.is_paid, 'deduct_pay', saved.deduct_pay,
    'deduct_amount', saved.deduct_amount, 'paid_amount', CASE WHEN v_paid AND emp.employment_type = 'part_time' THEN new_paid END);
END $$;

-- 매장이 통째로 쉰 날: 그날 후보(관리할 수 있는 사람만) 각각에 store_closed 한 줄. 파트타이머 지급 없음, 정규직 월급 그대로.
-- 결근이 아니라 주휴 개근을 깨지 않는다. 그날 매장에 출퇴근·일별 근무 기록이 있으면 후보가 아니다.
CREATE OR REPLACE FUNCTION private.answer_store_closed_day_on(p_store_id uuid, p_work_date date, p_today date) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE uid uuid := auth.uid(); b record; c record; emp public.employees; n integer := 0;
BEGIN
  IF uid IS NULL OR p_store_id IS NULL OR NOT coalesce(public.is_store_admin(p_store_id), false) THEN
    RAISE EXCEPTION 'REST_DAY_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF p_work_date IS NULL OR p_today IS NULL
     OR EXISTS (SELECT 1 FROM public.attendance_effective_punches p WHERE p.store_id = p_store_id AND p.work_date = p_work_date)
     OR EXISTS (SELECT 1 FROM public.payroll_daily_work w WHERE w.store_id = p_store_id AND w.work_date = p_work_date AND w.status <> 'rejected') THEN
    RAISE EXCEPTION 'REST_DAY_NOT_CANDIDATE' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO b FROM private.month_bounds(to_char(p_work_date, 'YYYY-MM'));
  FOR c IN SELECT * FROM private.rest_day_candidates(p_store_id, b.month_from, b.month_to, p_today) x
    WHERE x.work_date = p_work_date ORDER BY x.employee_id LOOP
    IF NOT coalesce(public.can_manage_employee_attendance(p_store_id, c.employee_id), false) THEN CONTINUE; END IF;
    PERFORM 1 FROM public.employees WHERE id = c.employee_id FOR SHARE;
    PERFORM pg_advisory_xact_lock(hashtextextended('attendance_punch:' || c.employee_id::text, 0));
    SELECT * INTO emp FROM public.employees WHERE id = c.employee_id;
    IF EXISTS (SELECT 1 FROM public.schedule_day_exceptions x WHERE x.employee_id = emp.id AND x.work_date = p_work_date AND x.revoked_at IS NULL)
       OR NOT EXISTS (SELECT 1 FROM private.rest_day_slot(emp.id, p_work_date, p_today)) THEN CONTINUE; END IF;
    INSERT INTO public.schedule_day_exceptions(store_id, employee_id, work_date, kind, is_paid, deduct_pay, deduct_amount,
      start_time, end_time, decided_by, decided_at)
    VALUES (p_store_id, emp.id, p_work_date, 'store_closed', emp.employment_type <> 'part_time', false, NULL,
      c.start_time, c.end_time, uid, now());
    n := n + 1;
  END LOOP;
  IF n = 0 THEN RAISE EXCEPTION 'REST_DAY_NOT_CANDIDATE' USING ERRCODE = 'P0002'; END IF;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.get_payroll_close_gaps(p_store_id uuid, p_year_month text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT private.get_payroll_close_gaps_on(p_store_id, p_year_month, private.kst_today(now()));
$$;
CREATE OR REPLACE FUNCTION public.answer_rest_day(p_employee_id uuid, p_work_date date, p_kind text,
  p_is_paid boolean DEFAULT NULL, p_deduct boolean DEFAULT false) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT private.answer_rest_day_on(p_employee_id, p_work_date, p_kind, p_is_paid, p_deduct, private.kst_today(now()));
$$;
CREATE OR REPLACE FUNCTION public.answer_store_closed_day(p_store_id uuid, p_work_date date) RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT private.answer_store_closed_day_on(p_store_id, p_work_date, private.kst_today(now()));
$$;

-- ── 7. 주휴 RPC ────────────────────────────────────────────────────────
-- 사람별 주휴 예상(관리자는 매장 전체, 직원은 본인). confirmed는 더한 금액이 있고 그 스냅샷이 지금 계산과 같을 때만 true.
-- stale = 더한 금액이 있는데 근무·쉰 날 답이 바뀌어 다시 확인해야 함(confirmed_amount는 명세 세전에 들어 있는 금액).
CREATE OR REPLACE FUNCTION private.get_weekly_rest_estimates_on(p_store_id uuid, p_year_month text, p_today date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE uid uuid := auth.uid(); admin boolean; b record; e public.employees; p public.payroll; weeks jsonb; fresh boolean;
  result jsonb := '[]'::jsonb;
BEGIN
  IF uid IS NULL OR p_store_id IS NULL THEN RAISE EXCEPTION 'PAYROLL_CLOSE_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  admin := coalesce(public.is_store_admin(p_store_id), false);
  IF NOT admin AND NOT (coalesce(public.is_store_member(p_store_id), false)
      AND EXISTS (SELECT 1 FROM public.employees x WHERE x.store_id = p_store_id AND x.user_id = uid AND x.is_active)) THEN
    RAISE EXCEPTION 'PAYROLL_CLOSE_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO b FROM private.month_bounds(p_year_month);
  IF b.month_from IS NULL OR p_today IS NULL THEN RAISE EXCEPTION 'INVALID_YEAR_MONTH' USING ERRCODE = '22023'; END IF;
  FOR e IN SELECT * FROM public.employees x WHERE x.store_id = p_store_id AND x.employment_type = 'part_time'
      AND (admin OR x.user_id = uid) AND (x.is_active OR x.resigned_on IS NOT NULL) ORDER BY x.name, x.id LOOP
    weeks := private.weekly_rest_for_period(e.id, b.month_from, b.month_to, p_today);
    IF weeks = '[]'::jsonb THEN CONTINUE; END IF;
    p := NULL;
    SELECT * INTO p FROM public.payroll x WHERE x.employee_id = e.id AND x.year_month = p_year_month;
    fresh := p.weekly_rest_pay IS NOT NULL AND p.weekly_rest_snapshot IS NOT DISTINCT FROM weeks;
    result := result || jsonb_build_array(jsonb_build_object('employee_id', e.id, 'payroll_id', p.id,
      'total', (SELECT coalesce(sum((w->>'amount')::numeric), 0) FROM jsonb_array_elements(weeks) w),
      'confirmed', fresh, 'confirmed_amount', p.weekly_rest_pay, 'edited', coalesce(p.weekly_rest_edited, false),
      'stale', p.weekly_rest_pay IS NOT NULL AND NOT fresh, 'weeks', weeks));
  END LOOP;
  RETURN result;
END $$;

-- 주휴 확인(더하기·고치기·풀기). 앱이 새 세전으로 공제를 다시 계산해 p_calculated로 보낸다(apply_daily_payroll과 같은 모양).
-- 명세 바탕(일별 근무·예외 복사·세전 식)이 지금과 같아야 한다(아니면 WEEKLY_REST_CHANGED → 다시 반영·다시 불러오기).
-- p_edited=false면 금액이 서버 계산 합계와 같아야 하고, true면 0 이상 아무 금액. p_amount NULL이면 확인을 푼다.
-- 정산한 달 주휴 하한 least(마지막 정산 때 주휴, 지금 계산)보다 낮추거나, 하한이 0보다 큰데 풀면 PAYROLL_SETTLED_REDUCTION.
CREATE OR REPLACE FUNCTION private.confirm_weekly_rest_on(p_payroll_id uuid, p_revision integer, p_amount numeric, p_edited boolean,
  p_calculated jsonb, p_today date) RETURNS public.payroll
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE uid uuid := auth.uid(); pr public.payroll; e public.employees; saved public.payroll; calc public.payroll; b record;
  expected jsonb; daily_total numeric; abs jsonb; weeks jsonb; server_total numeric; new_gross numeric; deductions numeric;
BEGIN
  IF uid IS NULL OR p_payroll_id IS NULL THEN RAISE EXCEPTION 'WEEKLY_REST_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  SELECT * INTO pr FROM public.payroll WHERE id = p_payroll_id;
  IF pr.id IS NULL THEN RAISE EXCEPTION 'WEEKLY_REST_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  -- 잠금 순서는 apply_daily_payroll과 같다: 직원 FOR UPDATE → 명세 FOR UPDATE.
  SELECT * INTO e FROM public.employees WHERE id = pr.employee_id FOR UPDATE;
  IF e.id IS NULL OR e.store_id IS DISTINCT FROM pr.store_id
     OR NOT coalesce(public.can_manage_employee_attendance(e.store_id, e.id), false) THEN
    RAISE EXCEPTION 'WEEKLY_REST_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO pr FROM public.payroll WHERE id = p_payroll_id FOR UPDATE;
  IF p_edited IS NULL OR p_today IS NULL OR e.employment_type <> 'part_time' OR e.weekly_rest_included IS TRUE OR pr.daily_work_snapshot IS NULL THEN
    RAISE EXCEPTION 'WEEKLY_REST_INVALID' USING ERRCODE = '22023';
  END IF;
  IF p_revision IS NULL OR pr.revision IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'WEEKLY_REST_CHANGED' USING ERRCODE = '55000'; END IF;
  expected := public.daily_work_month_snapshot(e.id, pr.year_month);
  SELECT sum((x->>'gross')::numeric) INTO daily_total FROM jsonb_array_elements(expected) x;
  abs := private.payroll_absence_snapshot(e.id, pr.year_month);
  IF pr.daily_work_snapshot IS DISTINCT FROM expected OR EXISTS (SELECT 1 FROM jsonb_array_elements(expected) x WHERE x->>'status' <> 'approved')
     OR pr.absence_snapshot IS DISTINCT FROM abs OR pr.paid_absence_pay IS DISTINCT FROM private.paid_absence_total(abs)
     OR pr.gross IS DISTINCT FROM daily_total + pr.paid_absence_pay + coalesce(pr.weekly_rest_pay, 0) THEN
    RAISE EXCEPTION 'WEEKLY_REST_CHANGED' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO b FROM private.month_bounds(pr.year_month);
  weeks := private.weekly_rest_for_period(e.id, b.month_from, b.month_to, p_today);
  SELECT coalesce(sum((w->>'amount')::numeric), 0) INTO server_total FROM jsonb_array_elements(weeks) w;
  IF p_amount IS NOT NULL AND (weeks = '[]'::jsonb OR p_amount < 0 OR p_amount >= 1000000000000 OR p_amount <> trunc(p_amount)
     OR (NOT p_edited AND p_amount <> server_total)) THEN
    RAISE EXCEPTION 'WEEKLY_REST_INVALID' USING ERRCODE = '22023';
  END IF;
  -- 정산한 달 주휴 하한 = least(마지막 정산 때 주휴, 지금 서버 계산 합계)(늘리기는 항상 허용).
  --   · 금액이 하한보다 낮으면 거절(다시 계산해 낮아진 금액 그대로는 허용, 그보다 낮게 고치기는 거절).
  --   · 풀기(NULL)는 하한이 0보다 크면 거절. 다시 넣기로 확인이 풀린 뒤에도 같은 하한이 남는다.
  --   기준은 '마지막 정산 금액' 하나다: 정산 뒤 올려서 확인만 하고 다시 정산하지 않은 금액은 아직 마감된 급여가 아니다.
  IF (p_amount IS NULL AND least(coalesce(pr.settled_weekly_rest_pay, 0), server_total) > 0)
     OR p_amount < least(coalesce(pr.settled_weekly_rest_pay, 0), server_total) THEN
    RAISE EXCEPTION 'PAYROLL_SETTLED_REDUCTION' USING ERRCODE = '55000';
  END IF;
  new_gross := daily_total + pr.paid_absence_pay + coalesce(p_amount, 0);
  IF p_calculated IS NULL OR jsonb_typeof(p_calculated) <> 'object' THEN RAISE EXCEPTION 'WEEKLY_REST_INVALID' USING ERRCODE = '22023'; END IF;
  calc := jsonb_populate_record(NULL::public.payroll, p_calculated);
  IF calc.gross IS DISTINCT FROM new_gross THEN RAISE EXCEPTION 'WEEKLY_REST_INVALID' USING ERRCODE = '22023'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each_text(jsonb_build_object('taxable', calc.taxable_base, 'np', calc.national_pension, 'hi', calc.health_insurance,
      'lt', calc.long_term_care, 'ei', calc.employment_insurance, 'it', calc.income_tax, 'ltax', calc.local_income_tax,
      'wh', calc.withholding_tax, 'net', calc.net_pay)) x
    WHERE x.value IS NULL OR x.value::numeric < 0 OR x.value::numeric >= 1000000000000 OR x.value::numeric <> trunc(x.value::numeric)
      OR x.value IN ('NaN', 'Infinity', '-Infinity')) THEN
    RAISE EXCEPTION 'WEEKLY_REST_INVALID' USING ERRCODE = '22023';
  END IF;
  deductions := calc.national_pension + calc.health_insurance + calc.long_term_care + calc.employment_insurance + calc.income_tax
    + calc.local_income_tax + calc.withholding_tax;
  IF calc.net_pay <> greatest(0, new_gross - deductions) THEN RAISE EXCEPTION 'WEEKLY_REST_INVALID' USING ERRCODE = '22023'; END IF;
  UPDATE public.payroll SET gross = new_gross, taxable_base = calc.taxable_base, national_pension = calc.national_pension,
    health_insurance = calc.health_insurance, long_term_care = calc.long_term_care, employment_insurance = calc.employment_insurance,
    income_tax = calc.income_tax, local_income_tax = calc.local_income_tax, withholding_tax = calc.withholding_tax, net_pay = calc.net_pay,
    calculation_version = coalesce(calc.calculation_version, pr.calculation_version),
    weekly_rest_pay = p_amount,
    weekly_rest_snapshot = CASE WHEN p_amount IS NULL THEN NULL ELSE weeks END,
    weekly_rest_confirmed_by = CASE WHEN p_amount IS NULL THEN NULL ELSE uid END,
    weekly_rest_confirmed_at = CASE WHEN p_amount IS NULL THEN NULL ELSE now() END,
    weekly_rest_edited = p_amount IS NOT NULL AND p_edited
  WHERE id = pr.id RETURNING * INTO saved;
  RETURN saved;
END $$;

-- 유급 승인 결근 합계 미리 계산(앱이 apply_daily_payroll에 보낼 세전을 만들 때). 서버가 명세에 넣는 것과 같은 함수로 계산한다.
-- 그날 시급을 모르면 DAILY_WORK_RATE_REQUIRED. 권한: 사장, 또는 본인이 아닌 점장(apply_daily_payroll의 점장 본인 제외와 같은 결과).
CREATE OR REPLACE FUNCTION public.get_paid_absence_total(p_employee_id uuid, p_year_month text) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE e public.employees; abs jsonb;
BEGIN
  SELECT * INTO e FROM public.employees WHERE id = p_employee_id;
  IF auth.uid() IS NULL OR e.id IS NULL OR e.employment_type <> 'part_time'
     OR NOT coalesce(public.can_manage_employee_attendance(e.store_id, e.id), false) THEN
    RAISE EXCEPTION 'DAILY_WORK_FORBIDDEN';
  END IF;
  IF p_year_month IS NULL OR p_year_month !~ '^\d{4}-(0[1-9]|1[0-2])$' THEN RAISE EXCEPTION 'DAILY_WORK_INVALID'; END IF;
  abs := private.payroll_absence_snapshot(e.id, p_year_month);
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(abs, '[]'::jsonb)) x
      WHERE x->>'kind' = 'absence_approved' AND (x->>'is_paid')::boolean AND x->'paid_amount' = 'null'::jsonb) THEN
    RAISE EXCEPTION 'DAILY_WORK_RATE_REQUIRED';
  END IF;
  RETURN private.paid_absence_total(abs);
END $$;

CREATE OR REPLACE FUNCTION public.get_weekly_rest_estimates(p_store_id uuid, p_year_month text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT private.get_weekly_rest_estimates_on(p_store_id, p_year_month, private.kst_today(now()));
$$;
CREATE OR REPLACE FUNCTION public.confirm_weekly_rest(p_payroll_id uuid, p_revision integer, p_amount numeric, p_edited boolean,
  p_calculated jsonb) RETURNS public.payroll
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT * FROM private.confirm_weekly_rest_on(p_payroll_id, p_revision, p_amount, p_edited, p_calculated, private.kst_today(now()));
$$;

-- ── 8. '휴게 못 줬어요'(20261206120000 정의 바탕): 정산된 적 있음을 first_settled_at 기준으로 ─────────
CREATE OR REPLACE FUNCTION public.set_daily_break_waived(p_employee_id uuid, p_work_date date, p_waived boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE emp public.employees; had_waiver boolean;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'BREAK_WAIVE_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  SELECT * INTO emp FROM public.employees WHERE id = p_employee_id;
  -- 사장, 또는 본인이 아닌 점장(점장 본인 것은 사장만).
  IF emp.id IS NULL OR NOT coalesce(public.can_manage_employee_attendance(emp.store_id, emp.id), false) THEN
    RAISE EXCEPTION 'BREAK_WAIVE_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF p_work_date IS NULL OR p_waived IS NULL THEN RAISE EXCEPTION 'BREAK_WAIVE_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  -- 출퇴근 반영과 같은 순서로 잠근다: 직원 행 SHARE → 직원 advisory(retry_attendance_work_record와 같음).
  PERFORM 1 FROM public.employees WHERE id = emp.id FOR SHARE;
  PERFORM pg_advisory_xact_lock(hashtextextended('attendance_punch:' || emp.id::text, 0));
  SELECT * INTO emp FROM public.employees WHERE id = emp.id;
  IF emp.id IS NULL OR NOT coalesce(public.can_manage_employee_attendance(emp.store_id, emp.id), false) THEN
    RAISE EXCEPTION 'BREAK_WAIVE_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  -- 그날 QR 일별 근무(출퇴근 원본이 남아 있는 날)만 대상이다.
  IF emp.employment_type <> 'part_time' OR NOT EXISTS (
    SELECT 1 FROM public.payroll_daily_work w
    JOIN private.attendance_work_sync s ON s.employee_id = w.employee_id AND s.work_date = w.work_date
    WHERE w.employee_id = emp.id AND w.work_date = p_work_date AND w.record_source = 'qr_auto'
      AND s.source_snapshot <> '[]'::jsonb) THEN
    RAISE EXCEPTION 'BREAK_WAIVE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;
  SELECT EXISTS (SELECT 1 FROM private.attendance_break_waivers bw WHERE bw.employee_id = emp.id AND bw.work_date = p_work_date)
    INTO had_waiver;
  IF had_waiver = p_waived THEN RETURN; END IF; -- 이미 같은 상태: 다시 계산하지 않는다.
  -- 다시 빼기(급여가 줄어듦)는 그 달 명세가 한 번이라도 정산된 적 있으면 막는다(정산이 풀린 뒤에도 first_settled_at이 남는다).
  -- 그 날짜가 든 주의 주휴가 정산된 명세(다음 달일 수 있음)에 걸려 있어도 막는다(실제 근무 기준 주휴가 낮아질 수 있음).
  IF NOT p_waived AND (private.payroll_settled_once(emp.id, to_char(p_work_date, 'YYYY-MM'))
      OR private.weekly_rest_month_locked(emp.id, p_work_date)) THEN
    RAISE EXCEPTION 'PAYROLL_SETTLED_REDUCTION' USING ERRCODE = '55000';
  END IF;
  IF p_waived THEN
    INSERT INTO private.attendance_break_waivers(employee_id, work_date, store_id, waived_by, waived_at)
    VALUES (emp.id, p_work_date, emp.store_id, auth.uid(), now());
  ELSE
    DELETE FROM private.attendance_break_waivers WHERE employee_id = emp.id AND work_date = p_work_date;
  END IF;
  -- 그 날짜만 다시 계산한다(정산 해제 등은 기존 자동 반영 규칙 그대로).
  PERFORM private.refresh_attendance_daily_work(emp.id, ARRAY[p_work_date]);
END $$;

-- ── 9. 권한 ─────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION private.week_monday(date), private.month_bounds(text), private.probation_factor_on(uuid, date),
  private.hourly_rate_on(uuid, date), private.regular_base_on(uuid, date), private.regular_day_deduction(uuid, date),
  private.scheduled_paid_minutes(uuid, date, time, time), private.paid_absence_amount(uuid, date, time, time),
  private.payroll_absence_snapshot(uuid, text), private.paid_absence_total(jsonb), private.payroll_settled_once(uuid, text),
  private.rest_day_slot(uuid, date, date), private.rest_day_candidates(uuid, date, date, date),
  private.weekly_rest_for_period(uuid, date, date, date), private.weekly_rest_is_current(public.payroll, date),
  private.daily_payroll_needs_reapply(public.payroll), private.regular_snapshot_mismatch(uuid, text, jsonb), private.last_work_day(public.employees), private.weekly_rest_floor(public.payroll, date), private.weekly_rest_month_locked(uuid, date),
  private.guard_payroll_server_columns(), private.fill_payroll_server_columns(), private.absence_change_unsettle(),
  private.get_payroll_close_gaps_on(uuid, text, date), private.open_clock_ins(uuid, uuid, date, date, date),
  private.answer_rest_day_on(uuid, date, text, boolean, boolean, date), private.answer_store_closed_day_on(uuid, date, date),
  private.get_weekly_rest_estimates_on(uuid, text, date), private.confirm_weekly_rest_on(uuid, integer, numeric, boolean, jsonb, date)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_payroll_close_gaps(uuid, text), public.answer_rest_day(uuid, date, text, boolean, boolean),
  public.answer_store_closed_day(uuid, date), public.get_weekly_rest_estimates(uuid, text),
  public.confirm_weekly_rest(uuid, integer, numeric, boolean, jsonb), public.set_daily_break_waived(uuid, date, boolean),
  public.get_paid_absence_total(uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_payroll_close_gaps(uuid, text), public.answer_rest_day(uuid, date, text, boolean, boolean),
  public.answer_store_closed_day(uuid, date), public.get_weekly_rest_estimates(uuid, text),
  public.confirm_weekly_rest(uuid, integer, numeric, boolean, jsonb), public.set_daily_break_waived(uuid, date, boolean),
  public.get_paid_absence_total(uuid, text)
  TO authenticated;
COMMENT ON FUNCTION public.get_payroll_close_gaps(uuid, text) IS
  '급여 마감 빠진 것: open_punches(파트타이머 퇴근 없는 출근), rest_days(답 안 한 쉰 날), store_closed_candidates, answered, needs_reapply(정산하면 막히는 정산 전 명세 [{employee_id,payroll_id,kind:daily|regular}]). 사장·점장';
COMMENT ON FUNCTION public.answer_rest_day(uuid, date, text, boolean, boolean) IS
  '쉰 날 답(absence_approved·absence_unexcused, NULL=지우기). 답 바꾸기는 앞 줄 취소 + 새 줄. 사장 또는 본인이 아닌 점장';
COMMENT ON FUNCTION public.get_paid_absence_total(uuid, text) IS
  '유급 승인 결근 합계(파트타이머, 명세에 넣는 것과 같은 계산). 시급을 모르면 DAILY_WORK_RATE_REQUIRED. 사장 또는 본인이 아닌 점장';
COMMENT ON FUNCTION public.answer_store_closed_day(uuid, date) IS '매장이 쉰 날: 그날 후보 각각 store_closed 한 줄. 답한 사람 수';
COMMENT ON FUNCTION public.get_weekly_rest_estimates(uuid, text) IS
  '주휴 예상과 주별 내역(서버 계산). 관리자는 매장 전체, 직원은 본인. confirmed·confirmed_amount·edited·stale';
COMMENT ON FUNCTION public.confirm_weekly_rest(uuid, integer, numeric, boolean, jsonb) IS
  '주휴 더하기·고치기·풀기(NULL). 새 세전으로 계산한 공제(p_calculated)를 함께 받는다. 사장 또는 본인이 아닌 점장';

NOTIFY pgrst, 'reload schema';
COMMIT;
