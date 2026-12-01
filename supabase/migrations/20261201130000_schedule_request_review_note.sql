-- 목적: 스케줄 변경 신청을 반려할 때 사유를 남긴다(근무표 편집 SCHED, 반려 사유 필수 — 사용자 결정 2026-12-01 Q1).
--   직원은 '근무 요일 바꾸기 요청' 화면에서 마지막 반려 사유를 본다. 사유 필수 검사는 review_schedule_request RPC가 한다
--   (기존 반려 행은 사유가 없으므로 표 제약으로 강제하지 않는다).
-- 정책 문서: docs/intent/근무표-편집-화면.md 「Q1 SQL」 1번.
-- 선행 파일: 20260910_schedule_and_corrections.sql(schedule_requests 생성),
--   20261118140000_attendance_auto_apply.sql(guard_manager_self_attendance가 이미 review_note를 본인 심사 판정에 쓴다 — 그대로 둔다).
-- 자료 변경 없음(칸 추가만, 기본값 없음이라 표 다시 쓰기 없음). 재실행: IF NOT EXISTS·제약 이름 확인.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.schedule_requests ADD COLUMN IF NOT EXISTS review_note text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'schedule_requests_review_note_length_check'
    AND conrelid = 'public.schedule_requests'::regclass) THEN
    ALTER TABLE public.schedule_requests ADD CONSTRAINT schedule_requests_review_note_length_check
      CHECK (review_note IS NULL OR char_length(review_note) <= 500);
  END IF;
END $$;

COMMENT ON COLUMN public.schedule_requests.review_note IS '반려 사유(최대 500자). 승인·대기는 NULL';

COMMIT;
