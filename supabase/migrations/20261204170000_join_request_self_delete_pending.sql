-- 목적: 합류 신청자 본인은 '승인 대기' 중인 자기 신청만 지울 수 있게 좁힌다(질문함 #44, 2026-12-04 사용자 답 '추천대로').
--   지금 store_members_delete는 "본인 행이면 상태와 관계없이 삭제"를 허용해서, 거절된 신청자가 앱 밖에서 직접 요청하면
--   거절 기록(status='rejected')이 사라지고 같은 계정으로 다시 신청할 수 있었다(20261204160000 교차검증 지적).
--   바꾼 뒤: 본인은 pending 행만 지운다. 거절 행·승인 행은 본인이 지우지 못한다.
--   관리자(사장·점장)의 삭제는 그대로다. 거절 목록 '제거'는 관리자가 일부러 '다시 신청 허용'을 하는 수단으로 남긴다
--   (앱 확인 문구: '지우면 이 계정이 다시 신청할 수 있어요').
-- 영향 확인: 앱은 store_members를 관리자 화면(removeStoreMember)에서만 지운다. 본인 탈퇴(delete-account Edge Function·
--   delete_user_data)는 서비스 역할·정의자 함수라 이 정책을 거치지 않는다. 승인된 직원이 스스로 매장을 나가는 화면은 없다.
-- 근거: 노션 질문함 #44, docs/private/fable-review(묶음 1-8 교차검증), 20261204160000_join_reject_purge.sql.
-- 선행 파일: 20261117150000_role_model_core.sql(store_members_delete 직전 정의),
--   20261202235000_rls_store_ids_initplan.sql(is_store_admin → rls.admin_store_ids() 모양), 20261204160000_join_reject_purge.sql.
-- 적용 순서: D 세션 첫 번째(170000 → 171000 → 172000 → 173000). 서로 의존은 없다.
-- 자료 변경 없음. 잠금: 정책 하나 교체(store_members 배타 잠금을 짧게 잡는다). 3초 안에 못 잡으면 멈춘다(다시 실행하면 된다).
-- 재실행: DROP POLICY IF EXISTS 후 CREATE라 여러 번 실행해도 같은 결과다.
BEGIN;
SET LOCAL lock_timeout = '3s';

DROP POLICY IF EXISTS store_members_delete ON public.store_members;
CREATE POLICY store_members_delete ON public.store_members FOR DELETE TO authenticated
USING (
  (user_id = (SELECT auth.uid()) AND status = 'pending')
  OR COALESCE(store_id = ANY ((SELECT rls.admin_store_ids())::uuid[]), false)
);
COMMENT ON POLICY store_members_delete ON public.store_members IS
  '본인은 승인 대기 신청만 지운다. 거절 기록은 관리자만 지운다(지우면 다시 신청 가능). 20261204170000';

COMMIT;
