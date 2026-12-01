-- 목적: 같은 직원의 승인 대기 스케줄 변경 신청을 한 건으로 제한한다(두 기기 동시 제출·응답 유실 재전송으로 쌓이는 중복 방지).
--   앱('내 스케줄')은 대기 중이면 새 요청을 막고, 23505는 '이미 승인 대기 중' 안내로 바꾼다(lib/services/schedule.ts).
-- 정책 문서: docs/intent/근무표-편집-화면.md(신청 처리), PR #167 교차검증 후속.
-- 선행 파일: 20260910_schedule_and_corrections.sql(schedule_requests 생성), 20261201131000_review_schedule_request_rpc.sql.
-- 자료 변경 없음. 이미 중복 대기 신청이 있거나, 직원 매장과 신청 매장이 엇갈려 누구도 처리할 수 없는 대기 신청이 있으면
--   자료를 고치지 않고 적용을 멈춘다(그 행이 대기 한 칸을 영구히 차지하므로. 정리 방식은 사람이 정한다).
-- 잠금: 검사 전에 SHARE 잠금을 먼저 잡아 검사와 인덱스 생성 사이에 중복이 끼어들지 않게 한다(쓰기만 잠깐 대기, 최대 5초).
-- 재실행: IF NOT EXISTS로 안전. 같은 이름의 다른 정의가 있으면 정의를 확인해 멈춘다.
BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE public.schedule_requests IN SHARE MODE;

DO $$
DECLARE dup integer; orphan integer;
BEGIN
  SELECT count(*) INTO dup FROM (
    SELECT employee_id FROM public.schedule_requests WHERE status = 'pending' GROUP BY employee_id HAVING count(*) > 1
  ) d;
  IF dup > 0 THEN
    RAISE EXCEPTION 'SCHEDULE_PENDING_DUPLICATES: 대기 신청이 여러 건인 직원 %명. 먼저 정리한 뒤 다시 적용하세요.', dup;
  END IF;
  SELECT count(*) INTO orphan FROM public.schedule_requests r
  WHERE r.status = 'pending'
    AND NOT EXISTS (SELECT 1 FROM public.employees e WHERE e.id = r.employee_id AND e.store_id = r.store_id);
  IF orphan > 0 THEN
    RAISE EXCEPTION 'SCHEDULE_PENDING_ORPHANS: 직원 매장과 엇갈린 대기 신청 %건. 먼저 정리한 뒤 다시 적용하세요.', orphan;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS schedule_requests_one_pending
  ON public.schedule_requests(employee_id) WHERE status = 'pending';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
    WHERE c.relname = 'schedule_requests_one_pending' AND i.indrelid = 'public.schedule_requests'::regclass
      AND i.indisunique AND i.indisvalid
      AND pg_get_indexdef(i.indexrelid) LIKE '%(employee_id) WHERE (status = ''pending''::text)'
  ) THEN
    RAISE EXCEPTION 'SCHEDULE_PENDING_INDEX_MISMATCH: schedule_requests_one_pending 정의가 다릅니다. 확인한 뒤 다시 적용하세요.';
  END IF;
END $$;

COMMIT;
