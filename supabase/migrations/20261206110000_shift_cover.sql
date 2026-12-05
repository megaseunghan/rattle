-- 목적: 직원끼리 대타를 주고받는다(사장·점장 승인 없음, 알림만). 사용자 확정 2026-12-05.
--   1) shift_cover_requests + request_shift_cover·accept_shift_cover·cancel_shift_cover·get_my_shift_cover_state.
--      - 신청: 본인의 다가오는 근무일만(근무표 이력 기준 근무일 또는 받은 대타 근무), 근무 시작 전.
--      - 수락: 같은 매장 재직 직원끼리, 같은 고용 형태끼리만, 그 시간에 자기 근무(근무표·대타 근무)와 겹치지 않을 때, 근무 시작 전.
--        요청 줄을 잠가 먼저 수락한 한 명만 성공한다. 수락하면 같은 트랜잭션에서 예외 두 줄(cover_out·cover_in)을 만든다.
--      - 받은 대타 근무를 다시 내놓고 원래 사람이 가져가면 두 예외를 취소해 원래대로 돌린다.
--      - 근무 시작이 지난 open 요청은 조회·수락 때 만료(expired)로 본다.
--   2) notifications: category 'schedule' 추가. schedule 줄은 받는 사람(recipient_user_id)이 있으면 그 사람만 읽고 읽음 처리하고,
--      없으면 사장·점장만 보는 매장 줄이다. 클라이언트는 schedule 줄을 만들거나 지우지 못하고 is_read만 바꾼다.
--      종류: cover_requested(같은 매장·같은 고용 형태 재직 동료 각자), cover_accepted(신청자), cover_filled(매장 줄).
--      dedupe_key: 'shift_cover:<요청 id>:requested:<받는 사람 id>' / 'shift_cover:<요청 id>:accepted' / 'shift_cover:<요청 id>:filled'.
--      휴대폰 알림(claim 함수·Edge Function)은 이 파일에 없다(20261206150000 몫).
--   3) notification_user_settings.setting_key에 shift_cover 추가(사장·점장의 '대타가 정해졌어요' 휴대폰 알림 끄기용, 줄 생성은 그대로).
-- 정책 문서: docs/intent/결원-대타-주휴-인건비.md(「대타」「적용 시작」), docs/intent/점장-권한.md.
-- 선행 파일: 20261206100000_schedule_history_and_day_exceptions.sql(schedule_on·schedule_day_exceptions·kst_today),
--   20261205150000_store_board.sql(notifications 받는 사람 칸·notifications_board_shape·guard_board_notification_write·설정 키 최신 정의),
--   20261204233000_resigned_member_access.sql(private.is_current_store_member), 20261202235000_rls_store_ids_initplan.sql(rls.admin_store_ids).
-- 바꾸지 않는 것: 게시판 알림 동작(board 줄 모양·받는 사람 관문), 근태 알림 가드, 다른 알림 정책.
-- 오류(고정 코드): SHIFT_COVER_FORBIDDEN(42501), SHIFT_COVER_NOT_SCHEDULED·SHIFT_COVER_PAST·SHIFT_COVER_EXISTS·SHIFT_COVER_CLOSED·
--   SHIFT_COVER_OVERLAP·SHIFT_COVER_TYPE_MISMATCH(P0001), STORE_ACCESS_DENIED(42501).
-- 잠금: notifications·notification_user_settings 제약 교체와 정책·트리거 함수 교체로 짧은 ACCESS EXCLUSIVE 잠금.
--   5초 안에 못 잡으면 멈춘다(다시 실행하면 된다). 자료 변경·채우기 없음.
-- 재실행: 표·색인 IF NOT EXISTS, 함수 CREATE OR REPLACE, 정책·제약 DROP IF EXISTS 뒤 생성.
-- 원격 적용은 별도 승인 필요. 적용 순서: 20261206100000 → 이 파일.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. 대타 요청 표 ─────────────────────────────────────────────────────
-- source_exception_id: 받은 대타 근무(cover_in)를 다시 내놓는 요청이면 그 예외 줄. 자기 근무표 근무면 NULL.
CREATE TABLE IF NOT EXISTS public.shift_cover_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  requester_employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  work_date date NOT NULL,
  start_time time NOT NULL,
  end_time time NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'cancelled', 'expired')),
  accepted_by_employee_id uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  accepted_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  source_exception_id uuid REFERENCES public.schedule_day_exceptions(id) ON DELETE SET NULL,
  CONSTRAINT shift_cover_requests_times CHECK (start_time <> end_time),
  CONSTRAINT shift_cover_requests_accepted CHECK (status <> 'accepted' OR accepted_at IS NOT NULL)
);
-- 한 사람이 한 날짜에 열어 둔 요청은 하나.
CREATE UNIQUE INDEX IF NOT EXISTS shift_cover_requests_one_open
  ON public.shift_cover_requests (requester_employee_id, work_date) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS shift_cover_requests_store_open ON public.shift_cover_requests (store_id, work_date) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS shift_cover_requests_requester ON public.shift_cover_requests (requester_employee_id, work_date);
CREATE INDEX IF NOT EXISTS shift_cover_requests_accepted_by ON public.shift_cover_requests (accepted_by_employee_id) WHERE accepted_by_employee_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS shift_cover_requests_source ON public.shift_cover_requests (source_exception_id) WHERE source_exception_id IS NOT NULL;

ALTER TABLE public.shift_cover_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shift_cover_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.shift_cover_requests TO authenticated;
-- 직접 읽기: 사장·점장, 신청한 본인, 수락한 본인. 동료의 열린 요청은 get_my_shift_cover_state로만 본다. 쓰기는 함수만.
DROP POLICY IF EXISTS shift_cover_requests_read ON public.shift_cover_requests;
CREATE POLICY shift_cover_requests_read ON public.shift_cover_requests FOR SELECT TO authenticated
  USING (COALESCE(store_id = ANY ((SELECT rls.admin_store_ids())::uuid[]), false)
    OR COALESCE((store_id, requester_employee_id) IN (SELECT k.store_id, k.employee_id FROM rls.my_employee_keys() k), false)
    OR COALESCE((store_id, accepted_by_employee_id) IN (SELECT k.store_id, k.employee_id FROM rls.my_employee_keys() k), false));

ALTER TABLE public.schedule_day_exceptions DROP CONSTRAINT IF EXISTS schedule_day_exceptions_cover_request_fk;
ALTER TABLE public.schedule_day_exceptions ADD CONSTRAINT schedule_day_exceptions_cover_request_fk
  FOREIGN KEY (cover_request_id) REFERENCES public.shift_cover_requests(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS schedule_day_exceptions_cover_request ON public.schedule_day_exceptions (cover_request_id) WHERE cover_request_id IS NOT NULL;

-- ── 2. 알림 표 넓히기 ──────────────────────────────────────────────────
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_category_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_category_check
  CHECK (category IN ('attendance', 'stock', 'sales', 'members', 'board', 'schedule'));
-- 게시판 줄 모양은 20261205150000 그대로. schedule 줄은 받는 사람·푸시 집어 간 시각을 가질 수 있고, 게시판 칸은 비어 있어야 한다.
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_board_shape;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_board_shape CHECK (
  (category = 'board' AND recipient_user_id IS NOT NULL AND board_post_id IS NOT NULL)
  OR (category = 'schedule' AND board_post_id IS NULL AND board_comment_id IS NULL)
  OR (category NOT IN ('board', 'schedule') AND recipient_user_id IS NULL AND board_post_id IS NULL AND board_comment_id IS NULL AND push_claimed_at IS NULL));
CREATE INDEX IF NOT EXISTS notifications_schedule_store ON public.notifications (store_id, created_at DESC) WHERE category = 'schedule';

-- schedule 줄: 받는 사람이 있으면 그 사람만, 없으면 그 매장의 사장·점장만 읽고 '읽음'으로 바꾼다.
DROP POLICY IF EXISTS schedule_notification_gate ON public.notifications;
CREATE POLICY schedule_notification_gate ON public.notifications AS RESTRICTIVE FOR ALL
  USING (category <> 'schedule'
    OR (recipient_user_id IS NOT NULL AND recipient_user_id = (SELECT auth.uid()))
    OR (recipient_user_id IS NULL AND COALESCE(store_id = ANY ((SELECT rls.admin_store_ids())::uuid[]), false)))
  WITH CHECK (category <> 'schedule'
    OR (recipient_user_id IS NOT NULL AND recipient_user_id = (SELECT auth.uid()))
    OR (recipient_user_id IS NULL AND COALESCE(store_id = ANY ((SELECT rls.admin_store_ids())::uuid[]), false)));

-- 20261205150000 정의에 'schedule'만 더한다: 클라이언트는 게시판·근무표 알림을 만들거나 지우지 못하고, is_read 말고는 고치지 못한다.
CREATE OR REPLACE FUNCTION public.guard_board_notification_write() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    IF TG_OP = 'DELETE' THEN
      IF OLD.category IN ('board', 'schedule') THEN RAISE EXCEPTION 'NOTIFICATION_SERVER_OWNED' USING ERRCODE = '42501'; END IF;
    ELSIF TG_OP = 'INSERT' THEN
      IF NEW.category IN ('board', 'schedule') OR NEW.recipient_user_id IS NOT NULL OR NEW.board_post_id IS NOT NULL
        OR NEW.board_comment_id IS NOT NULL OR NEW.push_claimed_at IS NOT NULL THEN
        RAISE EXCEPTION 'NOTIFICATION_SERVER_OWNED' USING ERRCODE = '42501'; END IF;
    ELSIF OLD.category IN ('board', 'schedule') OR NEW.category IN ('board', 'schedule') OR NEW.recipient_user_id IS NOT NULL
      OR NEW.board_post_id IS NOT NULL OR NEW.board_comment_id IS NOT NULL OR NEW.push_claimed_at IS NOT NULL THEN
      IF to_jsonb(NEW) - 'is_read' IS DISTINCT FROM to_jsonb(OLD) - 'is_read' THEN
        RAISE EXCEPTION 'NOTIFICATION_SERVER_OWNED' USING ERRCODE = '42501'; END IF;
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_board_notification_write() FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public.notification_user_settings DROP CONSTRAINT IF EXISTS notification_user_settings_setting_key_check;
ALTER TABLE public.notification_user_settings ADD CONSTRAINT notification_user_settings_setting_key_check
  CHECK (setting_key IN ('stock_low', 'attendance', 'member_requests', 'board_notice', 'board_suggest', 'board_change', 'board_comment', 'shift_cover'));

-- ── 3. 안쪽 도우미(private, 클라이언트가 직접 부르지 못한다) ─────────────────
-- 근무 시작·끝 시각(한국 시간). 끝 ≤ 시작이면 다음 날 끝나는 근무다.
CREATE OR REPLACE FUNCTION private.shift_start_at(p_date date, p_start time) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT (p_date + p_start) AT TIME ZONE 'Asia/Seoul';
$$;
CREATE OR REPLACE FUNCTION private.shift_end_at(p_date date, p_start time, p_end time) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT (p_date + p_end + CASE WHEN p_end <= p_start THEN interval '1 day' ELSE interval '0' END) AT TIME ZONE 'Asia/Seoul';
$$;

-- 대타를 주고받을 수 있는 본인 직원 행: 그 매장의 재직 직원이고, 매장 사장이거나 현재 멤버(퇴사·대기·삭제 대기 매장 제외).
CREATE OR REPLACE FUNCTION private.shift_cover_actor(p_uid uuid, p_store_id uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT e.id FROM public.employees e JOIN public.stores s ON s.id = e.store_id AND s.deleted_at IS NULL
  WHERE p_uid IS NOT NULL AND e.store_id = p_store_id AND e.user_id = p_uid AND e.is_active
    AND (s.owner_id = p_uid OR private.is_current_store_member(p_store_id, p_uid))
  ORDER BY e.id LIMIT 1;
$$;

-- 그 날짜에 그 사람이 일하는 근무: 근무표 근무(대타로 쉼·결근 등 살아 있는 예외가 있으면 빠짐) + 받은 대타 근무.
CREATE OR REPLACE FUNCTION private.employee_shifts_on(p_employee_id uuid, p_date date)
RETURNS TABLE(start_time time, end_time time, exception_id uuid)
LANGUAGE sql STABLE SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT s.start_time, s.end_time, NULL::uuid FROM private.schedule_on(p_employee_id, p_date) s
  WHERE s.is_working AND s.start_time IS NOT NULL AND s.end_time IS NOT NULL AND s.start_time <> s.end_time
    AND NOT EXISTS (SELECT 1 FROM public.schedule_day_exceptions x WHERE x.employee_id = p_employee_id AND x.work_date = p_date
      AND x.revoked_at IS NULL AND x.kind <> 'cover_in')
  UNION ALL
  SELECT x.start_time, x.end_time, x.id FROM public.schedule_day_exceptions x
  WHERE x.employee_id = p_employee_id AND x.work_date = p_date AND x.revoked_at IS NULL AND x.kind = 'cover_in';
$$;

-- 그 시간에 이미 일하는지(앞날 밤샘 근무·다음 날 이른 근무까지 본다).
CREATE OR REPLACE FUNCTION private.shift_cover_busy(p_employee_id uuid, p_date date, p_start time, p_end time) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM (VALUES (p_date - 1), (p_date), (p_date + 1)) d(day)
    CROSS JOIN LATERAL private.employee_shifts_on(p_employee_id, d.day) w
    WHERE private.shift_start_at(d.day, w.start_time) < private.shift_end_at(p_date, p_start, p_end)
      AND private.shift_start_at(p_date, p_start) < private.shift_end_at(d.day, w.start_time, w.end_time));
$$;

-- 알림 문구용 날짜·시각: '1월 16일(토) 11:00–17:00', 밤샘이면 '22:00–익일 02:00'.
CREATE OR REPLACE FUNCTION private.shift_cover_when(p_date date, p_start time, p_end time) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT extract(month FROM p_date)::int || '월 ' || extract(day FROM p_date)::int || '일('
    || (ARRAY['일', '월', '화', '수', '목', '금', '토'])[extract(dow FROM p_date)::int + 1] || ') '
    || to_char(p_start, 'HH24:MI') || '–' || CASE WHEN p_end <= p_start THEN '익일 ' ELSE '' END || to_char(p_end, 'HH24:MI');
$$;

CREATE OR REPLACE FUNCTION private.shift_cover_name(p_employee_id uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT COALESCE((SELECT NULLIF(btrim(e.name), '') FROM public.employees e WHERE e.id = p_employee_id), '이름 없음');
$$;

-- '○○ 님이 대타를 구해요': 같은 매장·같은 고용 형태의 재직 동료 중 계정이 연결된 사람 각자에게 한 줄.
CREATE OR REPLACE FUNCTION private.shift_cover_notify_requested(p_request public.shift_cover_requests) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE requester public.employees;
BEGIN
  SELECT * INTO requester FROM public.employees WHERE id = p_request.requester_employee_id;
  INSERT INTO public.notifications (store_id, category, type, title, message, dedupe_key, recipient_user_id)
  SELECT DISTINCT p_request.store_id, 'schedule', 'cover_requested',
    private.shift_cover_name(requester.id) || ' 님이 대타를 구해요',
    private.shift_cover_when(p_request.work_date, p_request.start_time, p_request.end_time),
    'shift_cover:' || p_request.id::text || ':requested:' || e.user_id::text, e.user_id
  FROM public.employees e JOIN public.stores s ON s.id = e.store_id AND s.deleted_at IS NULL
  WHERE e.store_id = p_request.store_id AND e.is_active AND e.user_id IS NOT NULL
    AND e.id <> requester.id AND e.user_id IS DISTINCT FROM requester.user_id
    AND e.employment_type = requester.employment_type
    AND (s.owner_id = e.user_id OR private.is_current_store_member(e.store_id, e.user_id))
  ON CONFLICT (store_id, dedupe_key) DO NOTHING;
END $$;

-- 수락 알림: 신청한 사람에게 '△△ 님이 대타를 맡았어요', 매장 줄(사장·점장) '대타가 정해졌어요'.
CREATE OR REPLACE FUNCTION private.shift_cover_notify_accepted(p_request public.shift_cover_requests, p_acceptor uuid) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE
  v_when text := private.shift_cover_when(p_request.work_date, p_request.start_time, p_request.end_time);
  v_requester_user uuid;
BEGIN
  SELECT e.user_id INTO v_requester_user FROM public.employees e WHERE e.id = p_request.requester_employee_id;
  IF v_requester_user IS NOT NULL THEN
    INSERT INTO public.notifications (store_id, category, type, title, message, dedupe_key, recipient_user_id)
    VALUES (p_request.store_id, 'schedule', 'cover_accepted', private.shift_cover_name(p_acceptor) || ' 님이 대타를 맡았어요', v_when,
      'shift_cover:' || p_request.id::text || ':accepted', v_requester_user)
    ON CONFLICT (store_id, dedupe_key) DO NOTHING;
  END IF;
  INSERT INTO public.notifications (store_id, category, type, title, message, dedupe_key)
  VALUES (p_request.store_id, 'schedule', 'cover_filled', '대타가 정해졌어요',
    private.shift_cover_name(p_request.requester_employee_id) || ' 님 대신 ' || private.shift_cover_name(p_acceptor) || ' 님이 일해요 · ' || v_when,
    'shift_cover:' || p_request.id::text || ':filled')
  ON CONFLICT (store_id, dedupe_key) DO NOTHING;
END $$;

-- ── 4. 대타 함수 본체(시각을 인자로 받는다. 공개 함수가 now()를 넘긴다) ────────────
CREATE OR REPLACE FUNCTION private.request_shift_cover_at(p_uid uuid, p_store_id uuid, p_work_date date, p_now timestamptz) RETURNS uuid
LANGUAGE plpgsql SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE
  v_me uuid := private.shift_cover_actor(p_uid, p_store_id);
  v_start time; v_end time; v_source uuid;
  req public.shift_cover_requests;
BEGIN
  IF v_me IS NULL OR p_work_date IS NULL OR p_now IS NULL THEN RAISE EXCEPTION 'SHIFT_COVER_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  IF p_work_date < private.kst_today(p_now) THEN RAISE EXCEPTION 'SHIFT_COVER_PAST'; END IF;
  -- 같은 사람의 신청·수락을 차례로 처리한다(같은 날 두 번 신청, 신청과 수락이 엇갈리는 것을 막음). 키를 잠그지 않는 잠금이라 외래 키 확인은 막지 않는다.
  PERFORM 1 FROM public.employees WHERE id = v_me FOR NO KEY UPDATE;
  -- 근무 시작이 지난 내 열린 요청은 만료로 닫는다.
  UPDATE public.shift_cover_requests SET status = 'expired'
  WHERE requester_employee_id = v_me AND status = 'open' AND private.shift_start_at(work_date, start_time) <= p_now;
  IF EXISTS (SELECT 1 FROM public.shift_cover_requests r WHERE r.requester_employee_id = v_me AND r.work_date = p_work_date AND r.status = 'open')
    OR EXISTS (SELECT 1 FROM public.schedule_day_exceptions x WHERE x.employee_id = v_me AND x.work_date = p_work_date
      AND x.revoked_at IS NULL AND x.kind <> 'cover_in') THEN
    RAISE EXCEPTION 'SHIFT_COVER_EXISTS';
  END IF;
  -- 아직 시작 전인 근무 중 근무표 근무를 먼저, 없으면 받은 대타 근무 중 가장 이른 것.
  SELECT w.start_time, w.end_time, w.exception_id INTO v_start, v_end, v_source
  FROM private.employee_shifts_on(v_me, p_work_date) w
  WHERE private.shift_start_at(p_work_date, w.start_time) > p_now
  ORDER BY (w.exception_id IS NOT NULL), w.start_time LIMIT 1;
  IF v_start IS NULL THEN
    IF EXISTS (SELECT 1 FROM private.employee_shifts_on(v_me, p_work_date)) THEN RAISE EXCEPTION 'SHIFT_COVER_PAST'; END IF;
    RAISE EXCEPTION 'SHIFT_COVER_NOT_SCHEDULED';
  END IF;
  INSERT INTO public.shift_cover_requests (store_id, requester_employee_id, work_date, start_time, end_time, source_exception_id, created_at)
  VALUES (p_store_id, v_me, p_work_date, v_start, v_end, v_source, p_now)
  RETURNING * INTO req;
  PERFORM private.shift_cover_notify_requested(req);
  RETURN req.id;
END $$;

CREATE OR REPLACE FUNCTION private.accept_shift_cover_at(p_uid uuid, p_request_id uuid, p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE
  req public.shift_cover_requests;
  requester public.employees;
  me public.employees;
  v_me uuid;
  src public.schedule_day_exceptions;
  orig public.schedule_day_exceptions;
  v_out_employee uuid;
BEGIN
  IF p_request_id IS NULL OR p_now IS NULL THEN RAISE EXCEPTION 'SHIFT_COVER_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  -- 요청 줄을 잠근다: 동시에 수락하면 먼저 잡은 한 명만 'open'을 본다.
  SELECT * INTO req FROM public.shift_cover_requests WHERE id = p_request_id FOR UPDATE;
  IF req.id IS NULL THEN RAISE EXCEPTION 'SHIFT_COVER_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  v_me := private.shift_cover_actor(p_uid, req.store_id);
  IF v_me IS NULL OR v_me = req.requester_employee_id THEN RAISE EXCEPTION 'SHIFT_COVER_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  IF req.status <> 'open' THEN RAISE EXCEPTION 'SHIFT_COVER_CLOSED'; END IF;
  IF private.shift_start_at(req.work_date, req.start_time) <= p_now THEN RAISE EXCEPTION 'SHIFT_COVER_PAST'; END IF;
  SELECT * INTO requester FROM public.employees WHERE id = req.requester_employee_id;
  IF requester.id IS NULL OR NOT requester.is_active OR requester.store_id <> req.store_id THEN RAISE EXCEPTION 'SHIFT_COVER_CLOSED'; END IF;
  -- 수락하는 사람의 다른 수락·신청과 차례로(같은 사람이 겹치는 두 요청을 동시에 받지 못하게).
  SELECT * INTO me FROM public.employees WHERE id = v_me FOR NO KEY UPDATE;
  IF requester.employment_type IS DISTINCT FROM me.employment_type THEN RAISE EXCEPTION 'SHIFT_COVER_TYPE_MISMATCH'; END IF;
  IF private.shift_cover_busy(me.id, req.work_date, req.start_time, req.end_time) THEN RAISE EXCEPTION 'SHIFT_COVER_OVERLAP'; END IF;

  IF req.source_exception_id IS NULL THEN
    -- 자기 근무표 근무: 신청 뒤 그날에 다른 예외(결근 답 등)가 생겼으면 닫힌 요청으로 본다.
    IF EXISTS (SELECT 1 FROM public.schedule_day_exceptions x WHERE x.employee_id = requester.id AND x.work_date = req.work_date
        AND x.revoked_at IS NULL AND x.kind <> 'cover_in') THEN
      RAISE EXCEPTION 'SHIFT_COVER_CLOSED';
    END IF;
    v_out_employee := requester.id;
  ELSE
    -- 받은 대타 근무를 다시 내놓은 요청: 그 대타 근무와 원래 사람의 '대타로 쉼'을 취소한다.
    SELECT * INTO src FROM public.schedule_day_exceptions
    WHERE id = req.source_exception_id AND employee_id = requester.id AND kind = 'cover_in' AND revoked_at IS NULL FOR UPDATE;
    IF src.id IS NULL THEN RAISE EXCEPTION 'SHIFT_COVER_CLOSED'; END IF;
    SELECT * INTO orig FROM public.schedule_day_exceptions
    WHERE employee_id = src.counterpart_employee_id AND work_date = src.work_date AND kind = 'cover_out' AND revoked_at IS NULL
      AND cover_request_id IS NOT DISTINCT FROM src.cover_request_id FOR UPDATE;
    IF orig.id IS NULL THEN RAISE EXCEPTION 'SHIFT_COVER_CLOSED'; END IF;
    UPDATE public.schedule_day_exceptions SET revoked_at = p_now, revoked_by = p_uid WHERE id IN (src.id, orig.id);
    -- 원래 사람이 가져가면 원래대로 돌아간 것이라 새 줄을 만들지 않는다.
    v_out_employee := CASE WHEN orig.employee_id = me.id THEN NULL ELSE orig.employee_id END;
  END IF;

  IF v_out_employee IS NOT NULL THEN
    INSERT INTO public.schedule_day_exceptions (store_id, employee_id, work_date, kind, start_time, end_time,
      cover_request_id, counterpart_employee_id, decided_by, decided_at, created_at)
    VALUES (req.store_id, v_out_employee, req.work_date, 'cover_out', req.start_time, req.end_time, req.id, me.id, p_uid, p_now, p_now),
      (req.store_id, me.id, req.work_date, 'cover_in', req.start_time, req.end_time, req.id, v_out_employee, p_uid, p_now, p_now);
  END IF;

  UPDATE public.shift_cover_requests SET status = 'accepted', accepted_by_employee_id = me.id, accepted_at = p_now
  WHERE id = req.id RETURNING * INTO req;
  PERFORM private.shift_cover_notify_accepted(req, me.id);
  RETURN jsonb_build_object('request_id', req.id, 'work_date', req.work_date, 'start_time', req.start_time, 'end_time', req.end_time,
    'requester_name', private.shift_cover_name(requester.id));
END $$;

CREATE OR REPLACE FUNCTION private.cancel_shift_cover_at(p_uid uuid, p_request_id uuid, p_now timestamptz) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE req public.shift_cover_requests;
BEGIN
  IF p_request_id IS NULL OR p_now IS NULL THEN RAISE EXCEPTION 'SHIFT_COVER_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  SELECT * INTO req FROM public.shift_cover_requests WHERE id = p_request_id FOR UPDATE;
  IF req.id IS NULL OR private.shift_cover_actor(p_uid, req.store_id) IS DISTINCT FROM req.requester_employee_id THEN
    RAISE EXCEPTION 'SHIFT_COVER_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF req.status <> 'open' OR private.shift_start_at(req.work_date, req.start_time) <= p_now THEN RAISE EXCEPTION 'SHIFT_COVER_CLOSED'; END IF;
  UPDATE public.shift_cover_requests SET status = 'cancelled', cancelled_at = p_now WHERE id = req.id;
END $$;

-- 내 근무 탭 카드용. mine: 내가 낸 요청(오늘 이후, 취소 제외, 시작이 지난 open은 expired로).
-- open_for_me: 내가 지금 수락할 수 있는 동료 요청(같은 고용 형태, 시작 전, 내 근무와 겹치지 않음).
CREATE OR REPLACE FUNCTION private.get_my_shift_cover_state_at(p_uid uuid, p_store_id uuid, p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE
  v_me uuid;
  v_type text;
  v_today date := private.kst_today(p_now);
BEGIN
  IF p_uid IS NULL OR p_store_id IS NULL
    OR NOT EXISTS (SELECT 1 FROM public.stores st WHERE st.id = p_store_id AND st.deleted_at IS NULL)
    OR NOT (EXISTS (SELECT 1 FROM public.stores st WHERE st.id = p_store_id AND st.owner_id = p_uid)
      OR private.is_current_store_member(p_store_id, p_uid)) THEN
    RAISE EXCEPTION 'STORE_ACCESS_DENIED' USING ERRCODE = '42501';
  END IF;
  v_me := private.shift_cover_actor(p_uid, p_store_id);
  IF v_me IS NULL THEN RETURN jsonb_build_object('mine', '[]'::jsonb, 'open_for_me', '[]'::jsonb); END IF;
  SELECT e.employment_type INTO v_type FROM public.employees e WHERE e.id = v_me;
  RETURN jsonb_build_object(
    'mine', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'work_date', r.work_date, 'start_time', r.start_time,
        'end_time', r.end_time,
        'status', CASE WHEN r.status = 'open' AND private.shift_start_at(r.work_date, r.start_time) <= p_now THEN 'expired' ELSE r.status END,
        'accepted_by_name', CASE WHEN r.accepted_by_employee_id IS NOT NULL THEN private.shift_cover_name(r.accepted_by_employee_id) END)
        ORDER BY r.work_date, r.start_time, r.created_at)
      FROM public.shift_cover_requests r
      WHERE r.requester_employee_id = v_me AND r.store_id = p_store_id AND r.work_date >= v_today AND r.status <> 'cancelled'), '[]'::jsonb),
    'open_for_me', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'work_date', r.work_date, 'start_time', r.start_time,
        'end_time', r.end_time, 'requester_name', private.shift_cover_name(r.requester_employee_id))
        ORDER BY r.work_date, r.start_time, r.created_at)
      FROM public.shift_cover_requests r
      JOIN public.employees q ON q.id = r.requester_employee_id AND q.is_active AND q.store_id = r.store_id
      WHERE r.store_id = p_store_id AND r.status = 'open' AND r.requester_employee_id <> v_me
        AND q.employment_type = v_type
        AND private.shift_start_at(r.work_date, r.start_time) > p_now
        AND NOT private.shift_cover_busy(v_me, r.work_date, r.start_time, r.end_time)), '[]'::jsonb));
END $$;

REVOKE ALL ON FUNCTION private.shift_start_at(date, time), private.shift_end_at(date, time, time),
  private.shift_cover_actor(uuid, uuid), private.employee_shifts_on(uuid, date), private.shift_cover_busy(uuid, date, time, time),
  private.shift_cover_when(date, time, time), private.shift_cover_name(uuid),
  private.shift_cover_notify_requested(public.shift_cover_requests), private.shift_cover_notify_accepted(public.shift_cover_requests, uuid),
  private.request_shift_cover_at(uuid, uuid, date, timestamptz), private.accept_shift_cover_at(uuid, uuid, timestamptz),
  private.cancel_shift_cover_at(uuid, uuid, timestamptz), private.get_my_shift_cover_state_at(uuid, uuid, timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;

-- ── 5. 공개 함수(로그인 사용자) ─────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.request_shift_cover(p_store_id uuid, p_work_date date) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT private.request_shift_cover_at(auth.uid(), p_store_id, p_work_date, now());
$$;
CREATE OR REPLACE FUNCTION public.accept_shift_cover(p_request_id uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT private.accept_shift_cover_at(auth.uid(), p_request_id, now());
$$;
CREATE OR REPLACE FUNCTION public.cancel_shift_cover(p_request_id uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT private.cancel_shift_cover_at(auth.uid(), p_request_id, now());
$$;
CREATE OR REPLACE FUNCTION public.get_my_shift_cover_state(p_store_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT private.get_my_shift_cover_state_at(auth.uid(), p_store_id, now());
$$;
REVOKE ALL ON FUNCTION public.request_shift_cover(uuid, date), public.accept_shift_cover(uuid), public.cancel_shift_cover(uuid),
  public.get_my_shift_cover_state(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_shift_cover(uuid, date), public.accept_shift_cover(uuid), public.cancel_shift_cover(uuid),
  public.get_my_shift_cover_state(uuid) TO authenticated, service_role;
COMMENT ON FUNCTION public.request_shift_cover(uuid, date) IS '본인의 다가오는 근무를 대타 요청으로 올린다(같은 고용 형태 동료에게 알림). 요청 id';
COMMENT ON FUNCTION public.accept_shift_cover(uuid) IS '동료의 대타 요청을 수락한다(먼저 수락한 한 명만, 예외 두 줄 + 알림)';
COMMENT ON FUNCTION public.cancel_shift_cover(uuid) IS '수락 전 본인 대타 요청을 취소한다';
COMMENT ON FUNCTION public.get_my_shift_cover_state(uuid) IS '내 근무 탭 카드용: 내가 낸 요청(mine), 내가 받을 수 있는 요청(open_for_me)';

NOTIFY pgrst, 'reload schema';
COMMIT;
