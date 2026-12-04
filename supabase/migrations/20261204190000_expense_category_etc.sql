-- 목적: 비용 분류에 '기타'를 더한다(사용자 결정 2026-12-04, 시안 확정 같은 날). 명절 수당·퇴직금 나눠 넣기·직원 식대처럼
--   고정비·공과금·마케팅·시설보수에 맞지 않는 돈을 넣는 곳이다. 무엇인지는 기존 필수 칸 name에 적는다(새 열 없음).
--   '기타'는 마케팅·시설보수·공과금처럼 그날 쓴 비용(변동비)이다. 반복 고정비·고정비 이월·고정비 쓰기 잠금과 무관하다.
-- 정책 문서: 노션 「비용·반복 고정비」 '시안 — 비용 기타 분류(확정 2026-12-04)'.
-- 바꾸는 것:
--   (1) expenses 분류 CHECK(20260602 인라인 제약)에 '기타' 추가. 이름을 모르므로 category 값을 검사하는 CHECK를 찾아 바꾼다.
--   (2) validate_expense_occurrence(최신 20261204140000) 분류 목록에 '기타' 추가.
--   (3) get_effective_expense_rows(20261105130000) 그달 비용 목록에 '기타' 포함 → get_daily_expense_series(일별 비용) 합계에 들어간다.
--   (4) get_financial_summaries_v2(20261127122000 + 20261127130000 보정) 변동비(variable) 합계에 '기타' 포함
--       → get_home_financial_summary(v2에 위임)·홈 손익·전체 매장에 들어간다.
--   옛 v1 get_financial_summaries(20261023120000)는 앱이 부르지 않아 그대로 둔다(나중에 v1을 지울 때 정리).
-- 방식: 이미 적용된 함수는 정의(pg_get_functiondef)에서 해당 조각만 바꿔 다시 만든다(시그니처·권한·search_path·SECURITY 그대로).
--   가드: 바꿀 조각이 정의 안에 정확히 1번 있어야 한다. 저장 검사 함수는 20261204140000 판(LEDGER_WRITE_DENIED 포함)이어야 한다
--   (앞선 판에 '기타'를 넣으면 뒤에 140000이 덮어써 '기타'가 빠진다). 아니면 EXPENSE_CATEGORY_ETC_BASE_CHANGED로 중단한다.
--   (원격 본문 md5는 이 작업에서 원격에 접속하지 않아 확인하지 못했다. 조각 1회 일치로 대신한다.)
-- 권한: RLS 정책·쓰기 역할 판정은 바꾸지 않는다('기타'는 다른 그날 비용과 같은 권한).
-- 기존 자료: 행을 바꾸지 않는다.
-- 잠금: 제약 교체는 expenses에 배타 잠금을 잡고 트랜잭션 끝까지 유지한다(같은 트랜잭션의 VALIDATE도 그 안에서 돈다, 표가 작아 짧다).
--   5초 안에 잠금을 못 잡으면 멈춘다(lock_timeout).
-- 선행 파일: 20260602_purchases_expenses, 20261105130000, 20261127122000, 20261127130000, 20261204140000.
-- 적용 순서: 이 파일 하나. '기타'를 쓰는 새 앱보다 먼저 적용해야 한다(먼저 안 하면 '기타' 저장이 EXPENSE_INPUT_INVALID로 막힌다).
-- 재실행: CHECK는 지우고 다시 건다. 함수 조각은 이미 바뀌었으면 옛 조각이 0번이라 가드에서 멈춘다(두 번 적용되지 않음).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- (1) 분류 CHECK
DO $check$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.expenses'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%category%' AND pg_get_constraintdef(oid) LIKE '%마케팅%'
  LOOP
    EXECUTE format('ALTER TABLE public.expenses DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $check$;
ALTER TABLE public.expenses ADD CONSTRAINT expenses_category_check
  CHECK (category IN ('마케팅','고정비','시설보수','공과금','기타')) NOT VALID;
ALTER TABLE public.expenses VALIDATE CONSTRAINT expenses_category_check;

-- (2)~(4) 이미 적용된 함수 조각 바꾸기
DO $swap$
DECLARE def text; old_part text; new_part text;
BEGIN
  def := pg_get_functiondef('public.validate_expense_occurrence()'::regprocedure);
  old_part := 'NEW.category NOT IN (''고정비'',''마케팅'',''시설보수'',''공과금'')';
  new_part := 'NEW.category NOT IN (''고정비'',''마케팅'',''시설보수'',''공과금'',''기타'')';
  IF (length(def) - length(replace(def, old_part, ''))) / length(old_part) <> 1 OR position('LEDGER_WRITE_DENIED' IN def) = 0 THEN
    RAISE EXCEPTION 'EXPENSE_CATEGORY_ETC_BASE_CHANGED';
  END IF;
  EXECUTE replace(def, old_part, new_part);

  def := pg_get_functiondef('public.get_effective_expense_rows(uuid,text)'::regprocedure);
  old_part := 'e.category IN (''마케팅'',''시설보수'',''공과금'') AND e.year_month=p_year_month';
  new_part := 'e.category IN (''마케팅'',''시설보수'',''공과금'',''기타'') AND e.year_month=p_year_month';
  IF (length(def) - length(replace(def, old_part, ''))) / length(old_part) <> 1 THEN RAISE EXCEPTION 'EXPENSE_CATEGORY_ETC_BASE_CHANGED'; END IF;
  EXECUTE replace(def, old_part, new_part);

  def := pg_get_functiondef('public.get_financial_summaries_v2(uuid[],text[],boolean)'::regprocedure);
  old_part := 'e.category IN (''마케팅'',''시설보수'',''공과금'') GROUP BY q.sid,q.ym';
  new_part := 'e.category IN (''마케팅'',''시설보수'',''공과금'',''기타'') GROUP BY q.sid,q.ym';
  IF (length(def) - length(replace(def, old_part, ''))) / length(old_part) <> 1 THEN RAISE EXCEPTION 'EXPENSE_CATEGORY_ETC_BASE_CHANGED'; END IF;
  EXECUTE replace(def, old_part, new_part);
END $swap$;

COMMENT ON CONSTRAINT expenses_category_check ON public.expenses IS
  '비용 분류. 기타 = 네 분류에 맞지 않는 그날 비용(무엇인지는 name), 2026-12-04';

NOTIFY pgrst, 'reload schema';
COMMIT;
