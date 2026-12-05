-- 목적: 매장 휴게 기준(시급제·월급제)을 사장이 한 번 정하면, 파트타이머 QR 일별 근무에서 휴게 시간을 빼고 계산한다.
--   그날 찍힌 분(raw) 합계가 8시간 이상이면 min8, 4시간 이상이면 min4를 빼되, 출퇴근 쌍 사이 빈 시간(gap)은 이미 쉰 것으로 보고
--   greatest(0, 규칙 − gap)만 뺀다(결과는 raw를 넘지 않는다). '휴게 못 줬어요'를 누른 날은 빼지 않는다.
-- 정책 문서: docs/intent/결원-대타-주휴-인건비.md(사용자 확정 2026-12-05, 「휴게」「적용 시작」「권한」), docs/intent/점장-권한.md.
-- 바꾸는 것:
--   1) 새 표 public.store_break_rules: 줄을 쌓기만 한다. 같은 날 다시 저장하면 그날 줄만 바꾼다(UNIQUE store·형태·적용일).
--      RLS를 켜고 클라이언트 역할 권한을 주지 않는다. 읽기·쓰기는 아래 RPC로만 한다.
--   2) 새 표 private.attendance_break_waivers: '휴게 못 줬어요' 표시. 일별 근무를 다시 계산해도 유지된다.
--   3) payroll_daily_work 칸 raw_minutes(찍힌 분, NULL=예전 줄)·break_minutes(뺀 분)·break_waived(못 준 날)를 더한다.
--      worked_minutes = raw − break 이라서 기존 금액 제약 gross = round(worked_minutes × applied_hourly_wage / 60)은 그대로다.
--      기존 줄은 그대로 둔다(raw NULL, 0, false). 칸 모양 검사는 이 관계를 확인한다.
--   4) private.break_minutes(raw, gap, min4, min8): 계산 규칙 하나(순수 함수). 앱 lib/payroll/breakRule.ts와
--      scripts/fixtures/break-rule-cases.json 사례 표를 같이 쓴다.
--   5) private.refresh_attendance_daily_work를 가장 뒤 정의(20261119130000_attendance_kind_corrections.sql)를 바탕으로 다시 만든다.
--      바뀐 것: 그날 유효한 시급제 규칙(적용일 ≤ 근무일 중 최신, 켜짐)과 '못 준 날' 여부로 휴게를 계산해 raw·break·waived·worked·gross를
--      저장하고 자동 반영 허가(permit)에도 같은 값을 적는다. '이미 최신이면 건너뛰기' 조건에 '못 준 날 표시가 저장된 값과 같음'을 더한다.
--      나머지(시급 고르는 순서, 수습 트리거, 정산 해제, 오류 코드, 동기화 상태)는 그대로다.
--   6) RPC: get_store_break_rules(매장 멤버 읽기, 지금 적용되는 줄), set_store_break_rule(사장만, 적용일 = 한국 날짜 오늘),
--      set_daily_break_waived(사장 또는 본인이 아닌 점장, 그 날짜만 다시 계산).
-- 바꾸지 않는 것: daily_work_month_snapshot·명세 스냅샷 모양(키 단위 비교), get_financial_summaries_v2, get_daily_labor_sources,
--   sync_attendance_daily_work_trigger, 수습 트리거(payroll_daily_work_probation), 이미 저장된 일별 근무·월 명세.
-- 지난 기록: 설정 저장은 일별 근무를 다시 계산하지 않는다. 규칙은 적용일(저장한 날) 이후 근무일에만 맞고, 그 전 날짜는 다시 계산돼도 0분이다.
--   이 파일은 백필·일괄 재계산을 하지 않는다.
-- 오류(고정 코드): STORE_ACCESS_DENIED·BREAK_RULE_OWNER_REQUIRED·BREAK_WAIVE_FORBIDDEN(42501), BREAK_RULE_INVALID(22023),
--   BREAK_WAIVE_NOT_FOUND(P0002), PAYROLL_SETTLED_REDUCTION(55000).
-- 잠금: payroll_daily_work에 칸·검사 추가(짧은 ACCESS EXCLUSIVE, 검사 확인 때 표 한 번 읽음). 5초 안에 못 잡으면 멈춘다(다시 실행하면 된다).
-- 선행 파일: 20261027011000_daily_work_snapshots(payroll_daily_work), 20261118120000_qr_attendance_daily_work·
--   20261118140000_attendance_auto_apply·20261119130000_attendance_kind_corrections(일별 근무 자동 반영 함수, 마지막이 바탕),
--   20261117150000_role_model_core(is_store_owner), 20261117170000_manager_rpc_policy(can_manage_employee_attendance),
--   20261127124000·20261127130000(수습 트리거, 이름 순서 유지), 20261204233000_resigned_member_access(is_store_member).
-- 뒤 파일과의 관계: 20261206130000이 payroll.first_settled_at을 더하면 '정산된 적 있음' 판정(set_daily_break_waived)을 그 칸으로 바꾼다.
-- 재실행: 표·칸 IF NOT EXISTS, 검사는 이름 확인 뒤 추가, 함수 CREATE OR REPLACE. 다시 실행해도 같은 결과다.
-- 되돌리기: 새 보정 파일로 20261119130000의 refresh 정의를 다시 만들고 새 함수·표를 지운다(칸은 남겨도 앞 정의와 충돌하지 않는다).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. 표·칸 ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.store_break_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  pay_type text NOT NULL CHECK (pay_type IN ('hourly', 'monthly')),
  effective_from date NOT NULL,
  enabled boolean NOT NULL,
  min4_minutes integer NOT NULL CHECK (min4_minutes BETWEEN 0 AND 180),
  min8_minutes integer NOT NULL CHECK (min8_minutes BETWEEN 0 AND 180),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT store_break_rules_store_type_from UNIQUE (store_id, pay_type, effective_from)
);
ALTER TABLE public.store_break_rules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.store_break_rules FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.store_break_rules IS '매장 휴게 기준. 줄을 쌓기만 하고 같은 날 다시 저장하면 그날 줄만 바꾼다. 근무일에는 적용일 ≤ 근무일 중 최신 줄이 맞는다';

CREATE TABLE IF NOT EXISTS private.attendance_break_waivers (
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  work_date date NOT NULL,
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  waived_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  waived_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (employee_id, work_date)
);
ALTER TABLE private.attendance_break_waivers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.attendance_break_waivers FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public.payroll_daily_work ADD COLUMN IF NOT EXISTS raw_minutes integer;
ALTER TABLE public.payroll_daily_work ADD COLUMN IF NOT EXISTS break_minutes integer NOT NULL DEFAULT 0;
ALTER TABLE public.payroll_daily_work ADD COLUMN IF NOT EXISTS break_waived boolean NOT NULL DEFAULT false;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_daily_work_break_shape'
                   AND conrelid = 'public.payroll_daily_work'::regclass) THEN
    -- 예전 줄(raw NULL)은 뺀 분이 0이고, 새 줄은 일한 분 = 찍힌 분 − 뺀 분이다.
    ALTER TABLE public.payroll_daily_work ADD CONSTRAINT payroll_daily_work_break_shape CHECK (
      break_minutes BETWEEN 0 AND 180
      AND ((raw_minutes IS NULL AND break_minutes = 0)
        OR (raw_minutes BETWEEN 0 AND 1440 AND worked_minutes = raw_minutes - break_minutes)));
  END IF;
END $$;
COMMENT ON COLUMN public.payroll_daily_work.raw_minutes IS '찍힌 분(그날 출퇴근 쌍 합계). NULL은 휴게 칸 도입 전 줄이거나 수기 줄';
COMMENT ON COLUMN public.payroll_daily_work.break_minutes IS '뺀 휴게 분. worked_minutes = raw_minutes − break_minutes';
COMMENT ON COLUMN public.payroll_daily_work.break_waived IS '휴게 못 줬어요(private.attendance_break_waivers)가 계산 때 있었는지';

-- ── 2. 계산 규칙(순수 함수) ─────────────────────────────────────────
-- 앱 lib/payroll/breakRule.ts와 같은 규칙. 사례 표: scripts/fixtures/break-rule-cases.json.
CREATE OR REPLACE FUNCTION private.break_minutes(p_raw_minutes integer, p_gap_minutes integer, p_min4 integer, p_min8 integer)
RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN coalesce(p_raw_minutes, 0) <= 0 THEN 0 ELSE least(p_raw_minutes, greatest(0,
    CASE WHEN p_raw_minutes >= 480 THEN coalesce(p_min8, 0)
         WHEN p_raw_minutes >= 240 THEN coalesce(p_min4, 0)
         ELSE 0 END
    - greatest(coalesce(p_gap_minutes, 0), 0))) END;
$$;

-- ── 3. 일별 근무 자동 반영(가장 뒤 정의 20261119130000 바탕) ──────────
CREATE OR REPLACE FUNCTION private.refresh_attendance_daily_work(p_employee_id uuid,p_work_dates date[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,private,pg_temp AS $$
DECLARE emp public.employees; o public.attendance_punches; i public.attendance_punches;
 d record; sources jsonb; prior private.attendance_work_sync; old_day public.payroll_daily_work;
 saved public.payroll_daily_work; minutes integer; rate numeric; problem text; unpaired boolean;
 waived boolean; rule public.store_break_rules; gap integer; brk integer; worked integer;
BEGIN
 SELECT * INTO emp FROM public.employees WHERE id=p_employee_id;
 IF emp.id IS NULL OR emp.employment_type<>'part_time' THEN RETURN; END IF;
 UPDATE private.attendance_work_shifts SET active=false WHERE employee_id=emp.id AND work_date=ANY(p_work_dates) AND active;
 -- Reconstructed shifts can belong to a different day than the immutable checkout.
 -- Include prior shift attribution even after deactivation, so later scans/retries
 -- cannot discard that source. Superseded/void punches remain excluded by the view.
 FOR o IN SELECT p.* FROM public.attendance_effective_punches p
 WHERE p.employee_id=emp.id AND p.kind='clock_out' AND p.id IN (
  SELECT q.id FROM public.attendance_punches q WHERE q.employee_id=emp.id AND q.work_date=ANY(p_work_dates)
  UNION
  SELECT sh.clock_out_id FROM private.attendance_work_shifts sh WHERE sh.employee_id=emp.id AND sh.work_date=ANY(p_work_dates)
 )
 LOOP
  i:=public.attendance_shift_partner(o.id);
  IF i.id IS NULL OR i.kind<>'clock_in' OR o.punched_at<i.punched_at OR NOT (i.work_date=ANY(p_work_dates)) THEN CONTINUE; END IF;
  -- Explicit approved correction pairs may exceed 16h; the day limit below still applies.
  INSERT INTO private.attendance_work_shifts(clock_out_id,clock_in_id,employee_id,store_id,work_date,elapsed_minutes)
  VALUES(o.id,i.id,emp.id,emp.store_id,i.work_date,floor(extract(epoch FROM o.punched_at-i.punched_at)/60)::integer)
  ON CONFLICT(clock_out_id) DO UPDATE SET clock_in_id=excluded.clock_in_id,work_date=excluded.work_date,
   elapsed_minutes=excluded.elapsed_minutes,active=true;
 END LOOP;
 FOR d IN SELECT DISTINCT x AS work_date FROM unnest(p_work_dates) x WHERE x IS NOT NULL
 LOOP
  SELECT coalesce(jsonb_agg(jsonb_build_object('clock_out_id',clock_out_id,'clock_in_id',clock_in_id,'minutes',elapsed_minutes)
   ORDER BY clock_out_id),'[]'::jsonb),sum(elapsed_minutes)::integer INTO sources,minutes
   FROM private.attendance_work_shifts WHERE employee_id=emp.id AND work_date=d.work_date AND active;
  SELECT * INTO prior FROM private.attendance_work_sync WHERE employee_id=emp.id AND work_date=d.work_date;
  SELECT EXISTS(SELECT 1 FROM public.attendance_effective_punches p WHERE p.employee_id=emp.id
   AND p.work_date=d.work_date AND p.kind='clock_out' AND NOT EXISTS(SELECT 1 FROM private.attendance_work_shifts sh
    WHERE sh.clock_out_id=p.id AND sh.active)) INTO unpaired;
  -- Break waiver ('휴게 못 줬어요') survives every recalculation; a changed waiver forces this date only.
  SELECT EXISTS(SELECT 1 FROM private.attendance_break_waivers bw WHERE bw.employee_id=emp.id AND bw.work_date=d.work_date) INTO waived;
  IF prior.source_snapshot=sources AND prior.state='completed' AND NOT unpaired
   AND (sources='[]'::jsonb OR EXISTS(SELECT 1 FROM public.payroll_daily_work w WHERE w.id=prior.daily_work_id
    AND w.status='approved' AND w.record_source='qr_auto' AND w.break_waived=waived)) THEN CONTINUE; END IF;
  IF sources='[]'::jsonb AND prior.employee_id IS NULL AND NOT unpaired THEN CONTINUE; END IF;
  -- Invalidate settlement even if rate/day-bound validation fails. Monthly gross/snapshot stay historical.
  UPDATE public.payroll SET is_settled=false,settled_at=NULL
   WHERE employee_id=emp.id AND year_month=to_char(d.work_date,'YYYY-MM') AND is_settled;
  problem:=NULL; saved:=NULL;
  BEGIN
   IF unpaired THEN RAISE EXCEPTION 'ATTENDANCE_WORK_PAIR_REQUIRED'; END IF;
   IF sources='[]'::jsonb THEN
    -- A correction moved/voided the last pair: retain the old audited value, exclude it from future monthly sources.
    UPDATE public.payroll_daily_work SET status='pending',reviewed_by=NULL,review_note=NULL,auto_applied_at=NULL,
     revision=revision+1,updated_at=clock_timestamp() WHERE employee_id=emp.id AND work_date=d.work_date;
    INSERT INTO private.attendance_work_sync(employee_id,store_id,work_date,state,error_code,source_snapshot,daily_work_id)
     VALUES(emp.id,emp.store_id,d.work_date,'completed','ATTENDANCE_WORK_SOURCE_REMOVED',sources,NULL)
     ON CONFLICT(employee_id,work_date) DO UPDATE SET state='completed',error_code=excluded.error_code,
      source_snapshot=excluded.source_snapshot,daily_work_id=NULL,updated_at=clock_timestamp();
    CONTINUE;
   END IF;
   IF minutes>1440 THEN RAISE EXCEPTION 'ATTENDANCE_WORK_DAY_LIMIT'; END IF;
   IF emp.joined_at IS NULL OR d.work_date<emp.joined_at THEN RAISE EXCEPTION 'ATTENDANCE_WORK_DATE_INVALID'; END IF;
   SELECT * INTO old_day FROM public.payroll_daily_work WHERE employee_id=emp.id AND work_date=d.work_date FOR UPDATE;
   rate:=old_day.applied_hourly_wage;
   IF rate IS NULL THEN
    SELECT hourly_wage INTO rate FROM public.employee_wage_history WHERE employee_id=emp.id AND store_id=emp.store_id
     AND effective_date<=d.work_date ORDER BY effective_date DESC,created_at DESC,id DESC LIMIT 1;
    IF rate IS NULL THEN
     SELECT hourly_wage INTO rate FROM public.employee_wage_history WHERE employee_id=emp.id AND store_id=emp.store_id
      ORDER BY effective_date,created_at DESC,id DESC LIMIT 1;
    END IF;
    IF rate IS NULL AND NOT EXISTS(SELECT 1 FROM public.employee_wage_history WHERE employee_id=emp.id AND store_id=emp.store_id)
     THEN rate:=emp.hourly_wage; END IF;
   END IF;
   IF rate IS NULL OR rate<=0 OR rate>=100000000 OR rate::text IN ('NaN','Infinity','-Infinity')
    THEN RAISE EXCEPTION 'DAILY_WORK_RATE_REQUIRED'; END IF;
   -- Break: the hourly rule in force on this work date (effective_from <= work_date, latest). Settings saves never call
   -- this function, so dates before a rule's effective_from keep 0 even when recalculated later.
   rule:=NULL; brk:=0;
   SELECT r.* INTO rule FROM public.store_break_rules r WHERE r.store_id=emp.store_id AND r.pay_type='hourly'
    AND r.effective_from<=d.work_date ORDER BY r.effective_from DESC LIMIT 1;
   IF rule.id IS NOT NULL AND rule.enabled AND NOT waived THEN
    -- Gaps between consecutive pairs of the day count as break already taken.
    SELECT coalesce(sum(greatest(0,floor(extract(epoch FROM x.in_at-x.prev_out)/60))),0)::integer INTO gap
     FROM (SELECT ci.punched_at AS in_at,
            lag(co.punched_at) OVER (ORDER BY ci.punched_at,ci.event_order,sh.clock_out_id) AS prev_out
           FROM private.attendance_work_shifts sh
           JOIN public.attendance_punches ci ON ci.id=sh.clock_in_id
           JOIN public.attendance_punches co ON co.id=sh.clock_out_id
           WHERE sh.employee_id=emp.id AND sh.work_date=d.work_date AND sh.active) x
     WHERE x.prev_out IS NOT NULL;
    brk:=private.break_minutes(minutes,gap,rule.min4_minutes,rule.min8_minutes);
   END IF;
   worked:=minutes-brk;
   -- Only this source-validated server function can mint a one-statement automatic-write permit.
   INSERT INTO private.attendance_auto_write_permits(transaction_id,employee_id,work_date,expected)
   VALUES(txid_current(),emp.id,d.work_date,jsonb_build_object('store_id',emp.store_id,'employee_id',emp.id,
    'work_date',d.work_date,'worked_minutes',worked,'applied_hourly_wage',rate,'gross',round(worked*rate/60),
    'raw_minutes',minutes,'break_minutes',brk,'break_waived',waived,
    'note','QR 출퇴근 자동 반영','status','approved','submitted_by',NULL,'reviewed_by',NULL,'review_note',NULL,
    'record_source','qr_auto'));
   INSERT INTO public.payroll_daily_work(store_id,employee_id,work_date,worked_minutes,applied_hourly_wage,gross,note,status,
    submitted_by,reviewed_by,review_note,record_source,auto_applied_at,raw_minutes,break_minutes,break_waived)
   VALUES(emp.store_id,emp.id,d.work_date,worked,rate,round(worked*rate/60),'QR 출퇴근 자동 반영','approved',NULL,NULL,NULL,'qr_auto',
    clock_timestamp(),minutes,brk,waived)
   ON CONFLICT(employee_id,work_date) DO UPDATE SET worked_minutes=excluded.worked_minutes,gross=excluded.gross,
    status='approved',note=excluded.note,revision=payroll_daily_work.revision+1,submitted_by=NULL,reviewed_by=NULL,
    review_note=NULL,record_source='qr_auto',auto_applied_at=excluded.auto_applied_at,raw_minutes=excluded.raw_minutes,
    break_minutes=excluded.break_minutes,break_waived=excluded.break_waived,updated_at=clock_timestamp() RETURNING * INTO saved;
  EXCEPTION WHEN OTHERS THEN
   -- Persist stable public code only; never return SQL text or sensitive values.
   problem:=CASE WHEN SQLERRM IN ('ATTENDANCE_WORK_PAIR_REQUIRED','ATTENDANCE_WORK_DAY_LIMIT',
    'ATTENDANCE_WORK_DATE_INVALID','DAILY_WORK_RATE_REQUIRED') THEN SQLERRM ELSE 'ATTENDANCE_WORK_WRITE_FAILED' END;
  END;
  IF problem IS NOT NULL THEN
   -- A stale approved amount must not remain eligible for payroll after a failed recalculation.
   UPDATE public.payroll_daily_work SET status='pending',reviewed_by=NULL,review_note=NULL,auto_applied_at=NULL,
    revision=revision+1,updated_at=clock_timestamp() WHERE employee_id=emp.id AND work_date=d.work_date AND status<>'pending';
  END IF;
  INSERT INTO private.attendance_work_sync(employee_id,store_id,work_date,state,error_code,source_snapshot,daily_work_id)
  VALUES(emp.id,emp.store_id,d.work_date,CASE WHEN problem IS NULL THEN 'completed' ELSE 'failed' END,problem,sources,saved.id)
  ON CONFLICT(employee_id,work_date) DO UPDATE SET state=excluded.state,error_code=excluded.error_code,
   source_snapshot=excluded.source_snapshot,daily_work_id=excluded.daily_work_id,updated_at=clock_timestamp();
 END LOOP;
END $$;

-- ── 4. 휴게 기준 읽기·저장 ───────────────────────────────────────────
-- 지금 적용되는 줄(형태별 적용일 ≤ 오늘 중 최신). 꺼 둔 줄도 돌려준다(앱이 '없음'으로 보여 줌).
CREATE OR REPLACE FUNCTION public.get_store_break_rules(p_store_id uuid)
RETURNS TABLE(pay_type text, enabled boolean, min4_minutes integer, min8_minutes integer, effective_from date)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
BEGIN
  IF auth.uid() IS NULL OR p_store_id IS NULL OR NOT coalesce(public.is_store_member(p_store_id), false) THEN
    RAISE EXCEPTION 'STORE_ACCESS_DENIED' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT DISTINCT ON (r.pay_type) r.pay_type, r.enabled, r.min4_minutes, r.min8_minutes, r.effective_from
    FROM public.store_break_rules r
    WHERE r.store_id = p_store_id AND r.effective_from <= (now() AT TIME ZONE 'Asia/Seoul')::date
    ORDER BY r.pay_type, r.effective_from DESC;
END $$;

-- 안쪽 함수: '오늘'을 인자로 받아 검사 스크립트가 날짜를 고정할 수 있게 한다. 공개 함수는 한국 날짜 오늘을 넘긴다.
CREATE OR REPLACE FUNCTION private.set_store_break_rule_on(p_store_id uuid, p_pay_type text, p_enabled boolean,
  p_min4 integer, p_min8 integer, p_today date) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
BEGIN
  -- 휴게 기준은 돈 기준이라 사장만 정한다(점장·직원은 거절).
  IF auth.uid() IS NULL OR p_store_id IS NULL OR NOT coalesce(public.is_store_owner(p_store_id), false) THEN
    RAISE EXCEPTION 'BREAK_RULE_OWNER_REQUIRED' USING ERRCODE = '42501';
  END IF;
  IF p_today IS NULL OR p_pay_type IS NULL OR p_pay_type NOT IN ('hourly', 'monthly') OR p_enabled IS NULL
     OR (p_enabled AND (p_min4 IS NULL OR p_min8 IS NULL))
     OR coalesce(p_min4, 0) NOT BETWEEN 0 AND 180 OR coalesce(p_min8, 0) NOT BETWEEN 0 AND 180 THEN
    RAISE EXCEPTION 'BREAK_RULE_INVALID' USING ERRCODE = '22023';
  END IF;
  -- 줄을 쌓기만 하고, 같은 날 다시 저장하면 그날 줄만 바꾼다. 일별 근무는 다시 계산하지 않는다.
  INSERT INTO public.store_break_rules(store_id, pay_type, effective_from, enabled, min4_minutes, min8_minutes, created_by, created_at)
  VALUES (p_store_id, p_pay_type, p_today, p_enabled, coalesce(p_min4, 0), coalesce(p_min8, 0), auth.uid(), now())
  ON CONFLICT (store_id, pay_type, effective_from) DO UPDATE SET enabled = excluded.enabled,
    min4_minutes = excluded.min4_minutes, min8_minutes = excluded.min8_minutes,
    created_by = excluded.created_by, created_at = excluded.created_at;
END $$;

CREATE OR REPLACE FUNCTION public.set_store_break_rule(p_store_id uuid, p_pay_type text, p_enabled boolean,
  p_min4 integer, p_min8 integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
BEGIN
  PERFORM private.set_store_break_rule_on(p_store_id, p_pay_type, p_enabled, p_min4, p_min8,
    (now() AT TIME ZONE 'Asia/Seoul')::date);
END $$;

-- ── 5. '휴게 못 줬어요' ──────────────────────────────────────────────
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
  -- 다시 빼기(급여가 줄어듦)는 그 달 명세가 한 번이라도 정산된 적 있으면 막는다(줄이는 길은 출퇴근 정정 + 직원 확인).
  -- TODO(20261206130000): payroll.first_settled_at이 생기면 'first_settled_at IS NOT NULL'로 바꾼다. 지금 판정은 정산이 풀리면
  -- (is_settled=false·settled_at=NULL) 정산 이력을 잃는다.
  IF NOT p_waived AND EXISTS (SELECT 1 FROM public.payroll p WHERE p.employee_id = emp.id
      AND p.year_month = to_char(p_work_date, 'YYYY-MM') AND (p.is_settled OR p.settled_at IS NOT NULL)) THEN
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

-- ── 6. 권한 ──────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION private.break_minutes(integer, integer, integer, integer),
  private.set_store_break_rule_on(uuid, text, boolean, integer, integer, date),
  private.refresh_attendance_daily_work(uuid, date[])
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_store_break_rules(uuid),
  public.set_store_break_rule(uuid, text, boolean, integer, integer),
  public.set_daily_break_waived(uuid, date, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_store_break_rules(uuid),
  public.set_store_break_rule(uuid, text, boolean, integer, integer),
  public.set_daily_break_waived(uuid, date, boolean)
  TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
