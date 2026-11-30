-- 목적: 시작 = 끝(길이를 알 수 없는) 근무 시간을 서버에서도 받지 않는다(사용자 결정 2026-11-30, PR #159 후속).
--   앱은 내 스케줄 편집(checkShiftInput)에서 이미 막지만, 이전 앱·직접 API로 들어올 수 있었다.
--   끝 < 시작은 익일 근무로 허용한다(서버 QR 스케줄 비교와 같은 기준). 시간이 비어(NULL) 있는 행은 그대로 허용한다.
-- 정책 문서: docs/intent/탭-구조-뼈대와-익일-근무-표시.md 「A」, Notion 「기능 후보」 F5.
-- 선행 파일: 20260910_schedule_and_corrections.sql(employee_schedules·schedule_requests 생성).
-- 기존 자료(2026-11-30 원격 조회): employee_schedules 84행 중 start_time = end_time 0건,
--   schedule_requests.days 안 start_time = end_time 0건. 자료는 바꾸지 않는다.
-- 재실행: 함수는 CREATE OR REPLACE, 제약은 이름이 있으면 건너뛴다.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- schedule_requests.days(JSONB 배열) 안에 시작 = 끝인 요일이 없으면 true. 시간을 읽지 못하는 값은 형 변환 오류로 거절된다.
-- CHECK에서 쓰므로 IMMUTABLE이고, 요청을 넣는 역할(authenticated)이 실행할 수 있어야 한다.
CREATE OR REPLACE FUNCTION public.schedule_days_have_no_same_time(days jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT pg_catalog.jsonb_typeof(days) <> 'array' OR NOT EXISTS (
    SELECT 1
    FROM pg_catalog.jsonb_array_elements(days) AS d(day)
    WHERE pg_catalog.jsonb_typeof(d.day) = 'object'
      AND d.day ->> 'start_time' IS NOT NULL
      AND d.day ->> 'end_time' IS NOT NULL
      AND (d.day ->> 'start_time')::time = (d.day ->> 'end_time')::time
  )
$$;
COMMENT ON FUNCTION public.schedule_days_have_no_same_time(jsonb) IS '스케줄 변경 요청에 시작 = 끝인 요일이 없는지(익일 근무는 허용)';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employee_schedules_start_end_differ_check' AND conrelid = 'public.employee_schedules'::regclass) THEN
    ALTER TABLE public.employee_schedules ADD CONSTRAINT employee_schedules_start_end_differ_check
      CHECK (start_time IS NULL OR end_time IS NULL OR start_time <> end_time);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'schedule_requests_start_end_differ_check' AND conrelid = 'public.schedule_requests'::regclass) THEN
    ALTER TABLE public.schedule_requests ADD CONSTRAINT schedule_requests_start_end_differ_check
      CHECK (public.schedule_days_have_no_same_time(days));
  END IF;
END $$;

COMMENT ON CONSTRAINT employee_schedules_start_end_differ_check ON public.employee_schedules IS '시작 = 끝 근무 불가. 끝 < 시작은 익일 근무';
COMMENT ON CONSTRAINT schedule_requests_start_end_differ_check ON public.schedule_requests IS '요청한 요일 중 시작 = 끝 불가. 끝 < 시작은 익일 근무';

COMMIT;
