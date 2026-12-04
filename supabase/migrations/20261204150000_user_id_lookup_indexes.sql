-- 목적: 권한 판정이 사용자 기준으로 찾는 표에 user_id 인덱스를 둔다(검토 묶음 1-3, 아키텍처 보고서 A5 HIGH·A10 LOW, 2026-12-04).
--   rls.candidate_store_ids()·rls.my_employee_keys()(20261202235000_rls_store_ids_initplan.sql)는 요청마다
--   store_members·employees·private.store_managers를 user_id로 찾는데, 지금 인덱스는 모두 store_id로 시작해 표 전체를 훑는다.
--   로컬 PGlite 측정(매장 5,000·멤버 3만): 권한 판정 1회 약 6ms → 0.3ms, 직원 목록 11.5ms → 0.7ms.
--   첫 갈래인 stores.owner_id는 일반 인덱스가 없어 여전히 표를 훑는다(이번 요청 범위 밖, 매장 수가 적어 지금은 영향이 작다).
--   근무 변경 이력(payroll_daily_work_history)은 store_id+employee_id+work_date로 찾는데(lib/services/dailyWork.ts) 기본 키 인덱스뿐이다.
--   알림 배지(검토 묶음 1-1)는 이제 '안 읽은 알림 수'만 센다(store_id = ? AND is_read = false). 지금 인덱스(store_id, created_at)로는
--   읽은 알림까지 모두 훑고 행마다 RLS를 계산한다(로컬 측정: 2년 치 7,300건이면 약 200ms). 안 읽은 행만 담는 부분 인덱스로 그만큼만 본다
--   (로컬에서 값을 직접 넣은 조회 기준. 개발 DB 적용 뒤 PostgREST가 보내는 형태로 EXPLAIN을 한 번 확인한다. 못 쓰면 기존 인덱스로 돌아갈 뿐이다).
-- 겹침 확인(로컬 최종 스키마 기준): store_members(store_id,user_id) UNIQUE, employees(store_id,user_id) WHERE user_id IS NOT NULL UNIQUE,
--   private.store_managers(store_id) PK뿐이다. user_id로 시작하는 인덱스는 없다. 이력 표는 PK(id)뿐이다.
--   notifications는 idx_notifications_store_created(store_id, created_at DESC)와 attendance_* 부분 인덱스뿐이다(is_read 조건 인덱스 없음).
-- 선행 파일: 20261117150000_role_model_core.sql(private.store_managers), 20261027011000_daily_work_snapshots.sql(이력 표),
--   20261202235000_rls_store_ids_initplan.sql(이 인덱스를 쓰는 판정 함수). 이 파일 다음: 20261204151000, 20261204152000(서로 독립).
-- 잠금: CREATE INDEX(CONCURRENTLY 아님)는 만드는 동안 표 쓰기를 막는다(SHARE 잠금, 읽기는 됨). 출시 전이라 표가 수천 행 이하라
--   몇 ms~수십 ms다(알림 표도 매장당 수천 행 이하). 표가 커진 뒤 다시 만들 일이 생기면 트랜잭션 밖에서 CONCURRENTLY로 한다.
-- 자료 보존: 인덱스만 더한다. 행·권한·정책은 바꾸지 않는다. 재실행 안전: IF NOT EXISTS.
-- 되돌림: DROP INDEX IF EXISTS 로 다섯 인덱스만 지우면 된다(다른 객체가 의존하지 않음).
BEGIN;
CREATE INDEX IF NOT EXISTS store_members_user_id ON public.store_members(user_id);
CREATE INDEX IF NOT EXISTS employees_user_id ON public.employees(user_id) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS store_managers_user_id ON private.store_managers(user_id);
CREATE INDEX IF NOT EXISTS payroll_daily_work_history_employee_date
  ON public.payroll_daily_work_history(employee_id, work_date, changed_at DESC);
CREATE INDEX IF NOT EXISTS notifications_store_unread
  ON public.notifications(store_id) WHERE is_read = false;
COMMIT;
