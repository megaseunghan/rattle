// Local PGlite only: no environment credentials or remote writes. QA-20261202-stock-check-recipe.
// 20261202171000_stock_check_recipe_details.sql을 축약 스키마에 적용해
// 분류 확인 함수(멤버만·바뀐 품목만·옮겨진 품목이 섞이면 아무것도 저장 안 함·파트타이머 수량만 트리거 유지),
// 확인 기록 표 직접 쓰기 차단, 레시피 새 칸 제약, 레시피 사진 저장소 경로·역할 권한을 확인한다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const dir = new URL('../supabase/migrations/', import.meta.url);
const migration = name => readFile(new URL(name, dir), 'utf8');
async function definitionOf(file, startsWith) {
  const lines = (await migration(file)).split('\n');
  const start = lines.findIndex(line => line.startsWith(startsWith));
  assert.ok(start >= 0, `${file}: ${startsWith} not found`);
  const end = lines.findIndex((line, i) => i > start && /\$\$;\s*$/.test(line));
  return lines.slice(start, end + 1).join('\n');
}

const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const users = { owner: id(1), manager: id(2), regular: id(3), part: id(4), outsider: id(5), pending: id(6) };
const store = id(21);
const otherStore = id(22);
const ing = { milk: id(31), cream: id(32), cup: id(33), other: id(34) };
const recipe = id(41);
const otherRecipe = id(42);
let checks = 0;
const check = (actual, expected, name) => { assert.deepEqual(actual, expected, name); checks++; };
async function rejects(promise, pattern, name) { await assert.rejects(promise, e => pattern.test(String(e.message)), name); checks++; }
async function as(user, sql, params = []) {
  return db.transaction(async tx => {
    await tx.exec('SET LOCAL ROLE authenticated');
    await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user]);
    return tx.query(sql, params);
  });
}

await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth; CREATE SCHEMA private; CREATE SCHEMA storage;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  CREATE TABLE auth.users(id uuid PRIMARY KEY, raw_user_meta_data jsonb);
  GRANT USAGE ON SCHEMA public, auth, storage TO anon, authenticated;
  GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated;
  CREATE TABLE public.stores(id uuid PRIMARY KEY, owner_id uuid, deleted_at timestamptz);
  CREATE TABLE public.store_members(id serial PRIMARY KEY, store_id uuid, user_id uuid, status text, applicant_name text);
  CREATE TABLE public.employees(id serial PRIMARY KEY, store_id uuid, user_id uuid, name text NOT NULL, employment_type text NOT NULL, is_active boolean NOT NULL DEFAULT true);
  CREATE TABLE private.managers(store_id uuid, user_id uuid);
  CREATE TABLE public.store_taxonomies(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid, domain text, name text, is_active boolean DEFAULT true);
  CREATE TABLE public.ingredients(id uuid PRIMARY KEY, store_id uuid NOT NULL, name text NOT NULL, category text NOT NULL, current_stock numeric NOT NULL DEFAULT 0,
    unit text NOT NULL DEFAULT '개', min_stock numeric NOT NULL DEFAULT 0, last_price numeric, updated_at timestamptz DEFAULT now(),
    is_low_stock boolean GENERATED ALWAYS AS (current_stock <= min_stock) STORED);
  CREATE TABLE public.recipes(id uuid PRIMARY KEY, store_id uuid NOT NULL, name text NOT NULL, category text NOT NULL DEFAULT '미분류', selling_price numeric NOT NULL DEFAULT 0);
  CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text, name text);
  ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
  GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO anon, authenticated;
  -- 넓은 허용 정책이 있어도 비공개 버킷은 열리지 않아야 한다.
  CREATE POLICY broad_all ON storage.objects FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
  CREATE FUNCTION public.is_store_admin(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, private AS $$
    SELECT EXISTS (SELECT 1 FROM public.stores WHERE id = sid AND owner_id = auth.uid() AND deleted_at IS NULL)
      OR EXISTS (SELECT 1 FROM private.managers WHERE store_id = sid AND user_id = auth.uid()) $$;
  CREATE FUNCTION public.is_store_member(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT public.is_store_admin(sid) OR EXISTS (SELECT 1 FROM public.store_members WHERE store_id = sid AND user_id = auth.uid() AND status = 'approved') $$;
  CREATE FUNCTION public.is_store_part_timer(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT EXISTS (SELECT 1 FROM public.employees WHERE store_id = sid AND user_id = auth.uid() AND employment_type = 'part_time') $$;
  CREATE FUNCTION public.can_manage_recipes(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT public.is_store_admin(sid) OR (public.is_store_member(sid) AND NOT public.is_store_part_timer(sid)) $$;
  GRANT EXECUTE ON FUNCTION public.is_store_admin(uuid), public.is_store_member(uuid), public.is_store_part_timer(uuid), public.can_manage_recipes(uuid) TO authenticated;
  ALTER TABLE public.ingredients ENABLE ROW LEVEL SECURITY;
  CREATE POLICY ingredients_member_all ON public.ingredients FOR ALL USING (public.is_store_member(store_id)) WITH CHECK (public.is_store_member(store_id));
  ALTER TABLE public.recipes ENABLE ROW LEVEL SECURITY;
  CREATE POLICY recipes_member_read ON public.recipes FOR SELECT USING (public.is_store_member(store_id));
  CREATE POLICY recipes_manage ON public.recipes FOR UPDATE USING (public.can_manage_recipes(store_id)) WITH CHECK (public.can_manage_recipes(store_id));
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.ingredients, public.recipes TO authenticated;`);
// 실제 파트타이머 수량만 트리거(현재 원본 정의).
const GUARD_FILE = '20261101011000_part_time_catalog_write_guards.sql';
await db.exec(await definitionOf(GUARD_FILE, 'CREATE OR REPLACE FUNCTION public.guard_part_time_inventory_write()'));
await db.exec(`CREATE TRIGGER guard_part_time_inventory_write BEFORE INSERT OR UPDATE OR DELETE ON public.ingredients
  FOR EACH ROW EXECUTE FUNCTION public.guard_part_time_inventory_write();`);

await db.exec(`INSERT INTO public.stores VALUES ('${store}', '${users.owner}', NULL), ('${otherStore}', '${users.outsider}', NULL);
  INSERT INTO auth.users VALUES ('${users.owner}', '{"full_name":"사장님"}'), ('${users.manager}', '{}'), ('${users.regular}', '{}'), ('${users.part}', '{}');
  INSERT INTO private.managers VALUES ('${store}', '${users.manager}');
  INSERT INTO public.store_members(store_id, user_id, status, applicant_name) VALUES
    ('${store}', '${users.manager}', 'approved', '점장'), ('${store}', '${users.regular}', 'approved', '정규'),
    ('${store}', '${users.part}', 'approved', '파트 신청이름'), ('${store}', '${users.pending}', 'pending', '대기');
  INSERT INTO public.employees(store_id, user_id, name, employment_type) VALUES
    ('${store}', '${users.regular}', '이도윤', 'regular'), ('${store}', '${users.part}', '김파트', 'part_time');
  INSERT INTO public.store_taxonomies(store_id, domain, name) VALUES ('${store}', 'ingredient', '주류');
  INSERT INTO public.ingredients(id, store_id, name, category, current_stock, min_stock) VALUES
    ('${ing.milk}', '${store}', '우유', '식자재', 12, 5), ('${ing.cream}', '${store}', '생크림', '식자재', 3, 2),
    ('${ing.cup}', '${store}', '컵', '비품', 1200, 100), ('${ing.other}', '${otherStore}', '남의 품목', '식자재', 1, 0);
  INSERT INTO public.recipes(id, store_id, name) VALUES ('${recipe}', '${store}', '라테'), ('${otherRecipe}', '${otherStore}', '남의 레시피');`);

// 원격처럼 자동 계산 칸(is_low_stock)이 있으면 원본 트리거는 파트타이머 수량 저장을 막는다 → 보정 파일을 함께 적용.
await db.exec(await migration('20261202191000_part_time_stock_guard_low_stock.sql'));
await db.exec(await migration('20261202171000_stock_check_recipe_details.sql'));
// 재실행해도 깨지지 않는다.
await db.exec(await migration('20261202171000_stock_check_recipe_details.sql'));
checks++;

const confirm = (user, category, counts) => as(user,
  'SELECT public.confirm_ingredient_category_check($1, $2, $3::jsonb) AS r', [store, category, JSON.stringify(counts)]);
const stock = async ingredient => Number((await db.query('SELECT current_stock FROM public.ingredients WHERE id = $1', [ingredient])).rows[0].current_stock);

// 파트타이머: 수량 고치고 확인 남기기 → 저장, 이름은 직원 이름.
const partResult = (await confirm(users.part, '식자재', [{ id: ing.milk, current_stock: 10.5 }])).rows[0].r;
check([partResult.category, partResult.checked_by_name], ['식자재', '김파트'], 'part-timer check stores employee name');
check(await stock(ing.milk), 10.5, 'part-timer quantity saved');
check(await stock(ing.cream), 3, 'untouched item keeps quantity');
// 바뀐 품목 없이 확인만.
const ownerResult = (await confirm(users.owner, '비품', [])).rows[0].r;
check(ownerResult.checked_by_name, '사장님', 'owner name falls back to account name');
// 매니저 이름은 신청 이름.
check((await confirm(users.manager, '비품', [])).rows[0].r.checked_by_name, '점장', 'manager name from member application');
check((await db.query("SELECT count(*)::int AS n FROM public.ingredient_category_checks WHERE store_id = $1 AND category = '비품'", [store])).rows[0].n, 1, 'one row per category (upsert)');
// 품목이 없지만 매장 분류에 있는 이름은 확인 가능.
check((await confirm(users.regular, '주류', [])).rows[0].r.category, '주류', 'empty taxonomy category can be checked');

// 다른 분류 품목이 섞이면 아무것도 저장 안 함.
await rejects(confirm(users.regular, '식자재', [{ id: ing.cream, current_stock: 9 }, { id: ing.cup, current_stock: 1 }]), /STOCK_CHECK_STALE/, 'mixed category rejected');
check(await stock(ing.cream), 3, 'stale request saved nothing');
await rejects(confirm(users.regular, '식자재', [{ id: ing.other, current_stock: 9 }]), /STOCK_CHECK_STALE/, 'other store item rejected');
await rejects(confirm(users.regular, '없는분류', []), /STOCK_CHECK_STALE/, 'unknown category rejected');
await rejects(confirm(users.regular, '식자재', [{ id: ing.milk, current_stock: -1 }]), /STOCK_CHECK_INVALID/, 'negative quantity rejected');
await rejects(confirm(users.regular, '식자재', [{ id: ing.milk, current_stock: '3' }]), /STOCK_CHECK_INVALID/, 'string quantity rejected');
await rejects(confirm(users.regular, '식자재', [{ id: ing.milk, current_stock: 1 }, { id: ing.milk, current_stock: 2 }]), /STOCK_CHECK_INVALID/, 'duplicate id rejected');
await rejects(confirm(users.regular, '  ', []), /STOCK_CHECK_INVALID/, 'blank category rejected');
// 권한 없음.
await rejects(confirm(users.outsider, '식자재', []), /STOCK_CHECK_FORBIDDEN/, 'outsider rejected');
await rejects(confirm(users.pending, '식자재', []), /STOCK_CHECK_FORBIDDEN/, 'pending member rejected');

// 확인 기록 표: 멤버 읽기, 직접 쓰기 막힘, 남의 매장 안 보임.
check((await as(users.part, 'SELECT count(*)::int AS n FROM public.ingredient_category_checks')).rows[0].n, 3, 'member reads store checks');
check((await as(users.outsider, 'SELECT count(*)::int AS n FROM public.ingredient_category_checks')).rows[0].n, 0, 'outsider reads nothing');
await rejects(as(users.owner, `INSERT INTO public.ingredient_category_checks(store_id, category) VALUES ('${store}', 'x')`), /permission denied/i, 'direct insert blocked');
await rejects(as(users.owner, `UPDATE public.ingredient_category_checks SET checked_at = now() - interval '30 days'`), /permission denied/i, 'direct update blocked');
await rejects(as(users.owner, 'DELETE FROM public.ingredient_category_checks'), /permission denied/i, 'direct delete blocked');
await rejects(db.transaction(async tx => { await tx.exec('SET LOCAL ROLE anon'); return tx.query(`SELECT public.confirm_ingredient_category_check('${store}', '식자재', '[]'::jsonb)`); }), /permission denied/i, 'anon cannot call');

// 파트타이머 수량만 트리거는 그대로: 이름 바꾸기는 막힘.
await rejects(as(users.part, `UPDATE public.ingredients SET name = '바꿈' WHERE id = '${ing.milk}'`), /INVENTORY_QUANTITY_ONLY/, 'part-timer name change still blocked');

// 레시피 새 칸.
await as(users.regular, `UPDATE public.recipes SET serving_note = '차갑게 · 300mL 유리잔', steps = ARRAY['잔에 얼음을 채워요.', '에스프레소를 부어요.'] WHERE id = '${recipe}'`);
check((await db.query('SELECT steps FROM public.recipes WHERE id = $1', [recipe])).rows[0].steps, ['잔에 얼음을 채워요.', '에스프레소를 부어요.'], 'steps saved');
await rejects(as(users.regular, `UPDATE public.recipes SET steps = ARRAY['  '] WHERE id = '${recipe}'`), /recipes_steps_ok/, 'blank step rejected');
await rejects(as(users.regular, `UPDATE public.recipes SET steps = array_fill('가'::text, ARRAY[21]) WHERE id = '${recipe}'`), /recipes_steps_ok/, 'over 20 steps rejected');
await rejects(as(users.regular, `UPDATE public.recipes SET serving_note = repeat('가', 81) WHERE id = '${recipe}'`), /recipes_serving_note_len/, 'long serving note rejected');
const photo = `${store}/${recipe}/${id(51)}.jpg`;
await as(users.regular, `UPDATE public.recipes SET photo_path = '${photo}' WHERE id = '${recipe}'`);
check((await db.query('SELECT photo_path FROM public.recipes WHERE id = $1', [recipe])).rows[0].photo_path, photo, 'photo path saved');
await rejects(as(users.regular, `UPDATE public.recipes SET photo_path = '${otherStore}/${recipe}/${id(51)}.jpg' WHERE id = '${recipe}'`), /recipes_photo_path_shape/, 'photo path of other store rejected');
await rejects(as(users.regular, `UPDATE public.recipes SET photo_path = '${store}/${otherRecipe}/${id(51)}.jpg' WHERE id = '${recipe}'`), /recipes_photo_path_shape/, 'photo path of other recipe rejected');
await rejects(as(users.regular, `UPDATE public.recipes SET photo_path = '${store}/${recipe}/../x.jpg' WHERE id = '${recipe}'`), /recipes_photo_path_shape/, 'photo path traversal rejected');

// 레시피 사진 저장소.
check((await db.query("SELECT public, file_size_limit::int AS size, allowed_mime_types FROM storage.buckets WHERE id = 'recipe-photos'")).rows[0],
  { public: false, size: 5242880, allowed_mime_types: ['image/jpeg'] }, 'private jpeg bucket');
const put = (user, name) => as(user, "INSERT INTO storage.objects(bucket_id, name) VALUES ('recipe-photos', $1)", [name]);
const see = async user => (await as(user, "SELECT count(*)::int AS n FROM storage.objects WHERE bucket_id = 'recipe-photos'")).rows[0].n;
await put(users.regular, photo);
await rejects(put(users.part, `${store}/${recipe}/${id(52)}.jpg`), /row-level security/i, 'part-timer cannot upload');
await rejects(put(users.outsider, `${store}/${recipe}/${id(53)}.jpg`), /row-level security/i, 'outsider cannot upload');
await rejects(put(users.regular, `${store}/${otherRecipe}/${id(54)}.jpg`), /row-level security/i, 'path with other store recipe rejected');
await rejects(put(users.regular, `${store}/${recipe}/${id(55)}.png`), /row-level security/i, 'non-jpg name rejected');
await rejects(db.transaction(async tx => { await tx.exec('SET LOCAL ROLE anon'); return tx.query("INSERT INTO storage.objects(bucket_id, name) VALUES ('recipe-photos', $1)", [`${store}/${recipe}/${id(56)}.jpg`]); }), /row-level security/i, 'anon cannot upload');
check(await see(users.part), 1, 'part-timer can view photo');
check(await see(users.outsider), 0, 'outsider cannot view photo');
check((await db.transaction(async tx => { await tx.exec('SET LOCAL ROLE anon'); return tx.query("SELECT count(*)::int AS n FROM storage.objects WHERE bucket_id = 'recipe-photos'"); })).rows[0].n, 0, 'anon cannot view photo');
check((await as(users.part, "DELETE FROM storage.objects WHERE bucket_id = 'recipe-photos' RETURNING id")).rows.length, 0, 'part-timer cannot delete photo');
check((await as(users.regular, "DELETE FROM storage.objects WHERE bucket_id = 'recipe-photos' RETURNING id")).rows.length, 1, 'regular can delete photo');
// 레시피 줄을 먼저 지운 뒤 남은 사진은 그 매장 레시피 관리자만 정리할 수 있다.
const goneRecipe = id(60);
await db.query(`INSERT INTO public.recipes(id, store_id, name) VALUES ($1, $2, '지울 레시피')`, [goneRecipe, store]);
const orphan = `${store}/${goneRecipe}/${id(61)}.jpg`;
await put(users.regular, orphan);
await db.query('DELETE FROM public.recipes WHERE id = $1', [goneRecipe]);
check((await as(users.outsider, "DELETE FROM storage.objects WHERE bucket_id = 'recipe-photos' RETURNING id")).rows.length, 0, 'outsider cannot delete orphan photo');
check((await as(users.part, "DELETE FROM storage.objects WHERE bucket_id = 'recipe-photos' RETURNING id")).rows.length, 0, 'part-timer cannot delete orphan photo');
check(await see(users.part), 0, 'orphan photo hidden from members after recipe deleted');
check(await see(users.outsider), 0, 'other store owner cannot see orphan photo');
check((await as(users.regular, "DELETE FROM storage.objects WHERE bucket_id = 'recipe-photos' RETURNING id")).rows.length, 1, 'manager can delete orphan photo after recipe deleted');
// 다른 버킷은 그대로 넓은 정책을 따른다.
await as(users.outsider, "INSERT INTO storage.objects(bucket_id, name) VALUES ('other', 'x')");
checks++;

console.log(`stock check & recipe details SQL: ${checks} checks passed`);
