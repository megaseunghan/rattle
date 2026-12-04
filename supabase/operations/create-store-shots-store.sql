-- QA-20261204-STORE-SHOTS · 스토어 미리보기 촬영 전용 가상 매장 '하루키친' 만들기(가상 자료만)
--
-- 목적: 1.1.0 App Store·Google Play 미리보기 이미지를 찍을 매장. 기존 '래틀' 데모 매장은 12월 자료가 없어
--   홈·손익이 '확인 필요'로 보여서, 촬영 당일 기준으로 자료가 꽉 찬 매장을 새로 만든다(사용자 결정 2026-12-04).
-- 정책: AGENTS.md 「DB·서버」 supabase/operations 규칙, 「불완전 자료·계산」(미확인을 0원으로 만들지 않음 → 자료를 채워 맞춘다).
--   POS는 연결하지 않는다(우리 매장 한정 결정 2026-12-02). 외부 API·푸시·메일 없음.
-- 선행: 개발 DB에 마이그레이션 20261204190000_expense_category_etc.sql까지 적용(기타 비용 분류),
--   create-rattle-screenshot-store.sql로 만든 '래틀' 데모 매장이 있어야 한다(개발 DB인지 확인하는 표지로만 읽음).
--
-- ★ 촬영 직전(10:15 이후)에 적용한다. '오늘'(한국 시각)을 기준으로 직전 2개월 1일부터 실행 시각까지 자료를 만든다.
--   서버는 미래 시각 출퇴근을 받지 않아 실행 시각 이후 근무는 비어 있다(10:15 이후면 정규직은 '근무 중').
--   하루 이상 지나 찍으면 그 사이 날짜는 매출·출퇴근이 비어 보인다. 파트타이머 3명 모두 그달 퇴근까지 끝난 근무일이
--   하루 이상 있어야 한다(달 시작 요일에 따라 최대 5일까지 안 됨). 아니면 인건비가 '확인 필요'라 손익 검산에서 중단된다.
-- 홈 알림: 이번 달 고정비는 반복 규칙이라 홈에 'O월 고정비가 아직 등록되지 않았어요' 카드가 뜬다(앱이 규칙을 안 봄,
--   lib/services/homeAlerts.ts). 촬영 전에 앱에서 그 카드를 닫는다(소유자 본인 숨김 기록만 생김).
--
-- 범위(새 가상 매장 안에서만 쓴다. 다른 매장·계정·기존 자료는 읽기만 하고 바꾸지 않는다):
--   - stores 1행(고정 id·setup_request_id 표지, 마저 채우기 4묶음 모두 채움 → 홈 '마저 채우기' 알림 안 뜸)
--   - store_home_workflows 1행, 재료 14개(묶음 단위 3개·부족 2개), 레시피 8개(만드는 법 2개)
--   - 가상 직원 6명(정규직 3·파트타이머 3, 실제 사람 아님, 전화·계좌 없음)·최초 급여 이력·요일 근무표
--   - 근무 변경 신청 대기 1건(홈 알림 카드용)
--   - 매출(수기 일 마감) 매일, 매입 3일마다(앱의 create_purchase_entry로 공급처별 1건)
--   - 비용: 지난달까지 월 고정비·공과금·마케팅·시설보수, 이번 달은 반복 고정비 규칙(save_recurring_fixed_expense)
--     + 공과금·마케팅·기타(이름 칸 사용)
--   - 급여 명세: 지난 2개월(정산 확정). 이번 달은 정규직 = 급여 이력, 파트타이머 = 출퇴근 → 일별 근무 자동 반영
--   - 출퇴근: 이번 달 1일 ~ 실행 시각, 관리자 수기 기록 경로(record_manual_attendance, 사유에 실행 ID)
--     → 파트타이머는 서버가 일별 근무를 자동 반영(qr_auto 경로와 같은 함수)
--     지난 날짜 출근을 넣는 순간 생기는 '퇴근 기록이 없어요' 알림(퇴근을 넣으면 해결됨)은 이 매장 범위에서 지운다.
--   - 청소 체크리스트 항목 9개·최근 7일 기록
--   만들지 않는 것: Auth 계정·직원 로그인 계정, 매장 멤버 승인, 출퇴근 휴대폰·매장폰 등록, 증빙 파일, 알림 발송, POS 자료.
--
-- 촬영 계정: 기존 QA 사장 계정을 이 매장 소유자로 쓴다(새 자격증명 없음). owner_email에 그 계정 이메일을 넣고 실행한다.
--   이 파일에 이메일을 저장·커밋하지 않는다. 홈 인사말에 그 계정의 프로필 이름이 '○○님'으로 나온다.
--
-- 안전장치(하나라도 어긋나면 RAISE EXCEPTION으로 전체 되돌림):
--   owner_email 비어 있음 / 그 이메일 계정이 정확히 1개가 아님 / 개발 DB 표지('래틀' 데모 매장 고정 id·이름·표지) 없음 /
--   같은 id·setup_request_id 매장이 이미 있음(삭제 대기 포함) / 같은 소유자에게 같은 이름 매장이 이미 있음 /
--   선행 마이그레이션 없음('기타' 비용 분류) /
--   매입 합계·재고 목표·급여 합계 불일치 / 출퇴근 반영 실패·대기 / 지난 2개월 정산 확정 안 됨 /
--   손익 함수(get_financial_summaries_v2, 앱과 같은 계산)로 본 어느 달이든 인건비·영업이익이 '확인 필요'(NULL).
-- 재실행: 이미 만들어졌으면 '이미 있음'으로 중단한다(아무것도 바꾸지 않음). 다시 만들려면 아래 '지우는 방법' 뒤에.
-- 지우는 방법: 소유자 계정으로 앱 → 더보기 → 매장 관리 → 매장 정보 → 매장 삭제(7일 소프트 삭제 뒤 매일 12:17 KST 자동 파기,
--   20261114120000_store_soft_delete.sql·20261114121000_store_purge_schedule.sql). 고정 id라 파기 전에는 다시 만들 수 없다.
-- 촬영 뒤 남는 것(이 매장 범위만): 오늘 출근만 있는 기록은 16시간 뒤 5분 주기 작업이 '퇴근 기록이 없어요' 알림을 만든다.
--   촬영이 끝나면 매장을 삭제하거나, 남겨 둘 거면 이 알림이 생긴다는 것을 알고 둔다.
-- 개발 DB 표지: '래틀' 데모 매장이 파기되면 이 스크립트는 실행되지 않는다(그때는 표지 조건을 다시 정한다).
-- 운영 합산: 이 매장은 가상 자료다. 운영 통계·손익 이전 작업에서 setup_request_id 표지로 제외한다.
-- 적용: 작성·검토만 했다(2026-12-04). 원격 적용은 사용자 승인 후 Supabase SQL Editor에서 전체 실행.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $shots$
DECLARE
  owner_email text := NULL; -- 촬영에 쓸 기존 QA 사장 계정 이메일을 입력하세요(커밋 금지).
  store_name constant text := '하루키친';
  run_id constant text := 'QA-20261204-STORE-SHOTS';
  sid constant uuid := '5a075e00-1204-4000-8000-000000000001';
  marker constant uuid := '5a075e00-1204-4000-8000-000000000002';
  dev_store constant uuid := '7a771e00-1026-4000-8000-000000000001';      -- 개발 DB 표지('래틀' 데모)
  dev_marker constant uuid := '7a771e00-1026-4000-8000-000000000002';
  now_kst timestamp := now() AT TIME ZONE 'Asia/Seoul';
  today date := (now() AT TIME ZONE 'Asia/Seoul')::date;
  this_month date := date_trunc('month', now() AT TIME ZONE 'Asia/Seoul')::date;
  first_month date := (date_trunc('month', now() AT TIME ZONE 'Asia/Seoul') - interval '2 months')::date;
  owner_uid uuid; n integer;
  d date; m date; ym text; r record; e record; s record;
  eid uuid; iid uuid; rid uuid; total numeric; gross numeric; deduction numeric; minutes integer;
  revenue numeric; seq integer := 0; rows jsonb; at_in timestamptz; at_out timestamptz; src uuid;
BEGIN
  -- 1) 입력·대상 확인
  IF nullif(btrim(owner_email), '') IS NULL THEN RAISE EXCEPTION 'owner_email에 촬영용 QA 사장 계정 이메일을 입력하세요.'; END IF;
  SELECT count(*), (array_agg(u.id))[1] INTO n, owner_uid FROM auth.users u WHERE lower(u.email) = lower(btrim(owner_email));
  IF n <> 1 THEN RAISE EXCEPTION '이 이메일 계정이 정확히 1개가 아닙니다(%개). 새 계정은 만들지 않습니다.', n; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.stores WHERE id = dev_store AND name = '래틀' AND setup_request_id = dev_marker) THEN
    RAISE EXCEPTION '개발 DB 표지(래틀 데모 매장)가 없습니다. 개발 DB가 맞는지 확인하세요. 아무것도 만들지 않습니다.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'expenses_category_check' AND pg_get_constraintdef(oid) LIKE '%기타%') THEN
    RAISE EXCEPTION '선행 마이그레이션(20261204190000_expense_category_etc.sql)이 적용되지 않았습니다.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.stores WHERE id = sid OR setup_request_id = marker) THEN
    RAISE EXCEPTION '% 촬영 매장이 이미 있습니다(삭제 대기 포함). 중복 생성하지 않습니다.', store_name;
  END IF;
  IF EXISTS (SELECT 1 FROM public.stores WHERE owner_id = owner_uid AND name = store_name) THEN
    RAISE EXCEPTION '이 계정에 같은 이름(%)의 매장이 이미 있습니다. 덮어쓰지 않습니다.', store_name;
  END IF;

  -- 트리거·서버 함수의 작성자/관리자 검사용 트랜잭션 내부 인증 문맥(소유자 본인으로 실행한 것과 같게).
  PERFORM set_config('request.jwt.claim.sub', owner_uid::text, true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', owner_uid, 'role', 'authenticated')::text, true);

  -- 2) 매장. 마저 채우기 4묶음(급여일·직원 수·사업자·보험)을 채워 홈 '마저 채우기' 알림이 뜨지 않게 한다.
  INSERT INTO public.stores(id, owner_id, name, categories, purchase_categories, purchase_types, closing_time,
    labor_ratio_target, cogs_ratio_target, financial_share_scope, pos_setup_choice, setup_request_id,
    payroll_close_day, payday_month_offset, payday_day, payday_holiday_rule, headcount_class,
    business_entity_type, vat_type, social_insurance_enrolled, industrial_accident_industry, is_open_24h)
  VALUES (sid, owner_uid, store_name, '["식자재","주류","비품","소모품"]', ARRAY['식자재','주류','비품','소모품'], ARRAY['수기'],
    '00:00', 30, 35, 'none', 'later', marker,
    0, 1, 10, 'before', 'five_or_more', 'individual', 'general', true, 'retail_food_lodging', false);
  INSERT INTO public.store_home_workflows(store_id, configuration) VALUES (sid,
    '{"open":["open_check","stock","schedule"],"business":["stock_edit","purchase","recipes","weekday_check"],"close":["close_check","sales","expenses"]}');

  -- 3) 재료. 처음 재고 0으로 넣고 매입을 반영한 뒤 마지막에 실사 수량(target)으로 맞춘다.
  CREATE TEMP TABLE shots_ingredients(name text PRIMARY KEY, id uuid, category text, unit text, target numeric, minimum numeric,
    price numeric, supplier text, buy numeric, pack_size numeric, pack_label text) ON COMMIT DROP;
  INSERT INTO shots_ingredients(name, category, unit, target, minimum, price, supplier, buy, pack_size, pack_label) VALUES
    ('한우 채끝','식자재','g',2400,3000,52,'바른축산',6000,NULL,NULL),
    ('닭다리살','식자재','g',9000,4000,12,'바른축산',10000,NULL,NULL),
    ('파스타면','식자재','g',18000,5000,4,'오늘식자재',10000,NULL,NULL),
    ('생크림','식자재','ml',6000,3000,7,'오늘식자재',6000,1000,'팩'),
    ('토마토소스','식자재','g',12000,4000,5,'오늘식자재',8000,NULL,NULL),
    ('샐러드 채소','식자재','g',1800,2500,9,'초록농장',6000,NULL,NULL),
    ('아보카도','식자재','개',30,12,1800,'초록농장',30,NULL,NULL),
    ('블렌드 원두','식자재','g',7000,2000,28,'모닝로스터스',3000,1000,'봉지'),
    ('우유','식자재','ml',14000,4000,3,'오늘식자재',12000,1000,'팩'),
    ('레몬','식자재','개',40,15,800,'초록농장',30,NULL,NULL),
    ('하우스 와인','주류','ml',9000,4500,18,'소담주류',4500,750,'병'),
    ('크래프트 맥주','주류','병',72,24,2800,'소담주류',36,NULL,NULL),
    ('테이크아웃 컵','비품','개',600,200,120,'하루패키지',300,NULL,NULL),
    ('포장 용기','소모품','개',260,100,350,'하루패키지',200,NULL,NULL);
  FOR r IN SELECT * FROM shots_ingredients LOOP
    INSERT INTO public.ingredients(store_id, name, category, unit, current_stock, min_stock, last_price, pack_size, pack_label)
    VALUES (sid, r.name, r.category, r.unit, 0, r.minimum, r.price, r.pack_size, r.pack_label) RETURNING id INTO iid;
    UPDATE shots_ingredients SET id = iid WHERE name = r.name;
  END LOOP;

  -- 4) 레시피. 원가 = 연결 재료 수량 × 단가.
  FOR r IN SELECT * FROM (VALUES
    ('채끝 스테이크','메인',34000,'{"한우 채끝":180,"샐러드 채소":60}', ARRAY['채끝을 실온에 20분 두기','센 불에 앞뒤 2분씩 굽기','5분 쉬었다가 썰어 내기']),
    ('크림 치킨 파스타','메인',18000,'{"닭다리살":100,"파스타면":120,"생크림":100}', ARRAY['면을 8분 삶기','닭을 굽고 생크림을 붓기','면을 넣고 1분 졸이기']),
    ('토마토 파스타','메인',16000,'{"파스타면":120,"토마토소스":180}', NULL::text[]),
    ('아보카도 샐러드','샐러드',14000,'{"샐러드 채소":160,"아보카도":1}', NULL::text[]),
    ('아메리카노','커피',4500,'{"블렌드 원두":18}', NULL::text[]),
    ('카페라테','커피',5500,'{"블렌드 원두":18,"우유":180}', NULL::text[]),
    ('레몬에이드','음료',6500,'{"레몬":1}', NULL::text[]),
    ('하우스 와인','주류',9000,'{"하우스 와인":150}', NULL::text[])
  ) v(name, category, price, parts, steps) LOOP
    INSERT INTO public.recipes(store_id, name, category, selling_price, steps)
    VALUES (sid, r.name, r.category, r.price, coalesce(r.steps, '{}'::text[])) RETURNING id INTO rid;
    INSERT INTO public.recipe_ingredients(recipe_id, ingredient_id, quantity, unit)
      SELECT rid, i.id, p.value::numeric, i.unit FROM jsonb_each_text(r.parts::jsonb) p JOIN shots_ingredients i ON i.name = p.key;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> (SELECT count(*) FROM jsonb_object_keys(r.parts::jsonb)) THEN RAISE EXCEPTION '레시피 % 재료 연결 수가 맞지 않습니다.', r.name; END IF;
    SELECT sum(p.value::numeric * i.price) INTO total FROM jsonb_each_text(r.parts::jsonb) p JOIN shots_ingredients i ON i.name = p.key;
    UPDATE public.recipes SET cost = total, margin_rate = round((r.price - total) / r.price * 100, 2) WHERE id = rid;
  END LOOP;

  -- 5) 가상 직원 6명. 입사일 = 자료 시작일(그 전 달에 급여 조건만 생겨 '확인 필요'가 되지 않게).
  --    근무표: 정규직 10:00~19:00(쉬는 요일 2일), 파트타이머 저녁 17:00~21:00(화요일 포함 4일), 점심 11:00~15:00 월·수.
  --    파트타이머는 사업소득 3.3%(income_type=freelancer)로 둬 명세의 원천징수와 소득 구분을 맞춘다.
  CREATE TEMP TABLE shots_staff(name text PRIMARY KEY, id uuid, kind text, salary numeric, rate numeric,
    work_days int[], start_t time, end_t time) ON COMMIT DROP;
  INSERT INTO shots_staff(name, kind, salary, rate, work_days, start_t, end_t) VALUES
    ('한소율','regular',3300000,NULL,ARRAY[0,3,4,5,6],'10:00','19:00'),
    ('오지훈','regular',2900000,NULL,ARRAY[1,2,5,6,0],'10:00','19:00'),
    ('문채원','regular',2700000,NULL,ARRAY[1,2,3,4,6],'10:00','19:00'),
    ('강민준','part_time',0,12000,ARRAY[2,5,6,0],'17:00','21:00'),
    ('윤다은','part_time',0,11500,ARRAY[1,2,5,6],'17:00','21:00'),
    ('배수아','part_time',0,10800,ARRAY[1,3],'11:00','15:00');
  FOR r IN SELECT * FROM shots_staff LOOP
    INSERT INTO public.employees(store_id, name, employment_type, base_salary, hourly_wage, non_taxable, joined_at,
      weekly_hours, weekly_minutes, dependents, is_active, income_type)
    VALUES (sid, r.name, r.kind, r.salary, r.rate, CASE WHEN r.kind = 'regular' THEN 200000 ELSE 0 END, first_month,
      CASE WHEN r.kind = 'regular' THEN 40 ELSE cardinality(r.work_days) * 4 END,
      CASE WHEN r.kind = 'regular' THEN 2400 ELSE cardinality(r.work_days) * 240 END, 1, true,
      CASE WHEN r.kind = 'regular' THEN 'employee' ELSE 'freelancer' END)
    RETURNING id INTO eid;
    UPDATE shots_staff SET id = eid WHERE name = r.name;
    INSERT INTO public.employee_wage_history(store_id, employee_id, effective_date, base_salary, hourly_wage, non_taxable, memo, created_by)
    VALUES (sid, eid, first_month, r.salary, r.rate, CASE WHEN r.kind = 'regular' THEN 200000 ELSE 0 END, '최초 급여 조건 · 촬영용 가상', owner_uid);
    INSERT INTO public.employee_schedules(store_id, employee_id, day_of_week, is_working, start_time, end_time)
      SELECT sid, eid, w, w = ANY(r.work_days),
        CASE WHEN w = ANY(r.work_days) THEN r.start_t END, CASE WHEN w = ANY(r.work_days) THEN r.end_t END
      FROM generate_series(0, 6) w;
  END LOOP;
  -- 근무 변경 신청 대기 1건(홈 알림 '근무 변경 신청' 카드). 배수아: 금요일 점심 추가.
  INSERT INTO public.schedule_requests(store_id, employee_id, days, status)
  SELECT sid, id, '[{"day_of_week":5,"is_working":true,"start_time":"11:00","end_time":"15:00"}]'::jsonb, 'pending'
  FROM shots_staff WHERE name = '배수아';

  -- 6) 매출(매일)·매입(3일마다, 앱과 같은 서버 함수로 공급처별 1건)
  FOR d IN SELECT generate_series(first_month, today, '1 day')::date LOOP
    seq := seq + 1;
    revenue := CASE WHEN extract(isodow FROM d) IN (5,6,7) THEN 1580000 ELSE 1020000 END
      + ((extract(day FROM d)::int * 7) % 11) * 16000 + ((d - first_month) / 30) * 40000;
    IF d = today THEN revenue := round(revenue * 0.45 / 1000) * 1000; END IF; -- 오늘은 영업 중 일부
    INSERT INTO public.manual_sales(store_id, date, cash_amount, card_amount, discount_amount, memo, created_by)
    VALUES (sid, d, round(revenue * .07), revenue - round(revenue * .07), 0, CASE WHEN d = today THEN '중간 정산' ELSE '일 마감' END, owner_uid);
    IF seq % 3 = 1 THEN
      FOR s IN SELECT DISTINCT supplier FROM shots_ingredients ORDER BY supplier LOOP
        SELECT jsonb_agg(jsonb_build_object('ingredient_id', i.id, 'name', i.name, 'quantity', i.buy, 'unit', i.unit,
          'amount', round(i.buy * i.price), 'category', i.category) ORDER BY i.name) INTO rows
        FROM shots_ingredients i WHERE i.supplier = s.supplier;
        PERFORM public.create_purchase_entry(sid, d, s.supplier, '수기', 'items', rows);
      END LOOP;
    END IF;
  END LOOP;
  -- 재고는 소비 뒤 실사 수량. 단가(last_price)는 매입 반영값을 그대로 둔다.
  UPDATE public.ingredients g SET current_stock = i.target, updated_at = now()
  FROM shots_ingredients i WHERE g.id = i.id AND g.store_id = sid;

  -- 7) 비용. 지난달까지는 월별 행, 이번 달 고정비는 반복 규칙(앱의 고정비 화면과 같은 방식).
  FOR m IN SELECT generate_series(first_month, this_month, '1 month')::date LOOP
    ym := to_char(m, 'YYYY-MM');
    IF m < this_month THEN
      INSERT INTO public.expenses(store_id, year_month, occurred_on, category, name, amount) VALUES
        (sid, ym, m + 4, '고정비', '매장 임대료', 3200000), (sid, ym, m + 9, '고정비', '관리비', 260000);
    END IF;
    INSERT INTO public.expenses(store_id, year_month, occurred_on, category, name, amount)
    SELECT sid, ym, x.day, x.category, x.name, x.amount FROM (VALUES
      (m + 14, '공과금', '전기·수도·가스', CASE WHEN m < this_month THEN 720000 ELSE NULL END),
      (m + 2, '마케팅', '동네 소식지 메뉴 홍보', 180000),
      (m + 1, '기타', '주방 수건 세탁', 60000),
      (m + 19, '시설보수', '커피머신 정기 관리', CASE WHEN m < this_month THEN 120000 ELSE NULL END)
    ) x(day, category, name, amount) WHERE x.amount IS NOT NULL AND x.day <= today;
  END LOOP;
  -- 반복 규칙의 원본으로 지난달 행을 넘겨야 서버가 지난달 고정비를 이월하지 않는다(이월 + 규칙 = 두 번 계산 방지).
  FOR r IN SELECT * FROM (VALUES ('매장 임대료', 3200000, 5), ('관리비', 260000, 10)) v(name, amount, pay_day) LOOP
    SELECT id INTO src FROM public.expenses WHERE store_id = sid AND category = '고정비' AND name = r.name
      AND year_month = to_char(this_month - 1, 'YYYY-MM');
    IF src IS NULL THEN RAISE EXCEPTION '지난달 고정비(%) 원본 행이 없습니다.', r.name; END IF;
    PERFORM public.save_recurring_fixed_expense(gen_random_uuid(), sid, to_char(this_month, 'YYYY-MM'), r.name, r.amount, r.pay_day, true, NULL, src);
  END LOOP;

  -- 8) 지난 2개월 급여 명세(정산 확정). 공제는 시연용 예시 금액(실제 정산 근거 아님).
  FOR m IN SELECT generate_series(first_month, this_month - 1, '1 month')::date LOOP
    ym := to_char(m, 'YYYY-MM');
    FOR e IN SELECT st.*, em.hourly_wage AS wage FROM shots_staff st JOIN public.employees em ON em.id = st.id LOOP
      minutes := CASE WHEN e.kind = 'part_time' THEN (SELECT count(*) * extract(epoch FROM e.end_t - e.start_t) / 60
        FROM generate_series(m, (m + interval '1 month - 1 day')::date, '1 day') x WHERE extract(dow FROM x)::int = ANY(e.work_days))::int END;
      gross := CASE WHEN e.kind = 'part_time' THEN round(minutes * e.wage / 60) ELSE e.salary END;
      deduction := CASE WHEN e.kind = 'part_time' THEN floor(gross * .033 / 10) * 10 ELSE round(gross * .09 / 10) * 10 END;
      INSERT INTO public.payroll(store_id, employee_id, year_month, gross, taxable_base, national_pension, health_insurance, long_term_care,
        employment_insurance, income_tax, local_income_tax, withholding_tax, net_pay, worked_minutes, applied_hourly_wage,
        work_source, work_note, calculation_version)
      VALUES (sid, e.id, ym, gross, CASE WHEN e.kind = 'regular' THEN greatest(gross - 200000, 0) ELSE 0 END,
        CASE WHEN e.kind = 'regular' THEN floor(deduction * .45 / 10) * 10 ELSE 0 END,
        CASE WHEN e.kind = 'regular' THEN floor(deduction * .30 / 10) * 10 ELSE 0 END,
        CASE WHEN e.kind = 'regular' THEN floor(deduction * .04 / 10) * 10 ELSE 0 END,
        CASE WHEN e.kind = 'regular' THEN floor(deduction * .08 / 10) * 10 ELSE 0 END,
        CASE WHEN e.kind = 'regular' THEN deduction - floor(deduction * .45 / 10) * 10 - floor(deduction * .30 / 10) * 10
          - floor(deduction * .04 / 10) * 10 - floor(deduction * .08 / 10) * 10 - floor(deduction * .01 / 10) * 10 ELSE 0 END,
        CASE WHEN e.kind = 'regular' THEN floor(deduction * .01 / 10) * 10 ELSE 0 END,
        CASE WHEN e.kind = 'part_time' THEN deduction ELSE 0 END, gross - deduction, minutes, e.wage,
        CASE WHEN e.kind = 'part_time' THEN 'manual' END, '촬영용 가상 명세 · 공제는 예시 금액', 'demo-not-for-settlement');
    END LOOP;
  END LOOP;
  -- INSERT 때는 트리거가 정산 확정을 풀어 두므로(20261018_part_time_minutes_settlement.sql) 넣은 뒤 따로 확정한다.
  -- 정산일은 다음 달 6일 10시, 미래가 되면 지금으로.
  UPDATE public.payroll SET is_settled = true,
    settled_at = least(now(), ((to_date(year_month, 'YYYY-MM') + interval '1 month 5 days 10 hours') AT TIME ZONE 'Asia/Seoul'))
  WHERE store_id = sid AND year_month < to_char(this_month, 'YYYY-MM');

  -- 9) 이번 달 출퇴근(1일 ~ 오늘). 관리자 수기 기록 경로 → 파트타이머는 서버가 일별 근무를 자동 반영한다.
  --    시각은 근무표 기준 출근 2~4분 전·퇴근 1~5분 뒤. 아직 오지 않은 시각은 넣지 않는다(오늘 근무 중인 사람은 출근만).
  FOR d IN SELECT generate_series(this_month, today, '1 day')::date LOOP
    FOR e IN SELECT * FROM shots_staff WHERE extract(dow FROM d)::int = ANY(work_days) ORDER BY name LOOP
      at_in := ((d + e.start_t) - make_interval(mins => 2 + (extract(day FROM d)::int + length(e.name)) % 3)) AT TIME ZONE 'Asia/Seoul';
      at_out := ((d + e.end_t) + make_interval(mins => 1 + (extract(day FROM d)::int * 3 + length(e.name)) % 5)) AT TIME ZONE 'Asia/Seoul';
      IF at_in > now() THEN CONTINUE; END IF;
      PERFORM public.record_manual_attendance(sid, e.id, 'clock_in', at_in, run_id || ' · 촬영용 가상 출퇴근');
      IF at_out <= now() THEN
        PERFORM public.record_manual_attendance(sid, e.id, 'clock_out', at_out, run_id || ' · 촬영용 가상 출퇴근');
      END IF;
    END LOOP;
  END LOOP;
  -- 지난 날짜 출근을 넣는 순간 생겼다가 퇴근으로 해결된 알림만 지운다(이 매장 범위, 해결된 것만).
  DELETE FROM public.notifications WHERE store_id = sid AND type = 'attendance_missing_checkout' AND resolved_at IS NOT NULL;

  -- 10) 청소 체크리스트. 지난 6일은 모두 체크, 오늘은 10시 15분이 지났으면 오픈 4개 중 2개만 체크(홈 '남은 2개').
  FOR r IN SELECT * FROM (VALUES
    ('open','입구와 홀 정돈',0),('open','냉장고 온도 확인',1),('open','식재료 상태 확인',2),('open','오늘 예약 공유',3),
    ('close','남은 식재료 소분·라벨',0),('close','주방과 홀 마감 청소',1),('close','매출·매입 기록 확인',2),('close','전원과 출입문 확인',3),
    ('weekday','주간 냉장고 정리',0)
  ) v(segment, title, ord) LOOP
    INSERT INTO public.cleaning_items(store_id, segment, title, sort_order, weekday)
    VALUES (sid, r.segment, r.title, r.ord, CASE WHEN r.segment = 'weekday' THEN extract(dow FROM today) END) RETURNING id INTO iid;
    INSERT INTO public.cleaning_logs(store_id, item_id, date, checked_by, checked_by_name, checked_at)
      SELECT sid, iid, x::date, owner_uid,
        (SELECT st.name FROM shots_staff st WHERE st.kind = 'regular' AND extract(dow FROM x)::int = ANY(st.work_days) ORDER BY st.name LIMIT 1),
        (x::date + time '10:05' + make_interval(mins => r.ord * 3)) AT TIME ZONE 'Asia/Seoul'
      FROM generate_series(today - 6, today, '1 day') x
      WHERE (r.segment <> 'weekday' OR extract(dow FROM x) = extract(dow FROM today))
        AND (x::date < today OR (r.segment = 'open' AND r.ord < 2 AND now_kst::time >= time '10:15'));
  END LOOP;

  -- 11) 검산. 어긋나면 전체를 되돌린다.
  IF EXISTS (SELECT 1 FROM public.purchases p WHERE p.store_id = sid
             AND p.amount IS DISTINCT FROM (SELECT sum(subtotal) FROM public.purchase_items WHERE purchase_id = p.id)) THEN
    RAISE EXCEPTION '매입 합계가 품목 합과 다릅니다.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ingredients g JOIN shots_ingredients i ON i.id = g.id WHERE g.current_stock <> i.target) THEN
    RAISE EXCEPTION '재고 실사 수량이 목표와 다릅니다.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.payroll pp WHERE pp.store_id = sid AND pp.net_pay <> pp.gross - pp.national_pension - pp.health_insurance
             - pp.long_term_care - pp.employment_insurance - pp.income_tax - pp.local_income_tax - pp.withholding_tax) THEN
    RAISE EXCEPTION '급여 합계가 맞지 않습니다.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.payroll WHERE store_id = sid AND year_month < to_char(this_month, 'YYYY-MM') AND NOT is_settled) THEN
    RAISE EXCEPTION '지난 2개월 급여 명세가 정산 확정되지 않았습니다.';
  END IF;
  IF EXISTS (SELECT 1 FROM private.attendance_work_sync x WHERE x.store_id = sid AND x.state <> 'completed') THEN
    RAISE EXCEPTION '출퇴근 → 일별 근무 반영이 끝나지 않은 날이 있습니다.';
  END IF;
  -- 앱 손익 화면과 같은 서버 계산으로 본다. 어느 달이든 인건비·영업이익이 '확인 필요'(NULL)면 되돌린다.
  IF EXISTS (SELECT 1 FROM public.get_financial_summaries_v2(ARRAY[sid],
               ARRAY(SELECT to_char(g, 'YYYY-MM') FROM generate_series(first_month, this_month, '1 month') g), true) f
             WHERE f.labor_cost IS NULL OR f.operating_profit IS NULL) THEN
    RAISE EXCEPTION '손익 계산에서 인건비 또는 영업이익이 확인 필요로 남습니다. 실행 날짜(매월 1~2일 금지)를 확인하세요.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.notifications WHERE store_id = sid AND resolved_at IS NULL
             AND type IN ('attendance_missing_checkout', 'attendance_labor_failed')) THEN
    RAISE EXCEPTION '해결되지 않은 출퇴근 알림이 생겼습니다. 수동 확인이 필요합니다.';
  END IF;
  RAISE NOTICE '% 촬영 매장 생성 완료: 기간 % ~ % (실행 ID %). 가상 자료이며 운영 합산에서 제외하세요.', store_name, first_month, today, run_id;
END $shots$;

-- 확인 조회(읽기 전용): 월별 매출·매입·인건비(명세 또는 일별 근무)·비용 행(이번 달 반복 고정비 규칙은 빠짐)·반영 대기 수.
-- 앱과 같은 손익 값은 DO 블록 안 검산(get_financial_summaries_v2)이 이미 확인했다.
SELECT m.year_month, m.revenue, coalesce(p.cost, 0) AS purchase_cost,
  coalesce(w.cost, 0) + coalesce(dw.cost, 0) AS labor_known_part, coalesce(e.cost, 0) AS expenses_rows,
  (SELECT count(*) FROM private.attendance_work_sync x WHERE x.store_id = '5a075e00-1204-4000-8000-000000000001' AND x.state <> 'completed') AS sync_open
FROM (SELECT to_char(date, 'YYYY-MM') year_month, sum(cash_amount + card_amount) revenue FROM public.manual_sales
      WHERE store_id = '5a075e00-1204-4000-8000-000000000001' GROUP BY 1) m
LEFT JOIN (SELECT to_char(date, 'YYYY-MM') year_month, sum(amount) cost FROM public.purchases
      WHERE store_id = '5a075e00-1204-4000-8000-000000000001' GROUP BY 1) p USING (year_month)
LEFT JOIN (SELECT year_month, sum(gross) cost FROM public.payroll WHERE store_id = '5a075e00-1204-4000-8000-000000000001' GROUP BY 1) w USING (year_month)
LEFT JOIN (SELECT to_char(work_date, 'YYYY-MM') year_month, sum(gross) cost FROM public.payroll_daily_work
      WHERE store_id = '5a075e00-1204-4000-8000-000000000001' AND status = 'approved' GROUP BY 1) dw USING (year_month)
LEFT JOIN (SELECT year_month, sum(amount) cost FROM public.expenses WHERE store_id = '5a075e00-1204-4000-8000-000000000001' GROUP BY 1) e USING (year_month)
ORDER BY m.year_month;
COMMIT;
