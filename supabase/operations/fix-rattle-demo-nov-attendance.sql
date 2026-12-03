-- QA-20261202-demo-nov-attendance · 래틀 데모 매장(가상 자료) 11월 QA 테스트로 남은 짝 없는 퇴근 정정 무효
--
-- 목적: 2026-12-01 내 근무 탭 QA(QA-20261201-MYWORK)에서 가상 파트타이머 정지우의 2026-11-21 '퇴근 추가' 정정을
--   승인했는데, 그날 출근 기록이 없어 짝이 맞지 않는다. QR 인건비 반영이 실패(ATTENDANCE_WORK_PAIR_REQUIRED)로 남아
--   get_financial_summaries_v2의 missing_daily(미해결 출퇴근 반영)가 11월 인건비·영업이익을 '확인 필요'로 만든다
--   (화면 계산은 null 규칙대로 맞음). 2026-12-02 읽기 조회 기준 11월을 미확인으로 만드는 조건은 이 1건뿐이다.
-- 정책: AGENTS.md 「DB·서버」 원본 기록은 수정하지 않고 새 행(source='correction')으로 정정한다.
--   앱의 정정 승인(review_attendance_correction)의 '무효(void)' 경로와 같은 행을 만든 뒤,
--   같은 서버 함수(private.refresh_attendance_daily_work)로 그날 인건비 반영을 다시 계산한다.
-- 선행: 20261119130000_attendance_kind_corrections.sql, 20261119131000_attendance_unprocessed_notifications.sql 적용,
--   fix-rattle-demo-joined-at.sql(QA-20261202-demo-joined-at) 적용 완료.
--
-- 범위(가상 자료만): 래틀 데모 매장(id·이름·setup_request_id·소유자 확인)의 가상 직원 정지우, 근무일 2026-11-21.
--   - attendance_punches: 대상 퇴근 정정 1행을 무효로 하는 정정 1행 추가(원본 행은 그대로).
--   - private.attendance_work_sync(2026-11-21): failed → completed(ATTENDANCE_WORK_SOURCE_REMOVED, 반영 근무 없음).
--   - 같은 트리거가 정지우의 출퇴근 앱 안 알림을 다시 평가한다(앱 정정 승인과 같은 동작, 푸시·메일 없음).
--     이 날짜의 '인건비를 확인해주세요' 알림은 해결되고, 다른 미처리 출퇴근이 있으면 그 알림이 생기거나 다시 열릴 수 있다.
--   급여 명세(payroll, 11월 52,000원)·일별 근무·다른 날짜 출퇴근·정정 요청 기록·급여 조건은 바꾸지 않는다.
--   11월 명세는 정산 해제 상태(is_settled=false)여야 한다(가드). 그래서 함수의 정산 해제 UPDATE는 바꾸는 행이 없다.
--   앱의 무효 승인과 달리 정정 요청 행(attendance_correction_requests)은 만들지 않는다. 출처는 무효 행 메모의 실행 ID로 남는다.
-- 남는 것(이 보정으로 풀리지 않음): 진행 중인 달(12월)은 재직 파트타이머(정지우·최유진)의 급여 명세·승인된 일별 근무가
--   아직 없어 그 달 인건비가 '확인 필요'다. 실제 매장과 같은 정상 동작이며 이 파일 범위 밖이다.
--   홈 손익의 '올해'(2026년) 인건비·영업이익 합계는 12월까지 더하므로 이 보정 뒤에도 '확인 필요'로 남는다.
--   이 보정으로 풀리는 것은 11월 월별 인건비·영업이익이다.
--
-- 입력: owner_email에 래틀 데모 매장 소유자 계정 이메일을 넣는다(비우면 중단). 이 파일에 이메일을 저장·커밋하지 않는다.
-- 안전장치: 아래 중 하나라도 어긋나면 RAISE EXCEPTION으로 전체를 되돌린다.
--   매장 id·이름·setup_request_id·소유자 이메일 일치·삭제 안 됨 / 직원 id·이름·매장·파트타이머 일치 /
--   직원 출퇴근 잠금(앱 정정·스캔과 같은 advisory lock) / 대상 행이 정지우·2026-11-21·퇴근·정정·무효 아님·
--   후속 정정 없음·QA-20261201-MYWORK 메모 / 그날 유효한 출퇴근이 대상 1행뿐이고 짝이 없음 /
--   그날 반영 상태가 failed·ATTENDANCE_WORK_PAIR_REQUIRED / 그날 일별 근무 없음 / 대상에 대한 대기 정정 요청 없음 /
--   정지우 11월 명세 정산 확정 아님 /
--   보정 뒤 그날 반영 completed·반영 근무 없음, 대상 알림 미해결 0건, 11월 인건비 미확인 조건 0건
--   (get_financial_summaries_v2의 missing_daily·missing_wages와 같은 조건, 20261127122000 기준).
-- 재실행: 이미 보정된 상태(대상이 이 실행 ID 메모의 무효 정정으로 대체되고 그날 반영 completed)면 NOTICE만 내고 끝낸다.
--   보정 전도 후도 아닌 상태면 중단한다(수동 확인 필요).
-- 적용: 2026-12-02 17:51 KST 사용자 승인으로 원격 적용·재조회 완료(그날 반영 completed, 11월 미확인 조건 0건, 대상 알림 해결,
--   정지우 급여 명세 변동 없음). 다시 실행하면 '이미 보정됨' NOTICE만 낸다.
BEGIN;
DO $fix$
DECLARE
  owner_email text := NULL; -- 래틀 데모 매장 소유자 계정 이메일을 입력하세요.
  sid constant uuid := '7a771e00-1026-4000-8000-000000000001';
  marker constant uuid := '7a771e00-1026-4000-8000-000000000002';
  emp_id constant uuid := 'e06070c8-ccbe-4596-b0c4-e461d7b152c3';
  target_id constant uuid := '5617f4ba-fdf9-45d4-9524-ef6328b61ff7';
  target_day constant date := '2026-11-21';
  run_note constant text := 'QA-20261202-demo-nov-attendance · QA 테스트로 남은 짝 없는 퇴근 정정 무효(가상 자료)';
  owner_uid uuid;
  emp public.employees;
  target public.attendance_punches;
  sync private.attendance_work_sync;
  n integer;
BEGIN
  IF nullif(btrim(owner_email), '') IS NULL THEN
    RAISE EXCEPTION 'owner_email에 래틀 데모 매장 소유자 계정 이메일을 입력하세요.';
  END IF;
  SELECT s.owner_id INTO owner_uid FROM public.stores s JOIN auth.users u ON u.id = s.owner_id
  WHERE s.id = sid AND s.name = '래틀' AND s.setup_request_id = marker AND s.deleted_at IS NULL
    AND lower(u.email) = lower(btrim(owner_email));
  IF owner_uid IS NULL THEN
    RAISE EXCEPTION '래틀 데모 매장을 찾지 못했습니다(id·이름·setup_request_id·소유자 불일치 또는 삭제됨). 아무것도 바꾸지 않습니다.';
  END IF;

  -- 앱 정정 승인과 같은 순서: 직원 KEY SHARE → 직원 출퇴근 advisory lock.
  SELECT * INTO emp FROM public.employees WHERE id = emp_id AND store_id = sid FOR KEY SHARE;
  IF emp.id IS NULL OR emp.name <> '정지우' OR emp.employment_type <> 'part_time' THEN
    RAISE EXCEPTION '대상 가상 직원(정지우·파트타이머)이 아닙니다.';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('attendance_punch:' || emp.id::text, 0));

  SELECT * INTO target FROM public.attendance_punches WHERE id = target_id;
  IF target.id IS NULL OR target.employee_id <> emp.id OR target.store_id <> sid OR target.work_date <> target_day
    OR target.kind <> 'clock_out' OR target.source <> 'correction' OR target.is_void
    OR target.note NOT LIKE '%QA-20261201-MYWORK%' THEN
    RAISE EXCEPTION '대상 퇴근 정정 행이 예상과 다릅니다. 수동 확인이 필요합니다.';
  END IF;
  SELECT * INTO sync FROM private.attendance_work_sync WHERE employee_id = emp.id AND work_date = target_day FOR UPDATE;

  -- 이미 보정됨: 바꾸지 않는다.
  IF EXISTS (SELECT 1 FROM public.attendance_punches c WHERE c.supersedes_id = target.id AND c.is_void AND c.note = run_note)
    AND sync.state = 'completed' AND sync.source_snapshot = '[]'::jsonb THEN
    RAISE NOTICE '이미 보정돼 있습니다. 바꾼 것 없음.';
    RETURN;
  END IF;

  -- 보정 전 상태 확인
  IF EXISTS (SELECT 1 FROM public.attendance_punches c WHERE c.supersedes_id = target.id) THEN
    RAISE EXCEPTION '대상 퇴근 정정에 이미 다른 후속 정정이 있습니다. 수동 확인이 필요합니다.';
  END IF;
  IF (SELECT count(*) FROM public.attendance_effective_punches p WHERE p.employee_id = emp.id AND p.work_date = target_day) <> 1
    OR (public.attendance_shift_partner(target.id)).id IS NOT NULL THEN
    RAISE EXCEPTION '% 유효한 출퇴근이 대상 1행만이 아니거나 짝이 있습니다. 수동 확인이 필요합니다.', target_day;
  END IF;
  IF sync.employee_id IS NULL OR sync.state <> 'failed' OR sync.error_code IS DISTINCT FROM 'ATTENDANCE_WORK_PAIR_REQUIRED' THEN
    RAISE EXCEPTION '% 인건비 반영 상태가 짝 없는 퇴근 실패가 아닙니다. 수동 확인이 필요합니다.', target_day;
  END IF;
  IF EXISTS (SELECT 1 FROM public.payroll_daily_work d WHERE d.employee_id = emp.id AND d.work_date = target_day) THEN
    RAISE EXCEPTION '% 일별 근무 기록이 있습니다. 수동 확인이 필요합니다.', target_day;
  END IF;
  IF EXISTS (SELECT 1 FROM public.attendance_correction_requests r
             WHERE r.employee_id = emp.id AND r.status = 'pending' AND r.target_punch_id = target.id) THEN
    RAISE EXCEPTION '대상 퇴근에 대기 중인 정정 요청이 있습니다. 앱에서 먼저 처리하세요.';
  END IF;
  -- 다시 계산하면 그달 정산 확정이 풀린다. 확정된 명세는 건드리지 않는다.
  IF EXISTS (SELECT 1 FROM public.payroll p WHERE p.employee_id = emp.id AND p.year_month = to_char(target_day, 'YYYY-MM') AND p.is_settled) THEN
    RAISE EXCEPTION '정지우 % 급여 명세가 정산 확정 상태입니다. 수동 확인이 필요합니다.', to_char(target_day, 'YYYY-MM');
  END IF;

  -- 앱 정정 승인의 void 경로와 같은 행: 같은 시각·근무일, 원래 순번 상속, 원본 행은 그대로.
  INSERT INTO public.attendance_punches(store_id, employee_id, kind, punched_at, work_date, source, is_void, supersedes_id, flags, note, created_by, event_order)
  OVERRIDING SYSTEM VALUE VALUES (target.store_id, target.employee_id, target.kind, target.punched_at, target.work_date,
    'correction', true, target.id, '{}', run_note, owner_uid, private.attendance_root_order(target.id));
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN RAISE EXCEPTION '무효 정정 행 추가 수가 1이 아닙니다(%).', n; END IF;

  -- 정정 행 트리거는 바로 반영하지 않는다(앱은 요청 승인 트리거에서 반영). 같은 서버 함수로 그날만 다시 계산한다.
  PERFORM private.refresh_attendance_daily_work(emp.id, ARRAY[target_day]);

  SELECT * INTO sync FROM private.attendance_work_sync WHERE employee_id = emp.id AND work_date = target_day;
  IF sync.state IS DISTINCT FROM 'completed' OR sync.source_snapshot IS DISTINCT FROM '[]'::jsonb OR sync.daily_work_id IS NOT NULL THEN
    RAISE EXCEPTION '보정 뒤 % 인건비 반영 상태가 완료(반영 근무 없음)가 아닙니다.', target_day;
  END IF;
  IF EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.attendance_punch_id = target.id AND nt.resolved_at IS NULL) THEN
    RAISE EXCEPTION '보정 뒤에도 대상 퇴근의 미해결 알림이 남아 있습니다.';
  END IF;
  -- 11월 인건비를 미확인으로 만드는 조건이 남았는지 손익 함수(get_financial_summaries_v2, 20261127122000)와 같은 기준으로 본다.
  -- (함수는 로그인 사용자 권한 검사를 하므로 SQL Editor에서 직접 부르지 않고 조건만 옮겼다.)
  IF EXISTS (SELECT 1 FROM private.attendance_work_sync x WHERE x.store_id = sid
             AND x.work_date >= '2026-11-01' AND x.work_date < '2026-12-01' AND x.state <> 'completed')
    OR EXISTS (
      SELECT 1 FROM public.employees e WHERE e.store_id = sid AND e.employment_type = 'part_time'
        AND coalesce(e.joined_at, '2026-11-01') <= '2026-11-30'
        AND NOT EXISTS (SELECT 1 FROM public.payroll p WHERE p.store_id = sid AND p.employee_id = e.id AND p.year_month = '2026-11')
        AND (e.is_active
          OR EXISTS (SELECT 1 FROM public.payroll_daily_work d WHERE d.employee_id = e.id AND d.work_date >= '2026-11-01' AND d.work_date < '2026-12-01')
          OR EXISTS (SELECT 1 FROM private.attendance_work_sync x WHERE x.employee_id = e.id AND x.work_date >= '2026-11-01' AND x.work_date < '2026-12-01'))
        AND (NOT EXISTS (SELECT 1 FROM public.payroll_daily_work d WHERE d.employee_id = e.id AND d.store_id = sid
               AND d.work_date >= '2026-11-01' AND d.work_date < '2026-12-01' AND d.status = 'approved'
               AND NOT EXISTS (SELECT 1 FROM private.attendance_work_sync x WHERE x.employee_id = d.employee_id AND x.work_date = d.work_date
                 AND x.state = 'completed' AND x.source_snapshot = '[]'::jsonb))
          OR EXISTS (SELECT 1 FROM public.payroll_daily_work d WHERE d.employee_id = e.id
               AND d.work_date >= '2026-11-01' AND d.work_date < '2026-12-01' AND d.status <> 'approved'
               AND NOT EXISTS (SELECT 1 FROM private.attendance_work_sync x WHERE x.employee_id = d.employee_id AND x.work_date = d.work_date
                 AND x.state = 'completed' AND x.source_snapshot = '[]'::jsonb))
          OR EXISTS (SELECT 1 FROM private.attendance_work_sync x WHERE x.employee_id = e.id
               AND x.work_date >= '2026-11-01' AND x.work_date < '2026-12-01' AND x.state = 'failed')))
    OR EXISTS (
      SELECT 1 FROM public.employees e WHERE e.store_id = sid AND e.is_active AND e.employment_type <> 'part_time'
        AND greatest('2026-11-01'::date, coalesce(e.joined_at, '2026-11-01')) <= '2026-11-30'
        AND NOT EXISTS (SELECT 1 FROM public.payroll p WHERE p.store_id = sid AND p.year_month = '2026-11' AND p.employee_id = e.id)
        AND NOT EXISTS (SELECT 1 FROM public.employee_wage_history h WHERE h.store_id = sid AND h.employee_id = e.id
          AND h.effective_date <= greatest('2026-11-01'::date, coalesce(e.joined_at, '2026-11-01')))) THEN
    RAISE EXCEPTION '보정 뒤에도 11월 인건비를 미확인으로 만드는 조건이 남아 있습니다. 수동 확인이 필요합니다.';
  END IF;
  RAISE NOTICE '정지우 %의 짝 없는 퇴근 정정을 무효로 하고 인건비 반영을 완료로 바꿨습니다.', target_day;
END $fix$;
COMMIT;

-- 확인 조회(읽기 전용): 11월 미해결 반영 0건, 그날 반영 completed·[] , 대상은 유효 출퇴근에서 빠져야 한다.
SELECT
  (SELECT count(*) FROM private.attendance_work_sync x WHERE x.store_id = '7a771e00-1026-4000-8000-000000000001'
     AND x.work_date >= '2026-11-01' AND x.work_date < '2026-12-01' AND x.state <> 'completed') AS nov_unresolved,
  (SELECT x.state || '/' || coalesce(x.error_code, '') || '/' || x.source_snapshot::text FROM private.attendance_work_sync x
     WHERE x.employee_id = 'e06070c8-ccbe-4596-b0c4-e461d7b152c3' AND x.work_date = '2026-11-21') AS day_sync,
  (SELECT count(*) FROM public.attendance_effective_punches p
     WHERE p.employee_id = 'e06070c8-ccbe-4596-b0c4-e461d7b152c3' AND p.work_date = '2026-11-21') AS day_effective_punches,
  (SELECT count(*) FROM public.payroll p WHERE p.store_id = '7a771e00-1026-4000-8000-000000000001' AND p.year_month = '2026-11') AS nov_payroll_rows;
