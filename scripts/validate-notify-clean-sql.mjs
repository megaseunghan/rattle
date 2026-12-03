// Local PGlite only: no environment credentials or remote writes. QA-20261204-notify-clean.
// 20261204130000_notify_clean_permissions.sql을 축약 스키마에 적용해
// 1) 청소 항목 추가·고치기·지우기는 사장·점장·재직 정규직만 되고 파트타이머·퇴사자·대기·다른 매장은 막히며, 읽기와 체크 기록은 그대로인지
// 2) 사람별 알림 설정은 본인 행만 읽고 쓰며, 남의 행·소속 없는 매장·모르는 설정 키는 막히는지 확인한다.
// is_store_admin·is_store_member·can_write_store_sales는 20261201150000 정의를 흉내 낸 축약 정의다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const users = { owner: id(1), manager: id(2), regular: id(3), part: id(4), resigned: id(5), outside: id(6), pending: id(7) };
const store = id(21), otherStore = id(22);
const openItem = id(31), otherItem = id(32);
let checks = 0;
const check = (actual, expected, name) => { assert.deepEqual(actual, expected, name); checks++; };
async function rejects(promise, name, pattern = /row-level security|violates check constraint/i) {
  await assert.rejects(promise, e => pattern.test(String(e.message)), name); checks++;
}

async function as(user, sql, params = []) {
  return db.transaction(async tx => {
    await tx.exec('SET LOCAL ROLE authenticated');
    await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user]);
    return tx.query(sql, params);
  });
}
const addItem = (user, storeId, title) => as(user, `INSERT INTO public.cleaning_items(store_id, segment, title, sort_order) VALUES ($1, 'open', $2, 9) RETURNING id`, [storeId, title]);
const renameItem = (user, itemId, title) => as(user, 'UPDATE public.cleaning_items SET title = $2 WHERE id = $1 RETURNING id', [itemId, title]).then(r => r.rows.length);
const removeItem = (user, itemId) => as(user, 'DELETE FROM public.cleaning_items WHERE id = $1 RETURNING id', [itemId]).then(r => r.rows.length);
const readItems = (user, storeId) => as(user, 'SELECT title FROM public.cleaning_items WHERE store_id = $1 ORDER BY title', [storeId]).then(r => r.rows.map(row => row.title));
const checkItem = (user, itemId, date) => as(user, `INSERT INTO public.cleaning_logs(store_id, item_id, date, checked_by, checked_by_name) VALUES ($1, $2, $3, $4, '테스트') RETURNING id`, [store, itemId, date, user]);
const setPref = (user, storeId, key, enabled, owner = user) => as(user, `INSERT INTO public.notification_user_settings(store_id, user_id, setting_key, enabled) VALUES ($1, $2, $3, $4)
  ON CONFLICT (store_id, user_id, setting_key) DO UPDATE SET enabled = excluded.enabled, updated_at = now() RETURNING enabled`, [storeId, owner, key, enabled]);
const readPrefs = (user, storeId) => as(user, 'SELECT user_id, setting_key, enabled FROM public.notification_user_settings WHERE store_id = $1 ORDER BY user_id, setting_key', [storeId]).then(r => r.rows);

await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth; CREATE SCHEMA private; CREATE SCHEMA rls;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  CREATE TABLE auth.users(id uuid PRIMARY KEY);
  GRANT USAGE ON SCHEMA public, auth TO anon, authenticated;
  GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated;
  CREATE TABLE public.stores(id uuid PRIMARY KEY, owner_id uuid, deleted_at timestamptz);
  CREATE TABLE public.store_members(id serial PRIMARY KEY, store_id uuid, user_id uuid, status text);
  CREATE TABLE public.employees(id serial PRIMARY KEY, store_id uuid, user_id uuid, employment_type text NOT NULL, is_active boolean NOT NULL DEFAULT true);
  CREATE TABLE private.managers(store_id uuid, user_id uuid);
  CREATE FUNCTION public.is_store_admin(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, private AS $$
    SELECT EXISTS (SELECT 1 FROM public.stores WHERE id = sid AND owner_id = auth.uid() AND deleted_at IS NULL)
      OR EXISTS (SELECT 1 FROM private.managers WHERE store_id = sid AND user_id = auth.uid()) $$;
  CREATE FUNCTION public.is_store_member(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT public.is_store_admin(sid) OR EXISTS (SELECT 1 FROM public.store_members WHERE store_id = sid AND user_id = auth.uid() AND status = 'approved') $$;
  CREATE FUNCTION public.can_write_store_sales(p_store_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT auth.uid() IS NOT NULL AND (public.is_store_admin(p_store_id) OR EXISTS (
      SELECT 1 FROM public.stores s
      JOIN public.store_members m ON m.store_id = s.id AND m.user_id = auth.uid() AND m.status = 'approved'
      JOIN public.employees e ON e.store_id = s.id AND e.user_id = auth.uid() AND e.is_active AND e.employment_type = 'regular'
      WHERE s.id = p_store_id AND s.deleted_at IS NULL)) $$;
  GRANT EXECUTE ON FUNCTION public.is_store_admin(uuid), public.is_store_member(uuid), public.can_write_store_sales(uuid) TO authenticated;
  -- 20261202235000 rls.member_store_ids() 축약: 내가 멤버인 매장 ID 배열(정책은 행마다 함수를 부르지 않고 이 배열을 한 번 본다).
  CREATE FUNCTION rls.member_store_ids() RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT coalesce(array_agg(s.id ORDER BY s.id), '{}'::uuid[]) FROM public.stores s WHERE public.is_store_member(s.id);
  $$;
  GRANT USAGE ON SCHEMA rls TO authenticated; GRANT EXECUTE ON FUNCTION rls.member_store_ids() TO authenticated;

  -- 20260908_cleaning_checklist.sql 모양
  CREATE TABLE public.cleaning_items(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL REFERENCES public.stores(id),
    segment text NOT NULL, weekday smallint, title text NOT NULL, sort_order int NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE public.cleaning_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL, item_id uuid NOT NULL REFERENCES public.cleaning_items(id) ON DELETE CASCADE,
    date date NOT NULL, checked_by uuid NOT NULL, checked_by_name text NOT NULL, checked_at timestamptz NOT NULL DEFAULT now(), UNIQUE(item_id, date));
  ALTER TABLE public.cleaning_items ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.cleaning_logs ENABLE ROW LEVEL SECURITY;
  CREATE POLICY cleaning_items_member_all ON public.cleaning_items FOR ALL USING (is_store_member(store_id)) WITH CHECK (is_store_member(store_id));
  CREATE POLICY cleaning_logs_member_all ON public.cleaning_logs FOR ALL USING (is_store_member(store_id)) WITH CHECK (is_store_member(store_id));
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.cleaning_items, public.cleaning_logs TO authenticated;

  INSERT INTO auth.users(id) SELECT unnest(ARRAY['${Object.values(users).join("','")}']::uuid[]);
  INSERT INTO public.stores(id, owner_id) VALUES ('${store}', '${users.owner}'), ('${otherStore}', '${users.outside}');
  INSERT INTO private.managers VALUES ('${store}', '${users.manager}');
  INSERT INTO public.store_members(store_id, user_id, status) VALUES ('${store}', '${users.manager}', 'approved'), ('${store}', '${users.regular}', 'approved'),
    ('${store}', '${users.part}', 'approved'), ('${store}', '${users.resigned}', 'approved'), ('${store}', '${users.pending}', 'pending'),
    ('${otherStore}', '${users.outside}', 'approved');
  INSERT INTO public.employees(store_id, user_id, employment_type, is_active) VALUES ('${store}', '${users.manager}', 'part_time', true),
    ('${store}', '${users.regular}', 'regular', true), ('${store}', '${users.part}', 'part_time', true), ('${store}', '${users.resigned}', 'regular', false),
    ('${store}', '${users.pending}', 'regular', true), ('${otherStore}', '${users.outside}', 'regular', true);
  INSERT INTO public.cleaning_items(id, store_id, segment, title) VALUES ('${openItem}', '${store}', 'open', '바닥 쓸기'), ('${otherItem}', '${otherStore}', 'open', '다른 매장');`);

// 적용 전: 파트타이머도 항목을 고칠 수 있었다(이번 보정의 이유).
check(await renameItem(users.part, openItem, '파트가 고침'), 1, 'before: part-timer could rename');
await db.exec(`UPDATE public.cleaning_items SET title = '바닥 쓸기' WHERE id = '${openItem}'`);

const sql = await readFile(new URL('../supabase/migrations/20261204130000_notify_clean_permissions.sql', import.meta.url), 'utf8');
await db.exec(sql);
await db.exec(sql); // 재실행 안전

// 1) 청소 항목: 사장·점장(고용 형태가 파트여도)·정규직은 추가·고치기·지우기.
for (const who of ['owner', 'manager', 'regular']) {
  const added = await addItem(users[who], store, `${who} 항목`);
  check(added.rows.length, 1, `${who} adds item`);
  const itemId = added.rows[0].id;
  check(await renameItem(users[who], itemId, `${who} 고침`), 1, `${who} renames item`);
  check(await removeItem(users[who], itemId), 1, `${who} removes item`);
}
await rejects(addItem(users.part, store, '파트 항목'), 'part-timer add blocked');
check(await renameItem(users.part, openItem, '파트가 고침'), 0, 'part-timer rename blocked');
check(await removeItem(users.part, openItem), 0, 'part-timer delete blocked');
await rejects(addItem(users.resigned, store, '퇴사자'), 'inactive regular blocked');
await rejects(addItem(users.pending, store, '대기'), 'pending member blocked');
await rejects(addItem(users.regular, otherStore, '다른 매장'), 'regular cannot add to another store');
check(await renameItem(users.outside, openItem, '남의 매장'), 0, 'other store member cannot rename');
// 읽기와 체크 기록은 그대로(체크는 모두 ○).
check(await readItems(users.part, store), ['바닥 쓸기'], 'part-timer still reads items');
check((await checkItem(users.part, openItem, '2026-12-04')).rows.length, 1, 'part-timer still checks items');
check(await readItems(users.outside, store), [], 'other store cannot read items');

// 2) 사람별 알림 설정: 모든 역할이 본인 것을 켜고 끈다.
for (const who of ['owner', 'manager', 'regular', 'part']) {
  check((await setPref(users[who], store, 'stock_low', false)).rows, [{ enabled: false }], `${who} turns off own stock_low`);
  check((await setPref(users[who], store, 'stock_low', true)).rows, [{ enabled: true }], `${who} turns on own stock_low again`);
}
await setPref(users.part, store, 'attendance', false);
check(await readPrefs(users.part, store), [{ user_id: users.part, setting_key: 'attendance', enabled: false }, { user_id: users.part, setting_key: 'stock_low', enabled: true }],
  'part-timer reads only own rows');
check((await readPrefs(users.owner, store)).every(row => row.user_id === users.owner), true, 'owner reads only own rows');
await rejects(setPref(users.owner, store, 'stock_low', false, users.part), 'cannot write another person row');
check(await as(users.owner, 'UPDATE public.notification_user_settings SET enabled = true WHERE user_id = $1 RETURNING 1', [users.part]).then(r => r.rows.length), 0, 'cannot update another person row');
check(await as(users.owner, 'DELETE FROM public.notification_user_settings WHERE user_id = $1 RETURNING 1', [users.part]).then(r => r.rows.length), 0, 'cannot delete another person row');
await rejects(as(users.part, 'UPDATE public.notification_user_settings SET user_id = $2 WHERE user_id = $1', [users.part, users.owner]), 'cannot move own row to another person');
await rejects(setPref(users.pending, store, 'stock_low', false), 'pending member cannot write');
await rejects(setPref(users.regular, otherStore, 'stock_low', false), 'cannot write for a store you are not in');
await rejects(setPref(users.owner, store, 'sales_daily_report', false), 'unknown setting key rejected');
check(await as(users.part, 'DELETE FROM public.notification_user_settings WHERE user_id = $1 RETURNING 1', [users.part]).then(r => r.rows.length), 2, 'own rows can be deleted');

// 권한: anon은 표를 못 읽고 정책은 auth 호출을 감쌌다.
const grants = await db.query(`SELECT has_table_privilege('anon', 'public.notification_user_settings', 'SELECT') AS anon,
  has_table_privilege('authenticated', 'public.notification_user_settings', 'SELECT') AS auth`);
check(grants.rows[0], { anon: false, auth: true }, 'table grants');
const policies = await db.query(`SELECT policyname, permissive, cmd FROM pg_policies WHERE tablename = 'cleaning_items' AND policyname LIKE 'cleaning_items_write_roles_%' ORDER BY policyname`);
check(policies.rows, [
  { policyname: 'cleaning_items_write_roles_delete', permissive: 'RESTRICTIVE', cmd: 'DELETE' },
  { policyname: 'cleaning_items_write_roles_insert', permissive: 'RESTRICTIVE', cmd: 'INSERT' },
  { policyname: 'cleaning_items_write_roles_update', permissive: 'RESTRICTIVE', cmd: 'UPDATE' },
], 'restrictive write policies');

console.log(`notify·clean permissions SQL: ${checks} checks passed`);
