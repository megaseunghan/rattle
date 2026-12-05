-- 목적: (PN1) 매장 소유권을 넘기면 옛 사장의 멤버 행을 '멤버'로 낮춘다.
--   사용자 결정 2026-12-05(노션 「Fable 검토 2차 결과」 PN1 '낮추자'). 보안 보고서 security-2 PN1.
--   지금: 승인된 멤버 행의 role='admin'은 직원 기록이 없어도 '현재 멤버'로 통과한다(20261204233000의 예외).
--     소유권을 넘긴 옛 사장이 여기에 해당해, 매장을 넘긴 뒤에도 재고·레시피·원가를 보고 고칠 수 있었다.
--   바꾼 뒤: 이전하는 그 거래 안에서 옛 사장의 멤버 행 role을 'member'로 바꾼다.
--     → 그 매장에 재직 중인 직원 행이 없으면 옛 사장은 그 매장에 들어오지 못한다(멤버 관리에는 '직원 정보 확인' 멤버로 남는다).
--     → 재직 중인 직원 행이 있으면 그 직원 자격(정규직·파트타이머)만큼만 본다.
--   옛 사장에게 멤버 행이 없으면(사장은 멤버 행 없이도 사장이다) 바꿀 것이 없다. 그 경우 이전 뒤 접근은 원래부터 없다.
-- 바꾸는 것: transfer_store_ownership(20261204234000 유일 최신 정의) 본문에 '옛 사장 멤버 행 낮추기' 한 단계만 더한다.
--   순서: 매장 행 잠금(FOR UPDATE) → 옛 사장 멤버 행 role 낮추기 → 이전 표지 → owner_id 변경.
--   role 변경 감시 트리거(guard_legacy_member_role)는 '호출자가 그 매장 사장'일 때만 통과하므로 owner_id를 바꾸기 전에 낮춘다.
--   잠금 순서: 계정(KEY SHARE) → 받는 사람 멤버 행(SHARE) → 직원 행(SHARE) → 매장(UPDATE) → 옛 사장 멤버 행(UPDATE).
--   옛 사장 본인 멤버 행을 먼저 잡고 매장 행을 기다리는 다른 흐름은 없다(사장은 점장이 될 수 없고, 본인 멤버 행을 고치는 화면이 없다).
-- 기존 자료 보정: 하지 않는다. 메인 세션이 개발 DB를 읽기 전용으로 조회해(2026-12-05) role='admin'이면서 지금 사장이 아닌 멤버 행이
--   0건임을 확인했다. 이전 표지(private.store_owner_transfers)는 쓰고 나면 지워지므로 '소유권을 넘긴 옛 사장'만 골라낼 기록도 없다.
--   운영 DB는 새로 만들므로 대상이 없다. 아래 확인 블록은 그런 행이 있으면 건수만 알린다(자료는 바꾸지 않는다, 0건이면 조용히 끝난다).
-- 정책 문서: docs/intent/점장-권한.md 「매장 설정·멤버」(소유권 이전 줄).
-- 선행 파일(적용 순서): 20261117150000_role_model_core.sql(guard_legacy_member_role·이전 표지), 20261204233000_resigned_member_access.sql,
--   20261204234000_transfer_owner_current_member.sql(직전 정의).
-- 적용 순서: 20261205210000 → 이 파일 → 20261205212000(서로 의존 없음). 앱 변경과 순서 무관.
-- 권한: SECURITY DEFINER·search_path 그대로. REVOKE ALL ... FROM PUBLIC, anon, authenticated, service_role 뒤 authenticated에만 EXECUTE.
-- 재실행: CREATE OR REPLACE와 REVOKE/GRANT만 쓴다(같은 결과).
-- 되돌리기: 20261204234000의 transfer_store_ownership 정의를 새 보정 파일로 다시 만든다(이미 낮춘 행은 그대로 둔다).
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
  -- 옛 사장(지금 호출자)의 멤버 행을 '멤버'로 낮춘다. 아직 사장인 지금 해야 role 변경 감시를 통과한다(20261205211000).
  UPDATE public.store_members SET role='member'
    WHERE store_id=p_store_id AND user_id=auth.uid() AND role IS DISTINCT FROM 'member';
  INSERT INTO private.store_owner_transfers(transaction_id,store_id,previous_owner_id,next_owner_id)
    VALUES(txid_current(),p_store_id,auth.uid(),candidate.user_id);
  -- 받는 사람의 role은 올리지 않는다(사장 판정은 stores.owner_id).
  UPDATE public.stores SET owner_id=candidate.user_id WHERE id=p_store_id;
END $$;

REVOKE ALL ON FUNCTION public.transfer_store_ownership(uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.transfer_store_ownership(uuid,uuid) TO authenticated;
COMMENT ON FUNCTION public.transfer_store_ownership(uuid,uuid) IS
  '매장 소유권 이전. 받는 사람은 지금 일하는 사람, 넘긴 사람의 멤버 행은 member로 낮춘다(20261205211000)';

-- 확인만: 지금 사장이 아닌데 role이 admin인 멤버 행이 남아 있으면 건수를 알린다(자료는 바꾸지 않는다).
DO $$
DECLARE leftover integer;
BEGIN
  SELECT count(*) INTO leftover FROM public.store_members m JOIN public.stores s ON s.id = m.store_id
  WHERE m.role = 'admin' AND s.owner_id IS DISTINCT FROM m.user_id;
  IF leftover > 0 THEN
    RAISE NOTICE 'PN1: 지금 사장이 아닌 관리자 멤버 행이 % 건 있어요. 낮출지 따로 정해 주세요(이 파일은 바꾸지 않아요).', leftover;
  END IF;
END $$;

COMMIT;
