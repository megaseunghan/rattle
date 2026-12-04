-- 관리자 SQL Editor 조회 전용. 개인 식별자·급여·외부 원문은 출력하지 않는다.
SELECT count(*) AS unlink_pending,
       count(*) FILTER(WHERE attempts>=8) AS unlink_needs_review,
       count(*) FILTER(WHERE created_at<now()-interval '1 hour') AS unlink_older_than_hour,
       min(created_at) AS oldest_unlink_job
FROM public.account_unlink_jobs;
SELECT count(*) AS unmatched_pos_installations FROM public.toss_pending_installations WHERE status='pending';
SELECT max(processed_at) AS last_completed_webhook FROM public.toss_webhook_events;
-- 이벤트가 없다는 사실만으로 장애로 판정하지 않는다. 설치/해제 이벤트는 매출 수집과 별개다.
-- 보유 기간 파기(20261204220000): 실패·남은 대상·실행 없음. 레시피 사진 삭제 미확인(20261204221000)은 그 매장 파기를 멈춘다.
-- 미리보기(dry-run) 개수 중 퇴사 5년 직원 행(employees_identity)·명세에 묶인 표는 최소값이다. 실제 실행에서는 같은 계정의 멤버 행·명세를
--   먼저 처리한 뒤 이어서 처리하므로 더 많아진다. 멤버 행 대상이 failed·backlog면 그 계정의 직원 행 가림·계정 연결 끊기도 함께 미뤄진다.
SELECT issue, count(*) AS targets, min(since) AS since FROM private.retention_purge_alerts GROUP BY issue;
-- issue: unknown·failed(24시간 넘게 미확인) / orphan(매장 없이 남은 사진, Storage에서 직접 정리) / confirmed_but_present(다음 실행에서 다시 삭제)
SELECT issue, count(*) AS store_file_purge_alerts, min(since) AS since FROM private.store_file_purge_alerts GROUP BY issue;
-- 복구 기한이 이틀 넘게 지났는데 남아 있는 삭제 매장(증빙·레시피 사진 삭제 단계가 안 돌거나 멈춤. 예: evidence-purge 재배포 누락).
-- 보유 기간이 지났는데 남은 인건비 반영 실패 기록: 관리자가 다시 반영하거나 정리해야 그날 기록과 그 직원의 퇴사 5년 이름 가림이 진행된다.
-- 보관 기간(5년)이 지났는데 처리 안 된 반영 실패 기록. 1년이 더 지나면 파기가 기다리지 않고 지운다(사용자 결정 12-05).
SELECT count(*) AS expired_failed_work_syncs, min(work_date) AS oldest_failed_work_date
FROM private.attendance_work_sync WHERE state = 'failed' AND work_date < date_trunc('month', (now() AT TIME ZONE 'Asia/Seoul')::date - interval '5 years');
SELECT count(*) AS overdue_deleted_stores, min(purge_after) AS oldest_purge_after
FROM public.stores WHERE deleted_at IS NOT NULL AND purge_after < now() - interval '2 days';
