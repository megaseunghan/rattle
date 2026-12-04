# DB 속도 개선 — 권한 확인 한 번만 하기 (2026-12-02)

- 사용자 결정: 질문함 #8 답 "당장해도될듯"(2026-12-02). 메인 세션 지시로 `feature/db-perf-rls`(origin/main 기준)에서 진행.
- 근거 조사: [운영DB-용량-조사.md](운영DB-용량-조사.md)
- 원격 적용·push는 하지 않는다(별도 승인). 운영 DB 요금제·서버 크기(#7)는 이 작업과 별개로 답 대기.

## 왜 (Why)

앱 권한으로 표를 읽으면 RLS 정책이 **행 하나마다** 권한 함수를 다시 부른다.
- 대상 함수: `can_read_store_financials`, `is_store_member`, `user_has_store_access`, `is_store_admin`, `can_read_employee`
- 함수 한 번에 약 0.65ms가 든다(SECURITY DEFINER + SET search_path라 펼쳐지지 않고, 안에서 매장·멤버·직원 표를 다시 찾음).
- 그래서 읽는 행 수에 비례해 느려진다. 11월 POS 주문 700건 읽기가 0.5초, 바쁜 매장의 한 달 주문이면 2초쯤 걸린다.
- 공유 CPU 서버에서는 이런 요청 몇 개가 서버 전체를 붙잡는다. 12-02 멈춤과 같은 모양이다.

## 무엇을 (1단계, 이번 브랜치)

새 마이그레이션 `supabase/migrations/20261202235000_rls_store_ids_initplan.sql`

1. **목록 함수 추가**(새 `rls` 스키마, SECURITY DEFINER, STABLE, search_path 고정)
   - `rls.member_store_ids()`, `rls.access_store_ids()`, `rls.admin_store_ids()`, `rls.financial_store_ids()`: 호출자가 해당 권한을 가진 매장 id 배열.
   - `rls.my_employee_keys()`: 본인 직원 행 (store_id, employee_id).
   - 판정 방법: 호출자와 연결된 매장 후보(소유·멤버·직원·점장 행, `rls.candidate_store_ids()`)를 모은 뒤 **원래 권한 함수로 거른다.** 판정 규칙은 원래 함수 하나에만 남는다.
   - `rls` 스키마는 PostgREST·pg_graphql에 노출되지 않는다. 앱이 `/rest/v1/rpc`로 부를 수 없고 정책 안에서만 쓰인다.
   - 정책은 함수를 OID로 저장하므로 클라이언트 역할에 스키마 USAGE를 주지 않는다.
   - 실행 권한은 anon·authenticated 기준으로 원래 함수와 같다. member·access는 둘 다, 나머지는 authenticated만이다.
     - 원래 `is_store_member`·`user_has_store_access`는 PUBLIC이 실행할 수 있지만, public 정책을 평가하는 클라이언트 역할은 anon·authenticated뿐이다.
     - service_role과 후보 함수는 아무에게도 주지 않는다. service_role은 RLS를 건너뛴다.
   - 원래 5개 함수와 후보 함수에 설명을 달았다. "접근 경로를 늘리면 후보도 고칠 것".
   - 보호용 뷰 `rls.permission_function_guard`를 둔다(조회 권한 없음).
     - 적용 전에는 정책이 원래 함수를 직접 참조해서 그 함수를 지우는 것이 막혀 있었다.
     - 목록 함수 본문은 그런 연결이 기록되지 않아, 뷰가 같은 보호를 이어 준다. 고치는 것(`CREATE OR REPLACE`)은 그대로 된다.
2. **정책 식 치환.** 현재 DB의 `pg_policies`를 읽어 대상 호출만 바꾼다. 20261119120000과 같은 방식이다.
   - `f(X)` → `COALESCE(X = ANY ((SELECT rls.<종류>_store_ids())::uuid[]), false)`
   - `can_read_employee(S, E)` → `COALESCE(S = ANY (관리자 매장)) OR COALESCE((S, E) IN (본인 직원 행))`
   - `(SELECT …)`는 행과 무관해서 InitPlan으로 한 번 계산된다. 단위는 정책 식에 나오는 자리 하나다. 같은 목록이 여러 정책에 나오면 자리마다 따로 계산되고, 판정에 필요한 자리만 실제로 계산된다(「측정」 참고).
   - 정책 이름·명령·대상 역할·permissive/restrictive는 그대로 둔다.
   - 다시 실행해도 바뀌지 않는다.
   - 못 바꾼 모양이 남으면 `RLS_STORE_IDS_REWRITE_INCOMPLETE`로 전체를 되돌린다.
   - `search_path`를 `pg_catalog`로 고정해서 정책 식을 이름이 모두 스키마까지 적힌 모양으로 읽고 쓴다. 그래서 적용·백업·되돌림이 세션 설정과 상관없이 같은 글을 본다.
   - `lock_timeout 2s`, `statement_timeout 30s`를 걸고, 표 이름 순서로 잠근다.
     - 정책을 바꾸는 표는 COMMIT까지 잠긴다.
     - 사용이 적은 시간에 적용하고, 잠금 대기로 실패하면 다시 시도한다. 실패해도 전체가 되돌려진다.
   - 바꾸기 전·후 정책 식을 `private.rls_store_ids_policy_backup`에 남긴다. 서버 전용이라 클라이언트 역할 권한이 없다.
3. **같은 뜻인 이유**
   - 원래 함수가 true일 수 있는 매장은 모두 후보에 있다. 소유자, 멤버, 점장 행 중 하나가 필요하기 때문이다.
   - 원래 함수는 NULL을 돌려주지 않는다. 그래서 `COALESCE(…, false)`로 NULL 인자·NOT 안에서도 결과가 같다.
   - 같은 문장 안의 STABLE 함수는 같은 스냅샷을 본다.
4. **되돌림**: `supabase/operations/rollback-rls-store-ids-initplan.sql`
   - 백업의 원래 식으로 정책을 되돌린다.
   - 되돌린 백업 행은 지우고 원래 함수의 설명은 비운다. 목록 함수·보호용 뷰·백업 표는 남긴다.
   - 그 사이 다른 마이그레이션이 같은 정책을 고쳤거나 지웠다면 아무것도 바꾸지 않고 멈춘다(`RLS_STORE_IDS_ROLLBACK_POLICY_CHANGED`). 그 정책은 손으로 확인한다.
   - 백업이 비어 있으면(두 번째 실행, 다른 DB) `RLS_STORE_IDS_BACKUP_EMPTY`로 멈춘다.
   - 다시 적용하면 백업이 새로 기록되므로 적용·되돌림을 반복할 수 있다.
   - 원래 함수의 설명은 이 마이그레이션이 단 문구일 때만 비운다.
   - 문제가 생겼을 때만, 사용자 승인 후 실행한다.
   - 막혔을 때의 수동 절차(사용자 승인 후):
     - 바뀐 정책을 손으로 확인하고 해당 백업 행만 지운 뒤 다시 실행한다.
     - 잠금 대기로 계속 실패하면 한가한 때 다시 하거나 `lock_timeout`을 잠시 늘린다.
     - Postgres 메이저 버전이 올라가면 식 글 모양이 달라져 멈출 수 있다. 그때도 같은 방식으로 확인한다.
5. **이후 규칙**: 새 정책은 원래 함수 대신 `COALESCE(store_id = ANY ((SELECT rls.member_store_ids())::uuid[]), false)` 모양을 쓴다. 원래 함수를 그대로 쓰면 결과는 맞지만 그 정책만 다시 행마다 느려진다.
   - 테스트는 **모든** 마이그레이션 파일에서 권한 함수가 정의·변경된 위치를 찾아(`CREATE/ALTER FUNCTION`, 따옴표·대소문자·동적 문자열 포함) 고정 목록과 비교한다. 대상 함수는 `is_store_member`·`user_has_store_access`·`is_store_admin`·`is_store_owner`·`is_store_manager`·`can_read_shared_domain`·`can_read_store_financials`·`can_read_employee`다.
   - 새 정의가 생기면 실패한다. 그때는 후보 집합과 테스트의 함수 정의를 함께 고친다.
   - 정의·변경·삭제(`CREATE/ALTER/DROP FUNCTION`)를 모두 본다.
   - 이 마이그레이션보다 뒤 파일의 정책이 원래 함수를 부르면 실패한다. 동적 `EXECUTE` 문자열, 문자열 목록, 괄호 앞 공백, 따옴표 스키마도 포함한다. 감시 정규식은 테스트 안에서 직접 검사한다.
   - 권한 함수의 삭제·변경·이름 바꾸기(`DROP/ALTER FUNCTION|ROUTINE|PROCEDURE`, 인자 목록 없는 모양 포함)는 문장 단위로 찾아 하나라도 있으면 실패한다.
   - 감시하지 못하는 것: 이름 순서가 앞인데 나중에 적용되는 파일(다른 브랜치), `format`으로 만든 함수 이름, 정책 식 문자열 안의 `;`·`--`. 적용 순서를 정할 때 확인한다.
   - 후속 후보(선택): 보호용 뷰에 `security_invoker`와 `WHERE false`를 붙이는 방어 조치. 지금은 조회 권한이 없고 노출되지 않아 필요 없다.

개발 DB 대상: public 정책 216개 중 125개(표 45개). 2026-12-02에 읽기 전용으로 확인했다.
- 실제 정책 식에 같은 치환식을 SELECT로만 돌려 봤다(ALTER 없음, 잠금 없음).
  - 남는 호출은 0건이고 괄호 짝도 모두 맞았다.
  - 인자는 모두 `열` 또는 `별칭.열` 모양이었다(`store_id`, `id`, `p.store_id`, `recipes.store_id` 등).
- 함수별 호출 위치 수는 can_read_employee 34, is_store_admin 66, is_store_member 38, can_read_store_financials 14, user_has_store_access 15다.
- 축약 스키마로 돌린 store-visibility 검사에서는 90개 중 84개가 바뀌었다.

## 측정 (전후)

| 측정 | 전 | 후 | 방법 |
|---|---|---|---|
| 11월 POS 주문 700건(사장 권한) | 466~540ms, 블록 3,249 | **8~16ms**, 블록 166 | 개발 DB, 읽기 전용 트랜잭션. "후"는 아직 적용 전이라 바뀐 정책 식을 쿼리에 직접 써서 같은 실행을 흉내 냄 |
| 최근 6일 주문 품목 497줄(주문·품목 둘 다 RLS) | 452~456ms, 블록 3,266 | **13~18ms**, 블록 549 | 같음 |
| 3,000행 세기(재무 공유 + 멤버 정책) | 135~162ms | 1.4~2.6ms | PGlite(`validate-rls-store-ids-sql.mjs`) |
| 직원 한 명 읽기(사장, `employees` 정책 3개가 모두 can_read_employee) | 2.4~2.7ms | 4.1~5.0ms | 개발 DB, 같은 흉내 방식. **가장 손해 보는 경우** |
| 한 매장 직원 12명 읽기 | 7.0~8.1ms | 4.0~4.3ms | 같음 |
| 목록 4종을 모두 한 번씩 계산(사장, 후보 매장 5곳) | — | 약 11ms | 개발 DB. 목록 1종에 약 3ms |

- 고정 비용은 "문장당 한 번"이 아니다. **정책 식 안에 목록이 나오는 횟수마다** 든다. Postgres는 같은 `(SELECT rls.admin_store_ids())`가 여러 정책에 나와도 하나로 합치지 않는다.
  - 다만 OR·AND 판정에 필요한 목록만 실제로 계산된다.
  - 그래서 위 직원 한 명 읽기처럼 같은 목록이 3번 나와도 약 1.7ms만 늘었다.
- 정리하면, 1~3행만 읽는 조회는 몇 ms 느려질 수 있고, 행이 많을수록 크게 빨라진다.
  - 앱 요청은 PostgREST가 결과를 JSON 한 줄로 묶는다. 그래서 `pg_stat_statements`의 rows/calls로는 작은 조회의 비중을 가를 수 없었다.
  - 적용 뒤 같은 조회의 평균 시간으로 비교한다.
- 후속 후보: 목록 함수를 원래 함수 호출 없이 집합 쿼리로 다시 쓰면 고정 비용이 1ms 아래로 줄 것으로 **추정**한다. 다만 판정 규칙이 두 곳에 생겨 이번에는 하지 않았다.
- 후속 후보: `COALESCE(...)`는 `store_id` 인덱스 조건으로 쓰이지 못한다. 원래 함수도 인덱스를 못 썼으므로 손해는 아니다.
- 적용 뒤 실제 측정: 같은 사장 계정으로 위 두 쿼리를 다시 재고, `pg_stat_statements`에서 `notifications`, `purchases`(+items), `toss_orders` 평균 시간을 비교한다. 원격 적용 승인 뒤에 한다.

## 개발 DB 적용 기록 (2026-12-03)

- 승인: 질문함 #24 답 "고고고"(2026-12-03, 메인 세션 전달). PR #186.
- 적용: 2026-12-03 11:37 KST, Management API SQL 실행(SQL 편집기와 같음). 파일은 커밋 `f82a503`의 `20261202235000_rls_store_ids_initplan.sql`과 같다.
  - `supabase_migrations.schema_migrations`에는 기록하지 않았다. 11-20 이후 수동 적용분도 기록되어 있지 않아 같은 방식을 따랐다.
- 적용 뒤 재조회
  - public 정책은 216개 그대로다. 125개가 치환되었고 원래 함수 호출은 0개 남았다.
  - 백업 125행(표 45개)이 쌓였다.
  - `rls` 함수 6개의 실행 권한이 테스트 기대값과 같다(anon·authenticated·service_role).
  - 스키마 USAGE, 보호용 뷰·백업 표 조회 권한은 클라이언트 역할에 모두 없다.
  - 보호용 뷰는 원래 함수 5개를 참조한다. 함수 설명 5개가 달렸다.
- 실제 자료 비교(읽기 전용): 계정마다 지금 정책으로 보이는 행 수와 백업된 원래 정책 식으로 센 행 수를 비교했다. 차이는 0건이다.
  - 표 33개: 사장·점장·정규직·파트타이머·대기·외부인 6종, 198쌍(행이 보이는 경우 96쌍)
  - 하위 쿼리가 든 정책의 표 12개(POS 주문·품목, 매입 등): 사장·점장·정규직 3종, 36쌍
  - 이 12개 표의 파트타이머·대기·외부인 비교는 하지 않았다. 원래 식으로 전체 행을 세는 쿼리가 개발 서버를 오래 붙잡아서, 서버에서 그 쿼리를 취소(`pg_cancel_backend`, 본인 읽기 쿼리 1건)하고 멈췄다.
- 적용 뒤 실측(사장 계정, 실제 RLS, 같은 쿼리 3회)

| 측정 | 적용 전 | 적용 뒤 |
|---|---|---|
| 11월 POS 주문 700건 | 466~540ms, 블록 3,249 | **9~17ms**, 블록 604 |
| 최근 6일 주문 품목 497줄 | 452~456ms, 블록 3,266 | **13~26ms**, 블록 951 |
| 한 매장 직원 12명 | 7.0~8.1ms | 5.2ms |
| 직원 한 명 | 2.4~2.7ms | 5.3~6.2ms (흉내 측정 4~5ms보다 조금 더 느림) |

- 남은 확인: 앱 주요 화면(홈·손익·매입·인건비·알림)의 권한별 확인, 하루 이상 지난 뒤 `pg_stat_statements`의 평균 시간 비교.

## 검증

- `scripts/validate-rls-store-ids-sql.mjs`(test:sql에 추가)
  - 적용 전후 결과가 같은 경우는 510가지다.
    - 사용자: 사장·사장2·점장·정규직·파트타이머·대기·외부인·퇴사·전 점장·anon
    - 표 7개 × SELECT/UPDATE/DELETE/INSERT
    - 다른 매장으로 옮기는 UPDATE, 직원 추가
    - 매장 4곳+NULL
  - 오류도 종류(RLS 거절/함수 실행 권한 거절)까지 같다.
  - 정책 모양이 유지되고, 비슷한 이름의 함수(`my_is_store_member`, `can_write_store_sales`)는 그대로다.
  - 다시 실행해도 바뀌지 않는다.
  - 함수 실행 권한(anon·authenticated·service_role)과 search_path가 맞고, 백업 표는 클라이언트가 읽을 수 없다.
  - 실행 계획 4가지(단일 정책, 하위 쿼리 안 정책, 직원, 직원별 표)에 원래 함수 호출이 없다.
  - 되돌림 스크립트 확인 사항:
    - 원래 정책 식과 결과로 돌아가고, 백업 행과 설명이 비워진다.
    - 다른 곳에서 고친 정책이 있으면 아무것도 바꾸지 않고 멈춘다. 두 번째 실행도 멈춘다.
    - 적용·되돌림을 두 번 반복할 수 있다.
    - 세션 search_path가 달라도(`pg_catalog`) 같은 결과가 나온다.
  - `rls` 스키마에 클라이언트 역할의 USAGE가 없다. 직원 정책의 본인 행 목록은 hashed SubPlan으로 한 번만 계산된다.
  - 이후 마이그레이션 감시(위 5번).
  - 일부러 틀린 마이그레이션·파일 8가지는 모두 실패했다. 아래 4가지에 더해 search_path 고정 빼기, 스키마 USAGE 주기, 뒤 파일의 동적 정책, 앞 이름 파일의 함수 재정의.
    - 재무 목록을 멤버 목록으로 바꾸기
    - COALESCE 빼기
    - anon에 관리자 목록 권한 주기
    - 본인 직원 행 거르기 빼기
- 기존 `validate-store-visibility-sql.mjs`(9,358건)를 이 마이그레이션을 얹은 상태로 한 번 돌려 모두 통과했다.
  - 축약 스키마에 없는 `user_has_store_access`만 개발 DB 정의로 넣었다.
  - 상설 검사로는 넣지 않았다.
- `npm run test:sql` 전체 통과.

## 하지 않을 것 (Out of scope)

- 권한 규칙 자체 변경(누가 무엇을 볼 수 있는지). 결과는 바꾸기 전과 같아야 한다.
- 다른 권한 함수의 행마다 호출: `can_write_store_sales`, `can_manage_employee_attendance`, `can_manage_recipes`, `can_read_attendance_notification`, `evidence_target_access`, `is_own_employee`, `is_store_active`, `is_current_attendance_work_day`. 주로 쓰기 정책이거나 읽기 행이 적다.
- `deleted_store_ids()` 제한 정책. 이미 문장당 한 번 계산된다.
- 원격 적용, push, PR merge.
- 앱 코드 변경(1단계는 DB만).
- 인덱스 추가·정리, 알림 확인 주기, 서버 크기. 조사 문서 ④의 다른 항목이다.

## 2단계 설계 — 손익 화면을 서버 합계로 (S27 PR merge 뒤에 착수)

S27 상세 손익 세션(`pl-detail-s27`)이 손익 화면을 고치는 중이라 지금은 코드에 손대지 않는다.

대상 코드
- `lib/services/profitLoss.ts` `readMonthOrders`: 월별 손익(`getProfitLossByMonth`), 연간 손익(`getYearlyProfitLoss`의 달마다 주문), 홈 손익 상세·대시보드 내역(`useHomeProfitDetail`·`useDashboardBreakdown`).
- `lib/hooks/useDashboard.ts`(2026-12-04 안 쓰는 코드로 삭제): 오늘 인기 메뉴(`toss_order_items` + `toss_orders` 조인).
- `lib/services/homeFinancialTimeline.ts` `rawRows`: `get_home_daily_sources`가 없을 때만 쓰는 대체 경로라 우선순위 낮음.

설계
1. 매출 합계 RPC(가칭 `get_month_sales_totals(p_store_id, p_year_months text[], p_closing_minutes int)`)
   - 달마다 영업일 경계(마감 시각) 기준으로 POS 주문의 `revenue`(카드+현금이 있으면 그 합, 없으면 총액), `card`, `count`를 돌려준다.
   - 화면 계산이 쓰는 식을 그대로 서버로 옮긴다. `get_financial_summaries_v2`의 `sales` CTE와 같은 식이다.
   - SECURITY DEFINER로 RLS를 건너뛰고, 함수 첫 줄에서 `can_read_store_financials` 또는 기존 손익 화면 권한 검사(`assert_store_finance_access`)를 **한 번** 확인한다.
   - 연간 손익은 12개월을 한 번에 받는다.
2. 앱은 `readMonthOrders`(원본 행 전부 받기)를 위 RPC 1건으로 바꾼다.
   - 원본 행이 꼭 필요한 화면(주문 목록 등)은 그대로 둔다.
   - 서버 함수가 아직 없는 서버(`PGRST202`)에서는 지금 경로로 돌아가게 둘지 정해야 한다. 홈 일별 합계(`get_home_daily_sources`)와 같은 규칙이면 두 경로와 동등성 검사 스크립트를 함께 둔다(AGENTS.md).
3. 인기 메뉴는 품목별 합계 RPC로 바꾼다(가칭 `get_pos_top_items(p_store_id, p_from, p_to, p_limit)`).
4. 검증
   - 실제 주문 자료 기준으로 월별·연간 손익 숫자가 바뀌지 않는지 동등성 테스트를 한다. 영업일 경계, 취소 주문, 카드·현금 없는 주문을 포함한다.
   - 요청 수·시간을 전후로 비교한다.
   - 1단계가 적용되면 원본 행 읽기도 이미 빨라지므로, 2단계 효과는 요청 수·전송량 감소 위주로 다시 잰다.

## 남은 확인

- 개발 DB 적용은 완료(2026-12-03, 위 「개발 DB 적용 기록」). 운영 DB는 만들 때 마이그레이션 체인으로 들어간다.
- 마이그레이션 버전은 `20261202235000`이다. 처음 정한 `20261202200000`이 PR #181(S05)의 `20261202200000_manager_self_pay_guard.sql`과 겹쳐서 바꿨다.
- PR #179(S07)의 `20261202171000`은 개발 DB에 적용되어 있고 정책 1개(`is_store_member`)를 만든다. 이 마이그레이션을 적용하면 함께 바뀐다.
  - 아직 미적용인 `20261202190000`·`191000`에는 정책 변경이 없다.
  - 이 파일보다 늦게 적용되는 정책이 원래 함수를 쓰면 결과는 맞고 그 정책만 느리다.
- 적용 후 실제 전후 측정, 앱 주요 화면(홈·손익·매입·인건비·알림) 권한별 확인.
- 고정 비용을 더 줄이는 집합 쿼리 목록 함수(후속 후보).
