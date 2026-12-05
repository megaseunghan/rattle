-- 목적: 결원·대타·주휴 인건비 묶음의 바탕 자료를 만든다(사용자 확정 2026-12-05).
--   1) employee_schedule_history: 요일 근무표가 실제로 바뀔 때마다 한 줄씩 쌓는다(보는 화면 없음, 앱은 쓰지 못함).
--      적용일(valid_from)은 바꾼 날의 한국 날짜다. 배포할 때 지금 근무표를 updated_at의 한국 날짜로 한 번 채운다(source='backfill').
--      근무 변경 신청 승인으로 바뀐 줄은 같은 트랜잭션에서 source='request'로 표시한다(신청 표 트리거).
--   2) private.schedule_on(직원, 날짜): 그 날짜에 유효했던 요일 근무. 모르는 날짜는 줄이 없다.
--   3) public_holidays: 공휴일 표(읽기만). 2026·2027 중 확실한 날짜만 넣는다(2027 음력 명절·대체공휴일은 공식 월력 확인 뒤 보정 파일로).
--   4) private.payroll_rule_settings + private.absence_rules_start(): 쉰 날·주휴·공제 계산 시작일(기본 2027-01-01).
--   5) schedule_day_exceptions: 날짜별 근무표 예외(대타로 쉼·대타 근무·승인한 결근·무단결근·매장이 쉰 날). 쓰기는 서버 함수만.
--   6) get_store_day_exceptions(매장, 시작, 끝): 동료에게는 대타 줄만, 본인·사장·점장에게는 전부. 금액 칸은 돌려주지 않는다.
-- 정책 문서: docs/intent/결원-대타-주휴-인건비.md(「근무표 이력」「대타」「적용 시작」), docs/intent/점장-권한.md.
-- 선행 파일: 20260910_schedule_and_corrections.sql(employee_schedules·schedule_requests), 20261117150000_role_model_core.sql
--   (is_store_admin), 20261202235000_rls_store_ids_initplan.sql(rls.admin_store_ids·rls.my_employee_keys),
--   20261203160000_manager_own_schedule_device_change.sql(근무표 저장·승인 함수 최신 정의 — 이 파일은 고치지 않는다),
--   20261204233000_resigned_member_access.sql(private.is_current_store_member).
-- 이 파일 다음: 20261206110000_shift_cover.sql.
-- 자료 변경: 새 표 채우기만(근무표 이력 backfill, 공휴일, 설정 한 줄). 기존 표의 자료는 바꾸지 않는다.
-- 잠금: employee_schedules·schedule_requests에 트리거를 거는 동안 짧은 SHARE ROW EXCLUSIVE 잠금(근무표 쓰기만 잠깐 기다림).
--   트리거를 먼저 걸고 채우므로 그 사이에 바뀐 근무표가 빠지지 않는다. 5초 안에 못 잡으면 멈춘다(다시 실행하면 된다).
-- 재실행: 표·색인 IF NOT EXISTS, 함수 CREATE OR REPLACE, 트리거·정책 DROP IF EXISTS 뒤 생성, 채우기는 없는 줄만 넣는다.
-- 원격 적용은 별도 승인 필요.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 0. 공용 도우미 ─────────────────────────────────────────────────────
-- 한국 날짜. '오늘'에 기대는 안쪽 함수는 시각을 인자로 받아 검사 스크립트가 날짜를 고정할 수 있게 한다.
CREATE OR REPLACE FUNCTION private.kst_today(p_now timestamptz) RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT (p_now AT TIME ZONE 'Asia/Seoul')::date;
$$;
REVOKE ALL ON FUNCTION private.kst_today(timestamptz) FROM PUBLIC, anon, authenticated, service_role;

-- ── 1. 근무표 이력 ─────────────────────────────────────────────────────
-- id는 넣은 순서를 지키는 숫자다(같은 날 여러 번 바뀌면 가장 뒤 줄이 그날의 값).
CREATE TABLE IF NOT EXISTS public.employee_schedule_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  day_of_week smallint NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  is_working boolean NOT NULL,
  start_time time,
  end_time time,
  valid_from date NOT NULL,
  changed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL CHECK (source IN ('edit', 'request', 'backfill')),
  CONSTRAINT employee_schedule_history_off_no_times CHECK (is_working OR (start_time IS NULL AND end_time IS NULL))
);
CREATE INDEX IF NOT EXISTS employee_schedule_history_lookup
  ON public.employee_schedule_history (employee_id, day_of_week, valid_from DESC, id DESC);
CREATE INDEX IF NOT EXISTS employee_schedule_history_store ON public.employee_schedule_history (store_id);
CREATE INDEX IF NOT EXISTS employee_schedule_history_changed_by ON public.employee_schedule_history (changed_by) WHERE changed_by IS NOT NULL;

ALTER TABLE public.employee_schedule_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.employee_schedule_history FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.employee_schedule_history TO authenticated;
-- 읽기: 사장·점장(매장 전체)과 본인. 쓰기 권한은 주지 않는다(트리거만 쓴다).
DROP POLICY IF EXISTS employee_schedule_history_read ON public.employee_schedule_history;
CREATE POLICY employee_schedule_history_read ON public.employee_schedule_history FOR SELECT TO authenticated
  USING (COALESCE(store_id = ANY ((SELECT rls.admin_store_ids())::uuid[]), false)
    OR COALESCE((store_id, employee_id) IN (SELECT k.store_id, k.employee_id FROM rls.my_employee_keys() k), false));

-- 근무표가 실제로 바뀔 때만 한 줄. 쉬는 날은 시각을 남기지 않는다(쉬는 날의 시각만 바뀐 것은 바뀐 것이 아니다).
-- 지우면 '쉬는 날'로 남긴다. 직원·매장이 함께 지워지는 중이면(연쇄 삭제) 남기지 않는다.
CREATE OR REPLACE FUNCTION private.record_schedule_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE
  v_today date := private.kst_today(now());
  v_uid uuid := auth.uid();
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') AND (TG_OP = 'DELETE'
      OR OLD.employee_id IS DISTINCT FROM NEW.employee_id OR OLD.day_of_week IS DISTINCT FROM NEW.day_of_week) THEN
    IF EXISTS (SELECT 1 FROM public.employees e WHERE e.id = OLD.employee_id)
      AND EXISTS (SELECT 1 FROM public.stores s WHERE s.id = OLD.store_id) THEN
      INSERT INTO public.employee_schedule_history (store_id, employee_id, day_of_week, is_working, start_time, end_time, valid_from, changed_by, source)
      VALUES (OLD.store_id, OLD.employee_id, OLD.day_of_week, false, NULL, NULL, v_today, v_uid, 'edit');
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN NULL; END IF;
  ELSIF TG_OP = 'UPDATE'
    AND NEW.store_id IS NOT DISTINCT FROM OLD.store_id
    AND NEW.is_working IS NOT DISTINCT FROM OLD.is_working
    AND (NOT NEW.is_working OR (NEW.start_time IS NOT DISTINCT FROM OLD.start_time AND NEW.end_time IS NOT DISTINCT FROM OLD.end_time)) THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.employee_schedule_history (store_id, employee_id, day_of_week, is_working, start_time, end_time, valid_from, changed_by, source)
  VALUES (NEW.store_id, NEW.employee_id, NEW.day_of_week, NEW.is_working,
    CASE WHEN NEW.is_working THEN NEW.start_time END, CASE WHEN NEW.is_working THEN NEW.end_time END, v_today, v_uid, 'edit');
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION private.record_schedule_history() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS z_schedule_history ON public.employee_schedules;
CREATE TRIGGER z_schedule_history AFTER INSERT OR UPDATE OR DELETE ON public.employee_schedules
  FOR EACH ROW EXECUTE FUNCTION private.record_schedule_history();

-- 근무 변경 신청을 승인하면(같은 트랜잭션에서 근무표를 쓴 뒤 신청을 'approved'로 바꾼다) 방금 남긴 그 직원의 줄을 'request'로 표시한다.
-- 승인 함수(review_schedule_request)는 다시 정의하지 않는다. now()는 트랜잭션 안에서 같으므로 같은 트랜잭션의 줄만 고른다.
CREATE OR REPLACE FUNCTION private.mark_schedule_history_request() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
BEGIN
  UPDATE public.employee_schedule_history h SET source = 'request'
  WHERE h.employee_id = NEW.employee_id AND h.changed_at = now() AND h.source = 'edit';
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION private.mark_schedule_history_request() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS z_schedule_history_request ON public.schedule_requests;
CREATE TRIGGER z_schedule_history_request AFTER UPDATE OF status ON public.schedule_requests
  FOR EACH ROW WHEN (OLD.status = 'pending' AND NEW.status = 'approved')
  EXECUTE FUNCTION private.mark_schedule_history_request();

-- 지금 근무표를 한 번 채운다(트리거를 건 뒤라 그 사이 바뀐 줄도 빠지지 않는다). 이미 이력이 있는 (직원, 요일)은 건너뛴다.
INSERT INTO public.employee_schedule_history (store_id, employee_id, day_of_week, is_working, start_time, end_time, valid_from, changed_by, changed_at, source)
SELECT s.store_id, s.employee_id, s.day_of_week, s.is_working,
  CASE WHEN s.is_working THEN s.start_time END, CASE WHEN s.is_working THEN s.end_time END,
  private.kst_today(s.updated_at), NULL, now(), 'backfill'
FROM public.employee_schedules s
WHERE NOT EXISTS (SELECT 1 FROM public.employee_schedule_history h
  WHERE h.employee_id = s.employee_id AND h.day_of_week = s.day_of_week)
ORDER BY s.employee_id, s.day_of_week;

-- 그 날짜에 유효했던 요일 근무. 모르는 날짜는 줄이 없다.
--   - 그 요일의 가장 최근 줄(적용일 ≤ 날짜)이 있으면 그 값.
--   - 그 직원의 가장 이른 적용일보다 앞 날짜는 모름.
--   - 그 요일의 첫 줄이 배포 때 채운 줄(backfill)이고 적용일이 날짜보다 뒤면 모름(lib/work/schedule.ts의 updated_at 판단과 같은 기준).
--   - 그 밖(이력이 시작된 뒤 그 요일 줄이 없던 날)은 쉬는 날.
CREATE OR REPLACE FUNCTION private.schedule_on(p_employee_id uuid, p_date date)
RETURNS TABLE(is_working boolean, start_time time, end_time time)
LANGUAGE sql STABLE SET search_path = pg_catalog, public, private, pg_temp AS $$
  WITH latest AS (
    SELECT h.is_working, h.start_time, h.end_time FROM public.employee_schedule_history h
    WHERE h.employee_id = p_employee_id AND h.day_of_week = extract(dow FROM p_date)::smallint AND h.valid_from <= p_date
    ORDER BY h.valid_from DESC, h.id DESC LIMIT 1)
  SELECT l.is_working, CASE WHEN l.is_working THEN l.start_time END, CASE WHEN l.is_working THEN l.end_time END FROM latest l
  UNION ALL
  SELECT false, NULL::time, NULL::time
  WHERE p_employee_id IS NOT NULL AND p_date IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM latest)
    AND (SELECT min(h.valid_from) FROM public.employee_schedule_history h WHERE h.employee_id = p_employee_id) <= p_date
    AND NOT EXISTS (
      SELECT 1 FROM (SELECT h.source, h.valid_from FROM public.employee_schedule_history h
        WHERE h.employee_id = p_employee_id AND h.day_of_week = extract(dow FROM p_date)::smallint
        ORDER BY h.valid_from, h.id LIMIT 1) f
      WHERE f.source = 'backfill' AND f.valid_from > p_date);
$$;
REVOKE ALL ON FUNCTION private.schedule_on(uuid, date) FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON FUNCTION private.schedule_on(uuid, date) IS
  '그 날짜에 유효했던 요일 근무(is_working, start_time, end_time). 이력이 없어 모르는 날짜는 줄 없음';

-- ── 2. 공휴일 ──────────────────────────────────────────────────────────
-- 임시공휴일·뒤늦게 확정된 날짜는 새 마이그레이션으로 더한다. 읽기는 로그인한 누구나, 쓰기 없음.
CREATE TABLE IF NOT EXISTS public.public_holidays (
  holiday_date date PRIMARY KEY,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 40)
);
ALTER TABLE public.public_holidays ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.public_holidays FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.public_holidays TO authenticated;
DROP POLICY IF EXISTS public_holidays_read ON public.public_holidays;
CREATE POLICY public_holidays_read ON public.public_holidays FOR SELECT TO authenticated USING (true);

-- 2026: 관공서 공휴일·대체공휴일(설·추석·부처님오신날·지방선거 포함). 제헌절은 공휴일 여부를 확인하지 못해 넣지 않았다.
-- 2027: 날짜가 고정된 양력 공휴일만. 설·부처님오신날·추석과 대체공휴일은 공식 월력 확인 뒤 보정 파일로 더한다.
INSERT INTO public.public_holidays (holiday_date, name) VALUES
  ('2026-01-01', '신정'),
  ('2026-02-16', '설날 전날'), ('2026-02-17', '설날'), ('2026-02-18', '설날 다음 날'),
  ('2026-03-01', '삼일절'), ('2026-03-02', '대체공휴일(삼일절)'),
  ('2026-05-05', '어린이날'),
  ('2026-05-24', '부처님오신날'), ('2026-05-25', '대체공휴일(부처님오신날)'),
  ('2026-06-03', '전국동시지방선거'),
  ('2026-06-06', '현충일'),
  ('2026-08-15', '광복절'), ('2026-08-17', '대체공휴일(광복절)'),
  ('2026-09-24', '추석 전날'), ('2026-09-25', '추석'), ('2026-09-26', '추석 다음 날'),
  ('2026-10-03', '개천절'), ('2026-10-05', '대체공휴일(개천절)'),
  ('2026-10-09', '한글날'),
  ('2026-12-25', '성탄절'),
  ('2027-01-01', '신정'),
  ('2027-03-01', '삼일절'),
  ('2027-05-05', '어린이날'),
  ('2027-06-06', '현충일'),
  ('2027-08-15', '광복절'),
  ('2027-10-03', '개천절'),
  ('2027-10-09', '한글날'),
  ('2027-12-25', '성탄절')
ON CONFLICT (holiday_date) DO NOTHING;

-- ── 3. 계산 규칙 설정(서버 전용) ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS private.payroll_rule_settings (
  key text PRIMARY KEY,
  value text NOT NULL
);
ALTER TABLE private.payroll_rule_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.payroll_rule_settings FROM PUBLIC, anon, authenticated, service_role;
-- 다시 실행해도 개발 DB에서 앞당겨 둔 값을 덮어쓰지 않는다.
INSERT INTO private.payroll_rule_settings (key, value) VALUES ('absence_rules_start', '2027-01-01')
ON CONFLICT (key) DO NOTHING;

-- 쉰 날·주휴·공제 계산을 시작하는 근무일. 줄이 없으면 2027-01-01.
CREATE OR REPLACE FUNCTION private.absence_rules_start() RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog, private, pg_temp AS $$
  SELECT COALESCE((SELECT s.value::date FROM private.payroll_rule_settings s WHERE s.key = 'absence_rules_start'), DATE '2027-01-01');
$$;
REVOKE ALL ON FUNCTION private.absence_rules_start() FROM PUBLIC, anon, authenticated, service_role;

-- ── 4. 날짜별 근무표 예외 ─────────────────────────────────────────────────
-- 원본 줄은 고치지 않고 취소 표시(revoked_at) + 새 줄로 바꾼다. 시각은 정한 때의 근무표를 복사한 값(스냅샷)이다.
-- cover_request_id의 외래 키는 대타 요청 표를 만드는 20261206110000에서 건다.
CREATE TABLE IF NOT EXISTS public.schedule_day_exceptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  work_date date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('cover_out', 'cover_in', 'absence_approved', 'absence_unexcused', 'store_closed')),
  is_paid boolean,
  deduct_pay boolean NOT NULL DEFAULT false,
  deduct_amount numeric(12,0) CHECK (deduct_amount IS NULL OR deduct_amount >= 0),
  start_time time,
  end_time time,
  cover_request_id uuid,
  counterpart_employee_id uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  decided_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  decided_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoked_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT schedule_day_exceptions_cover_times CHECK (kind NOT IN ('cover_out', 'cover_in') OR (start_time IS NOT NULL AND end_time IS NOT NULL))
);
-- 한 사람·한 날짜에 살아 있는 줄은 하나. 대타 근무만 시각이 다르면 따로 둔다.
CREATE UNIQUE INDEX IF NOT EXISTS schedule_day_exceptions_one_live
  ON public.schedule_day_exceptions (employee_id, work_date) WHERE revoked_at IS NULL AND kind <> 'cover_in';
CREATE UNIQUE INDEX IF NOT EXISTS schedule_day_exceptions_one_live_cover_in
  ON public.schedule_day_exceptions (employee_id, work_date, start_time) WHERE revoked_at IS NULL AND kind = 'cover_in';
CREATE INDEX IF NOT EXISTS schedule_day_exceptions_store_date ON public.schedule_day_exceptions (store_id, work_date);
CREATE INDEX IF NOT EXISTS schedule_day_exceptions_counterpart ON public.schedule_day_exceptions (counterpart_employee_id) WHERE counterpart_employee_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS schedule_day_exceptions_decided_by ON public.schedule_day_exceptions (decided_by) WHERE decided_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS schedule_day_exceptions_revoked_by ON public.schedule_day_exceptions (revoked_by) WHERE revoked_by IS NOT NULL;

ALTER TABLE public.schedule_day_exceptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.schedule_day_exceptions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.schedule_day_exceptions TO authenticated;
-- 직접 읽기: 사장·점장과 본인만(동료는 get_store_day_exceptions로 대타 줄만 본다). 쓰기는 서버 함수만.
DROP POLICY IF EXISTS schedule_day_exceptions_read ON public.schedule_day_exceptions;
CREATE POLICY schedule_day_exceptions_read ON public.schedule_day_exceptions FOR SELECT TO authenticated
  USING (COALESCE(store_id = ANY ((SELECT rls.admin_store_ids())::uuid[]), false)
    OR COALESCE((store_id, employee_id) IN (SELECT k.store_id, k.employee_id FROM rls.my_employee_keys() k), false));

-- 매장 근무 보드·달력용 예외 목록. 금액(is_paid·deduct_*)은 돌려주지 않는다.
-- 부를 수 있는 사람: 매장 사장·현재 멤버 또는 이 매장의 재직 직원(get_store_crew_schedule과 같은 기준).
-- 기간은 62일까지. 오류(고정 코드): STORE_ACCESS_DENIED(42501), DAY_EXCEPTIONS_RANGE_INVALID(22023).
CREATE OR REPLACE FUNCTION public.get_store_day_exceptions(p_store_id uuid, p_from date, p_to date)
RETURNS TABLE(employee_id uuid, employee_name text, work_date date, kind text, start_time time, end_time time, counterpart_name text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_uid uuid := auth.uid();
  v_admin boolean;
BEGIN
  IF v_uid IS NULL OR p_store_id IS NULL
    OR NOT EXISTS (SELECT 1 FROM public.stores st WHERE st.id = p_store_id AND st.deleted_at IS NULL)
    OR NOT (public.is_store_member(p_store_id) OR EXISTS (SELECT 1 FROM public.employees me
      WHERE me.store_id = p_store_id AND me.user_id = v_uid AND me.is_active)) THEN
    RAISE EXCEPTION 'STORE_ACCESS_DENIED' USING ERRCODE = '42501';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 61 THEN
    RAISE EXCEPTION 'DAY_EXCEPTIONS_RANGE_INVALID' USING ERRCODE = '22023';
  END IF;
  v_admin := public.is_store_admin(p_store_id);
  RETURN QUERY
    SELECT x.employee_id, e.name::text, x.work_date, x.kind, x.start_time, x.end_time, c.name::text
    FROM public.schedule_day_exceptions x
    JOIN public.employees e ON e.id = x.employee_id
    LEFT JOIN public.employees c ON c.id = x.counterpart_employee_id
    WHERE x.store_id = p_store_id AND x.work_date BETWEEN p_from AND p_to AND x.revoked_at IS NULL
      AND (v_admin OR x.kind IN ('cover_out', 'cover_in') OR e.user_id = v_uid)
    ORDER BY x.work_date, x.start_time NULLS FIRST, e.name, x.employee_id;
END $$;
REVOKE ALL ON FUNCTION public.get_store_day_exceptions(uuid, date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_store_day_exceptions(uuid, date, date) TO authenticated, service_role;
COMMENT ON FUNCTION public.get_store_day_exceptions(uuid, date, date) IS
  '날짜별 근무표 예외(취소 안 된 줄). 동료에게는 대타 줄만, 본인·사장·점장에게는 전부. 금액 칸 없음. 기간 62일까지';

NOTIFY pgrst, 'reload schema';
COMMIT;
