-- QA-20261202-demo-joined-at · 래틀 데모 매장(가상 자료) 직원 입사일·최초 급여 이력 적용일 보정
--
-- 목적: create-rattle-screenshot-store.sql(2026-10-27 실행)이 가상 직원 입사일과 최초 급여 이력을 자료 시작일
--   (2026-08-01)보다 180일 앞인 2026-02-02로 잡았다. 2026-02~07월은 급여 조건만 있고 급여 명세·매출이 없어
--   인건비가 '확인 필요'로 남고, 그 때문에 홈 손익의 2026년 합계도 '확인 필요'가 된다(화면 계산은 null 규칙대로 맞음).
-- 정책: AGENTS.md 「불완전 자료·계산」(미확인을 0원으로 만들지 않음) — 화면을 고치지 않고 가상 자료를 맞춘다.
-- 선행: create-rattle-screenshot-store.sql로 만든 래틀 데모 매장, QA fixture(QA-20261125-manager)는 그대로 둔다.
--
-- 범위(가상 자료만): 래틀 데모 매장(id·이름·setup_request_id 모두 확인)의 시연용 가상 직원 5명
--   (김하늘·이도윤·박서연·정지우·최유진).
--   - employees.joined_at: 2026-02-02 → 2026-08-01
--   - employee_wage_history.effective_date: 메모 '최초 급여 조건 · 시연용' 1행씩, 2026-02-02 → 2026-08-01
--   QA 관리자 행, 급여 명세(payroll), 일별 근무, 출퇴근, 매출·매입·비용, 근무표는 바꾸지 않는다.
--   금액(기본급·시급·비과세)은 바꾸지 않는다.
-- 남는 것(이 보정으로 풀리지 않음): 진행 중인 달(2026-12-02 조회 기준 12월)은 재직 파트타이머(정지우·최유진)의
--   급여 명세·승인된 일별 근무가 아직 없어 그 달 인건비가 '확인 필요'다. 연도 합계는 한 달이라도 모르면 모르므로
--   '올해' 합계는 이 보정 뒤에도 그달 근무가 정해질 때까지 '확인 필요'일 수 있다(실제 매장과 같은 정상 동작).
--   이 보정으로 풀리는 것은 2026-02~07월의 '확인 필요'다. (11월은 QA 활동으로 급여 명세가 있음, 12-02 조회)
--
-- 입력: owner_email에 래틀 데모 매장 소유자 계정 이메일을 넣는다(비우면 중단). 이 파일에 이메일을 저장·커밋하지 않는다.
-- 안전장치: 아래 중 하나라도 어긋나면 RAISE EXCEPTION으로 전체를 되돌린다.
--   매장 id·이름·setup_request_id·소유자 이메일 일치·삭제 안 됨 / 대상 이름이 정확히 5명·각 1명 / 수습 미적용 / 급여 이력이 사람마다 정확히 1행이고
--   예상 날짜·메모 / 새 입사일 이전 급여 명세·근무 제출·근무 이력·일별 근무·출퇴근(QR·레거시)·
--   출퇴근 반영 기록 없음 / 대상 직원 행 잠금(FOR UPDATE) / 대상이 점장 지정(store_managers)에 쓰이지 않음 /
--   UPDATE 행 수 5·5.
-- 재실행: 이미 보정된 상태(대상 5명 입사일·이력 모두 2026-08-01)면 아무것도 바꾸지 않고 NOTICE만 낸다.
--   보정 전도 후도 아닌 상태면 중단한다(수동 확인 필요).
-- 적용: 작성·검토만 했다. 원격 적용은 사용자 승인 후 Supabase SQL Editor에서 전체 실행.
BEGIN;
DO $fix$
DECLARE
  owner_email text := NULL; -- 래틀 데모 매장 소유자 계정 이메일을 입력하세요.
  sid constant uuid := '7a771e00-1026-4000-8000-000000000001';
  marker constant uuid := '7a771e00-1026-4000-8000-000000000002';
  old_date constant date := '2026-02-02';
  new_date constant date := '2026-08-01';
  history_memo constant text := '최초 급여 조건 · 시연용';
  target_names constant text[] := ARRAY['김하늘','이도윤','박서연','정지우','최유진'];
  target_ids uuid[];
  n integer;
BEGIN
  IF nullif(btrim(owner_email), '') IS NULL THEN
    RAISE EXCEPTION 'owner_email에 래틀 데모 매장 소유자 계정 이메일을 입력하세요.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.stores s JOIN auth.users u ON u.id = s.owner_id
    WHERE s.id = sid AND s.name = '래틀' AND s.setup_request_id = marker AND s.deleted_at IS NULL
      AND lower(u.email) = lower(btrim(owner_email))
  ) THEN
    RAISE EXCEPTION '래틀 데모 매장을 찾지 못했습니다(id·이름·setup_request_id·소유자 불일치 또는 삭제됨). 아무것도 바꾸지 않습니다.';
  END IF;

  -- 검사부터 UPDATE까지 대상 직원 행이 바뀌지 않게 잠근다.
  PERFORM 1 FROM public.employees WHERE store_id = sid AND name = ANY(target_names) ORDER BY id FOR UPDATE;
  SELECT array_agg(id ORDER BY name) INTO target_ids FROM public.employees WHERE store_id = sid AND name = ANY(target_names);
  IF coalesce(array_length(target_ids, 1), 0) <> 5
    OR (SELECT count(DISTINCT name) FROM public.employees WHERE id = ANY(target_ids)) <> 5 THEN
    RAISE EXCEPTION '대상 가상 직원이 정확히 5명(이름별 1명)이 아닙니다.';
  END IF;

  -- 이미 보정됨: 바꾸지 않는다.
  IF (SELECT count(*) FROM public.employees WHERE id = ANY(target_ids) AND joined_at = new_date) = 5
    AND (SELECT count(*) FROM public.employee_wage_history WHERE employee_id = ANY(target_ids)) = 5
    AND (SELECT count(*) FROM public.employee_wage_history
         WHERE employee_id = ANY(target_ids) AND effective_date = new_date AND memo = history_memo) = 5 THEN
    RAISE NOTICE '이미 보정돼 있습니다. 바꾼 것 없음.';
    RETURN;
  END IF;

  -- 보정 전 상태 확인
  IF (SELECT count(*) FROM public.employees WHERE id = ANY(target_ids) AND joined_at = old_date AND NOT coalesce(is_probation, false)) <> 5 THEN
    RAISE EXCEPTION '대상 입사일이 모두 %가 아니거나 수습 적용 중인 직원이 있습니다. 수동 확인이 필요합니다.', old_date;
  END IF;
  IF (SELECT count(*) FROM public.employee_wage_history WHERE employee_id = ANY(target_ids)) <> 5
    OR (SELECT count(DISTINCT employee_id) FROM public.employee_wage_history WHERE employee_id = ANY(target_ids)) <> 5
    OR (SELECT count(*) FROM public.employee_wage_history
        WHERE employee_id = ANY(target_ids) AND store_id = sid AND effective_date = old_date AND memo = history_memo) <> 5 THEN
    RAISE EXCEPTION '급여 이력이 사람마다 최초 1행(%·시연용 메모)이 아닙니다. 이후 급여 변경이 있으면 이 보정을 쓰지 않습니다.', old_date;
  END IF;

  -- 새 입사일 이전 기록이 있으면 입사일을 옮길 수 없다.
  IF EXISTS (SELECT 1 FROM public.payroll WHERE employee_id = ANY(target_ids) AND year_month < to_char(new_date, 'YYYY-MM'))
    OR EXISTS (SELECT 1 FROM public.payroll_work_submissions WHERE employee_id = ANY(target_ids) AND year_month < to_char(new_date, 'YYYY-MM'))
    OR EXISTS (SELECT 1 FROM public.payroll_work_history WHERE employee_id = ANY(target_ids) AND year_month < to_char(new_date, 'YYYY-MM'))
    OR EXISTS (SELECT 1 FROM public.payroll_daily_work WHERE employee_id = ANY(target_ids) AND work_date < new_date)
    OR EXISTS (SELECT 1 FROM public.attendance_punches WHERE employee_id = ANY(target_ids) AND work_date < new_date)
    OR EXISTS (SELECT 1 FROM public.attendance WHERE employee_id = ANY(target_ids) AND "timestamp" < new_date::timestamptz)
    OR EXISTS (SELECT 1 FROM private.attendance_work_sync WHERE employee_id = ANY(target_ids) AND work_date < new_date) THEN
    RAISE EXCEPTION '% 이전 급여 명세·근무 제출·근무 이력·일별 근무·출퇴근 기록이 있습니다. 입사일을 옮기지 않습니다.', new_date;
  END IF;

  -- 직원 행 UPDATE는 점장 지정 해제 트리거를 거친다. 대상이 점장 지정에 쓰이지 않음을 확인한다.
  IF EXISTS (SELECT 1 FROM private.store_managers WHERE employee_id = ANY(target_ids)) THEN
    RAISE EXCEPTION '대상 직원 중 점장으로 지정된 사람이 있습니다. 수동 확인이 필요합니다.';
  END IF;

  UPDATE public.employees SET joined_at = new_date WHERE id = ANY(target_ids) AND joined_at = old_date;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 5 THEN RAISE EXCEPTION '입사일 보정 행 수가 5가 아닙니다(%).', n; END IF;

  UPDATE public.employee_wage_history SET effective_date = new_date
  WHERE employee_id = ANY(target_ids) AND store_id = sid AND effective_date = old_date AND memo = history_memo;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 5 THEN RAISE EXCEPTION '급여 이력 보정 행 수가 5가 아닙니다(%).', n; END IF;

  IF (SELECT count(*) FROM public.current_employee_wages WHERE employee_id = ANY(target_ids) AND effective_date = new_date) <> 5 THEN
    RAISE EXCEPTION '보정 뒤 현재 급여 조건 적용일이 %로 읽히지 않습니다.', new_date;
  END IF;
  RAISE NOTICE '래틀 데모 가상 직원 5명 입사일·최초 급여 이력을 %로 옮겼습니다.', new_date;
END $fix$;
COMMIT;

-- 확인 조회(읽기 전용): 5명 모두 입사일·적용일 2026-08-01, 금액은 그대로여야 한다.
SELECT e.name, e.joined_at, w.effective_date, w.base_salary, w.hourly_wage
FROM public.employees e
LEFT JOIN public.current_employee_wages w ON w.employee_id = e.id
WHERE e.store_id = '7a771e00-1026-4000-8000-000000000001'
ORDER BY e.created_at;
