-- 목적: 시작 = 끝(길이를 알 수 없는) 근무 시간을 서버에서도 받지 않는다(사용자 결정 2026-11-30, PR #159 후속).
--   앱은 내 스케줄 편집(checkShiftInput)에서 이미 막지만, 이전 앱·직접 API로 들어올 수 있었다.
--   끝 < 시작은 익일 근무로 허용한다(서버 QR 스케줄 비교와 같은 기준). 시간이 비어(NULL) 있는 행은 그대로 허용한다.
-- 정책 문서: docs/intent/탭-구조-뼈대와-익일-근무-표시.md 「A」, Notion 「기능 후보」 F5.
-- 선행 파일: 20260910_schedule_and_corrections.sql(employee_schedules·schedule_requests 생성).
-- 기존 자료(2026-11-30 원격 조회, 읽기만): employee_schedules 84행 중 start_time = end_time 0건,
--   schedule_requests 2행: days가 배열이 아닌 행 0건, 아래 시각 형식에 맞지 않는 값 0건, start_time = end_time 0건. 자료는 바꾸지 않는다.
-- 재실행: 함수는 CREATE OR REPLACE, 제약은 이름이 있으면 건너뛴다.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- schedule_requests.days(JSONB 배열) 안에 시작 = 끝인 요일이 없으면 true.
-- 시각은 'H:MM'·'HH:MM'·'HH:MM:SS'(끝은 24:00도 허용)만 받는다. 형식이 틀리면 false(같은 제약으로 거절)라서
--   'now' 같은 특수 입력이 time으로 해석되지 않고, 형 변환 오류(22007·22008) 대신 늘 23514로 거절된다.
--   형식을 먼저 확인한 값만 time으로 바꾸므로 결과가 입력에만 달려 CHECK에 쓸 수 있다(IMMUTABLE).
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
      AND (
        (d.day ->> 'start_time' IS NOT NULL AND d.day ->> 'start_time' !~ '^([01]?[0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$')
        OR (d.day ->> 'end_time' IS NOT NULL AND d.day ->> 'end_time' !~ '^(([01]?[0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?|24:00(:00)?)$')
        OR (d.day ->> 'start_time' ~ '^([01]?[0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$'
          AND d.day ->> 'end_time' ~ '^(([01]?[0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?|24:00(:00)?)$'
          AND (d.day ->> 'start_time')::time = (d.day ->> 'end_time')::time)
      )
  )
$$;
-- 순수 함수지만 익명 호출 노출을 줄인다. CHECK는 쓰는 역할의 권한으로 실행되므로 요청을 넣는 역할에는 남긴다.
REVOKE ALL ON FUNCTION public.schedule_days_have_no_same_time(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.schedule_days_have_no_same_time(jsonb) TO authenticated, service_role;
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
