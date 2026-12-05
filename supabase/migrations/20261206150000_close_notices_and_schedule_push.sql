-- 목적: 급여 마감 안내(5인 이상 매장 확인 안내·상시 근로자 참고값)와 대타 휴대폰 알림용 서버 함수를 만든다. 사용자 확정 2026-12-05.
--   1) get_payroll_close_notices(매장, 'YYYY-MM'): 5인 이상 안내 건수와 상시 근로자 참고값. 금액은 어디에도 없다.
--      - five_or_more: 매장 설정(stores.headcount_class)이 'five_or_more'일 때만, 세 건수 중 하나라도 0이 아닐 때만 값이 있다.
--        · holiday_scheduled: 그 달 공휴일(public_holidays)에 실제 출근(출근 기록)한 직원(고용 형태 무관) 또는
--          근무표상 근무였던 재직 파트타이머(대타 근무 포함, 대타로 쉰 날 제외 — private.employee_shifts_on). 사람 수와 이름(중복 없음).
--          정규직은 공휴일 쉼이 월급에 들어 있어 근무표만으로는 세지 않는다(출근했으면 센다).
--        · over_promised_weeks: 실제 주 근무가 근무표로 약속한 주 시간보다 60분 이상 많은 (직원, 주).
--          주는 월~일, 일요일(주 끝)이 그 달에 있는 주만 센다(주휴와 같은 귀속). 약속한 주 시간은 그 주 7일의 근무표 이력
--          (private.schedule_on, 시작~끝, 밤샘은 다음 날까지) 합계이고, 하루라도 근무표를 모르면 그 주는 세지 않는다.
--        · long_or_night_days: 하루(출근 기록 날짜 기준) 근무가 8시간(480분)을 넘거나 22:00~06:00(한국 시간)에 걸친
--          근무가 하나라도 있는 날짜 수(같은 날 여러 사람이어도 하루).
--        · '실제 근무'는 출퇴근 기록 짝(public.attendance_shift_partner, 출근→퇴근)의 찍힌 분이다(휴게 차감 전, 정규직 포함).
--          짝은 출근 기록의 날짜(work_date)에 귀속한다. 퇴근이 없는 출근은 근무 분에 넣지 않는다.
--      - headcount: 상시 근로자 참고값이 설정과 어긋날 때만 값이 있다(설계 3.5 표).
--        · 설정 'under_five': 매장 평균 ≥ 5, 또는 (호출자가 사장일 때) 사장 매장 합산 평균 ≥ 5이면 값.
--        · 설정 'unknown' 또는 아직 안 고름(NULL): 숫자가 있으면 값.
--        · 설정 'five_or_more': 값 없음(조심스러운 쪽 설정이라 평균이 낮아도 알리지 않는다).
--        · 기준일은 조회 달의 말일과 한국 날짜 오늘 중 이른 날이다(진행 중인 달은 오늘, 지난 달은 그 달 말일).
--   2) get_headcount_reference(매장): 상시 근로자 설정 시트용 참고값. 기준일은 한국 날짜 오늘.
--      ─ 상시 근로자 참고값 계산 기준(앱 lib/components/store-fill/headcountReference.ts와 같은 식을 서버로 옮김):
--        · 기간: 기준일을 포함해 거꾸로 30일(기준일 − 29일 ~ 기준일).
--        · 일한 사람: 그 날짜(work_date)에 유효한 출퇴근 기록(attendance_effective_punches, 출근·퇴근 어느 쪽이든)이
--          하나라도 있는 직원. 정규직·파트타이머 모두 센다. 근무표·대타·수기 일별 근무는 보지 않는다.
--          같은 계정이 여러 매장 직원이면 사장 매장 합산에서는 한 사람으로 센다(계정 없는 직원은 직원 행 단위).
--        · 영업일: 그 기간에 누구든 출퇴근 기록이 있는 날짜(가동일). 기록이 없는 날은 분모에서 빠진다.
--        · 평균 = (사람, 날짜) 수 ÷ 영업일 수, 소수 1자리 반올림. 기록이 없으면 null.
--        · owner_total_avg·owner_store_count는 호출자가 그 매장의 사장일 때만, 사장이 가진 삭제되지 않은 모든 매장을 합쳐
--          계산한다. 점장에게는 null이다(다른 매장 정보를 주지 않는다).
--        · 법적 판단이 아니라 사장님이 판단할 때 보는 참고값이다.
--   3) claim_schedule_push(행동한 사람, 대타 요청): service_role(Edge Function schedule-push) 전용.
--      claim_board_push(20261205151000)와 같은 방식으로, 아직 보내지 않은 알림 줄을 한 번만 가져가(push_claimed_at)
--      받는 사람 기기 토큰마다 한 줄을 돌려준다. 받는 사람·문구는 클라이언트에서 받지 않는다.
--      - 신청자(p_actor가 신청한 직원의 계정)는 그 요청의 cover_requested 줄만(요청이 열려 있을 때),
--        수락자는 cover_accepted·cover_filled 줄만(요청이 수락됐을 때) 가져간다. 둘 다 아니면 SCHEDULE_PUSH_FORBIDDEN.
--      - 받는 사람: 줄의 recipient_user_id, 매장 줄(cover_filled, 받는 사람 없음)은 그 매장 사장과 유효한 점장 계정.
--        지금 그 매장의 사장·현재 멤버가 아닌 사람, 행동한 본인(p_actor), 알림 끄기 'shift_cover'를 끈 사람은 뺀다
--        (줄은 이미 만들어져 있고 앱 안 알림은 그대로다 — 끄기는 휴대폰 알림에만 적용).
--      - 만든 지 15분 안의 줄만 가져간다(늦게 불린 호출로 오래된 알림이 가지 않게).
--   4) public_holidays 보정: 2026년 노동절·제헌절과 2027년 음력 명절·대체공휴일 등을 더한다(ON CONFLICT DO NOTHING).
-- 정책 문서: docs/intent/결원-대타-주휴-인건비.md(「5인 이상 안내」「상시 근로자」「대타」), docs/intent/점장-권한.md(급여 마감은 사장·점장).
-- 선행 파일: 20261206100000_schedule_history_and_day_exceptions.sql(kst_today·schedule_on·public_holidays),
--   20261206110000_shift_cover.sql(shift_cover_requests·employee_shifts_on·schedule 알림 줄·설정 키 shift_cover),
--   20261205151000_push_tokens.sql(push_tokens·claim_board_push 본보기), 20261127133000_store_fill_and_setup_v2.sql(stores.headcount_class),
--   20261119130000_attendance_kind_corrections.sql(attendance_shift_partner 최신 정의), 20261117150000_role_model_core.sql(is_store_admin),
--   20261204233000_resigned_member_access.sql(private.is_current_store_member).
-- 적용 순서: 20261206100000 → 110000 → 120000 → 130000 → 140000 → 이 파일 → Edge Function schedule-push 배포
--   (schedule-push는 140000의 claim_pay_reduction_push도 부르므로 두 파일이 모두 적용된 뒤 배포한다).
-- 권한: 두 조회 함수는 매장 사장·점장(is_store_admin)만. 쓰기는 claim_schedule_push의 push_claimed_at 표시와 공휴일 채우기뿐이다.
--   payroll 표에는 쓰지 않는다.
-- 오류(고정 코드): PAYROLL_CLOSE_FORBIDDEN·STORE_ACCESS_DENIED·SCHEDULE_PUSH_FORBIDDEN(42501), INVALID_YEAR_MONTH(22023).
-- 잠금: 새 함수와 공휴일 줄 추가만. 기존 표 구조·자료 변경 없음.
-- 재실행: 함수 CREATE OR REPLACE, 공휴일 ON CONFLICT DO NOTHING. 다시 실행해도 같은 결과다.
-- 원격 적용은 별도 승인 필요.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. 공휴일 보정 ─────────────────────────────────────────────────────
-- 근거: 통합 담당이 2026-12-05 웹 검색으로 확인한 2차 자료(우주항공청 「2027년도 월력요항」 2026-06-29 발표를 인용한 기사·달력 사이트).
--   관공서의 공휴일에 관한 규정 개정(2026-05 시행)으로 노동절(5/1)·제헌절(7/17)이 2026년부터 관공서 공휴일이고 대체공휴일 대상이다.
--   관보 원문과는 대조하지 못했다. 틀린 날짜가 확인되면 새 보정 파일로 지운다.
-- 2026-08-17(대체공휴일, 광복절)은 20261206100000에 이미 있다.
INSERT INTO public.public_holidays (holiday_date, name) VALUES
  ('2026-05-01', '노동절'),
  ('2026-07-17', '제헌절'),
  ('2027-02-06', '설날 연휴'), ('2027-02-07', '설날'), ('2027-02-08', '설날 연휴'), ('2027-02-09', '대체공휴일(설날)'),
  ('2027-05-01', '노동절'), ('2027-05-03', '대체공휴일(노동절)'),
  ('2027-05-13', '부처님오신날'),
  ('2027-07-17', '제헌절'), ('2027-07-19', '대체공휴일(제헌절)'),
  ('2027-08-16', '대체공휴일(광복절)'),
  ('2027-09-14', '추석 연휴'), ('2027-09-15', '추석'), ('2027-09-16', '추석 연휴'),
  ('2027-10-04', '대체공휴일(개천절)'), ('2027-10-11', '대체공휴일(한글날)'),
  ('2027-12-27', '대체공휴일(성탄절)')
ON CONFLICT (holiday_date) DO NOTHING;

-- ── 2. 안쪽 도우미(private, 클라이언트가 직접 부르지 못한다) ─────────────────
-- 출퇴근 기록 짝(출근→퇴근). 출근 기록의 날짜가 기간 안인 것만. 찍힌 분은 일별 근무 자동 반영과 같은 내림(floor).
CREATE OR REPLACE FUNCTION private.store_work_pairs(p_store_id uuid, p_from date, p_to date)
RETURNS TABLE(employee_id uuid, work_date date, in_at timestamptz, out_at timestamptz, minutes integer)
LANGUAGE sql STABLE SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT DISTINCT ON (i.id) o.employee_id, i.work_date, i.punched_at, o.punched_at,
    floor(extract(epoch FROM o.punched_at - i.punched_at) / 60)::integer
  FROM public.attendance_effective_punches o
  CROSS JOIN LATERAL public.attendance_shift_partner(o.id) i
  WHERE o.store_id = p_store_id AND o.kind = 'clock_out' AND o.work_date BETWEEN p_from - 1 AND p_to + 1
    AND i.id IS NOT NULL AND i.kind = 'clock_in' AND i.employee_id = o.employee_id
    AND i.punched_at <= o.punched_at AND i.work_date BETWEEN p_from AND p_to
  ORDER BY i.id, o.punched_at;
$$;

-- 그날 근무표로 약속한 분(쉬는 날 0, 밤샘은 다음 날 끝까지). 근무표 이력으로 알 수 없는 날이면 NULL.
CREATE OR REPLACE FUNCTION private.promised_minutes_on(p_employee_id uuid, p_date date) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT CASE WHEN s.is_working AND s.start_time IS NOT NULL AND s.end_time IS NOT NULL AND s.start_time <> s.end_time
    THEN (extract(epoch FROM s.end_time - s.start_time) / 60)::integer + CASE WHEN s.end_time < s.start_time THEN 1440 ELSE 0 END
    ELSE 0 END
  FROM private.schedule_on(p_employee_id, p_date) s;
$$;

-- 상시 근로자 참고값: 기준일 포함 30일, (사람, 날짜) 수 ÷ 기록 있는 날 수, 소수 1자리. 기록이 없으면 NULL.
CREATE OR REPLACE FUNCTION private.headcount_avg_at(p_store_ids uuid[], p_to date) RETURNS numeric
LANGUAGE sql STABLE SET search_path = pg_catalog, public, private, pg_temp AS $$
  WITH x AS (
    SELECT DISTINCT COALESCE(e.user_id::text, e.id::text) AS person, p.work_date
    FROM public.attendance_effective_punches p
    JOIN public.employees e ON e.id = p.employee_id
    WHERE p.store_id = ANY (p_store_ids) AND p.work_date BETWEEN p_to - 29 AND p_to)
  SELECT CASE WHEN count(*) = 0 THEN NULL ELSE round(count(*)::numeric / count(DISTINCT x.work_date), 1) END FROM x;
$$;

-- 매장 평균과 (호출자가 그 매장 사장일 때만) 사장 매장 합산. 권한 확인은 부르는 쪽(공개 함수)이 한다.
CREATE OR REPLACE FUNCTION private.headcount_values(p_uid uuid, p_store_id uuid, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE
  v_owned uuid[];
BEGIN
  IF p_uid IS NOT NULL AND EXISTS (SELECT 1 FROM public.stores s WHERE s.id = p_store_id AND s.owner_id = p_uid AND s.deleted_at IS NULL) THEN
    SELECT array_agg(s.id ORDER BY s.id) INTO v_owned FROM public.stores s WHERE s.owner_id = p_uid AND s.deleted_at IS NULL;
  END IF;
  RETURN jsonb_build_object(
    'store_avg', private.headcount_avg_at(ARRAY[p_store_id], p_to),
    'owner_total_avg', CASE WHEN v_owned IS NULL THEN NULL ELSE private.headcount_avg_at(v_owned, p_to) END,
    'owner_store_count', CASE WHEN v_owned IS NULL THEN NULL ELSE cardinality(v_owned) END);
END $$;

CREATE OR REPLACE FUNCTION private.headcount_reference_at(p_uid uuid, p_store_id uuid, p_now timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT private.headcount_values(p_uid, p_store_id, private.kst_today(p_now));
$$;

-- 급여 마감 안내 본체. 기준 시각을 인자로 받는다(공개 함수가 now()를 넘긴다). 권한 확인은 공개 함수가 한다.
CREATE OR REPLACE FUNCTION private.payroll_close_notices_at(p_uid uuid, p_store_id uuid, p_year_month text, p_now timestamptz)
RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE
  v_first date;
  v_last date;
  v_class text;
  v_holiday jsonb;
  v_weeks jsonb;
  v_days integer;
  v_five jsonb;
  v_head jsonb;
  v_store_avg numeric;
  v_total_avg numeric;
BEGIN
  IF p_year_month IS NULL OR p_year_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' OR left(p_year_month, 4) = '0000' OR p_now IS NULL THEN
    RAISE EXCEPTION 'INVALID_YEAR_MONTH' USING ERRCODE = '22023';
  END IF;
  v_first := to_date(p_year_month || '-01', 'YYYY-MM-DD');
  v_last := (v_first + interval '1 month' - interval '1 day')::date;
  SELECT s.headcount_class INTO v_class FROM public.stores s WHERE s.id = p_store_id;

  IF v_class = 'five_or_more' THEN
    -- 공휴일 근무: 실제 출근(고용 형태 무관) 또는 근무표상 근무인 재직 파트타이머.
    SELECT jsonb_build_object('count', count(*), 'names', COALESCE(jsonb_agg(x.name ORDER BY x.name, x.id), '[]'::jsonb)) INTO v_holiday
    FROM (
      SELECT DISTINCT e.id, COALESCE(NULLIF(btrim(e.name), ''), '이름 없음') AS name
      FROM public.public_holidays h
      JOIN public.employees e ON e.store_id = p_store_id
      WHERE h.holiday_date BETWEEN v_first AND v_last
        AND (EXISTS (SELECT 1 FROM public.attendance_effective_punches p
              WHERE p.employee_id = e.id AND p.store_id = p_store_id AND p.work_date = h.holiday_date AND p.kind = 'clock_in')
          OR (e.is_active AND e.employment_type = 'part_time'
              AND EXISTS (SELECT 1 FROM private.employee_shifts_on(e.id, h.holiday_date))))) x;

    -- 약속보다 60분 이상 더 일한 (직원, 주). 주 끝(일요일)이 이 달에 있는 주만.
    WITH weeks AS (
      SELECT g::date AS week_end, g::date - 6 AS week_start
      FROM generate_series(v_first::timestamp, v_last::timestamp, interval '1 day') g
      WHERE extract(isodow FROM g) = 7),
    pairs AS (SELECT * FROM private.store_work_pairs(p_store_id, v_first - 6, v_last)),
    worked AS (
      SELECT p.employee_id, w.week_start, w.week_end, sum(p.minutes) AS minutes
      FROM pairs p JOIN weeks w ON p.work_date BETWEEN w.week_start AND w.week_end
      GROUP BY p.employee_id, w.week_start, w.week_end),
    judged AS (
      SELECT wk.*, pr.promised
      FROM worked wk
      CROSS JOIN LATERAL (
        SELECT CASE WHEN bool_or(m.v IS NULL) THEN NULL ELSE sum(m.v) END AS promised
        FROM generate_series(wk.week_start::timestamp, wk.week_end::timestamp, interval '1 day') d
        CROSS JOIN LATERAL (SELECT private.promised_minutes_on(wk.employee_id, d::date) AS v) m) pr)
    SELECT jsonb_build_object('count', count(*), 'items', COALESCE(jsonb_agg(jsonb_build_object(
        'name', COALESCE(NULLIF(btrim(e.name), ''), '이름 없음'), 'week_start', j.week_start, 'week_end', j.week_end)
        ORDER BY j.week_start, e.name, j.employee_id), '[]'::jsonb))
    INTO v_weeks
    FROM judged j JOIN public.employees e ON e.id = j.employee_id
    WHERE j.promised IS NOT NULL AND j.minutes >= j.promised + 60;

    -- 8시간 초과 또는 밤 10시~새벽 6시(한국 시간)에 걸친 근무가 있는 날짜 수.
    SELECT count(DISTINCT d.work_date)::integer INTO v_days
    FROM (
      SELECT p.employee_id, p.work_date, sum(p.minutes) AS total,
        bool_or(EXISTS (
          SELECT 1 FROM generate_series(((p.in_at AT TIME ZONE 'Asia/Seoul')::date - 1)::timestamp,
            (p.out_at AT TIME ZONE 'Asia/Seoul')::date::timestamp, interval '1 day') n
          WHERE (p.in_at AT TIME ZONE 'Asia/Seoul') < n + interval '30 hours'
            AND (p.out_at AT TIME ZONE 'Asia/Seoul') > n + interval '22 hours')) AS night
      FROM private.store_work_pairs(p_store_id, v_first, v_last) p
      GROUP BY p.employee_id, p.work_date) d
    WHERE d.total > 480 OR d.night;

    IF (v_holiday->>'count')::integer > 0 OR (v_weeks->>'count')::integer > 0 OR v_days > 0 THEN
      v_five := jsonb_build_object('holiday_scheduled', v_holiday, 'over_promised_weeks', v_weeks,
        'long_or_night_days', jsonb_build_object('count', v_days));
    END IF;
  END IF;

  -- 상시 근로자 참고값: 기준일 = 조회 달 말일과 오늘 중 이른 날. 설정과 어긋날 때만 돌려준다.
  IF v_class IS DISTINCT FROM 'five_or_more' THEN
    v_head := private.headcount_values(p_uid, p_store_id, LEAST(v_last, private.kst_today(p_now)));
    v_store_avg := (v_head->>'store_avg')::numeric;
    v_total_avg := (v_head->>'owner_total_avg')::numeric;
    IF (v_class = 'under_five' AND (COALESCE(v_store_avg >= 5, false) OR COALESCE(v_total_avg >= 5, false)))
      OR (v_class IS DISTINCT FROM 'under_five' AND (v_store_avg IS NOT NULL OR v_total_avg IS NOT NULL)) THEN
      v_head := jsonb_build_object('setting', v_class) || v_head;
    ELSE
      v_head := NULL;
    END IF;
  END IF;

  RETURN jsonb_build_object('five_or_more', v_five, 'headcount', v_head);
END $$;

REVOKE ALL ON FUNCTION private.store_work_pairs(uuid, date, date), private.promised_minutes_on(uuid, date),
  private.headcount_avg_at(uuid[], date), private.headcount_values(uuid, uuid, date),
  private.headcount_reference_at(uuid, uuid, timestamptz), private.payroll_close_notices_at(uuid, uuid, text, timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;

-- ── 3. 공개 함수(로그인 사용자, 사장·점장) ─────────────────────────────────
CREATE OR REPLACE FUNCTION public.get_payroll_close_notices(p_store_id uuid, p_year_month text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
BEGIN
  IF auth.uid() IS NULL OR p_store_id IS NULL OR NOT public.is_store_admin(p_store_id) THEN
    RAISE EXCEPTION 'PAYROLL_CLOSE_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  RETURN private.payroll_close_notices_at(auth.uid(), p_store_id, p_year_month, now());
END $$;

CREATE OR REPLACE FUNCTION public.get_headcount_reference(p_store_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
BEGIN
  IF auth.uid() IS NULL OR p_store_id IS NULL OR NOT public.is_store_admin(p_store_id) THEN
    RAISE EXCEPTION 'STORE_ACCESS_DENIED' USING ERRCODE = '42501';
  END IF;
  RETURN private.headcount_reference_at(auth.uid(), p_store_id, now());
END $$;

REVOKE ALL ON FUNCTION public.get_payroll_close_notices(uuid, text), public.get_headcount_reference(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_payroll_close_notices(uuid, text), public.get_headcount_reference(uuid)
  TO authenticated, service_role;
COMMENT ON FUNCTION public.get_payroll_close_notices(uuid, text) IS
  '급여 마감 안내: five_or_more(5인 이상 설정 매장의 공휴일 근무·약속보다 더 일한 주·8시간 초과/야간 날 수, 금액 없음)와 headcount(설정과 어긋난 상시 근로자 참고값, 합산은 사장에게만). 사장·점장';
COMMENT ON FUNCTION public.get_headcount_reference(uuid) IS
  '상시 근로자 참고값(최근 30일 하루 평균 일한 사람 수). store_avg, 사장에게만 owner_total_avg·owner_store_count. 사장·점장';

-- ── 4. 대타 휴대폰 알림(service_role 전용) ──────────────────────────────
CREATE OR REPLACE FUNCTION public.claim_schedule_push(p_actor uuid, p_cover_request_id uuid)
RETURNS TABLE(notification_id uuid, token text, title text, body text, store_id uuid, store_name text, kind text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
#variable_conflict use_column
DECLARE
  req public.shift_cover_requests;
  v_role text;
  v_prefix text;
BEGIN
  IF p_actor IS NULL OR p_cover_request_id IS NULL THEN RAISE EXCEPTION 'SCHEDULE_PUSH_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  SELECT * INTO req FROM public.shift_cover_requests r WHERE r.id = p_cover_request_id;
  IF req.id IS NULL THEN RAISE EXCEPTION 'SCHEDULE_PUSH_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  v_role := CASE
    WHEN EXISTS (SELECT 1 FROM public.employees e WHERE e.id = req.requester_employee_id AND e.user_id = p_actor) THEN 'requester'
    WHEN req.accepted_by_employee_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM public.employees e WHERE e.id = req.accepted_by_employee_id AND e.user_id = p_actor) THEN 'acceptor'
  END;
  IF v_role IS NULL THEN RAISE EXCEPTION 'SCHEDULE_PUSH_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  v_prefix := 'shift_cover:' || req.id::text || ':';

  RETURN QUERY
  WITH claimed AS (
    UPDATE public.notifications n SET push_claimed_at = now()
    WHERE n.category = 'schedule' AND n.store_id = req.store_id AND n.push_claimed_at IS NULL
      AND n.created_at > now() - interval '15 minutes'
      AND ((v_role = 'requester' AND req.status = 'open' AND n.type = 'cover_requested'
            AND n.recipient_user_id IS NOT NULL AND n.dedupe_key = v_prefix || 'requested:' || n.recipient_user_id::text)
        OR (v_role = 'acceptor' AND req.status = 'accepted'
            AND ((n.type = 'cover_accepted' AND n.dedupe_key = v_prefix || 'accepted')
              OR (n.type = 'cover_filled' AND n.recipient_user_id IS NULL AND n.dedupe_key = v_prefix || 'filled'))))
    RETURNING n.id, n.store_id, n.recipient_user_id, n.title, n.message, n.type),
  recipients AS (
    SELECT c.id AS nid, c.recipient_user_id AS uid FROM claimed c WHERE c.recipient_user_id IS NOT NULL
    UNION
    -- 매장 줄: 그 매장 사장
    SELECT c.id, s.owner_id FROM claimed c JOIN public.stores s ON s.id = c.store_id
    WHERE c.recipient_user_id IS NULL AND s.owner_id IS NOT NULL
    UNION
    -- 매장 줄: 유효한 점장(public.is_store_manager와 같은 조건)
    SELECT c.id, sm.user_id FROM claimed c
    JOIN private.store_managers sm ON sm.store_id = c.store_id
    JOIN public.stores s ON s.id = sm.store_id
    JOIN public.store_members m ON m.id = sm.member_id AND m.store_id = sm.store_id AND m.user_id = sm.user_id AND m.status = 'approved'
    JOIN public.employees e ON e.id = sm.employee_id AND e.store_id = sm.store_id AND e.user_id = sm.user_id AND e.is_active
    WHERE c.recipient_user_id IS NULL AND s.owner_id <> sm.user_id)
  SELECT c.id, t.token, c.title, c.message, c.store_id, s.name::text, c.type
  FROM recipients r
  JOIN claimed c ON c.id = r.nid
  JOIN public.stores s ON s.id = c.store_id AND s.deleted_at IS NULL
  JOIN public.push_tokens t ON t.user_id = r.uid
  WHERE r.uid <> p_actor
    AND (s.owner_id = r.uid OR private.is_current_store_member(c.store_id, r.uid))
    AND NOT EXISTS (SELECT 1 FROM public.notification_user_settings ns
      WHERE ns.store_id = c.store_id AND ns.user_id = r.uid AND ns.setting_key = 'shift_cover' AND NOT ns.enabled)
  ORDER BY c.id, t.token;
END $$;

REVOKE ALL ON FUNCTION public.claim_schedule_push(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_schedule_push(uuid, uuid) TO service_role;
COMMENT ON FUNCTION public.claim_schedule_push(uuid, uuid) IS
  '대타 요청 알림 중 아직 휴대폰으로 보내지 않은 줄을 한 번만 가져간다(신청자는 cover_requested, 수락자는 cover_accepted·cover_filled). 받는 사람 토큰마다 한 줄. service_role 전용';

NOTIFY pgrst, 'reload schema';
COMMIT;
