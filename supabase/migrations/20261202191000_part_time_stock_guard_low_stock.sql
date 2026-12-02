-- 목적: 파트타이머가 재고 수량만 고쳐도 'INVENTORY_QUANTITY_ONLY'로 막히던 문제를 고친다.
--   ingredients.is_low_stock은 자동 계산 칸(GENERATED ALWAYS ... STORED)이라 BEFORE 트리거의 NEW에서는 아직 계산되지 않아
--   OLD와 달라 보인다. 그래서 수량만 바꿔도 '다른 칸을 바꿨다'고 판정됐다. 비교에서 is_low_stock을 뺀다
--   (current_stock·min_stock에서 나오는 값이라 min_stock 변경은 그대로 막힌다).
-- 정책: S07 재고 분류 확인(파트타이머도 수량 확인) — docs/intent/재고-레시피-화면.md
-- 선행: 20261101011000_part_time_catalog_write_guards.sql (같은 함수의 원본, 고치지 않고 이 파일로 덮어쓴다)
-- 재실행: CREATE OR REPLACE라 다시 실행해도 같다. 트리거 연결은 그대로 둔다.
BEGIN;

CREATE OR REPLACE FUNCTION public.guard_part_time_inventory_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE sid uuid;
BEGIN
  IF TG_OP='INSERT' THEN sid:=NEW.store_id; ELSE sid:=OLD.store_id; END IF;
  IF auth.uid() IS NOT NULL AND NOT public.is_store_admin(sid) AND public.is_store_part_timer(sid) THEN
    IF TG_OP <> 'UPDATE' THEN
      RAISE EXCEPTION 'INVENTORY_QUANTITY_ONLY' USING ERRCODE='42501';
    END IF;
    IF (to_jsonb(NEW) - ARRAY['current_stock','updated_at','is_low_stock']) IS DISTINCT FROM
       (to_jsonb(OLD) - ARRAY['current_stock','updated_at','is_low_stock']) THEN
      RAISE EXCEPTION 'INVENTORY_QUANTITY_ONLY' USING ERRCODE='42501';
    END IF;
  END IF;
  IF TG_OP='UPDATE' AND NEW.store_id IS DISTINCT FROM OLD.store_id AND auth.uid() IS NOT NULL
     AND NOT public.is_store_admin(NEW.store_id) AND public.is_store_part_timer(NEW.store_id) THEN
    RAISE EXCEPTION 'INVENTORY_QUANTITY_ONLY' USING ERRCODE='42501';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_part_time_inventory_write() FROM PUBLIC, anon, authenticated;

COMMIT;
