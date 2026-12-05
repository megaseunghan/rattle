-- 목적: 매장 소유권은 지금 매장에서 일하는 사람에게만 넘긴다(사용자 결정 2026-12-04 밤, PR #212 후속).
--   지금은 transfer_store_ownership이 대상 멤버 행의 status='approved'만 보므로, 퇴사 처리된 직원(멤버 행만 남음)이나
--   직원 행 없이 남은 멤버에게도 소유권이 넘어갈 수 있다. 화면은 퇴사자에게 이전 버튼을 보이지 않지만(PR #212) 서버도 막는다.
-- 정책: 받는 사람은 20261204233000의 '현재 멤버' 판정(private.is_current_store_member)과 같다 —
--   승인된 멤버이면서 (a) 같은 매장의 재직 직원 행(employees.is_active)이 있거나 (b) 멤버 행 role='admin'.
-- 바꾸는 것: transfer_store_ownership(20261117150000 유일 정의) 본문에 대상 확인 한 단계만 더한다. 나머지 순서·잠금·감사 기록은 그대로다.
--   대상이 관리자 행이 아니면 재직 직원 행을 FOR SHARE로 잡아, 확인과 이전 사이에 그 직원이 퇴사 처리되지 못하게 한다
--   (퇴사 처리 UPDATE는 이 거래가 끝날 때까지 기다린다). 잠금 순서: 계정(KEY SHARE) → 멤버 행(SHARE) → 직원 행(SHARE) → 매장(UPDATE).
--   직원 행을 매장보다 먼저 잡는다. 직원 퇴사 트리거(점장 해제)는 직원 행 → 점장 상태 순으로 잡고 매장 행은 잡지 않는다.
--   예외(#209 20261204220000과 함께 적용할 때): 직원 행 삭제 뒤 트리거가 같은 계정의 멤버 행을 고쳐(직원 → 멤버 순)
--   같은 사람에게 이전하는 중에 그 직원 행을 지우면 교착이 날 수 있다. PostgreSQL이 한쪽을 40P01로 끝내고 자료는 그대로다.
--   기존 set_store_manager(멤버 → 직원 순)도 같은 성질이라 드문 경우로 두고 받아들인다.
-- 오류: 고정 코드 OWNERSHIP_CURRENT_MEMBER_REQUIRED(기존 OWNERSHIP_* 코드와 같이 기본 SQLSTATE).
--   앱은 lib/utils/error.ts ACTION_MESSAGES로 안내 문구를 보인다.
-- 권한: SECURITY DEFINER·search_path 그대로. REVOKE ALL ... FROM PUBLIC, anon, authenticated, service_role 뒤 authenticated에만 EXECUTE.
-- 선행 파일: 20261117150000_role_model_core(현재 정의), 20261204233000_resigned_member_access(같은 판정, 함께 적용).
-- 적용 순서: 20261204233000 → 이 파일. 앱 변경(오류 문구)과 순서 무관(모르는 코드는 기본 안내로 보인다).
-- 재실행: CREATE OR REPLACE와 REVOKE/GRANT만 쓴다(같은 결과).
-- 되돌리기: 20261117150000의 transfer_store_ownership 정의를 새 보정 파일로 다시 만든다.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.transfer_store_ownership(p_store_id uuid,p_member_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,private,pg_temp AS $$
DECLARE candidate public.store_members; candidate_user uuid;
BEGIN
  IF NOT public.is_store_owner(p_store_id) THEN RAISE EXCEPTION 'OWNERSHIP_OWNER_REQUIRED'; END IF;
  SELECT user_id INTO candidate_user FROM public.store_members WHERE id=p_member_id AND store_id=p_store_id;
  PERFORM 1 FROM auth.users WHERE id=candidate_user FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'OWNERSHIP_APPROVED_MEMBER_REQUIRED'; END IF;
  SELECT * INTO candidate FROM public.store_members WHERE id=p_member_id AND store_id=p_store_id
    AND user_id=candidate_user AND status='approved' AND user_id<>auth.uid() FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'OWNERSHIP_APPROVED_MEMBER_REQUIRED'; END IF;
  -- 받는 사람은 지금 일하는 사람이어야 한다(퇴사자·직원 미연결 멤버 제외). 관리자 멤버 행은 예외(20261204233000과 같은 판정).
  IF candidate.role IS DISTINCT FROM 'admin' THEN
    PERFORM 1 FROM public.employees e WHERE e.store_id=p_store_id AND e.user_id=candidate.user_id AND e.is_active
      ORDER BY e.id FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'OWNERSHIP_CURRENT_MEMBER_REQUIRED'; END IF;
  END IF;
  PERFORM 1 FROM public.stores WHERE id=p_store_id AND owner_id=auth.uid() AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'OWNERSHIP_OWNER_REQUIRED'; END IF;
  INSERT INTO private.store_owner_transfers(transaction_id,store_id,previous_owner_id,next_owner_id)
    VALUES(txid_current(),p_store_id,auth.uid(),candidate.user_id);
  -- role을 올리지 않는다. 옛 사장에게 admin 값이 남아도 관리 권한은 없다.
  UPDATE public.stores SET owner_id=candidate.user_id WHERE id=p_store_id;
END $$;

REVOKE ALL ON FUNCTION public.transfer_store_ownership(uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.transfer_store_ownership(uuid,uuid) TO authenticated;

COMMIT;
