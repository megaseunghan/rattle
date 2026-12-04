-- 목적: 파트타이머에게 매입 증빙 사진(영수증)도 숨긴다(질문함 #45 후속, 2026-12-04 사용자 결정).
--   #45(20261204171000)로 매입 품목 단가·금액은 막았지만, 영수증 사진에는 단가가 그대로 찍혀 있다.
-- 정책: docs/intent/점장-권한.md 「매출·매입·재고·레시피」 '재료 단가·레시피 원가 보기' 사장·점장·직원 ○, 파트 ✕.
--   판정은 #45와 같은 can_manage_recipes(사장·점장·파트가 아닌 승인 멤버)다.
-- 방식: 증빙의 모든 경로가 거치는 판정 함수 evidence_target_access의 '매입' 줄에만 can_manage_recipes를 더한다.
--   이 함수 하나로 막히는 곳: transaction_evidence 행 읽기(evidence_read), 저장소 파일 읽기(evidence_object_read·evidence_read_gate
--   → evidence_object_access), 서명 URL 발급(Edge Function evidence-sign은 호출자 권한으로 증빙 행을 읽은 뒤에만 서명한다).
--   쓰기(w=true)는 이미 사장·점장·재직 정규직만이라 결과가 같다(둘 다 can_manage_recipes가 참).
--   비용·매달 나가는 고정비 증빙 줄은 그대로다(단가가 없는 자료라 이번 범위 밖).
-- 본문: 20261204140000 그대로이고 매입 줄에 'AND public.can_manage_recipes(sid)' 한 줄만 더한다.
-- 선행 파일(적용 순서): 20261204140000_ledger_permissions_regular_fixed_part_view.sql(evidence_target_access 직전 정의),
--   20261117170000_manager_rpc_policy.sql(can_manage_recipes 현재 정의), 20261204171000_part_timer_purchase_item_prices.sql(같은 기준의 단가 숨김).
-- 적용 순서: D 세션 SQL(170000 → 171000 → 172000 → 173000) 다음, 이 파일(180000) → 20261204181000.
-- 앱 순서: SQL을 먼저 적용해도 사장·점장·직원 화면은 그대로다. 예전 앱의 파트타이머는 매입 상세 사진 칸이 '사진 0장'으로 보인다
--   (출시 전이라 실제 파트타이머 없음). 새 앱은 파트타이머에게 사진 칸을 숨긴다.
-- 자료 변경 없음(사진·행을 지우지 않는다). 잠금: 함수 교체뿐이다. 재실행: CREATE OR REPLACE라 여러 번 실행해도 같은 결과다.
BEGIN;

CREATE OR REPLACE FUNCTION public.evidence_target_access(sid uuid,p uuid,e uuid,r uuid,m text,w boolean DEFAULT false)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT auth.uid() IS NOT NULL AND public.can_read_store_financials(sid) AND
 EXISTS (SELECT 1 FROM public.stores WHERE id=sid AND deleted_at IS NULL) AND
 CASE WHEN p IS NOT NULL AND e IS NULL AND r IS NULL AND m IS NULL THEN
   EXISTS(SELECT 1 FROM public.purchases WHERE id=p AND store_id=sid) AND
   -- 매입 영수증에는 단가가 보이므로 원가를 볼 수 있는 사람만(파트타이머 제외, 20261204180000).
   public.can_manage_recipes(sid) AND
   (NOT w OR public.is_store_admin(sid) OR EXISTS(
     SELECT 1 FROM public.employees employee JOIN public.store_members member
       ON member.store_id=employee.store_id AND member.user_id=employee.user_id
     WHERE employee.store_id=sid AND employee.user_id=auth.uid() AND employee.is_active
       AND employee.employment_type='regular' AND member.status='approved'))
 WHEN e IS NOT NULL AND p IS NULL AND r IS NULL AND m IS NULL THEN
   EXISTS(SELECT 1 FROM public.expenses WHERE id=e AND store_id=sid) AND (NOT w OR public.can_write_store_sales(sid))
 WHEN r IS NOT NULL AND p IS NULL AND e IS NULL AND m ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
   EXISTS(SELECT 1 FROM public.recurring_fixed_expenses WHERE id=r AND store_id=sid) AND
   CASE WHEN w THEN public.can_write_store_sales(sid) ELSE public.can_read_fixed_expense_schedule(sid) END
 ELSE false END
$$;
COMMENT ON FUNCTION public.evidence_target_access(uuid,uuid,uuid,uuid,text,boolean) IS
  '증빙 대상 접근 판정. 매입 증빙은 원가를 볼 수 있는 사람만(파트타이머 제외, 20261204180000)';

COMMIT;
