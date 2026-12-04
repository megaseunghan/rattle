-- 목적: 계좌번호 전체 보기를 '매장 사장(소유자) 또는 본인'으로 좁힌다(질문함 #49, 2026-12-04 사용자 답
--   "사장만 보는게 나을거 같음 / 본인은 본인 계좌번호 확인 가능"). 점장은 끝 4자리만 본다(목록·정보 화면의 끝자리 표시는 그대로).
-- 바꾸는 것 1: public.reveal_account_number의 권한 판정 한 줄(is_store_admin → is_store_owner). 본인 판정(직원 행·합류 신청의
--   계정이 호출자)과 접근 기록(private.write_personal_info_access, 20261204161000)·반환 값·오류 코드는 그대로 옮겼다.
--   일용직(daily_laborer)은 본인 계정이 없으므로 사장만 본다.
-- 바꾸는 것 2: 점장도 합류 최종 승인을 한다(권한 표 '초대·합류 승인' 점장 ○). 지금 승인 화면은 신청자가 낸 계좌를 전체 보기로 풀어
--   검토 값에 다시 담아 보내는데, 점장은 이제 풀 수 없다. 그래서 검토 값의 account_number가 'keep_submitted'이면
--   서버가 그 신청에 저장된 계좌(암호화 토큰)를 안에서 풀어 그대로 쓴다. 평문은 서버 밖으로 나가지 않고,
--   검토 사본(reviewed_profile)·직원 행에 저장될 때 기존 트리거가 다시 암호화한다. 신청에 계좌가 없거나 풀 수 없으면
--   JOIN_ACCOUNT_UNAVAILABLE(22023)로 멈춘다(관리자가 계좌를 직접 다시 적으면 된다).
--   approve_join_onboarding은 정의에서 정확히 한 번 나오는 조각 하나만 바꾼다(20261127132000과 같은 방식, 조각이 없거나 둘이면 멈춤).
-- 근거: 노션 질문함 #49, 개인정보 검토 Q1('필요 최소'), docs/intent/점장-권한.md 권한 표(12-04 사용자 결정으로 고침).
-- 선행 파일: 20261127125000_account_number_encryption.sql(원본), 20261204161000_personal_info_access_log.sql(직전 정의·기록 함수),
--   20261117150000_role_model_core.sql(is_store_owner), 20261118160000_join_wage_required.sql·20261127132000_join_income_probation.sql
--   (approve_join_onboarding 현재 정의), 20261127125000(private.reveal_account_token).
-- 필수: 이 SQL을 새 앱보다 먼저 적용한다. 새 앱은 합류 승인에서 'keep_submitted'를 보내므로, 적용 전 서버에서는 모든 합류 승인이 계좌 오류로 막힌다.
-- 적용 순서: 20261204161000 다음이면 된다(D 세션 안에서는 171000 다음). 앱 순서: SQL을 먼저 적용하면 예전 앱의 점장이 '전체 보기'를
--   눌렀을 때 '볼 수 없어요' 오류가 난다(출시 전이라 실제 점장 없음). 새 앱은 점장에게 단추를 보이지 않는다.
-- 자료 변경 없음. 잠금: 함수 정의 교체뿐이다.
-- 재실행: CREATE OR REPLACE라 여러 번 실행해도 같은 결과다. 승인 함수 조각은 이미 바뀌었으면 건너뛴다.
BEGIN;

CREATE OR REPLACE FUNCTION public.reveal_account_number(p_kind text, p_id uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_store uuid; v_owner uuid; v_token text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'ACCOUNT_NUMBER_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  IF p_kind = 'employee' THEN
    SELECT store_id, user_id, account_number INTO v_store, v_owner, v_token FROM public.employees WHERE id = p_id;
  ELSIF p_kind = 'daily_laborer' THEN
    SELECT store_id, NULL::uuid, account_number INTO v_store, v_owner, v_token FROM public.daily_laborers WHERE id = p_id;
  ELSIF p_kind = 'join_profile' THEN
    SELECT store_id, applicant_user_id, account_number INTO v_store, v_owner, v_token FROM public.store_join_profiles WHERE member_id = p_id;
  ELSE
    RAISE EXCEPTION 'ACCOUNT_NUMBER_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  -- 매장 사장 또는 계좌 주인 본인만(점장 ✕, 2026-12-04).
  IF v_store IS NULL OR NOT (coalesce(public.is_store_owner(v_store), false) OR v_owner IS NOT DISTINCT FROM auth.uid() AND v_owner IS NOT NULL) THEN
    RAISE EXCEPTION 'ACCOUNT_NUMBER_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  PERFORM private.write_personal_info_access(v_store, 'account_number_reveal', p_kind, p_id, 1, NULL);
  RETURN private.reveal_account_token(v_token);
END $$;
REVOKE ALL ON FUNCTION public.reveal_account_number(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reveal_account_number(text, uuid) TO authenticated;
COMMENT ON FUNCTION public.reveal_account_number(text, uuid) IS
  '계좌번호 전체 보기: 매장 사장 또는 본인만, 볼 때마다 접근 기록을 남긴다(20261204172000)';

-- 2) 합류 승인: 'keep_submitted'면 신청에 저장된 계좌를 서버 안에서 풀어 검토 값에 넣는다. approve_join_onboarding 안에서만 부른다.
CREATE OR REPLACE FUNCTION private.join_review_with_submitted_account(p_member_id uuid, p_review jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE v_plain text;
BEGIN
  IF p_review IS NULL OR jsonb_typeof(p_review) <> 'object' OR p_review->>'account_number' IS DISTINCT FROM 'keep_submitted' THEN
    RETURN p_review;
  END IF;
  SELECT private.reveal_account_token(j.account_number) INTO v_plain FROM public.store_join_profiles j WHERE j.member_id = p_member_id;
  IF v_plain IS NULL OR v_plain !~ '^[0-9]{6,30}$' THEN RAISE EXCEPTION 'JOIN_ACCOUNT_UNAVAILABLE' USING ERRCODE = '22023'; END IF;
  RETURN jsonb_set(p_review, '{account_number}', to_jsonb(v_plain));
END $$;
REVOKE ALL ON FUNCTION private.join_review_with_submitted_account(uuid, jsonb) FROM PUBLIC, anon, authenticated;

DO $swap$
DECLARE def text;
  old_frag text := 'reviewed:=public.validate_join_profile(p_review);';
  new_frag text := 'reviewed:=public.validate_join_profile(private.join_review_with_submitted_account(m.id,p_review));';
BEGIN
  def := pg_get_functiondef('public.approve_join_onboarding(uuid,integer,jsonb,text,uuid)'::regprocedure);
  IF position(new_frag IN def) > 0 THEN RETURN; END IF;  -- 이미 바뀜(재실행)
  IF (length(def) - length(replace(def, old_frag, ''))) / length(old_frag) <> 1 THEN RAISE EXCEPTION 'JOIN_ACCOUNT_KEEP_BASE_CHANGED'; END IF;
  EXECUTE replace(def, old_frag, new_frag);
END $swap$;

NOTIFY pgrst, 'reload schema';
COMMIT;
