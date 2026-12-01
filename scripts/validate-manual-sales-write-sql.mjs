// Local PGlite only: no environment credentials or remote writes. QA-20261201-manual-sales-write.
// 20261201150000_manual_sales_write_roles.sql을 축약 스키마에 적용해, 매출 직접 입력의 입력·수정·삭제는 사장·점장·정규직만 되고
// 파트타이머·퇴사자·다른 매장·지운 매장은 막히며, 읽기(손익 공유 범위)는 그대로인지 확인한다.
// is_store_admin은 사장 또는 점장 표만 보는 축약 정의, 손익 공유 게이트는 20261023123000의 정책 모양을 흉내 낸다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const users = { owner: id(1), manager: id(2), regular: id(3), part: id(4), resigned: id(5), outside: id(6), pending: id(7) };
const store = id(21), otherStore = id(22), deletedStore = id(23);
let checks = 0;
const check = (actual, expected, name) => { assert.deepEqual(actual, expected, name); checks++; };
async function rejects(promise, name) { await assert.rejects(promise, e => /row-level security/i.test(String(e.message)), name); checks++; }
const migration = name => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8');

async function as(user, sql, params = []) {
  return db.transaction(async tx => {
    await tx.exec('SET LOCAL ROLE authenticated');
    await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user]);
    return tx.query(sql, params);
  });
}
const insert = (user, storeId, date) => as(user, `INSERT INTO public.manual_sales(store_id, date, cash_amount, card_amount) VALUES ($1, $2, 1000, 2000) RETURNING id`, [storeId, date]);
const update = (user, storeId, date) => as(user, `UPDATE public.manual_sales SET cash_amount = cash_amount + 1 WHERE store_id = $1 AND date = $2 RETURNING id`, [storeId, date]).then(r => r.rows.length);
const remove = (user, storeId, date) => as(user, `DELETE FROM public.manual_sales WHERE store_id = $1 AND date = $2 RETURNING id`, [storeId, date]).then(r => r.rows.length);
const read = (user, storeId) => as(user, 'SELECT date::text FROM public.manual_sales WHERE store_id = $1 ORDER BY date', [storeId]).then(r => r.rows.map(row => row.date));

await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth; CREATE SCHEMA private;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  GRANT USAGE ON SCHEMA public, auth TO anon, authenticated;
  GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated;
  CREATE TABLE public.stores(id uuid PRIMARY KEY, owner_id uuid, deleted_at timestamptz, financial_share_scope text NOT NULL DEFAULT 'all_staff');
  CREATE TABLE public.store_members(id serial PRIMARY KEY, store_id uuid, user_id uuid, status text);
  CREATE TABLE public.employees(id serial PRIMARY KEY, store_id uuid, user_id uuid, employment_type text NOT NULL, is_active boolean NOT NULL DEFAULT true);
  CREATE TABLE private.managers(store_id uuid, user_id uuid);
  CREATE TABLE public.manual_sales(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL, date date NOT NULL,
    cash_amount numeric NOT NULL DEFAULT 0, card_amount numeric NOT NULL DEFAULT 0, discount_amount numeric NOT NULL DEFAULT 0, memo text, UNIQUE(store_id, date));
  CREATE FUNCTION public.is_store_admin(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, private AS $$
    SELECT EXISTS (SELECT 1 FROM public.stores WHERE id = sid AND owner_id = auth.uid() AND deleted_at IS NULL)
      OR EXISTS (SELECT 1 FROM private.managers WHERE store_id = sid AND user_id = auth.uid()) $$;
  CREATE FUNCTION public.is_store_member(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT public.is_store_admin(sid) OR EXISTS (SELECT 1 FROM public.store_members WHERE store_id = sid AND user_id = auth.uid() AND status = 'approved') $$;
  CREATE FUNCTION public.can_read_store_financials(p_store_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT public.is_store_admin(p_store_id) OR EXISTS (SELECT 1 FROM public.stores s
      JOIN public.store_members m ON m.store_id = s.id AND m.user_id = auth.uid() AND m.status = 'approved'
      JOIN public.employees e ON e.store_id = s.id AND e.user_id = auth.uid() AND e.is_active
      WHERE s.id = p_store_id AND (s.financial_share_scope = 'all_staff' OR (s.financial_share_scope = 'regular_only' AND e.employment_type = 'regular'))) $$;
  GRANT EXECUTE ON FUNCTION public.is_store_admin(uuid), public.is_store_member(uuid), public.can_read_store_financials(uuid) TO authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.manual_sales TO authenticated;
  ALTER TABLE public.manual_sales ENABLE ROW LEVEL SECURITY;
  CREATE POLICY manual_sales_store_member ON public.manual_sales FOR ALL USING (is_store_member(store_id)) WITH CHECK (is_store_member(store_id));
  CREATE POLICY financial_sharing_gate ON public.manual_sales AS RESTRICTIVE FOR ALL TO authenticated
    USING (public.can_read_store_financials(store_id)) WITH CHECK (public.can_read_store_financials(store_id));

  INSERT INTO public.stores(id, owner_id, deleted_at) VALUES ('${store}', '${users.owner}', NULL), ('${otherStore}', '${users.outside}', NULL),
    ('${deletedStore}', '${users.owner}', now());
  INSERT INTO private.managers VALUES ('${store}', '${users.manager}');
  INSERT INTO public.store_members(store_id, user_id, status) VALUES ('${store}', '${users.manager}', 'approved'), ('${store}', '${users.regular}', 'approved'),
    ('${store}', '${users.part}', 'approved'), ('${store}', '${users.resigned}', 'approved'), ('${store}', '${users.pending}', 'pending'),
    ('${otherStore}', '${users.outside}', 'approved'), ('${deletedStore}', '${users.regular}', 'approved');
  INSERT INTO public.employees(store_id, user_id, employment_type, is_active) VALUES ('${store}', '${users.manager}', 'part_time', true),
    ('${store}', '${users.regular}', 'regular', true), ('${store}', '${users.part}', 'part_time', true), ('${store}', '${users.resigned}', 'regular', false),
    ('${store}', '${users.pending}', 'regular', true), ('${otherStore}', '${users.outside}', 'regular', true), ('${deletedStore}', '${users.regular}', 'regular', true);
  INSERT INTO public.manual_sales(store_id, date, cash_amount, card_amount) VALUES ('${store}', '2026-11-01', 100, 200), ('${store}', '2026-11-02', 100, 200);`);

// 적용 전: 손익 공유가 켜진 매장의 파트타이머도 쓸 수 있었다(이번 보정의 이유).
check((await insert(users.part, store, '2026-10-01')).rows.length, 1, 'before: part-timer could insert');
await db.exec(`DELETE FROM public.manual_sales WHERE date = '2026-10-01'`);

const sql = await migration('20261201150000_manual_sales_write_roles.sql');
await db.exec(sql);
await db.exec(sql); // 재실행 안전

for (const [who, date] of [['owner', '2026-11-10'], ['manager', '2026-11-11'], ['regular', '2026-11-12']]) {
  check((await insert(users[who], store, date)).rows.length, 1, `${who} inserts`);
  check(await update(users[who], store, date), 1, `${who} updates`);
  check(await remove(users[who], store, date), 1, `${who} deletes`);
}
// 점장은 employment_type이 part_time이어도 관리 권한으로 쓴다.
await rejects(insert(users.part, store, '2026-11-13'), 'part-timer insert blocked');
check(await update(users.part, store, '2026-11-01'), 0, 'part-timer update blocked');
check(await remove(users.part, store, '2026-11-01'), 0, 'part-timer delete blocked');
check(await read(users.part, store), ['2026-11-01', '2026-11-02'], 'part-timer still reads (sharing on)');
await rejects(insert(users.resigned, store, '2026-11-14'), 'inactive regular blocked');
await rejects(insert(users.pending, store, '2026-11-15'), 'pending member blocked');
await rejects(insert(users.outside, store, '2026-11-16'), 'other store member blocked');
await rejects(insert(users.regular, otherStore, '2026-11-17'), 'regular cannot write another store');
await rejects(insert(users.regular, deletedStore, '2026-11-18'), 'deleted store blocked');
// 손익 공유가 꺼지면 정규직도 읽기·쓰기 모두 막힌다(기존 게이트 유지).
await db.exec(`UPDATE public.stores SET financial_share_scope = 'none' WHERE id = '${store}'`);
check(await read(users.regular, store), [], 'sharing off: regular cannot read');
await rejects(insert(users.regular, store, '2026-11-19'), 'sharing off: regular cannot insert');
check((await insert(users.owner, store, '2026-11-19')).rows.length, 1, 'sharing off: owner still writes');
// 실행 권한: anon은 함수를 부를 수 없다.
const grants = await db.query(`SELECT has_function_privilege('anon', 'public.can_write_store_sales(uuid)', 'EXECUTE') AS anon,
  has_function_privilege('authenticated', 'public.can_write_store_sales(uuid)', 'EXECUTE') AS auth`);
check(grants.rows[0], { anon: false, auth: true }, 'function grants');

console.log(`manual sales write roles SQL: ${checks} checks passed`);
