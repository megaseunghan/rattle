-- 목적: 재고 품목마다 '묶음 단위'(한 팩·병·봉지·박스·캔·통에 든 양)를 정해 재고 화면에서 '18팩 · 18,500ml'처럼 함께 보이게 한다.
--   재고는 지금처럼 품목 단위(ml·g·개 등)로 저장한다. 묶음은 보기·입력용 환산값일 뿐이라 레시피 원가·환산(unit_volume)은 그대로다.
--   pack_size: 품목 단위 기준 한 묶음 양(예: 단위 ml, 1팩 = 1000). pack_label: 묶음 이름(팩·병·봉지·박스·캔·통).
--   둘 다 비었거나(묶음 안 씀) 둘 다 차 있어야 한다.
--   기존 unit_volume·unit_volume_unit('개' 품목 1개당 g/mL, 레시피 원가 환산용)과 뜻이 반대라 같은 칸을 쓰지 않는다.
-- 정책 문서: docs/intent/재고-레시피-화면.md 「정한 것 (2026-12-03, 팩 단위·만드는 법)」, 노션 질문함 RQ-25·RQ-26(사용자 답 2026-12-03).
-- 선행 파일: 20261202190000_hide_cost_from_staff.sql(ingredients 표 SELECT를 칸 단위로만 준다 → 새 칸도 칸 단위 GRANT 필요),
--   20261202191000_part_time_stock_guard_low_stock.sql(파트타이머는 current_stock만 바꿀 수 있음 → 새 칸 변경도 자동으로 막힘).
-- 권한: 새 칸은 원가가 아니므로 authenticated에 SELECT를 준다(파트타이머도 '18팩'을 봐야 함). 쓰기 권한·RLS는 바꾸지 않는다
--   (표 단위 INSERT/UPDATE 권한이 새 칸에도 적용되고, 행 범위는 기존 정책, 파트타이머는 기존 트리거가 막는다).
-- 잠금: 기본값 없는 NULL 칸 추가는 메타데이터만 바꾼다. 제약 추가는 표를 한 번 훑는다(새 칸이라 모두 NULL, 품목 수가 작음).
--   ACCESS EXCLUSIVE 잠금을 짧게 잡으므로 lock_timeout 5초로 기다림을 제한한다. 기존 자료는 바꾸지 않는다.
-- 재실행: ADD COLUMN IF NOT EXISTS, 제약은 DROP IF EXISTS 후 다시 추가, GRANT는 같은 결과라 여러 번 실행해도 같다.
-- 적용 순서(중요): 이 파일을 먼저 적용하고 새 앱(재고 화면이 pack_size·pack_label을 읽음)을 발행한다.
--   예전 앱은 이 칸을 읽지 않으므로 먼저 적용해도 영향이 없다. 새 앱은 칸이 없으면(42703) 묶음 없이 예전처럼 읽는다.
-- 주의: 이 파일을 적용한 뒤 20261202190000을 다시 실행하면 표 단위 REVOKE가 이 칸의 SELECT까지 거둔다.
--   그때는 이 파일도 다시 실행해야 한다(새 앱 재고 화면이 권한 거절로 실패함).
-- 검사: scripts/validate-cost-privacy-sql.mjs 8절 (npm run test:sql).
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.ingredients ADD COLUMN IF NOT EXISTS pack_size numeric;
ALTER TABLE public.ingredients ADD COLUMN IF NOT EXISTS pack_label text;

ALTER TABLE public.ingredients DROP CONSTRAINT IF EXISTS ingredients_pack_size_check;
ALTER TABLE public.ingredients ADD CONSTRAINT ingredients_pack_size_check
  CHECK (pack_size IS NULL OR (pack_size > 0 AND pack_size <= 1000000));
ALTER TABLE public.ingredients DROP CONSTRAINT IF EXISTS ingredients_pack_label_check;
ALTER TABLE public.ingredients ADD CONSTRAINT ingredients_pack_label_check
  CHECK (pack_label IS NULL OR pack_label IN ('팩', '병', '봉지', '박스', '캔', '통'));
ALTER TABLE public.ingredients DROP CONSTRAINT IF EXISTS ingredients_pack_pair_check;
ALTER TABLE public.ingredients ADD CONSTRAINT ingredients_pack_pair_check
  CHECK ((pack_size IS NULL) = (pack_label IS NULL));

COMMENT ON COLUMN public.ingredients.pack_size IS '묶음 하나에 든 양(품목 단위 기준). 보기·입력 환산용, 재고는 current_stock(품목 단위)로 저장';
COMMENT ON COLUMN public.ingredients.pack_label IS '묶음 이름: 팩·병·봉지·박스·캔·통. pack_size와 함께 비거나 함께 찬다';

-- 원가가 아닌 칸이라 매장 멤버 모두 읽는다(행 범위는 기존 RLS). 20261202190000 뒤라 표 단위 SELECT가 없으므로 칸 단위로 준다.
GRANT SELECT (pack_size, pack_label) ON public.ingredients TO authenticated;

COMMIT;
