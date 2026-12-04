-- 목적: 토스 주문의 유일 키를 전체 toss_order_id 하나에서 (store_id, toss_order_id)로 바꾼다
--   (검토 묶음 1-10, 아키텍처 보고서 A9, 2026-12-04).
--   지금은 다른 매장에 같은 주문 번호가 있으면 upsert_pos_order_batch가 'order belongs to another store'로 묶음 전체(최대 500건)를
--   실패시킨다. 매장을 지우고(7일 유예) 같은 가맹점으로 새 매장을 만들거나 가맹점을 옮기면 새 매장의 매출 동기화가 계속 막힌다.
-- 지금 키(로컬 최종 스키마): toss_sales_toss_order_id_key UNIQUE(toss_order_id) — 20260403_toss_sales.sql에서 toss_sales로 만들고
--   20260408_normalize_toss_orders.sql에서 표 이름만 바꿨다. 원격 이름이 다를 수 있어 이름이 아니라 '열 하나짜리 유일 키'로 찾는다.
-- 중복 자료: 지금 키가 전체 유일이라 (store_id, toss_order_id) 중복은 생길 수 없다. 그래도 아래 1)에서 확인하고 있으면 멈춘다.
--   적용 전 확인 쿼리(읽기 전용, 0행이어야 함):
--     SELECT store_id, toss_order_id, count(*) FROM public.toss_orders GROUP BY 1, 2 HAVING count(*) > 1;
--     SELECT toss_order_id, count(*) FROM public.toss_orders GROUP BY 1 HAVING count(*) > 1;
--   함께 볼 것: 옛 키는 '한 가맹점이 두 매장에 연결된 경우' 두 번째 매장의 동기화를 막는 효과도 있었다. 새 키에서는 두 매장 모두에
--   같은 매출이 들어갈 수 있으므로, 적용 전 아래도 0행인지 확인한다(가맹점 유일 제약은 이 파일 범위 밖, 필요하면 별도 작업).
--     SELECT toss_merchant_id, count(*) FROM public.stores WHERE toss_merchant_id IS NOT NULL AND deleted_at IS NULL GROUP BY 1 HAVING count(*) > 1;
--   삭제 대기 중인 매장을 복구하면 다시 겹칠 수 있으니 deleted_at 조건을 뺀 형태도 같이 본다:
--     SELECT toss_merchant_id, count(*) FROM public.stores WHERE toss_merchant_id IS NOT NULL GROUP BY 1 HAVING count(*) > 1;
-- 같이 맞추는 ON CONFLICT: 앱(lib/services/tossSync.ts)은 upsert_pos_order_batch RPC만 쓰고 직접 upsert하지 않는다.
--   Edge Function(toss-webhook)은 주문을 쓰지 않는다(process_toss_webhook은 가맹점 표만 쓴다).
--   RPC 두 개: upsert_pos_order_batch(현재 동기화), upsert_toss_order_with_items(호출처 없는 예전 함수, 20261119100000에서 anon 회수).
--   두 함수는 최신 본문을 그대로 옮겨 쓰고 ON CONFLICT 대상만 바꾼다(동적 치환 금지 규칙:
--   scripts/validate-pos-visibility-compatibility-sql.mjs). upsert_pos_order_batch = 20261117100000 본문(재무 공유 가드 포함),
--   upsert_toss_order_with_items = 20260409 본문 + 20261023123000이 넣은 재무 공유 가드 한 줄. 소유자·권한(ACL)은
--   CREATE OR REPLACE가 그대로 둔다(새 GRANT 없음). 'order belongs to another store' 분기는 새 키에서는 닿지 않지만 방어용으로 둔다.
-- 선행 파일: 20261117100000_pos_skip_unchanged.sql(upsert_pos_order_batch 최신 본문), 20261023123000_store_setup_financial_sharing.sql,
--   20260409_toss_order_items_category_options.sql(예전 함수). 이 파일 다음: 없음(20261204150000·152000과 서로 독립).
-- 잠금: 새 유일 제약을 만드는 동안 toss_orders를 ACCESS EXCLUSIVE로 잠가 읽기·쓰기가 기다린다(트랜잭션 끝까지). 출시 전이라 주문 행이
--   적어 짧다. 적용 전에 SELECT count(*) FROM public.toss_orders; 로 행 수를 보고, 수십만 행이면 한가한 시간에 적용한다.
-- 자료 보존: 행을 바꾸거나 지우지 않는다. 옛 키를 지우기 전에 새 키를 먼저 만든다.
-- 재실행 안전: 새 제약은 이름으로 확인하고, 함수는 같은 본문으로 다시 만들며, 옛 키가 없으면 지우지 않는다.
-- 되돌림(새 보정 파일로): 다른 매장 같은 주문 번호가 생기기 전이라면 UNIQUE(toss_order_id)를 다시 만들고 두 함수의 대상을 되돌린 뒤
--   toss_orders_store_order_key를 지운다. 그 뒤에 생긴 중복은 먼저 정리해야 한다.
BEGIN;

-- 1) 같은 매장 안 같은 주문 번호 중복이 있으면 멈춘다.
DO $dup$
BEGIN
  IF EXISTS (SELECT 1 FROM public.toss_orders GROUP BY store_id, toss_order_id HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'TOSS_ORDERS_DUPLICATE_STORE_ORDER';
  END IF;
END $dup$;

-- 2) 새 유일 키를 먼저 만든다.
DO $key$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.toss_orders'::regclass AND conname = 'toss_orders_store_order_key') THEN
    ALTER TABLE public.toss_orders ADD CONSTRAINT toss_orders_store_order_key UNIQUE (store_id, toss_order_id);
  END IF;
END $key$;

-- 3) 현재 동기화 함수가 없으면(예상과 다른 서버) 새로 만들지 않고 멈춘다(새로 만들면 기본 권한이 붙는다).
DO $exists$
BEGIN
  IF to_regprocedure('public.upsert_pos_order_batch(uuid,jsonb)') IS NULL THEN RAISE EXCEPTION 'MISSING_UPSERT_POS_ORDER_BATCH'; END IF;
END $exists$;

--    저장 함수 두 개를 최신 본문 그대로 다시 만들되 ON CONFLICT 대상만 (store_id, toss_order_id)로 바꾼다.
--    아래 본문은 20261117100000_pos_skip_unchanged.sql과 ON CONFLICT 한 줄만 다르다.
CREATE OR REPLACE FUNCTION public.upsert_pos_order_batch(p_store_id uuid,p_orders jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE o jsonb; i jsonb; v_order_id uuid; n integer:=0;
  v_incoming jsonb; v_existing jsonb;
BEGIN
  -- Preserve the guard injected by 20261023123000_store_setup_financial_sharing.sql.
  IF NOT public.can_read_store_financials(p_store_id) THEN
    RAISE EXCEPTION 'FINANCIAL_SHARING_DENIED' USING ERRCODE='42501';
  END IF;
  IF auth.uid() IS NULL OR NOT public.user_has_store_access(p_store_id) THEN
    RAISE EXCEPTION 'store access denied' USING ERRCODE='42501';
  END IF;
  IF p_orders IS NULL OR jsonb_typeof(p_orders)<>'array' THEN
    RAISE EXCEPTION 'orders must be an array' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(p_orders)>500 THEN RAISE EXCEPTION 'batch too large' USING ERRCODE='22023'; END IF;
  -- Consistent lock order reduces overlapping sync deadlocks.
  FOR o IN SELECT value FROM jsonb_array_elements(p_orders) ORDER BY value->>'orderId' LOOP
    IF jsonb_typeof(o)<>'object' OR coalesce(o->>'orderId','')='' OR o->>'orderAt' IS NULL
      OR jsonb_typeof(o->'totalAmount') IS DISTINCT FROM 'number'
      OR jsonb_typeof(o->'cardAmount') IS DISTINCT FROM 'number'
      OR jsonb_typeof(o->'cashAmount') IS DISTINCT FROM 'number'
      OR coalesce(o->>'status','') NOT IN ('COMPLETED','CANCELLED','REFUNDED')
      OR jsonb_typeof(o->'items') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'invalid order' USING ERRCODE='22023';
    END IF;
    IF jsonb_array_length(o->'items')>1000 THEN RAISE EXCEPTION 'too many items' USING ERRCODE='22023'; END IF;
    v_order_id:=NULL;
    INSERT INTO public.toss_orders AS existing(store_id,toss_order_id,order_at,total_amount,status,card_amount,cash_amount)
    VALUES(p_store_id,o->>'orderId',(o->>'orderAt')::timestamptz,(o->>'totalAmount')::numeric,o->>'status',
      (o->>'cardAmount')::numeric,(o->>'cashAmount')::numeric)
    ON CONFLICT(store_id,toss_order_id) DO UPDATE SET order_at=excluded.order_at,total_amount=excluded.total_amount,
      status=excluded.status,card_amount=excluded.card_amount,cash_amount=excluded.cash_amount
      WHERE existing.store_id=p_store_id AND
        ROW(existing.order_at,existing.total_amount,existing.status,existing.card_amount,existing.cash_amount)
        IS DISTINCT FROM ROW(excluded.order_at,excluded.total_amount,excluded.status,excluded.card_amount,excluded.cash_amount)
    RETURNING id INTO v_order_id;
    -- ON CONFLICT locks even an unchanged row but does not RETURN it. Resolve its
    -- ID separately, without manufacturing an UPDATE; keep the lock through items.
    IF v_order_id IS NULL THEN
      SELECT id INTO v_order_id FROM public.toss_orders
        WHERE toss_order_id=o->>'orderId' AND store_id=p_store_id FOR UPDATE;
    END IF;
    IF v_order_id IS NULL THEN RAISE EXCEPTION 'order belongs to another store' USING ERRCODE='42501'; END IF;
    v_incoming:='[]'::jsonb;
    FOR i IN SELECT value FROM jsonb_array_elements(o->'items') LOOP
      IF jsonb_typeof(i)<>'object' OR coalesce(i->>'itemName','')=''
        OR jsonb_typeof(i->'quantity') IS DISTINCT FROM 'number'
        OR jsonb_typeof(i->'unitPrice') IS DISTINCT FROM 'number'
        OR jsonb_typeof(i->'totalPrice') IS DISTINCT FROM 'number'
        OR (i ? 'optionChoices' AND jsonb_typeof(i->'optionChoices')<>'array') THEN
        RAISE EXCEPTION 'invalid item' USING ERRCODE='22023';
      END IF;
      -- Compare typed persisted values, including defaults, without item IDs or
      -- input order. Duplicate line counts and option-array order remain meaningful.
      v_incoming:=v_incoming || jsonb_build_array(jsonb_build_object(
        'store_id',p_store_id,'item_id',i->>'itemId','item_name',i->>'itemName',
        'category_name',coalesce(i->>'categoryName',''), 'quantity',(i->>'quantity')::numeric,
        'unit_price',(i->>'unitPrice')::numeric,'total_price',(i->>'totalPrice')::numeric,
        'option_choices',coalesce(i->'optionChoices','[]'::jsonb)));
    END LOOP;
    SELECT coalesce(jsonb_agg(value ORDER BY value),'[]'::jsonb) INTO v_incoming
      FROM jsonb_array_elements(v_incoming);
    SELECT coalesce(jsonb_agg(line ORDER BY line),'[]'::jsonb) INTO v_existing
      FROM (SELECT jsonb_build_object('store_id',d.store_id,'item_id',d.item_id,
        'item_name',d.item_name,'category_name',d.category_name,'quantity',d.quantity,
        'unit_price',d.unit_price,'total_price',d.total_price,'option_choices',d.option_choices) AS line
        FROM public.toss_order_items d WHERE d.order_id=v_order_id) persisted;
    IF v_existing IS DISTINCT FROM v_incoming THEN
      DELETE FROM public.toss_order_items d WHERE d.order_id=v_order_id;
      INSERT INTO public.toss_order_items(order_id,store_id,item_id,item_name,category_name,quantity,unit_price,total_price,option_choices)
      SELECT v_order_id,p_store_id,x.item_id,x.item_name,x.category_name,x.quantity,x.unit_price,x.total_price,x.option_choices
      FROM jsonb_to_recordset(v_incoming) AS x(store_id uuid,item_id text,item_name text,category_name text,
        quantity numeric,unit_price numeric,total_price numeric,option_choices jsonb);
    END IF;
    n:=n+1;
  END LOOP;
  RETURN n;
END $$;

--    예전 함수(호출처 없음)는 서버에 있을 때만 다시 만든다. 없는 서버에 새로 만들지 않는다.
DO $legacy$
BEGIN
  IF to_regprocedure('public.upsert_toss_order_with_items(uuid,text,timestamptz,numeric,text,jsonb)') IS NULL THEN RETURN; END IF;
  EXECUTE $create$
CREATE OR REPLACE FUNCTION public.upsert_toss_order_with_items(
  p_store_id UUID,
  p_toss_order_id TEXT,
  p_order_at TIMESTAMPTZ,
  p_total_amount NUMERIC,
  p_status TEXT,
  p_items JSONB
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_internal_order_id UUID;
  v_item JSONB;
BEGIN
  -- 20261023123000_store_setup_financial_sharing.sql이 넣은 재무 공유 가드.
  IF NOT public.can_read_store_financials(p_store_id) THEN RAISE EXCEPTION 'FINANCIAL_SHARING_DENIED' USING ERRCODE='42501'; END IF;
  -- 1. 주문 마스터 Upsert
  INSERT INTO toss_orders (store_id, toss_order_id, order_at, total_amount, status)
  VALUES (p_store_id, p_toss_order_id, p_order_at, p_total_amount, p_status)
  ON CONFLICT (store_id, toss_order_id)
  DO UPDATE SET
    status = EXCLUDED.status,
    total_amount = EXCLUDED.total_amount,
    order_at = EXCLUDED.order_at
  RETURNING id INTO v_internal_order_id;

  -- 2. 기존 상세 항목 삭제 (교체 방식)
  DELETE FROM toss_order_items WHERE order_id = v_internal_order_id;

  -- 3. 새 상세 항목 삽입
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    INSERT INTO toss_order_items (
      order_id, store_id,
      item_id, item_name, category_name,
      quantity, unit_price, total_price,
      option_choices
    )
    VALUES (
      v_internal_order_id,
      p_store_id,
      v_item->>'itemId',
      v_item->>'itemName',
      COALESCE(v_item->>'categoryName', ''),
      (v_item->>'quantity')::NUMERIC,
      (v_item->>'unitPrice')::NUMERIC,
      (v_item->>'totalPrice')::NUMERIC,
      COALESCE(v_item->'optionChoices', '[]'::JSONB)
    );
  END LOOP;

  RETURN v_internal_order_id;
END;
$fn$
  $create$;
END $legacy$;

-- 옛 키를 대상으로 하는 함수가 남아 있으면 지운 뒤 저장이 실패하므로 여기서 멈춘다.
DO $remain$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prosrc ~* 'ON\s+CONFLICT\s*\(\s*toss_order_id\s*\)') THEN
    RAISE EXCEPTION 'TOSS_ORDER_ID_CONFLICT_TARGET_REMAINS';
  END IF;
END $remain$;

-- 4) 옛 '주문 번호 하나' 유일 키를 지운다(제약이든 제약 없는 유일 인덱스든). 다른 객체가 기대고 있으면 CASCADE 없이 실패해 멈춘다.
DO $drop$
DECLARE
  col smallint;
  target record;
BEGIN
  SELECT attnum INTO col FROM pg_attribute
    WHERE attrelid = 'public.toss_orders'::regclass AND attname = 'toss_order_id' AND NOT attisdropped;
  FOR target IN SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.toss_orders'::regclass AND contype = 'u' AND conkey = ARRAY[col] LOOP
    EXECUTE format('ALTER TABLE public.toss_orders DROP CONSTRAINT %I', target.conname);
  END LOOP;
  FOR target IN SELECT i.indexrelid::regclass::text AS name FROM pg_index i
    WHERE i.indrelid = 'public.toss_orders'::regclass AND i.indisunique AND i.indpred IS NULL
      AND i.indkey::smallint[] = ARRAY[col]
      AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = i.indexrelid) LOOP
    EXECUTE format('DROP INDEX %s', target.name);
  END LOOP;
END $drop$;

NOTIFY pgrst, 'reload schema';
COMMIT;
