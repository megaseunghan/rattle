// Local PGlite only: no environment credentials or remote writes. QA-20261202-cost-privacy.
// 20261202190000_hide_cost_from_staff.sql을 축약 스키마에 적용해, 정규직·파트타이머가 표를 직접 읽어도
// 재료 단가·레시피 원가·마진율·발주 단가를 받지 못하는지(걸러 찾기도 막힘), 사장·점장은 함수로 받는지,
// 원가가 아닌 칸 읽기와 기존 쓰기(재고 수량·품목 추가·단가 고치기)는 그대로인지 확인한다.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const dir = new URL('../supabase/migrations/', import.meta.url);
const migration = name => readFile(new URL(name, dir), 'utf8');
async function definitionOf(file, startsWith) {
  const lines = (await migration(file)).split('\n');
  const start = lines.findIndex(line => line.startsWith(startsWith));
  assert.ok(start >= 0, `${file}: ${startsWith} not found`);
  const end = lines.findIndex((line, i) => i >= start && /\$\$;\s*$/.test(line));
  return lines.slice(start, end + 1).join('\n');
}

const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const users = { owner: id(1), manager: id(2), regular: id(3), part: id(4), outsider: id(5), pending: id(6) };
const store = id(21);
const otherStore = id(22);
const deletedStore = id(23);
const ing = { milk: id(31), bean: id(32), noPrice: id(33), other: id(34), gone: id(35) };
const recipe = { latte: id(41), unknown: id(42), other: id(43), gone: id(44) };
let checks = 0;
const check = (actual, expected, name) => { assert.deepEqual(actual, expected, name); checks++; };
async function rejects(promise, pattern, name) { await assert.rejects(promise, e => pattern.test(String(e.message)), name); checks++; }
async function as(user, sql, params = []) {
  return db.transaction(async tx => {
    await tx.exec(`SET LOCAL ROLE ${user ? 'authenticated' : 'anon'}`);
    await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user ?? '']);
    return tx.query(sql, params);
  });
}
const rows = async (user, sql, params) => (await as(user, sql, params)).rows;
const DENIED = /permission denied/;

await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth; CREATE SCHEMA private;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  GRANT USAGE ON SCHEMA public, auth TO anon, authenticated;
  GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated;
  CREATE TABLE public.stores(id uuid PRIMARY KEY, owner_id uuid, deleted_at timestamptz);
  CREATE TABLE public.store_members(id serial PRIMARY KEY, store_id uuid, user_id uuid, status text);
  CREATE TABLE public.employees(id serial PRIMARY KEY, store_id uuid, user_id uuid, employment_type text NOT NULL);
  CREATE TABLE private.managers(store_id uuid, user_id uuid);
  -- 원격과 같은 칸 구성(2026-12-02 조회)
  CREATE TABLE public.ingredients(id uuid PRIMARY KEY, store_id uuid NOT NULL, name text NOT NULL, category text NOT NULL DEFAULT '기타',
    current_stock numeric NOT NULL DEFAULT 0, unit text NOT NULL DEFAULT '개', min_stock numeric NOT NULL DEFAULT 0, last_price numeric DEFAULT 0,
    updated_at timestamptz DEFAULT now(), created_at timestamptz DEFAULT now(),
    is_low_stock boolean GENERATED ALWAYS AS (current_stock <= min_stock) STORED, unit_volume numeric, unit_volume_unit text,
    category_id uuid, price_before_purchases numeric, manual_price_version integer NOT NULL DEFAULT 0, legacy_latest_receipt_id uuid);
  CREATE TABLE public.recipes(id uuid PRIMARY KEY, store_id uuid NOT NULL, name text NOT NULL, category text NOT NULL DEFAULT '미분류',
    selling_price numeric NOT NULL DEFAULT 0, cost numeric DEFAULT 0, margin_rate numeric DEFAULT 0, created_at timestamptz DEFAULT now(),
    photo_path text, serving_note text, steps text[] NOT NULL DEFAULT '{}');
  CREATE TABLE public.recipe_ingredients(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), recipe_id uuid NOT NULL, ingredient_id uuid,
    quantity numeric NOT NULL, unit text);
  CREATE TABLE public.orders(id uuid PRIMARY KEY, store_id uuid NOT NULL);
  CREATE TABLE public.order_items(id uuid PRIMARY KEY, order_id uuid, ingredient_id uuid, quantity numeric, unit text, unit_price numeric DEFAULT 0, subtotal numeric DEFAULT 0);
  -- Supabase 기본: public 표 전체 권한을 anon·authenticated에 준다.
  GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
  CREATE FUNCTION public.is_store_admin(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, private AS $$
    SELECT EXISTS (SELECT 1 FROM public.stores WHERE id = sid AND owner_id = auth.uid())
      OR EXISTS (SELECT 1 FROM private.managers WHERE store_id = sid AND user_id = auth.uid()) $$;
  CREATE FUNCTION public.is_store_member(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT public.is_store_admin(sid) OR EXISTS (SELECT 1 FROM public.store_members WHERE store_id = sid AND user_id = auth.uid() AND status = 'approved') $$;
  CREATE FUNCTION public.is_store_part_timer(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT EXISTS (SELECT 1 FROM public.employees WHERE store_id = sid AND user_id = auth.uid() AND employment_type = 'part_time') $$;
  CREATE FUNCTION public.can_manage_recipes(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT public.is_store_admin(sid) OR (public.is_store_member(sid) AND NOT public.is_store_part_timer(sid)) $$;
  CREATE FUNCTION public.deleted_store_ids() RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT coalesce(array_agg(id), '{}') FROM public.stores WHERE deleted_at IS NOT NULL $$;
  GRANT EXECUTE ON FUNCTION public.is_store_admin(uuid), public.is_store_member(uuid), public.is_store_part_timer(uuid),
    public.can_manage_recipes(uuid), public.deleted_store_ids() TO authenticated;
  -- RLS는 원격 정책을 줄여 옮긴 것(행 범위만, 칸 권한과 무관).
  ALTER TABLE public.ingredients ENABLE ROW LEVEL SECURITY;
  CREATE POLICY ingredients_member_all ON public.ingredients FOR ALL USING (public.is_store_member(store_id)) WITH CHECK (public.is_store_member(store_id));
  ALTER TABLE public.recipes ENABLE ROW LEVEL SECURITY;
  CREATE POLICY recipes_select ON public.recipes FOR SELECT USING (public.is_store_member(store_id));
  CREATE POLICY recipes_manage ON public.recipes FOR ALL USING (public.can_manage_recipes(store_id)) WITH CHECK (public.can_manage_recipes(store_id));
  ALTER TABLE public.recipe_ingredients ENABLE ROW LEVEL SECURITY;
  -- recipe_ingredients 읽기 정책은 손으로 적지 않는다: 20261202190000 7절이 만든 정책으로 파트 재료 읽기를 검사한다.
  ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
  CREATE POLICY orders_member_all ON public.orders FOR ALL USING (public.is_store_member(store_id));
  ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
  CREATE POLICY order_items_member_all ON public.order_items FOR ALL USING (order_id IN (SELECT o.id FROM public.orders o WHERE public.is_store_member(o.store_id)));`);
// 실제 원가 계산 함수·뷰·파트타이머 수량만 트리거(현재 원본 정의)
const READ_MODELS = '20261023120000_read_models_and_integrity.sql';
await db.exec(await definitionOf(READ_MODELS, 'CREATE FUNCTION public.unit_base_factor'));
await db.exec(await definitionOf(READ_MODELS, 'CREATE FUNCTION public.recipe_line_cost'));
await db.exec(await migration('20261120122000_recipe_cost_unknown.sql'));
await db.exec('GRANT SELECT ON public.recipe_costs TO anon, authenticated');
await db.exec(await definitionOf('20261101011000_part_time_catalog_write_guards.sql', 'CREATE OR REPLACE FUNCTION public.guard_part_time_inventory_write()'));
await db.exec(`CREATE TRIGGER guard_part_time_inventory_write BEFORE INSERT OR UPDATE OR DELETE ON public.ingredients
  FOR EACH ROW EXECUTE FUNCTION public.guard_part_time_inventory_write();`);

await db.exec(`INSERT INTO public.stores VALUES ('${store}', '${users.owner}', NULL), ('${otherStore}', '${users.outsider}', NULL), ('${deletedStore}', '${users.owner}', now());
  INSERT INTO private.managers VALUES ('${store}', '${users.manager}');
  INSERT INTO public.store_members(store_id, user_id, status) VALUES
    ('${store}', '${users.manager}', 'approved'), ('${store}', '${users.regular}', 'approved'),
    ('${store}', '${users.part}', 'approved'), ('${store}', '${users.pending}', 'pending');
  INSERT INTO public.employees(store_id, user_id, employment_type) VALUES ('${store}', '${users.regular}', 'regular'), ('${store}', '${users.part}', 'part_time');
  INSERT INTO public.ingredients(id, store_id, name, current_stock, unit, last_price, price_before_purchases) VALUES
    ('${ing.milk}', '${store}', '우유', 5000, 'ml', 3, 2.5), ('${ing.bean}', '${store}', '원두', 1000, 'g', 40, NULL),
    ('${ing.noPrice}', '${store}', '시럽', 10, '개', NULL, NULL), ('${ing.other}', '${otherStore}', '남의 우유', 1, 'ml', 9, NULL),
    ('${ing.gone}', '${deletedStore}', '지운 매장 우유', 1, 'ml', 7, NULL);
  INSERT INTO public.recipes(id, store_id, name, selling_price, cost, margin_rate) VALUES
    ('${recipe.latte}', '${store}', '라테', 5000, 1380, 72.4), ('${recipe.unknown}', '${store}', '시럽 라테', 5500, 0, 0),
    ('${recipe.other}', '${otherStore}', '남의 라테', 4000, 900, 77.5), ('${recipe.gone}', '${deletedStore}', '지운 매장 라테', 4000, 900, 77.5);
  INSERT INTO public.recipe_ingredients(recipe_id, ingredient_id, quantity, unit) VALUES
    ('${recipe.latte}', '${ing.milk}', 200, 'ml'), ('${recipe.latte}', '${ing.bean}', 18, 'g'),
    ('${recipe.unknown}', '${ing.milk}', 200, 'ml'), ('${recipe.unknown}', '${ing.noPrice}', 1, '개'),
    ('${recipe.other}', '${ing.other}', 100, 'ml'), ('${recipe.gone}', '${ing.gone}', 100, 'ml');
  INSERT INTO public.orders VALUES ('${id(51)}', '${store}');
  INSERT INTO public.order_items VALUES ('${id(52)}', '${id(51)}', '${ing.milk}', 1000, 'ml', 3, 3000);`);

// 적용 전에는 정규직·파트타이머도 단가를 읽을 수 있었다(이 검사가 실제 차이를 본다는 확인).
check((await rows(users.part, `SELECT last_price FROM public.ingredients WHERE id = '${ing.milk}'`)).map(r => Number(r.last_price)), [3], 'before: part-timer could read price');

const FILE = '20261202190000_hide_cost_from_staff.sql';
await db.exec(await migration(FILE));
await db.exec(await migration(FILE)); // 재실행해도 같은 결과
checks++;

const INGREDIENT_COLS = 'id, store_id, name, category, current_stock, unit, min_stock, updated_at, created_at, is_low_stock, unit_volume, unit_volume_unit, category_id, manual_price_version, legacy_latest_receipt_id';
const RECIPE_COLS = 'id, store_id, name, category, selling_price, created_at, photo_path, serving_note, steps';

// 1. 원가 칸은 누구도 표에서 직접 읽지 못한다(사장·점장은 함수로). 걸러 찾기(WHERE)로 짐작하는 것도 막힌다.
for (const [who, user] of Object.entries({ owner: users.owner, manager: users.manager, regular: users.regular, part: users.part, anon: null })) {
  await rejects(as(user, 'SELECT last_price FROM public.ingredients'), DENIED, `${who}: ingredients.last_price denied`);
  await rejects(as(user, 'SELECT price_before_purchases FROM public.ingredients'), DENIED, `${who}: price_before_purchases denied`);
  await rejects(as(user, 'SELECT * FROM public.ingredients'), DENIED, `${who}: ingredients * denied`);
  await rejects(as(user, 'SELECT id FROM public.ingredients WHERE last_price > 10'), DENIED, `${who}: filter by price denied`);
  await rejects(as(user, 'SELECT cost FROM public.recipes'), DENIED, `${who}: recipes.cost denied`);
  await rejects(as(user, 'SELECT margin_rate FROM public.recipes'), DENIED, `${who}: recipes.margin_rate denied`);
  await rejects(as(user, 'SELECT id FROM public.recipes ORDER BY cost'), DENIED, `${who}: order by cost denied`);
  await rejects(as(user, 'SELECT unit_price FROM public.order_items'), DENIED, `${who}: order_items.unit_price denied`);
  await rejects(as(user, 'SELECT subtotal FROM public.order_items'), DENIED, `${who}: order_items.subtotal denied`);
  await rejects(as(user, 'SELECT cost FROM public.recipe_costs'), DENIED, `${who}: recipe_costs view denied`);
}

// 2. 원가가 아닌 칸은 그대로 읽힌다(행 범위는 RLS 그대로, 판매가 포함).
check((await rows(users.part, `SELECT ${INGREDIENT_COLS} FROM public.ingredients ORDER BY name`)).map(r => r.name), ['시럽', '우유', '원두'], 'part-timer reads stock columns');
check((await rows(users.regular, `SELECT ${RECIPE_COLS} FROM public.recipes ORDER BY name`)).map(r => [r.name, Number(r.selling_price)]),
  [['라테', 5000], ['시럽 라테', 5500]], 'regular reads recipes with selling price');
check((await rows(users.part, `SELECT r.name, ri.quantity, i.name AS ingredient, i.unit FROM public.recipes r
  JOIN public.recipe_ingredients ri ON ri.recipe_id = r.id JOIN public.ingredients i ON i.id = ri.ingredient_id
  WHERE r.id = '${recipe.latte}' ORDER BY i.name`)).map(r => r.ingredient), ['우유', '원두'], 'part-timer reads recipe ingredients (embed)');
// 재료 줄 표를 직접 읽어도 그 매장 줄만(정책 범위: 승인된 매장 멤버).
check((await rows(users.part, 'SELECT recipe_id FROM public.recipe_ingredients')).length, 4, 'part-timer reads only own store recipe lines');
check((await rows(users.outsider, `SELECT 1 FROM public.recipe_ingredients WHERE recipe_id = '${recipe.latte}'`)).length, 0, 'outsider cannot read other store lines');
check((await rows(users.pending, 'SELECT 1 FROM public.recipe_ingredients')).length, 0, 'pending member reads no lines');
check((await rows(users.regular, 'SELECT id, order_id, ingredient_id, quantity, unit FROM public.order_items')).length, 1, 'regular reads order item without price');
check((await rows(users.outsider, `SELECT id FROM public.ingredients WHERE store_id = '${store}'`)).length, 0, 'outsider still blocked by RLS');

// 3. 재료 단가 함수: 그 매장 사장·점장·정규직만(파트타이머 ✕, 권한 표 2026-12-03).
const prices = async (user, sid, ids = null) => (await rows(user, 'SELECT id, last_price FROM public.get_ingredient_prices($1, $2) ORDER BY id', [sid, ids]))
  .map(r => [r.id, r.last_price === null ? null : Number(r.last_price)]);
check(await prices(users.owner, store), [[ing.milk, 3], [ing.bean, 40], [ing.noPrice, null]], 'owner gets prices (unknown stays null)');
check(await prices(users.manager, store, [ing.bean]), [[ing.bean, 40]], 'manager gets selected price');
check(await prices(users.regular, store, [ing.milk]), [[ing.milk, 3]], 'regular gets prices');
check(await prices(users.part, store), [], 'part-timer gets no prices');
check(await prices(users.pending, store), [], 'pending gets no prices');
check(await prices(users.outsider, store), [], 'other store owner gets no prices');
check(await prices(users.outsider, otherStore), [[ing.other, 9]], 'other store owner gets own prices');
check(await prices(users.owner, deletedStore), [], 'deleted store gives no prices');
await rejects(as(null, 'SELECT * FROM public.get_ingredient_prices($1)', [store]), DENIED, 'anon cannot call price function');

// 4. 레시피 원가 함수: 재료 단가로 계산한 값, 그 매장 사장·점장·정규직만(파트타이머 ✕). 단가를 모르는 재료가 있으면 null.
const costs = async (user, ids) => (await rows(user, 'SELECT recipe_id, cost, margin_rate FROM public.get_recipe_costs($1) ORDER BY recipe_id', [ids]))
  .map(r => [r.recipe_id, r.cost === null ? null : Number(r.cost), r.margin_rate === null ? null : Number(Number(r.margin_rate).toFixed(1))]);
const all = Object.values(recipe);
check(await costs(users.owner, all), [[recipe.latte, 1320, 73.6], [recipe.unknown, null, null]], 'owner gets live costs');
check(await costs(users.manager, [recipe.latte]), [[recipe.latte, 1320, 73.6]], 'manager gets cost');
check(await costs(users.regular, all), [[recipe.latte, 1320, 73.6], [recipe.unknown, null, null]], 'regular gets live costs');
check(await costs(users.part, all), [], 'part-timer gets no cost');
check(await costs(users.outsider, all), [[recipe.other, 900, 77.5]], 'other store owner sees only own recipe cost');
await rejects(as(null, 'SELECT * FROM public.get_recipe_costs($1)', [all]), DENIED, 'anon cannot call cost function');
check((await rows(users.owner, 'SELECT count(*)::int AS n FROM public.get_recipe_costs($1)', [Array.from({ length: 600 }, () => recipe.latte)]))[0].n, 1, 'long id list is capped, no error');

// 5-0. 원격과 같은 자동 계산 칸(is_low_stock) 때문에 파트타이머 수량 저장이 막히던 기존 문제를 재현하고 보정한다.
await rejects(as(users.part, `UPDATE public.ingredients SET current_stock = 4000 WHERE id = '${ing.milk}'`), /INVENTORY_QUANTITY_ONLY/,
  'before guard fix: part-timer quantity update blocked by generated column');
const GUARD_FIX = '20261202191000_part_time_stock_guard_low_stock.sql';
await db.exec(await migration(GUARD_FIX));
await db.exec(await migration(GUARD_FIX));
checks++;
await rejects(as(users.part, `UPDATE public.ingredients SET min_stock = 1 WHERE id = '${ing.milk}'`), /INVENTORY_QUANTITY_ONLY/, 'part-timer still cannot change min stock');
await rejects(as(users.part, `INSERT INTO public.ingredients(id, store_id, name) VALUES ('${id(38)}', '${store}', '파트 품목')`), /INVENTORY_QUANTITY_ONLY/, 'part-timer still cannot add item');

// 5. 쓰기는 그대로: 파트타이머 수량, 정규직 품목 추가(단가 적어도 됨)·고치기, 사장 단가 고치기 → 함수에 반영.
check((await rows(users.part, `UPDATE public.ingredients SET current_stock = 4000, updated_at = now() WHERE id = '${ing.milk}' RETURNING id, current_stock`))
  .map(r => Number(r.current_stock)), [4000], 'part-timer still updates quantity (returning allowed columns)');
await rejects(as(users.part, `UPDATE public.ingredients SET last_price = 1 WHERE id = '${ing.milk}'`), /INVENTORY_QUANTITY_ONLY/, 'part-timer still cannot change price');
check((await rows(users.regular, `INSERT INTO public.ingredients(id, store_id, name, unit, last_price) VALUES ('${id(36)}', '${store}', '바닐라', '개', 500) RETURNING id, name`))
  .map(r => r.name), ['바닐라'], 'regular adds item (returning allowed columns)');
await rejects(as(users.regular, `INSERT INTO public.ingredients(id, store_id, name) VALUES ('${id(37)}', '${store}', '연유') RETURNING *`), DENIED, 'returning * denied');
check((await rows(users.regular, `UPDATE public.ingredients SET min_stock = 2 WHERE id = '${ing.bean}' RETURNING id`)).length, 1, 'regular edits item without touching price');
check((await rows(users.owner, `UPDATE public.ingredients SET last_price = 50 WHERE id = '${ing.bean}' RETURNING id`)).length, 1, 'owner edits price');
check(await prices(users.owner, store, [ing.bean, id(36)]), [[ing.bean, 50], [id(36), 500]], 'price edits visible to owner via function');
check((await rows(users.regular, `INSERT INTO public.recipes(id, store_id, name, selling_price, cost, margin_rate) VALUES ('${id(45)}', '${store}', '포스 메뉴', 3000, 0, 0) RETURNING id`)).length,
  1, 'catalog import insert still works');
check((await rows(users.regular, `UPDATE public.recipes SET selling_price = 3500 WHERE id = '${id(45)}' RETURNING id, selling_price`)).map(r => Number(r.selling_price)),
  [3500], 'regular updates selling price');
check(Number((await db.query(`SELECT last_price FROM public.ingredients WHERE id = '${ing.milk}'`)).rows[0].last_price), 3, 'price untouched by staff edits');

// 6. 함수 보안 설정
const fns = (await db.query(`SELECT p.proname, p.prosecdef, p.proconfig, has_function_privilege('anon', p.oid, 'execute') AS anon_exec
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname IN ('get_ingredient_prices', 'get_recipe_costs') ORDER BY 1`)).rows;
check(fns.map(f => [f.proname, f.prosecdef, f.proconfig, f.anon_exec]),
  [['get_ingredient_prices', true, ['search_path=public'], false], ['get_recipe_costs', true, ['search_path=public'], false]], 'definer functions pinned and closed to anon');

// 7. 뒤에 오는 마이그레이션이 원가 표를 다시 통째로 열지 않는다(표 단위 SELECT·ALL 재부여 금지, 칸 단위만).
const HIDE = '20261202190000_hide_cost_from_staff.sql';
const later = (await readdir(dir)).filter(name => name.endsWith('.sql') && name > HIDE).sort();
const regrant = /GRANT\s+(SELECT|ALL(\s+PRIVILEGES)?)\s+ON\s+(TABLE\s+)?(public\.)?(ingredients|recipes|order_items|recipe_costs)\b|GRANT\s+(SELECT|ALL(\s+PRIVILEGES)?)\s+ON\s+ALL\s+TABLES\s+IN\s+SCHEMA\s+public/i;
for (const name of later) {
  const sql = (await readFile(new URL(name, dir), 'utf8')).replace(/--.*$/gm, '');
  assert.equal(regrant.test(sql), false, `${name} must not re-grant table-level SELECT on cost tables`);
}
checks++;

// 8. 묶음 단위(20261203150000): 원가가 아닌 칸이라 파트타이머도 읽고, 고치기는 정규직 이상만(파트는 기존 트리거가 막음).
await rejects(as(users.part, 'SELECT pack_size FROM public.ingredients'), /pack_size/, 'before pack migration: column missing');
const PACK = '20261203150000_ingredient_pack_unit.sql';
await db.exec(await migration(PACK));
await db.exec(await migration(PACK)); // 재실행해도 같은 결과
checks++;
check((await rows(users.part, `SELECT ${INGREDIENT_COLS}, pack_size, pack_label FROM public.ingredients WHERE id = '${ing.milk}'`))
  .map(r => [r.pack_size, r.pack_label]), [[null, null]], 'part-timer reads pack columns (empty by default)');
check((await rows(users.regular, `UPDATE public.ingredients SET pack_size = 1000, pack_label = '팩' WHERE id = '${ing.milk}' RETURNING pack_size, pack_label`))
  .map(r => [Number(r.pack_size), r.pack_label]), [[1000, '팩']], 'regular sets pack (returning pack columns)');
check((await rows(users.part, `SELECT pack_size, pack_label FROM public.ingredients WHERE id = '${ing.milk}'`))
  .map(r => [Number(r.pack_size), r.pack_label]), [[1000, '팩']], 'part-timer sees pack');
await rejects(as(users.part, `UPDATE public.ingredients SET pack_size = 500 WHERE id = '${ing.milk}'`), /INVENTORY_QUANTITY_ONLY/, 'part-timer cannot change pack size');
await rejects(as(users.part, `UPDATE public.ingredients SET pack_label = '병' WHERE id = '${ing.milk}'`), /INVENTORY_QUANTITY_ONLY/, 'part-timer cannot change pack label');
check((await rows(users.part, `UPDATE public.ingredients SET current_stock = 18000 WHERE id = '${ing.milk}' RETURNING current_stock, pack_size`))
  .map(r => [Number(r.current_stock), Number(r.pack_size)]), [[18000, 1000]], 'part-timer still saves quantity with pack set');
await rejects(as(users.owner, `UPDATE public.ingredients SET pack_size = 1000, pack_label = NULL WHERE id = '${ing.bean}'`), /ingredients_pack_pair_check/, 'size without label rejected');
await rejects(as(users.owner, `UPDATE public.ingredients SET pack_size = 0, pack_label = '팩' WHERE id = '${ing.bean}'`), /ingredients_pack_size_check/, 'zero size rejected');
await rejects(as(users.owner, `UPDATE public.ingredients SET pack_size = 1000, pack_label = '상자' WHERE id = '${ing.bean}'`), /ingredients_pack_label_check/, 'unknown label rejected');
check((await rows(users.owner, `UPDATE public.ingredients SET pack_size = NULL, pack_label = NULL WHERE id = '${ing.milk}' RETURNING pack_size`))
  .map(r => r.pack_size), [null], 'owner clears pack');
check((await rows(users.regular, `INSERT INTO public.ingredients(id, store_id, name, unit, pack_size, pack_label) VALUES ('${id(39)}', '${store}', '컵', '개', 50, '박스') RETURNING pack_label`))
  .map(r => r.pack_label), ['박스'], 'regular adds item with pack');
await rejects(as(users.regular, 'SELECT last_price FROM public.ingredients'), DENIED, 'pack migration keeps price hidden');
check((await rows(users.outsider, `SELECT pack_size FROM public.ingredients WHERE store_id = '${store}'`)).length, 0, 'outsider still blocked by RLS (pack)');

console.log(`cost privacy SQL: ${checks} checks passed`);
await db.close();
