-- 목적: 퇴사 처리된 직원이 승인된 매장 멤버 행만으로 매장 자료에 계속 들어오는 경로를 닫는다(메인 세션 지시 2026-12-04 밤).
--   지금은 is_store_member()·user_has_store_access()가 "승인된 멤버 행"만 보므로, 직원 행을 퇴사(is_active=false)로 바꿔도
--   그 계정이 매장 목록(stores SELECT)·근무표·재고·레시피·매출(toss_orders)·청소 체크리스트 등 is_store_member 정책을 그대로 통과한다
--   (일부 표는 쓰기 정책도 같은 판정). 공유 손익·근무·급여(can_read_shared_domain)와 점장 판정은 이미 재직 직원만 통과한다.
-- 정책: 관련 결정 — 멤버 관리 화면 '떠난 사람' 분리(같은 날, PR feature/members-hide-left). 역할 모델 20261117150000
--   (소유자가 아닌 멤버는 직원 행과 함께 다닌다). 보유 기간 파기 20261204220000(PR #209, 미적용)도 직원 행 없는 비관리자 멤버를
--   '매장에서 빠진 사람'으로 본다.
-- 바꾸는 것: 승인된 멤버 행으로 매장에 들어오려면 아래 중 하나가 더 필요하다.
--   (a) 같은 매장·계정의 재직 중인 직원 행(employees.is_active) — 재입사(다시 활성)하면 자동으로 다시 들어온다.
--   (b) 멤버 행 role='admin' — 예전 소유권 이전·관리자 지정으로 남은 행. 보유 기간 파기도 '떠난 사람'에서 뺀다. 관리 권한은 이미 없다.
--   소유자 판정은 그대로다. 함수 세 개만 바꾼다: is_store_member, user_has_store_access, get_my_store_access(멤버 판정 한 줄).
--   정책 식은 rls.member_store_ids()/rls.access_store_ids()(20261202235000)가 이 함수를 부르므로 정책은 건드리지 않는다.
--   후보 목록 rls.candidate_store_ids()는 좁아지는 쪽이라 고치지 않는다.
-- 바꾸지 않는 것:
--   - 본인 기록 읽기 can_read_employee(재직 여부와 무관, 20261117160000)·assert_store_visibility_access(직원 행만 있어도 통과).
--     단, 매장 목록(get_my_store_bootstrap은 stores RLS를 따른다)에서 그 매장이 빠지므로 앱에서는 퇴사자가 본인 명세 화면에 갈 길이 없다.
--   - 멤버 행 상태·자료. 행을 지우거나 status를 바꾸지 않는다(거절 파기 20261204160000 같은 부작용을 피하고, 재입사 때 그대로 쓴다).
--   - request_store_membership: 승인 행이 남은 퇴사자는 "이미 참여" 오류로 다시 신청하지 못한다. 관리자가 재입사(직원 다시 활성)하거나
--     멤버 관리 '떠난 사람'에서 지운 뒤 다시 신청한다.
--   - attendance_member_approved: 출퇴근 경로는 호출부가 재직 직원 행을 따로 확인한다.
-- 영향: 직원 행이 하나도 없는 비관리자 승인 멤버(직원 정보 미연결)도 매장 접근이 끊긴다. 출시 전이라 실제 직원은 없고
--   QA 계정 중 이런 행이 있으면 멤버 관리에서 '직원 정보를 확인해주세요'로 보인다(직원 연결 또는 지우기로 정리).
-- 성능: 멤버 판정마다 employees(user_id) 부분 색인(20261204150000)으로 한 번 더 찾는다. 정책은 InitPlan 목록 함수로 문장당 한 번 계산한다.
-- 선행 파일: 20261114120000_store_soft_delete(두 함수 최신 정의), 20261117150000_role_model_core(get_my_store_access 유일 정의),
--   20261202235000_rls_store_ids_initplan, 20261204150000_user_id_lookup_indexes.
-- 적용 순서: 이 파일 하나. 앱 변경과 순서 무관(앱은 매장 목록에서 빠진 매장을 보이지 않는다). #209와 독립.
-- 재실행: CREATE OR REPLACE만 쓴다(같은 결과). 시그니처·인자 이름·반환형·SECURITY DEFINER·권한은 그대로 둔다.
-- 되돌리기: 20261114120000의 두 함수 정의와 20261117150000의 get_my_store_access 정의를 새 보정 파일로 다시 만든다.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 승인된 멤버이면서 (재직 직원 행 또는 관리자 멤버 행)인지. 세 함수가 같은 판정을 쓰도록 한 곳에 둔다.
CREATE OR REPLACE FUNCTION private.is_current_store_member(p_store_id uuid, p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p_user_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.store_members m JOIN public.stores s ON s.id = m.store_id AND s.deleted_at IS NULL
    WHERE m.store_id = p_store_id AND m.user_id = p_user_id AND m.status = 'approved'
      AND (m.role = 'admin' OR EXISTS (
        SELECT 1 FROM public.employees e WHERE e.store_id = m.store_id AND e.user_id = m.user_id AND e.is_active)));
$$;
REVOKE ALL ON FUNCTION private.is_current_store_member(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_store_member(sid uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.stores WHERE id = sid AND owner_id = auth.uid() AND deleted_at IS NULL)
      OR private.is_current_store_member(sid, auth.uid());
$$;

CREATE OR REPLACE FUNCTION public.user_has_store_access(sid uuid)
RETURNS boolean
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.stores WHERE id = sid AND owner_id = auth.uid() AND deleted_at IS NULL)
      OR private.is_current_store_member(sid, auth.uid());
$$;

-- 20261117150000 정의에서 member_access 한 줄만 바꾼다(퇴사자는 STORE_ACCESS_DENIED). 나머지는 그대로다.
CREATE OR REPLACE FUNCTION public.get_my_store_access(p_store_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,private,pg_temp AS $$
DECLARE owner_access boolean; manager_access boolean; emp public.employees; sm private.store_managers; member_access boolean;
BEGIN
  owner_access:=public.is_store_owner(p_store_id); manager_access:=public.is_store_manager(p_store_id);
  member_access:=private.is_current_store_member(p_store_id, auth.uid());
  IF auth.uid() IS NULL OR NOT(owner_access OR member_access) THEN RAISE EXCEPTION 'STORE_ACCESS_DENIED' USING ERRCODE='42501'; END IF;
  SELECT * INTO emp FROM public.employees WHERE store_id=p_store_id AND user_id=auth.uid() AND is_active;
  SELECT * INTO sm FROM private.store_managers WHERE store_id=p_store_id;
  RETURN jsonb_build_object('store_id',p_store_id,
    'role',CASE WHEN owner_access THEN 'owner' WHEN manager_access THEN 'manager'
      WHEN emp.id IS NULL THEN NULL WHEN emp.employment_type='part_time' THEN 'part_timer' ELSE 'employee' END,
    'employee_id',emp.id,'is_owner',owner_access,'is_manager',manager_access,
    'can_manage_store',owner_access OR manager_access,'can_manage_managers',owner_access,
    'can_manage_visibility',owner_access,'can_transfer_ownership',owner_access,'can_delete_store',owner_access,
    'can_view_owner_dashboard',owner_access,'manager_member_id',CASE WHEN owner_access OR manager_access THEN sm.member_id END,
    'manager_employee_id',CASE WHEN owner_access OR manager_access THEN sm.employee_id END,
    'manager_revision',coalesce(sm.revision,0)::text);
END $$;

COMMIT;
