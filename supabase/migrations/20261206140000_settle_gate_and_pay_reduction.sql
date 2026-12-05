-- 목적: (1) 정산 막기 — 퇴근 없는 출근(파트타이머)이나 답 안 한 쉰 날이 남은 달은 정산 완료로 바꾸지 못하게 한다.
--   (2) 마감 뒤 감액 정정 — 한 번이라도 정산한 달의 근무를 관리자가 줄이는 쪽으로 고치면 직원 동의를 받은 뒤에 반영한다.
--   사용자 확정 2026-12-05.
-- 정책 문서: docs/intent/결원-대타-주휴-인건비.md(「쉰 날」「마감 뒤 정정」「권한」「알림」), docs/intent/점장-권한.md.
-- 선행 파일: 20261206130000_rest_days_weekly_rest.sql(rest_day_candidates·open_clock_ins·payroll_settled_once·month_bounds·
--   first_settled_at), 20261206110000_shift_cover.sql(schedule 알림 줄 모양·받는 사람), 20261206100000(kst_today),
--   20261119130000_attendance_kind_corrections.sql(review_attendance_correction 최신 정의),
--   20261117140000_qr_attendance_policy.sql(record_manual_attendance 최신 정의), 20261117170000_manager_rpc_policy.sql
--   (can_manage_employee_attendance·attendance_can_review_employee), 20261205151000_push_tokens.sql(push_tokens·claim_board_push 본보기),
--   20261204233000_resigned_member_access.sql(private.is_current_store_member).
-- 바꾸는 것:
--   1) payroll 정산 막기 트리거 y_payroll_settle_gate: is_settled가 false→true(또는 정산된 채로 넣기)일 때만 본다.
--      PAYROLL_SETTLE_OPEN_PUNCH(그 달 오늘 전 날짜의 퇴근 없는 출근, 파트타이머만), PAYROLL_SETTLE_REST_DAY_PENDING(답 안 한 쉰 날),
--      WEEKLY_REST_CHANGED(정산한 달을 다시 정산할 때 주휴가 least(마지막 정산 때 주휴, 지금 계산)보다 낮음).
--      정산을 푸는 쪽(true→false)과 금액 저장은 영향 없다. 이름은 점장 본인 급여 판정 트리거(a_…) 뒤에 온다.
--   2) pay_reduction_confirmations(서버 전용 표, 클라이언트 권한 없음 — 읽기는 get_pay_reduction_requests).
--   3) review_attendance_correction_v2·record_manual_attendance_v2: 변경을 안쪽 트랜잭션에서 실제로 적용해 보고, 한 번이라도 정산한
--      달의 일별 근무 합계(승인된 줄의 세전)가 줄면 되돌린다. p_send_confirm=false면 confirm_required(전·후만, 아무것도 안 바꿈),
--      true면 확인 요청 줄 + 직원 알림(pay_change_requested). 직원 본인이 낸 정정 승인·줄지 않는 변경·반려는 바로 반영.
--      같은 날짜에 대기 중인 확인 요청이 있으면 앞의 것을 cancelled로 바꾼다.
--   4) respond_pay_reduction(직원 본인): 동의 → 요청한 관리자 이름으로 그때 적용(confirmed), 거절 → 기록 그대로 + 관리자 알림
--      (pay_change_declined). 적용 시점에 대상이 이미 바뀌어 적용할 수 없으면 cancelled.
--      record_pay_reduction_consent(사장 또는 본인이 아닌 점장, 메모 1~1000자): 앱을 안 쓰는 직원의 동의를 적고 적용(admin_recorded).
--   5) 예전 review_attendance_correction·record_manual_attendance는 남기되 v2를 거쳐 돈다. 마감한 달 감액이면
--      PAY_REDUCTION_CONFIRM_REQUIRED(예전 설치본 보호). 그 밖의 결과·반환은 예전과 같다(안쪽 본문은 최신 정의 그대로 복사).
--   6) claim_pay_reduction_push(service_role 전용): 확인 요청·거절 알림 줄을 한 번만 집어 받는 사람 기기 토큰마다 한 줄을 돌려준다.
--   7) 퇴사한 직원의 퇴사한 달 마감: 관리자 출퇴근 기록·정정 승인이 퇴사 처리한 직원(is_active=false)도 받는다. 단 마지막 근무일
--      (resigned_on)이 있고 그 기록의 근무 날짜가 그날 이하일 때만(뒤 날짜는 ATTENDANCE_AFTER_LAST_DAY). resigned_on 없는 비활성
--      직원은 예전처럼 ATTENDANCE_NOT_EMPLOYEE. 정정 요청 반려(급여 변화 없음)는 비활성 직원이라도 관리자가 할 수 있다.
--      사장 또는 본인이 아닌 점장(can_manage_employee_attendance)·같은 매장·사유 필수·잠금 순서는 그대로. 직원 본인 권한은 넓히지 않는다.
-- 바꾸지 않는 것: 출퇴근 쓰기·일별 근무 자동 반영 로직(복사만), 점장 본인 급여 가드, payroll 금액 칸.
-- 오류(고정 코드): PAYROLL_SETTLE_OPEN_PUNCH·PAYROLL_SETTLE_REST_DAY_PENDING(55000), PAY_REDUCTION_CONFIRM_REQUIRED(55000),
--   PAY_REDUCTION_FORBIDDEN·PAY_REDUCTION_PUSH_FORBIDDEN·STORE_ACCESS_DENIED(42501), PAY_REDUCTION_CLOSED(55000),
--   PAY_REDUCTION_NOTE_REQUIRED(22023), ATTENDANCE_AFTER_LAST_DAY(22023) + 출퇴근 함수의 기존 코드.
-- 잠금: 새 표·트리거·함수만. payroll에 트리거 추가(짧은 잠금). 자료 변경 없음. 5초 안에 못 잡으면 멈춘다.
-- 재실행: 표·색인 IF NOT EXISTS, 함수 CREATE OR REPLACE, 트리거 DROP IF EXISTS 뒤 생성.
-- 원격 적용은 별도 승인 필요. 적용 순서: 100000 → 110000 → 120000 → 130000 → 이 파일 → 150000 → Edge Function schedule-push.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. 정산 막기 ───────────────────────────────────────────────────────
-- 퇴근 없는 출근(PAYROLL_SETTLE_OPEN_PUNCH)·답 안 한 쉰 날(PAYROLL_SETTLE_REST_DAY_PENDING)·정산한 달 주휴 하한(WEEKLY_REST_CHANGED).
CREATE OR REPLACE FUNCTION private.payroll_settle_gate_on(p_payroll public.payroll, p_today date) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE b record;
BEGIN
  SELECT * INTO b FROM private.month_bounds(p_payroll.year_month);
  IF b.month_from IS NULL OR p_today IS NULL THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM private.open_clock_ins(NULL, p_payroll.employee_id, b.month_from, b.month_to, p_today)) THEN
    RAISE EXCEPTION 'PAYROLL_SETTLE_OPEN_PUNCH' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM private.rest_day_candidates(p_payroll.store_id, b.month_from, b.month_to, p_today) c
      WHERE c.employee_id = p_payroll.employee_id) THEN
    RAISE EXCEPTION 'PAYROLL_SETTLE_REST_DAY_PENDING' USING ERRCODE = '55000';
  END IF;
  -- 정산한 달을 다시 정산할 때 주휴가 하한(least(마지막 정산 때 주휴, 지금 계산))보다 낮으면 막는다. 다시 넣기로 주휴 확인이
  -- 풀린 채(또는 낮게) 다시 정산해 급여가 줄지 않게. 코드는 앱이 주휴 확인 단계로 보내는 WEEKLY_REST_CHANGED.
  -- settled_weekly_rest_pay는 z_payroll_server_fill이 이 트리거 뒤에 새 값으로 바꾸므로 여기서는 지난 정산 값이다.
  -- 하한은 settled_weekly_rest_pay보다 클 수 없으므로 그 이상이면 계산 없이 통과한다.
  IF coalesce(p_payroll.weekly_rest_pay, 0) < coalesce(p_payroll.settled_weekly_rest_pay, 0)
     AND coalesce(p_payroll.weekly_rest_pay, 0) < private.weekly_rest_floor(p_payroll, p_today) THEN
    RAISE EXCEPTION 'WEEKLY_REST_CHANGED' USING ERRCODE = '55000';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION private.payroll_settle_gate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
BEGIN
  IF NEW.is_settled AND (TG_OP = 'INSERT' OR NOT OLD.is_settled) THEN
    PERFORM private.payroll_settle_gate_on(NEW, private.kst_today(now()));
  END IF;
  RETURN NEW;
END $$;
-- 이름 순서: 점장 본인 급여 판정(a_…)·값 보정(prepare_payroll_work)·명세 검증(validate_*) 뒤, 서버 칸 채우기(z_…) 앞.
DROP TRIGGER IF EXISTS y_payroll_settle_gate ON public.payroll;
CREATE TRIGGER y_payroll_settle_gate BEFORE INSERT OR UPDATE ON public.payroll
  FOR EACH ROW EXECUTE FUNCTION private.payroll_settle_gate();

-- ── 2. 마감 뒤 감액 확인 표 ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.pay_reduction_confirmations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  work_date date NOT NULL,
  year_month text NOT NULL CHECK (year_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  before_minutes integer,
  after_minutes integer,
  before_gross numeric(12,0),
  after_gross numeric(12,0),
  reason text CHECK (reason IS NULL OR length(reason) <= 500),
  change jsonb NOT NULL CHECK (jsonb_typeof(change) = 'object' AND change->>'op' IN ('review_correction', 'manual')),
  correction_request_id uuid REFERENCES public.attendance_correction_requests(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'declined', 'admin_recorded', 'cancelled')),
  requested_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  responded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  responded_at timestamptz,
  consent_note text CHECK (consent_note IS NULL OR length(consent_note) BETWEEN 1 AND 1000),
  applied_punch_id uuid,
  CONSTRAINT pay_reduction_confirmations_answered CHECK ((status = 'pending') = (responded_at IS NULL)),
  CONSTRAINT pay_reduction_confirmations_consent CHECK ((status = 'admin_recorded') = (consent_note IS NOT NULL))
);
-- 한 사람·한 날짜에 대기 중인 확인 요청은 하나(새 요청이 앞의 것을 cancelled로 바꾼다).
CREATE UNIQUE INDEX IF NOT EXISTS pay_reduction_confirmations_one_pending
  ON public.pay_reduction_confirmations (employee_id, work_date) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS pay_reduction_confirmations_store ON public.pay_reduction_confirmations (store_id, requested_at DESC);
CREATE INDEX IF NOT EXISTS pay_reduction_confirmations_correction ON public.pay_reduction_confirmations (correction_request_id) WHERE correction_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS pay_reduction_confirmations_requested_by ON public.pay_reduction_confirmations (requested_by) WHERE requested_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS pay_reduction_confirmations_responded_by ON public.pay_reduction_confirmations (responded_by) WHERE responded_by IS NOT NULL;
ALTER TABLE public.pay_reduction_confirmations ENABLE ROW LEVEL SECURITY;
-- 서버 전용: 정책 없음 + 클라이언트 권한 회수. 읽기는 get_pay_reduction_requests로만.
REVOKE ALL ON public.pay_reduction_confirmations FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.pay_reduction_confirmations IS
  '마감한 달 급여가 줄어드는 출퇴근 정정의 직원 확인. change는 동의 때 다시 적용할 변경(review_correction·manual). 서버 함수만 쓴다';

-- ── 3. 출퇴근 변경 적용(최신 정의 본문을 옮긴 안쪽 함수) ─────────────
-- 관리자가 이 직원의 출퇴근을 기록·정정할 수 있는지(p_change=false는 반려처럼 기록을 바꾸지 않는 처리).
--   근무 중인 직원: 예전 기준 그대로(attendance_can_review_employee — 사장 또는 본인이 아닌 점장).
--   퇴사 처리한 직원: 사장 또는 본인이 아닌 점장이고, 기록을 바꾸는 처리면 resigned_on이 있고 근무 날짜가 그날 이하일 때만.
CREATE OR REPLACE FUNCTION private.assert_can_record_attendance(p_employee_id uuid, p_work_date date, p_change boolean) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE e public.employees;
BEGIN
  SELECT * INTO e FROM public.employees WHERE id = p_employee_id;
  IF e.id IS NULL THEN RAISE EXCEPTION 'ATTENDANCE_NOT_EMPLOYEE'; END IF;
  IF e.is_active THEN
    IF NOT public.attendance_can_review_employee(e.id) THEN RAISE EXCEPTION 'ATTENDANCE_OWNER_REQUIRED'; END IF;
    RETURN;
  END IF;
  IF NOT coalesce(public.can_manage_employee_attendance(e.store_id, e.id), false) THEN RAISE EXCEPTION 'ATTENDANCE_OWNER_REQUIRED'; END IF;
  IF NOT p_change THEN RETURN; END IF;
  IF e.resigned_on IS NULL THEN RAISE EXCEPTION 'ATTENDANCE_NOT_EMPLOYEE'; END IF;
  IF p_work_date IS NULL OR p_work_date > e.resigned_on THEN RAISE EXCEPTION 'ATTENDANCE_AFTER_LAST_DAY' USING ERRCODE = '22023'; END IF;
END $$;

-- 정정 요청이 남길 기록의 근무 날짜(추가: 새 시각 기준, 바꾸기·지우기: 대상 날짜와 새 시각 기준 중 늦은 날).
CREATE OR REPLACE FUNCTION private.correction_work_date(p_req public.attendance_correction_requests) RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT CASE WHEN p_req.action = 'add' THEN public.attendance_work_date(p_req.employee_id, p_req.kind, p_req.requested_time)
    ELSE (SELECT greatest(t.work_date, CASE WHEN p_req.action = 'void' OR p_req.requested_time IS NULL THEN t.work_date
        ELSE public.attendance_work_date(t.employee_id, coalesce(p_req.kind, t.kind), p_req.requested_time, t.id) END)
      FROM public.attendance_punches t WHERE t.id = p_req.target_punch_id) END;
$$;

-- 20261119130000 review_attendance_correction 본문(권한 판단은 auth.uid() 기준 — 동의 때는 요청한 관리자로 적용한다).
-- 바꾼 곳 하나: 직원 확인을 private.assert_can_record_attendance로(퇴사한 직원의 마지막 근무일까지 승인, 반려는 날짜와 무관).
CREATE OR REPLACE FUNCTION private.review_attendance_correction_apply(p_request_id uuid, p_approve boolean, p_note text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = extensions, public, pg_temp AS $$
DECLARE caller uuid := auth.uid(); req public.attendance_correction_requests; emp public.employees;
  target public.attendance_punches; saved public.attendance_punches; partner public.attendance_punches; paired_saved uuid; note text;
BEGIN
  IF caller IS NULL THEN RAISE EXCEPTION 'ATTENDANCE_AUTH_REQUIRED'; END IF;
  -- 직원 DELETE의 cascade보다 요청 행을 먼저 잠그면 employee ↔ request 순환이 된다.
  -- 읽기 조회로 대상을 찾고 직원 KEY SHARE → 요청 FOR UPDATE → 직원 advisory 순서로 잠근다.
  SELECT * INTO req FROM public.attendance_correction_requests WHERE id = p_request_id;
  IF NOT FOUND OR req.status <> 'pending' THEN RAISE EXCEPTION 'ATTENDANCE_CORRECTION_NOT_PENDING'; END IF;
  IF NOT public.is_store_admin(req.store_id) THEN RAISE EXCEPTION 'ATTENDANCE_ADMIN_REQUIRED'; END IF;
  SELECT * INTO emp FROM public.employees WHERE id=req.employee_id AND store_id=req.store_id FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ATTENDANCE_CORRECTION_NOT_PENDING'; END IF;
  SELECT * INTO req FROM public.attendance_correction_requests WHERE id=p_request_id AND employee_id=emp.id FOR UPDATE;
  IF NOT FOUND OR req.status <> 'pending' THEN RAISE EXCEPTION 'ATTENDANCE_CORRECTION_NOT_PENDING'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('attendance_punch:' || emp.id::text, 0));
  IF NOT public.is_store_admin(req.store_id) THEN RAISE EXCEPTION 'ATTENDANCE_ADMIN_REQUIRED'; END IF;
  PERFORM private.assert_can_record_attendance(req.employee_id, CASE WHEN p_approve THEN private.correction_work_date(req) END, p_approve);
  IF NOT p_approve THEN
    UPDATE public.attendance_correction_requests SET status = 'rejected', reviewed_by = caller, reviewed_at = now(),
      review_note = left(nullif(btrim(coalesce(p_note, '')), ''), 500) WHERE id = req.id;
    RETURN NULL;
  END IF;
  note := left('정정 승인: ' || req.reason, 500); -- 요청 원문(최대 500자)은 요청 행에 그대로 보존
  IF req.action = 'add' THEN
    PERFORM public.attendance_validate_correction_order(emp.id,req.action,NULL,req.kind,req.requested_time);
    saved := public.attendance_insert_punch(emp, req.requested_time, 'correction', req.kind, NULL, NULL, NULL, note, caller);
  ELSE
    SELECT * INTO target FROM public.attendance_effective_punches WHERE id = req.target_punch_id;
    IF NOT FOUND THEN
      -- 대상이 이미 다른 정정으로 바뀐 경우: 요청을 자동 반려(대기로 남지 않게)
      UPDATE public.attendance_correction_requests SET status = 'rejected', reviewed_by = caller, reviewed_at = now(),
        review_note = '대상 기록이 이미 변경되어 자동 반려' WHERE id = req.id;
      RETURN NULL;
    END IF;
    partner := public.attendance_validate_correction_order(emp.id,req.action,target.id,req.kind,req.requested_time);
    IF req.action='change' AND req.kind<>target.kind THEN
      UPDATE public.attendance_correction_requests SET original_snapshot=coalesce(original_snapshot,'{}'::jsonb) ||
        jsonb_build_object('kind_changed',true,'paired_before_apply',to_jsonb(public.attendance_shift_partner(target.id)))
        WHERE id=req.id;
    END IF;
    -- Superseded versions share their root ordinal; only one version is effective.
    -- This also keeps existing latest-event queries and home sorting correct at equal times.
    INSERT INTO public.attendance_punches(store_id, employee_id, kind, punched_at, work_date, source, is_void, supersedes_id, flags, note, created_by,event_order)
    OVERRIDING SYSTEM VALUE VALUES (target.store_id, target.employee_id, coalesce(req.kind, target.kind),
      CASE WHEN req.action = 'void' THEN target.punched_at ELSE req.requested_time END,
      CASE WHEN req.action = 'void' THEN target.work_date
           WHEN coalesce(req.kind,target.kind)='clock_out' AND partner.kind='clock_in' THEN partner.work_date
           ELSE public.attendance_work_date(target.employee_id, coalesce(req.kind, target.kind), req.requested_time, target.id) END,
      'correction', req.action = 'void', target.id, '{}', note, caller,private.attendance_root_order(target.id))
    RETURNING * INTO saved;
  END IF;
  -- 출근 날짜가 바뀌면 원래 짝 퇴근의 시각을 보존한 시스템 정정을 원자적으로 추가한다.
  IF req.action='change' AND target.kind='clock_in' AND saved.kind='clock_in'
     AND partner.kind='clock_out' AND partner.work_date IS DISTINCT FROM saved.work_date THEN
    INSERT INTO public.attendance_punches(store_id,employee_id,kind,punched_at,work_date,source,supersedes_id,flags,note,created_by,event_order)
    OVERRIDING SYSTEM VALUE VALUES (partner.store_id,partner.employee_id,partner.kind,partner.punched_at,saved.work_date,'correction',partner.id,'{}',
            '출근 날짜 변경에 따른 퇴근 귀속 정정',caller,private.attendance_root_order(partner.id)) RETURNING id INTO paired_saved;
  END IF;
  UPDATE public.attendance_correction_requests SET status = 'approved', reviewed_by = caller, reviewed_at = now(),
    review_note = left(nullif(btrim(coalesce(p_note, '')), ''), 500), applied_punch_id = saved.id, paired_applied_punch_id=paired_saved,
    original_snapshot=CASE WHEN paired_saved IS NULL THEN original_snapshot ELSE coalesce(original_snapshot,'{}'::jsonb) ||
      jsonb_build_object('paired_before_apply',jsonb_build_object('punch_id',partner.id,'kind',partner.kind,
        'punched_at',partner.punched_at,'work_date',partner.work_date)) END WHERE id = req.id;
  RETURN saved.id;
END $$;

-- 20261117140000 record_manual_attendance 본문. 바꾼 곳: 퇴사 처리한 직원도 찾고(resigned_on 있는 경우),
-- 직원 확인을 private.assert_can_record_attendance로(마지막 근무일 이하 날짜만).
CREATE OR REPLACE FUNCTION private.record_manual_attendance_apply(p_store_id uuid, p_employee_id uuid, p_kind text, p_at timestamptz, p_reason text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = extensions, public, pg_temp AS $$
DECLARE caller uuid := auth.uid(); emp public.employees; saved public.attendance_punches;
BEGIN
  IF caller IS NULL OR NOT public.is_store_admin(p_store_id) THEN RAISE EXCEPTION 'ATTENDANCE_ADMIN_REQUIRED'; END IF;
  IF p_kind NOT IN ('clock_in', 'clock_out') OR p_at IS NULL OR p_at > now() + interval '5 minutes' THEN RAISE EXCEPTION 'ATTENDANCE_INPUT_INVALID'; END IF;
  IF length(btrim(coalesce(p_reason, ''))) = 0 THEN RAISE EXCEPTION 'ATTENDANCE_REASON_REQUIRED'; END IF;
  SELECT * INTO emp FROM public.employees WHERE id = p_employee_id AND store_id = p_store_id
    AND (is_active OR resigned_on IS NOT NULL) FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ATTENDANCE_NOT_EMPLOYEE'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('attendance_punch:' || emp.id::text, 0));
  PERFORM private.assert_can_record_attendance(emp.id, public.attendance_work_date(emp.id, p_kind, p_at), true);
  saved := public.attendance_insert_punch(emp, p_at, 'manual', p_kind, NULL, NULL, NULL, p_reason, caller);
  RETURN saved.id;
END $$;

-- 확인 요청 줄에 남긴 변경을 적용한다(승인만 — 반려는 확인 대상이 아니다).
CREATE OR REPLACE FUNCTION private.apply_attendance_change(p_change jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
BEGIN
  IF p_change->>'op' = 'review_correction' THEN
    RETURN private.review_attendance_correction_apply((p_change->>'request_id')::uuid, true, p_change->>'note');
  ELSIF p_change->>'op' = 'manual' THEN
    RETURN private.record_manual_attendance_apply((p_change->>'store_id')::uuid, (p_change->>'employee_id')::uuid,
      p_change->>'kind', (p_change->>'at')::timestamptz, p_change->>'reason');
  END IF;
  RAISE EXCEPTION 'ATTENDANCE_INPUT_INVALID';
END $$;

-- 그 직원의 승인된 일별 근무(날짜 → 분·세전). 변경 전후를 비교하는 데 쓴다.
CREATE OR REPLACE FUNCTION private.approved_daily_map(p_employee_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_object_agg(w.work_date::text, jsonb_build_object('m', w.worked_minutes, 'g', w.gross)), '{}'::jsonb)
  FROM public.payroll_daily_work w WHERE w.employee_id = p_employee_id AND w.status = 'approved';
$$;

-- 변경 전후 비교: 바뀐 날짜 중 '한 번이라도 정산한 달'의 승인 세전 합계가 준 달이 있으면 reduced(달 단위).
-- 주휴가 정산된 명세에 걸린 주(weekly_rest_month_locked, 그 주 일요일이 든 달)에서 근무 분이 줄었거나 근무가 있던 날이 0이 되면
-- 그것도 reduced(주 단위, 한 번만 계산). 근무 날짜가 주 경계를 넘어 옮겨 가는 정정(같은 달 안)도 잡는다.
-- 전·후 값은 세전이 준 정산된 달들(없으면 바뀐 날짜 전체)의 바뀐 날짜 합계, work_date는 그중 가장 이른 날짜.
CREATE OR REPLACE FUNCTION private.pay_reduction_diff(p_employee_id uuid, p_before jsonb, p_after jsonb)
RETURNS TABLE(reduced boolean, work_date date, before_minutes integer, after_minutes integer, before_gross numeric, after_gross numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  WITH changed AS (
    SELECT k::date AS d, to_char(k::date, 'YYYY-MM') AS ym,
      coalesce((p_before->k->>'m')::integer, 0) AS bm, coalesce((p_after->k->>'m')::integer, 0) AS am,
      coalesce((p_before->k->>'g')::numeric, 0) AS bg, coalesce((p_after->k->>'g')::numeric, 0) AS ag
    FROM (SELECT jsonb_object_keys(p_before) AS k UNION SELECT jsonb_object_keys(p_after)) keys
    WHERE p_before->k IS DISTINCT FROM p_after->k),
  months AS (
    SELECT c.ym, sum(c.ag) < sum(c.bg) AND private.payroll_settled_once(p_employee_id, c.ym) AS cut FROM changed c GROUP BY c.ym),
  week_cut AS (
    SELECT EXISTS (SELECT 1 FROM changed c2 GROUP BY private.week_monday(c2.d)
      HAVING bool_or(private.weekly_rest_month_locked(p_employee_id, c2.d))
         AND (sum(c2.am) < sum(c2.bm) OR bool_or(c2.bm > 0 AND c2.am = 0))) AS cut),
  picked AS (
    SELECT c.* FROM changed c JOIN months m ON m.ym = c.ym
    WHERE m.cut OR NOT EXISTS (SELECT 1 FROM months x WHERE x.cut))
  SELECT coalesce((SELECT bool_or(m.cut) FROM months m), false) OR (SELECT w.cut FROM week_cut w),
    min(p.d), sum(p.bm)::integer, sum(p.am)::integer, sum(p.bg), sum(p.ag)
  FROM picked p;
$$;

-- 변경을 적용한다. p_check면 안쪽 트랜잭션에서 적용해 보고, 마감한 달 급여가 줄면 되돌린다(confirm_required).
-- 되돌리기는 이 함수만 쓰는 SQLSTATE(RTPRB)로 하고, 다른 오류는 그대로 위로 올린다.
CREATE OR REPLACE FUNCTION private.run_attendance_change(p_employee_id uuid, p_change jsonb, p_check boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE before_map jsonb; after_map jsonb; applied uuid; d record; rolled boolean := false;
BEGIN
  before_map := private.approved_daily_map(p_employee_id);
  BEGIN
    applied := private.apply_attendance_change(p_change);
    after_map := private.approved_daily_map(p_employee_id);
    SELECT * INTO d FROM private.pay_reduction_diff(p_employee_id, before_map, after_map);
    IF p_check AND d.reduced THEN RAISE EXCEPTION 'PAY_REDUCTION_ROLLBACK' USING ERRCODE = 'RTPRB'; END IF;
  EXCEPTION WHEN SQLSTATE 'RTPRB' THEN
    rolled := true;
  END;
  RETURN jsonb_build_object('status', CASE WHEN rolled THEN 'confirm_required' ELSE 'applied' END,
    'applied_punch_id', CASE WHEN rolled THEN NULL ELSE applied END, 'confirmation_id', NULL,
    'work_date', d.work_date, 'before_minutes', d.before_minutes, 'after_minutes', d.after_minutes,
    'before_gross', d.before_gross, 'after_gross', d.after_gross);
END $$;

-- 확인 요청 줄을 만들고(같은 날짜 대기 줄은 cancelled), 직원 계정이 있으면 그 사람에게 알린다. 문구에 금액은 넣지 않는다.
CREATE OR REPLACE FUNCTION private.create_pay_reduction(p_emp public.employees, p_change jsonb, p_result jsonb, p_reason text,
  p_correction_request_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE uid uuid := auth.uid(); v_date date := (p_result->>'work_date')::date; v_id uuid;
BEGIN
  UPDATE public.pay_reduction_confirmations SET status = 'cancelled', responded_by = uid, responded_at = now()
    WHERE employee_id = p_emp.id AND work_date = v_date AND status = 'pending';
  INSERT INTO public.pay_reduction_confirmations(store_id, employee_id, work_date, year_month, before_minutes, after_minutes,
    before_gross, after_gross, reason, change, correction_request_id, requested_by)
  VALUES (p_emp.store_id, p_emp.id, v_date, to_char(v_date, 'YYYY-MM'), (p_result->>'before_minutes')::integer,
    (p_result->>'after_minutes')::integer, (p_result->>'before_gross')::numeric, (p_result->>'after_gross')::numeric,
    left(nullif(btrim(coalesce(p_reason, '')), ''), 500), p_change, p_correction_request_id, uid)
  RETURNING id INTO v_id;
  IF p_emp.user_id IS NOT NULL THEN
    INSERT INTO public.notifications (store_id, category, type, title, message, dedupe_key, recipient_user_id)
    VALUES (p_emp.store_id, 'schedule', 'pay_change_requested', '근무 기록 정정을 확인해 주세요',
      to_char(v_date, 'FMMM') || '월 ' || to_char(v_date, 'FMDD') || '일 근무가 줄어드는 정정이에요. 확인해야 반영돼요',
      'pay_reduction:' || v_id::text || ':requested', p_emp.user_id)
    ON CONFLICT (store_id, dedupe_key) DO NOTHING;
  END IF;
  RETURN v_id;
END $$;

-- ── 4. 공개 함수(v2) ────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.review_attendance_correction_v2(p_request_id uuid, p_approve boolean, p_note text DEFAULT NULL,
  p_send_confirm boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE caller uuid := auth.uid(); req public.attendance_correction_requests; emp public.employees; change jsonb; r jsonb;
BEGIN
  IF caller IS NULL THEN RAISE EXCEPTION 'ATTENDANCE_AUTH_REQUIRED'; END IF;
  SELECT * INTO req FROM public.attendance_correction_requests WHERE id = p_request_id;
  IF NOT FOUND OR req.status <> 'pending' THEN RAISE EXCEPTION 'ATTENDANCE_CORRECTION_NOT_PENDING'; END IF;
  IF NOT public.is_store_admin(req.store_id) THEN RAISE EXCEPTION 'ATTENDANCE_ADMIN_REQUIRED'; END IF;
  IF p_approve IS FALSE THEN
    PERFORM private.review_attendance_correction_apply(p_request_id, false, p_note);
    RETURN jsonb_build_object('status', 'applied', 'applied_punch_id', NULL, 'confirmation_id', NULL, 'work_date', NULL,
      'before_minutes', NULL, 'after_minutes', NULL, 'before_gross', NULL, 'after_gross', NULL);
  END IF;
  -- 적용 함수와 같은 순서로 잠근다: 직원 KEY SHARE → 요청 FOR UPDATE → 직원 advisory.
  SELECT * INTO emp FROM public.employees WHERE id = req.employee_id AND store_id = req.store_id FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ATTENDANCE_CORRECTION_NOT_PENDING'; END IF;
  SELECT * INTO req FROM public.attendance_correction_requests WHERE id = p_request_id AND employee_id = emp.id FOR UPDATE;
  IF NOT FOUND OR req.status <> 'pending' THEN RAISE EXCEPTION 'ATTENDANCE_CORRECTION_NOT_PENDING'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('attendance_punch:' || emp.id::text, 0));
  PERFORM private.assert_can_record_attendance(emp.id, private.correction_work_date(req), true);
  change := jsonb_build_object('op', 'review_correction', 'request_id', req.id, 'note', p_note);
  -- 직원 본인이 낸 정정 요청을 승인하는 것은 확인 없이 바로 반영한다.
  r := private.run_attendance_change(emp.id, change, NOT (emp.user_id IS NOT NULL AND req.requested_by = emp.user_id));
  IF r->>'status' = 'confirm_required' AND coalesce(p_send_confirm, false) THEN
    r := r || jsonb_build_object('status', 'confirm_sent',
      'confirmation_id', private.create_pay_reduction(emp, change, r, req.reason, req.id));
  END IF;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.record_manual_attendance_v2(p_store_id uuid, p_employee_id uuid, p_kind text, p_at timestamptz,
  p_reason text, p_send_confirm boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE caller uuid := auth.uid(); emp public.employees; change jsonb; r jsonb;
BEGIN
  -- 확인 순서와 오류는 예전 함수와 같다(적용 함수가 같은 확인을 다시 한다).
  IF caller IS NULL OR NOT public.is_store_admin(p_store_id) THEN RAISE EXCEPTION 'ATTENDANCE_ADMIN_REQUIRED'; END IF;
  IF p_kind NOT IN ('clock_in', 'clock_out') OR p_at IS NULL OR p_at > now() + interval '5 minutes' THEN RAISE EXCEPTION 'ATTENDANCE_INPUT_INVALID'; END IF;
  IF length(btrim(coalesce(p_reason, ''))) = 0 THEN RAISE EXCEPTION 'ATTENDANCE_REASON_REQUIRED'; END IF;
  SELECT * INTO emp FROM public.employees WHERE id = p_employee_id AND store_id = p_store_id
    AND (is_active OR resigned_on IS NOT NULL) FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ATTENDANCE_NOT_EMPLOYEE'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('attendance_punch:' || emp.id::text, 0));
  PERFORM private.assert_can_record_attendance(emp.id, public.attendance_work_date(emp.id, p_kind, p_at), true);
  change := jsonb_build_object('op', 'manual', 'store_id', p_store_id, 'employee_id', emp.id, 'kind', p_kind, 'at', p_at, 'reason', p_reason);
  r := private.run_attendance_change(emp.id, change, true);
  IF r->>'status' = 'confirm_required' AND coalesce(p_send_confirm, false) THEN
    r := r || jsonb_build_object('status', 'confirm_sent', 'confirmation_id', private.create_pay_reduction(emp, change, r, p_reason, NULL));
  END IF;
  RETURN r;
END $$;

-- 예전 함수: 결과·반환은 예전과 같고, 마감한 달 감액이면 직원 확인이 필요하다고 거절한다(예전 설치본 보호).
CREATE OR REPLACE FUNCTION public.review_attendance_correction(p_request_id uuid, p_approve boolean, p_note text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  r := public.review_attendance_correction_v2(p_request_id, p_approve, p_note, false);
  IF r->>'status' = 'confirm_required' THEN RAISE EXCEPTION 'PAY_REDUCTION_CONFIRM_REQUIRED' USING ERRCODE = '55000'; END IF;
  RETURN (r->>'applied_punch_id')::uuid;
END $$;

CREATE OR REPLACE FUNCTION public.record_manual_attendance(p_store_id uuid, p_employee_id uuid, p_kind text, p_at timestamptz, p_reason text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  r := public.record_manual_attendance_v2(p_store_id, p_employee_id, p_kind, p_at, p_reason, false);
  IF r->>'status' = 'confirm_required' THEN RAISE EXCEPTION 'PAY_REDUCTION_CONFIRM_REQUIRED' USING ERRCODE = '55000'; END IF;
  RETURN (r->>'applied_punch_id')::uuid;
END $$;

-- ── 5. 확인 요청 조회·응답 ────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.get_pay_reduction_requests(p_store_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE uid uuid := auth.uid(); admin boolean;
BEGIN
  IF uid IS NULL OR p_store_id IS NULL THEN RAISE EXCEPTION 'STORE_ACCESS_DENIED' USING ERRCODE = '42501'; END IF;
  admin := coalesce(public.is_store_admin(p_store_id), false);
  IF NOT admin AND NOT (coalesce(public.is_store_member(p_store_id), false)
      AND EXISTS (SELECT 1 FROM public.employees e WHERE e.store_id = p_store_id AND e.user_id = uid)) THEN
    RAISE EXCEPTION 'STORE_ACCESS_DENIED' USING ERRCODE = '42501';
  END IF;
  -- 관리자는 매장 것, 직원은 본인 것. 최근 200줄.
  RETURN (SELECT coalesce(jsonb_agg(x.j ORDER BY x.requested_at DESC, x.id), '[]'::jsonb) FROM (
    SELECT c.id, c.requested_at, jsonb_build_object('id', c.id, 'employee_id', c.employee_id, 'employee_name', e.name,
      'work_date', c.work_date, 'before_minutes', c.before_minutes, 'after_minutes', c.after_minutes,
      'before_gross', c.before_gross, 'after_gross', c.after_gross, 'reason', c.reason, 'status', c.status,
      'requested_at', c.requested_at, 'is_mine', e.user_id IS NOT DISTINCT FROM uid) j
    FROM public.pay_reduction_confirmations c JOIN public.employees e ON e.id = c.employee_id
    WHERE c.store_id = p_store_id AND (admin OR e.user_id = uid)
    ORDER BY c.requested_at DESC, c.id LIMIT 200) x);
END $$;

-- 확인 요청을 잠근다: 출퇴근 적용과 같은 순서(직원 KEY SHARE → 정정 요청 FOR UPDATE → 직원 advisory) 뒤 확인 줄 FOR UPDATE.
CREATE OR REPLACE FUNCTION private.lock_pay_reduction(p_id uuid) RETURNS public.pay_reduction_confirmations
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE c public.pay_reduction_confirmations;
BEGIN
  SELECT * INTO c FROM public.pay_reduction_confirmations WHERE id = p_id;
  IF c.id IS NULL THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.employees WHERE id = c.employee_id FOR KEY SHARE;
  IF c.correction_request_id IS NOT NULL THEN
    PERFORM 1 FROM public.attendance_correction_requests WHERE id = c.correction_request_id FOR UPDATE;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('attendance_punch:' || c.employee_id::text, 0));
  SELECT * INTO c FROM public.pay_reduction_confirmations WHERE id = p_id FOR UPDATE;
  RETURN c;
END $$;

-- 동의·관리자 기록 때 실제 적용. p_as_user로 적용한다(직원 동의 = 요청한 관리자, 관리자 기록 = 그 관리자).
-- 앱 오류(대상 기록이 이미 바뀜·권한이 없어짐 등 RAISE EXCEPTION, 또는 퇴사 처리로 ATTENDANCE_AFTER_LAST_DAY)면 적용하지 않고
-- false(요청은 cancelled로 닫힌다). 그 밖의 22023·잠금 시간 초과 같은 오류는 위로 올린다.
CREATE OR REPLACE FUNCTION private.apply_pay_reduction(p_c public.pay_reduction_confirmations, p_as_user uuid, OUT ok boolean, OUT applied uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE prior text := current_setting('request.jwt.claim.sub', true);
BEGIN
  ok := false;
  IF p_as_user IS NULL THEN RETURN; END IF;
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', p_as_user::text, true);
    applied := private.apply_attendance_change(p_c.change);
    PERFORM set_config('request.jwt.claim.sub', coalesce(prior, ''), true);
    -- 정정 요청이 자동 반려된 경우(대상이 이미 바뀜)는 적용되지 않은 것이다.
    ok := NOT (p_c.change->>'op' = 'review_correction' AND applied IS NULL);
  EXCEPTION
    WHEN raise_exception THEN
      ok := false; applied := NULL; -- 안쪽 트랜잭션이 되돌려져 JWT 흉내도 원래 값으로 돌아간다
    WHEN invalid_parameter_value THEN
      -- 22023 중 퇴사 처리로 날짜가 마지막 근무일 뒤가 된 경우만 취소로 닫는다. 내장 함수 등 다른 22023은 다시 올린다.
      IF SQLERRM IS DISTINCT FROM 'ATTENDANCE_AFTER_LAST_DAY' THEN RAISE; END IF;
      ok := false; applied := NULL;
  END;
END $$;

CREATE OR REPLACE FUNCTION public.respond_pay_reduction(p_id uuid, p_agree boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE uid uuid := auth.uid(); c public.pay_reduction_confirmations; res record; v_status text;
BEGIN
  IF uid IS NULL OR p_id IS NULL OR p_agree IS NULL THEN RAISE EXCEPTION 'PAY_REDUCTION_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  SELECT * INTO c FROM public.pay_reduction_confirmations WHERE id = p_id;
  -- 직원 본인만(없는 줄도 같은 오류 — 있는지 알려 주지 않는다).
  IF c.id IS NULL OR NOT EXISTS (SELECT 1 FROM public.employees e WHERE e.id = c.employee_id AND e.user_id = uid) THEN
    RAISE EXCEPTION 'PAY_REDUCTION_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  c := private.lock_pay_reduction(p_id);
  IF c.status <> 'pending' THEN RAISE EXCEPTION 'PAY_REDUCTION_CLOSED' USING ERRCODE = '55000'; END IF;
  IF NOT p_agree THEN
    UPDATE public.pay_reduction_confirmations SET status = 'declined', responded_by = uid, responded_at = now() WHERE id = c.id;
    -- 요청한 관리자에게(계정이 지워졌으면 매장 줄 → 사장·점장).
    INSERT INTO public.notifications (store_id, category, type, title, message, dedupe_key, recipient_user_id)
    SELECT c.store_id, 'schedule', 'pay_change_declined', coalesce(e.name, '직원') || ' 님이 근무 기록 정정에 동의하지 않았어요',
      to_char(c.work_date, 'FMMM') || '월 ' || to_char(c.work_date, 'FMDD') || '일 기록은 그대로예요',
      'pay_reduction:' || c.id::text || ':declined', c.requested_by
    FROM public.employees e WHERE e.id = c.employee_id
    ON CONFLICT (store_id, dedupe_key) DO NOTHING;
    RETURN jsonb_build_object('status', 'declined');
  END IF;
  SELECT * INTO res FROM private.apply_pay_reduction(c, c.requested_by);
  v_status := CASE WHEN res.ok THEN 'confirmed' ELSE 'cancelled' END;
  UPDATE public.pay_reduction_confirmations SET status = v_status, responded_by = uid, responded_at = now(), applied_punch_id = res.applied
    WHERE id = c.id;
  RETURN jsonb_build_object('status', v_status);
END $$;

CREATE OR REPLACE FUNCTION public.record_pay_reduction_consent(p_id uuid, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE uid uuid := auth.uid(); c public.pay_reduction_confirmations; res record; v_note text := btrim(coalesce(p_note, ''));
BEGIN
  IF uid IS NULL OR p_id IS NULL THEN RAISE EXCEPTION 'PAY_REDUCTION_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  SELECT * INTO c FROM public.pay_reduction_confirmations WHERE id = p_id;
  -- 사장, 또는 본인이 아닌 점장(점장 본인 것은 사장만).
  IF c.id IS NULL OR NOT coalesce(public.can_manage_employee_attendance(c.store_id, c.employee_id), false) THEN
    RAISE EXCEPTION 'PAY_REDUCTION_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF length(v_note) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'PAY_REDUCTION_NOTE_REQUIRED' USING ERRCODE = '22023'; END IF;
  c := private.lock_pay_reduction(p_id);
  IF c.status <> 'pending' THEN RAISE EXCEPTION 'PAY_REDUCTION_CLOSED' USING ERRCODE = '55000'; END IF;
  SELECT * INTO res FROM private.apply_pay_reduction(c, uid);
  IF NOT res.ok THEN
    UPDATE public.pay_reduction_confirmations SET status = 'cancelled', responded_by = uid, responded_at = now() WHERE id = c.id;
    RETURN jsonb_build_object('status', 'cancelled');
  END IF;
  UPDATE public.pay_reduction_confirmations SET status = 'admin_recorded', responded_by = uid, responded_at = now(),
    consent_note = v_note, applied_punch_id = res.applied WHERE id = c.id;
  RETURN jsonb_build_object('status', 'admin_recorded');
END $$;

-- ── 6. 휴대폰 알림 집기(service_role 전용, claim_schedule_push와 같은 모양) ─────────────
-- 요청한 관리자(p_actor = requested_by)는 그 확인 요청의 pay_change_requested 줄만(대기 중일 때),
-- 응답한 직원(p_actor = 그 직원 계정)은 pay_change_declined 줄만(거절됐을 때) 가져간다. 둘 다 아니면 PAY_REDUCTION_PUSH_FORBIDDEN.
-- 받는 사람: 줄의 recipient_user_id, 매장 줄은 사장과 유효한 점장. 행동한 본인·지금 그 매장 사람이 아닌 사람은 뺀다.
-- 알림 끄기(shift_cover)와 상관없이 보낸다(급여가 바뀌는 확인이라 꼭 봐야 한다). 만든 지 15분 안의 줄만.
CREATE OR REPLACE FUNCTION public.claim_pay_reduction_push(p_actor uuid, p_pay_reduction_id uuid)
RETURNS TABLE(notification_id uuid, token text, title text, body text, store_id uuid, store_name text, kind text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
#variable_conflict use_column
DECLARE c public.pay_reduction_confirmations; v_role text; v_key text;
BEGIN
  IF p_actor IS NULL OR p_pay_reduction_id IS NULL THEN RAISE EXCEPTION 'PAY_REDUCTION_PUSH_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  SELECT * INTO c FROM public.pay_reduction_confirmations r WHERE r.id = p_pay_reduction_id;
  IF c.id IS NULL THEN RAISE EXCEPTION 'PAY_REDUCTION_PUSH_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  v_role := CASE
    WHEN c.requested_by = p_actor THEN 'requester'
    WHEN EXISTS (SELECT 1 FROM public.employees e WHERE e.id = c.employee_id AND e.user_id = p_actor) THEN 'responder'
  END;
  IF v_role IS NULL THEN RAISE EXCEPTION 'PAY_REDUCTION_PUSH_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  v_key := 'pay_reduction:' || c.id::text || ':';

  RETURN QUERY
  WITH claimed AS (
    UPDATE public.notifications n SET push_claimed_at = now()
    WHERE n.category = 'schedule' AND n.store_id = c.store_id AND n.push_claimed_at IS NULL
      AND n.created_at > now() - interval '15 minutes'
      AND ((v_role = 'requester' AND c.status = 'pending' AND n.type = 'pay_change_requested' AND n.dedupe_key = v_key || 'requested')
        OR (v_role = 'responder' AND c.status = 'declined' AND n.type = 'pay_change_declined' AND n.dedupe_key = v_key || 'declined'))
    RETURNING n.id, n.store_id, n.recipient_user_id, n.title, n.message, n.type),
  recipients AS (
    SELECT cl.id AS nid, cl.recipient_user_id AS uid FROM claimed cl WHERE cl.recipient_user_id IS NOT NULL
    UNION
    SELECT cl.id, s.owner_id FROM claimed cl JOIN public.stores s ON s.id = cl.store_id
    WHERE cl.recipient_user_id IS NULL AND s.owner_id IS NOT NULL
    UNION
    SELECT cl.id, sm.user_id FROM claimed cl
    JOIN private.store_managers sm ON sm.store_id = cl.store_id
    JOIN public.stores s ON s.id = sm.store_id
    JOIN public.store_members m ON m.id = sm.member_id AND m.store_id = sm.store_id AND m.user_id = sm.user_id AND m.status = 'approved'
    JOIN public.employees e ON e.id = sm.employee_id AND e.store_id = sm.store_id AND e.user_id = sm.user_id AND e.is_active
    WHERE cl.recipient_user_id IS NULL AND s.owner_id <> sm.user_id)
  SELECT cl.id, t.token, cl.title, cl.message, cl.store_id, s.name::text, cl.type
  FROM recipients r
  JOIN claimed cl ON cl.id = r.nid
  JOIN public.stores s ON s.id = cl.store_id AND s.deleted_at IS NULL
  JOIN public.push_tokens t ON t.user_id = r.uid
  WHERE r.uid <> p_actor
    AND (s.owner_id = r.uid OR private.is_current_store_member(cl.store_id, r.uid))
  ORDER BY cl.id, t.token;
END $$;

-- ── 7. 권한 ─────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION private.payroll_settle_gate_on(public.payroll, date), private.payroll_settle_gate(),
  private.review_attendance_correction_apply(uuid, boolean, text), private.record_manual_attendance_apply(uuid, uuid, text, timestamptz, text),
  private.apply_attendance_change(jsonb), private.approved_daily_map(uuid), private.pay_reduction_diff(uuid, jsonb, jsonb),
  private.run_attendance_change(uuid, jsonb, boolean), private.create_pay_reduction(public.employees, jsonb, jsonb, text, uuid),
  private.lock_pay_reduction(uuid), private.apply_pay_reduction(public.pay_reduction_confirmations, uuid),
  private.assert_can_record_attendance(uuid, date, boolean), private.correction_work_date(public.attendance_correction_requests)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.review_attendance_correction_v2(uuid, boolean, text, boolean),
  public.record_manual_attendance_v2(uuid, uuid, text, timestamptz, text, boolean),
  public.get_pay_reduction_requests(uuid), public.respond_pay_reduction(uuid, boolean), public.record_pay_reduction_consent(uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
-- 예전 두 함수는 예전 권한 그대로(20261116120000: PUBLIC·anon 회수, authenticated 허용).
REVOKE ALL ON FUNCTION public.review_attendance_correction(uuid, boolean, text), public.record_manual_attendance(uuid, uuid, text, timestamptz, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_attendance_correction_v2(uuid, boolean, text, boolean),
  public.record_manual_attendance_v2(uuid, uuid, text, timestamptz, text, boolean),
  public.review_attendance_correction(uuid, boolean, text), public.record_manual_attendance(uuid, uuid, text, timestamptz, text),
  public.get_pay_reduction_requests(uuid), public.respond_pay_reduction(uuid, boolean), public.record_pay_reduction_consent(uuid, text)
  TO authenticated;
REVOKE ALL ON FUNCTION public.claim_pay_reduction_push(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_pay_reduction_push(uuid, uuid) TO service_role;
COMMENT ON FUNCTION public.review_attendance_correction_v2(uuid, boolean, text, boolean) IS
  '정정 승인·반려. 마감한 달 급여가 줄면 confirm_required(아무것도 안 바꿈) 또는 confirm_sent(직원 확인 요청). 직원 본인 요청 승인은 바로 반영';
COMMENT ON FUNCTION public.record_manual_attendance_v2(uuid, uuid, text, timestamptz, text, boolean) IS
  '관리자 출퇴근 기록. 마감한 달 급여가 줄면 confirm_required 또는 confirm_sent';
COMMENT ON FUNCTION public.get_pay_reduction_requests(uuid) IS '마감 뒤 감액 정정 확인 요청. 관리자는 매장 것, 직원은 본인 것(최근 200줄)';
COMMENT ON FUNCTION public.respond_pay_reduction(uuid, boolean) IS '직원 본인 동의(그때 반영)·거절(그대로, 관리자에게 알림)';
COMMENT ON FUNCTION public.record_pay_reduction_consent(uuid, text) IS '앱을 안 쓰는 직원의 동의를 관리자가 적고 반영(메모 필수). 사장 또는 본인이 아닌 점장';
COMMENT ON FUNCTION public.claim_pay_reduction_push(uuid, uuid) IS
  '마감 뒤 감액 정정 알림(요청·거절) 중 아직 휴대폰으로 보내지 않은 줄을 한 번만 가져간다. 받는 사람 토큰마다 한 줄. service_role 전용';

NOTIFY pgrst, 'reload schema';
COMMIT;
