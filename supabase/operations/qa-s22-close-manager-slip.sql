-- QA-20261202-s22-close-slip · 래틀 데모 매장(QA fixture)의 QA 관리자 2026-11 가상 급여 명세 1행 추가
--
-- 목적: S22 급여 마감 화면 2·3단계를 시뮬레이터에서 확인한다. QA 점장 계정(QA 관리자)은 본인 명세가 없어
--   1단계('본인 급여는 사장님이 작성해요')에 머문다. 본인 명세 1행을 넣어 2단계(명세 살펴보기)와
--   3단계의 '점장 본인 명세는 사장님이 정산해요'(사용자 결정 2026-12-02, 질문함 #4)를 볼 수 있게 한다.
-- 승인: 사용자 2026-12-02 질문함 #5 답 'ㅇㅇ SQL로 넣어'(개발 DB QA 매장 가상 명세). 메인 세션 전달로 실행 위임.
-- 가상 자료: 금액은 전부 0원(QA 관리자 기본급 1원·11/25 입사 가상 조건), 정산 전, 계산 버전 'demo-not-for-settlement'.
-- 범위: payroll INSERT 1행만. 기존 명세·직원·근무·급여 이력은 바꾸지 않는다(덮어쓰기 없음).
-- 입력: owner_email에 래틀 데모 매장 소유자 계정 이메일을 넣는다(비우면 중단). 이 파일에 이메일을 저장·커밋하지 않는다.
-- 안전장치(하나라도 어긋나면 RAISE EXCEPTION으로 전체 되돌림):
--   매장 id·이름·setup_request_id·소유자 이메일 일치·삭제 안 됨 / QA 관리자 계정(rattle-qa-admin@example.com)의
--   qa_fixture가 이 매장 / 대상 직원 'QA 관리자'가 이 매장에 정확히 1명·재직·정규직·그 계정과 연결 /
--   대상 직원 행 잠금(FOR UPDATE) / INSERT 행 수 1.
-- 재실행: 같은 표시(work_note)의 2026-11 명세가 이미 있으면 바꾸지 않고 NOTICE만 낸다.
--   다른 2026-11 명세가 있으면 덮어쓰지 않고 중단한다.
-- 되돌리기: 같은 매장 가드를 둔 DO 블록에서, 대상 직원(QA 관리자)·year_month='2026-11'·work_note=(아래 note)·
--   calculation_version='demo-not-for-settlement'·is_settled=false인 행만 지우고 삭제 행 수가 1이 아니면 RAISE한다.
--   INSERT·DELETE는 payroll_work_history 감사 이력에 남는다.
-- 적용: 2026-12-02 20시경 Management API로 개발 DB에 1회 실행(사용자 질문함 #5 답 'ㅇㅇ SQL로 넣어').
--   재조회: 래틀 2026-11 명세 5행(그중 이 표시 1행), 기존 4행 금액·정산 상태 그대로, 정산 0건.
--   같은 매장의 다른 11월 정규직 명세도 스냅샷 없는 예전 형식이라 홈 손익 인건비 판정에 새 영향은 없다.
BEGIN;
DO $qa$
DECLARE
  owner_email text := NULL; -- 래틀 데모 매장 소유자 계정 이메일을 입력하세요.
  sid constant uuid := '7a771e00-1026-4000-8000-000000000001';
  marker constant uuid := '7a771e00-1026-4000-8000-000000000002';
  ym constant text := '2026-11';
  note constant text := 'QA-20261202-s22-close-slip · 가상 명세(정산용 아님)';
  qa_email constant text := 'rattle-qa-admin@example.com';
  eid uuid;
  existing record;
  n integer;
BEGIN
  IF nullif(btrim(owner_email), '') IS NULL THEN
    RAISE EXCEPTION 'owner_email에 래틀 데모 매장 소유자 계정 이메일을 입력하세요.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.stores s JOIN auth.users u ON u.id = s.owner_id
    WHERE s.id = sid AND s.name = '래틀' AND s.setup_request_id = marker AND s.deleted_at IS NULL
      AND lower(u.email) = lower(btrim(owner_email))
  ) THEN
    RAISE EXCEPTION '래틀 데모 매장을 찾지 못했습니다(id·이름·setup_request_id·소유자 불일치 또는 삭제됨). 아무것도 바꾸지 않습니다.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE email = qa_email AND raw_app_meta_data->>'qa_fixture' = sid::text) THEN
    RAISE EXCEPTION 'QA 관리자 계정의 qa_fixture가 이 매장이 아닙니다.';
  END IF;

  PERFORM 1 FROM public.employees WHERE store_id = sid AND name = 'QA 관리자' ORDER BY id FOR UPDATE;
  IF (SELECT count(*) FROM public.employees WHERE store_id = sid AND name = 'QA 관리자') <> 1 THEN
    RAISE EXCEPTION '대상 직원 QA 관리자가 정확히 1명이 아닙니다.';
  END IF;
  SELECT e.id INTO eid FROM public.employees e JOIN auth.users u ON u.id = e.user_id
  WHERE e.store_id = sid AND e.name = 'QA 관리자' AND e.is_active AND e.employment_type = 'regular' AND u.email = qa_email;
  IF eid IS NULL THEN
    RAISE EXCEPTION 'QA 관리자가 재직 정규직이 아니거나 QA 계정과 연결돼 있지 않습니다.';
  END IF;

  SELECT id, work_note INTO existing FROM public.payroll WHERE employee_id = eid AND year_month = ym;
  IF FOUND THEN
    IF existing.work_note = note THEN RAISE NOTICE '이미 넣었습니다. 바꾼 것 없음.'; RETURN; END IF;
    RAISE EXCEPTION '% QA 관리자 명세가 이미 있습니다. 덮어쓰지 않고 중단합니다.', ym;
  END IF;

  INSERT INTO public.payroll (store_id, employee_id, year_month, gross, taxable_base, national_pension, health_insurance,
    long_term_care, employment_insurance, income_tax, local_income_tax, withholding_tax, net_pay, is_settled,
    work_note, calculation_version)
  VALUES (sid, eid, ym, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, false, note, 'demo-not-for-settlement');
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN RAISE EXCEPTION 'INSERT 행 수가 1이 아닙니다(%).', n; END IF;
  RAISE NOTICE 'QA 관리자 % 가상 명세 1행을 넣었습니다.', ym;
END
$qa$;
COMMIT;
