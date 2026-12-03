-- 목적: 매장의 돈·세금 기준 칸을 사장님만 바꾸게 서버에서 막는다(권한 표 「손익·매장·기타」, 사용자 확정 2026-12-03).
--   지금 stores_update 정책은 관리자(사장·점장)에게 행 전체 수정을 열어 두고, 마저 채우기 가드(private.guard_store_fill_owner)는
--   급여일·지급 규칙·직원 수 구간·사업자 형태·부가세·4대보험·산재 업종만 사장님 전용으로 막는다.
--   이 파일은 같은 가드 함수에 아래 칸을 더한다(정책·트리거는 그대로, 함수 본문만 교체).
--   1) 사업자번호(business_number), 수습 기준(default_probation_months·default_probation_rate):
--      기존 마저 채우기 칸과 같이 사장님이 아니면 막는다. auth.uid() 없는 세션(SQL 편집기·service_role)도 막힌다(기존 동작과 같음).
--      사업자번호는 토스 웹훅이 POS 가맹점을 자동 연결하는 기준이라 점장이 바꾸면 다른 가맹점이 이 매장에 연결될 수 있다.
--   2) POS 연결 번호(toss_merchant_id): 연결은 토스 웹훅(process_toss_webhook, service_role로 실행되어 auth.uid()가 없음)만 한다.
--      로그인한 사람은 사장님이 연결을 비우는 것(NULL)만 할 수 있다. 점장은 비우지도 못하고, 사장님도 다른 가맹점 번호를 직접
--      넣지 못한다(toss-proxy가 '연결 번호가 같은 매장의 사장'에게 그 가맹점 주문을 열어 주므로, 직접 넣으면 남의 POS 자료를 읽게 됨).
--      매장을 만들 때(INSERT)도 로그인한 사람은 연결 번호를 넣지 못한다(새 트리거 guard_store_pos_link_insert).
--      앱은 이 칸을 직접 쓰지 않는다(연결 화면은 상태만 조회). 오류 코드 STORE_POS_LINK_SERVER_ONLY(42501).
--   남는 위험(후속 과제, 이 파일 범위 밖): 사장님이 자기 매장 사업자번호를 남의 번호로 바꾸면 웹훅이 사업자번호 하나만 맞을 때
--      그 가맹점을 자동 연결할 수 있다(20261020_03 matches=1). 웹훅 자동 연결에 가맹점 확인 단계를 넣는 작업으로 따로 다룬다.
--   점장이 계속 바꿀 수 있는 칸(이름·주소·일 정산 시간·24시간 영업·분류 등)은 그대로다.
--   오류 코드는 기존 STORE_FILL_OWNER_REQUIRED(42501)를 같이 쓴다(앱 updateStoreFill이 '사장님만 바꿀 수 있어요.'로 바꿔 보여 준다).
-- 정책 문서: docs/intent/점장-권한.md 「판단 원칙」 2(나)·「손익·매장·기타」·「어긋나는 PR·파일」 main 서버 항목.
-- 선행 파일: 20261127133000_store_fill_and_setup_v2.sql(가드 함수·트리거), 20261127130000_probation_rate.sql(수습 기준 칸),
--   20261020_03_webhook_transaction.sql(웹훅의 toss_merchant_id 연결·해제), 20261117150000_role_model_core.sql(stores_update 정책).
-- 가드: 교체 전 함수 본문(md5)이 133000 적용본 또는 이 파일의 본문이어야 한다. 다르면 STORE_OWNER_COLUMNS_BASE_CHANGED로 멈춘다
--   (원격에서 따로 고친 본문을 덮어쓰지 않게). 멈추면 원격 정의를 조회해 이 파일과 비교한다.
-- 잠금: 가드 함수는 본문만 바꾼다. INSERT 트리거는 CREATE OR REPLACE TRIGGER라 처음·재실행 모두 stores에 짧은
--   SHARE ROW EXCLUSIVE 잠금만 잡는다(lock_timeout 5초).
--   기존 매장·직원 자료는 바꾸지 않는다.
-- 재실행: 본문이 이미 이 파일과 같으면 같은 정의로 다시 덮어쓴다. INSERT 트리거도 같은 정의로 교체(결과 동일).
-- 검사: scripts/validate-store-owner-columns-sql.mjs (npm run test:sql).
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $guard$
DECLARE current_md5 text;
BEGIN
  SELECT md5(prosrc) INTO current_md5 FROM pg_proc WHERE oid = 'private.guard_store_fill_owner()'::regprocedure;
  IF current_md5 IS NULL OR current_md5 NOT IN ('4b3604f20c1196ce3fd4ea8ee054554a', '4e6b0c30b60a908aabe7b2c641f46749') THEN
    RAISE EXCEPTION 'STORE_OWNER_COLUMNS_BASE_CHANGED';
  END IF;
END $guard$;

CREATE OR REPLACE FUNCTION private.guard_store_fill_owner() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE caller uuid := (SELECT auth.uid());
BEGIN
  -- 돈·세금 기준 칸: 사장님만(로그인 없는 세션도 막음).
  IF (NEW.payroll_close_day IS DISTINCT FROM OLD.payroll_close_day
      OR NEW.payday_month_offset IS DISTINCT FROM OLD.payday_month_offset
      OR NEW.payday_day IS DISTINCT FROM OLD.payday_day
      OR NEW.payday_holiday_rule IS DISTINCT FROM OLD.payday_holiday_rule
      OR NEW.headcount_class IS DISTINCT FROM OLD.headcount_class
      OR NEW.business_entity_type IS DISTINCT FROM OLD.business_entity_type
      OR NEW.vat_type IS DISTINCT FROM OLD.vat_type
      OR NEW.social_insurance_enrolled IS DISTINCT FROM OLD.social_insurance_enrolled
      OR NEW.industrial_accident_industry IS DISTINCT FROM OLD.industrial_accident_industry
      OR NEW.business_number IS DISTINCT FROM OLD.business_number
      OR NEW.default_probation_months IS DISTINCT FROM OLD.default_probation_months
      OR NEW.default_probation_rate IS DISTINCT FROM OLD.default_probation_rate)
    AND caller IS DISTINCT FROM OLD.owner_id THEN
    RAISE EXCEPTION 'STORE_FILL_OWNER_REQUIRED' USING ERRCODE = '42501';
  END IF;
  -- POS 연결 번호: 연결은 토스 웹훅(로그인 없음)만. 로그인한 사람은 사장님이 비우는 것만.
  IF NEW.toss_merchant_id IS DISTINCT FROM OLD.toss_merchant_id AND caller IS NOT NULL
    AND (NEW.toss_merchant_id IS NOT NULL OR caller IS DISTINCT FROM OLD.owner_id) THEN
    RAISE EXCEPTION 'STORE_POS_LINK_SERVER_ONLY' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.guard_store_fill_owner() FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON FUNCTION private.guard_store_fill_owner() IS
  '매장 돈·세금 기준 칸(급여일·지급 규칙·직원 수·사업자 형태·부가세·4대보험·산재 업종·사업자번호·수습 기준)은 사장님만, POS 연결 번호는 웹훅만 연결하고 로그인한 사람은 사장님이 비우기만. 권한 표 2026-12-03';

-- 매장 만들기(INSERT)에서 로그인한 사람이 POS 연결 번호를 넣지 못하게 한다. 매장 만들기 함수(v1·v2)는 이 칸을 넣지 않는다.
CREATE OR REPLACE FUNCTION private.guard_store_pos_link_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.toss_merchant_id IS NOT NULL AND (SELECT auth.uid()) IS NOT NULL THEN
    RAISE EXCEPTION 'STORE_POS_LINK_SERVER_ONLY' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.guard_store_pos_link_insert() FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE TRIGGER guard_store_pos_link_insert BEFORE INSERT ON public.stores
  FOR EACH ROW EXECUTE FUNCTION private.guard_store_pos_link_insert();

COMMIT;
