-- 목적: 같은 직원의 승인 대기 스케줄 변경 신청을 한 건으로 제한한다(두 기기 동시 제출·응답 유실 재전송으로 쌓이는 중복 방지).
--   앱('내 스케줄')은 대기 중이면 새 요청을 막고, 23505는 '이미 승인 대기 중' 안내로 바꾼다(lib/services/schedule.ts).
-- 정책 문서: docs/intent/근무표-편집-화면.md(신청 처리), PR #167 교차검증 후속.
-- 선행 파일: 20260910_schedule_and_corrections.sql(schedule_requests 생성), 20261201131000_review_schedule_request_rpc.sql.
-- 자료 변경 없음. 이미 중복 대기 신청이 있으면 자료를 고치지 않고 적용을 멈춘다(정리 방식은 사람이 정한다).
-- 잠금: 작은 표의 인덱스 생성이라 짧은 SHARE 잠금(쓰기만 잠깐 대기). lock_timeout으로 오래 기다리지 않는다.
-- 재실행: IF NOT EXISTS로 안전.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
DECLARE dup integer;
BEGIN
  SELECT count(*) INTO dup FROM (
    SELECT employee_id FROM public.schedule_requests WHERE status = 'pending' GROUP BY employee_id HAVING count(*) > 1
  ) d;
  IF dup > 0 THEN
    RAISE EXCEPTION 'SCHEDULE_PENDING_DUPLICATES: 대기 신청이 여러 건인 직원 %명. 먼저 정리한 뒤 다시 적용하세요.', dup;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS schedule_requests_one_pending
  ON public.schedule_requests(employee_id) WHERE status = 'pending';

COMMIT;
