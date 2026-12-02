// Local PGlite only: no environment credentials or remote writes. QA-20261202-fixed-expense-schedule.
// 20261202120000_fixed_expense_schedule_reader.sql을 축약 스키마에 적용해, 반복 고정비 발생분 읽기가
// 사장·점장·(손익 공유가 허용된) 정규직에게만 열리고 파트타이머·대기·퇴사·다른 매장·지운 매장·공유 꺼짐은 막히는지,
// 결과가 관리자용 get_recurring_fixed_expenses의 adoptedSourceIds·occurrences와 같은지 확인한다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const users = { owner: id(1), manager: id(2), regular: id(3), part: id(4), resigned: id(5), outside: id(6), pending: id(7) };
const store = id(21), otherStore = id(22), deletedStore = id(23);
const source = id(31), rule = id(41), standalone = id(42), stopped = id(43);
let checks = 0;
const check = (actual, expected, name) => { assert.deepEqual(actual, expected, name); checks++; };
async function forbidden(promise, name) { await assert.rejects(promise, /FIXED_EXPENSE_READ_FORBIDDEN/, name); checks++; }
const migration = name => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8');

async function as(user, sql, params = []) {
  return db.transaction(async tx => {
    await tx.exec('SET LOCAL ROLE authenticated');
    await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user]);
    return tx.query(sql, params);
  });
}
const schedule = (user, storeId, month) => as(user, 'SELECT public.get_fixed_expense_schedule($1, $2) AS v', [storeId, month]).then(r => r.rows[0].v);
const adminView = (user, storeId, month) => as(user, 'SELECT public.get_recurring_fixed_expenses($1, $2) AS v', [storeId, month]).then(r => r.rows[0].v);

await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth; CREATE SCHEMA private;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  GRANT USAGE ON SCHEMA public, auth TO anon, authenticated;
  GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated;
  CREATE TABLE public.stores(id uuid PRIMARY KEY, owner_id uuid, deleted_at timestamptz, financial_share_scope text NOT NULL DEFAULT 'all_staff');
  CREATE TABLE public.store_members(id serial PRIMARY KEY, store_id uuid, user_id uuid, status text);
  CREATE TABLE public.employees(id serial PRIMARY KEY, store_id uuid, user_id uuid, employment_type text NOT NULL, is_active boolean NOT NULL DEFAULT true);
  CREATE TABLE private.managers(store_id uuid, user_id uuid);
  CREATE TABLE public.expenses(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL REFERENCES public.stores(id),
    year_month text NOT NULL, category text NOT NULL, name text NOT NULL, amount numeric NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
  CREATE FUNCTION public.is_store_admin(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, private AS $$
    SELECT EXISTS (SELECT 1 FROM public.stores WHERE id = sid AND owner_id = auth.uid() AND deleted_at IS NULL)
      OR EXISTS (SELECT 1 FROM private.managers WHERE store_id = sid AND user_id = auth.uid()) $$;
  CREATE FUNCTION public.is_store_member(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT public.is_store_admin(sid) OR EXISTS (SELECT 1 FROM public.store_members WHERE store_id = sid AND user_id = auth.uid() AND status = 'approved') $$;
  CREATE FUNCTION public.can_read_store_financials(p_store_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT auth.uid() IS NOT NULL AND (public.is_store_admin(p_store_id) OR EXISTS (SELECT 1 FROM public.stores s
      JOIN public.store_members m ON m.store_id = s.id AND m.user_id = auth.uid() AND m.status = 'approved'
      JOIN public.employees e ON e.store_id = s.id AND e.user_id = auth.uid() AND e.is_active AND e.employment_type IN ('regular','part_time')
      WHERE s.id = p_store_id AND (s.financial_share_scope = 'all_staff' OR (s.financial_share_scope = 'regular_only' AND e.employment_type = 'regular')))) $$;
  CREATE FUNCTION public.assert_store_finance_access(p_store_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
    BEGIN IF NOT public.is_store_admin(p_store_id) THEN RAISE EXCEPTION 'FINANCE_ADMIN_REQUIRED'; END IF; END $$;
  GRANT EXECUTE ON FUNCTION public.is_store_admin(uuid), public.is_store_member(uuid), public.can_read_store_financials(uuid),
    public.assert_store_finance_access(uuid) TO authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.expenses TO authenticated;

  INSERT INTO public.stores(id, owner_id, deleted_at) VALUES ('${store}', '${users.owner}', NULL), ('${otherStore}', '${users.outside}', NULL),
    ('${deletedStore}', '${users.owner}', now());
  INSERT INTO private.managers VALUES ('${store}', '${users.manager}');
  INSERT INTO public.store_members(store_id, user_id, status) VALUES ('${store}', '${users.manager}', 'approved'), ('${store}', '${users.regular}', 'approved'),
    ('${store}', '${users.part}', 'approved'), ('${store}', '${users.resigned}', 'approved'), ('${store}', '${users.pending}', 'pending'),
    ('${otherStore}', '${users.outside}', 'approved'), ('${deletedStore}', '${users.regular}', 'approved');
  INSERT INTO public.employees(store_id, user_id, employment_type, is_active) VALUES ('${store}', '${users.manager}', 'part_time', true),
    ('${store}', '${users.regular}', 'regular', true), ('${store}', '${users.part}', 'part_time', true), ('${store}', '${users.resigned}', 'regular', false),
    ('${store}', '${users.pending}', 'regular', true), ('${otherStore}', '${users.outside}', 'regular', true), ('${deletedStore}', '${users.regular}', 'regular', true);`);

await db.exec(await migration('20261105120000_expense_occurrence_dates.sql'));
await db.exec(await migration('20261105130000_recurring_fixed_expenses.sql'));

// 지난달 고정비 원본 1건을 규칙으로 옮기고(adopted), 원본 없는 규칙 1건, 이번 달 중단된 규칙 1건을 둔다.
const month = (await db.query("SELECT to_char(timezone('Asia/Seoul', now()), 'YYYY-MM') AS ym")).rows[0].ym;
const shift = (m, delta) => { const d = new Date(`${m}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + delta); return d.toISOString().slice(0, 7); };
const previous = shift(month, -1), next = shift(month, 1);
await as(users.owner, `INSERT INTO public.expenses(id, store_id, year_month, category, name, amount) VALUES ($1, $2, $3, '고정비', '임대료', 100)`, [source, store, previous]);
const save = (ruleId, sourceId, effective, name, amount, day, active) => as(users.owner,
  'SELECT public.save_recurring_fixed_expense($1, $2, $3, $4, $5, $6, $7, NULL, $8, NULL)', [ruleId, store, effective, name, amount, day, active, sourceId]);
await save(rule, source, month, '임대료', 100, 5, true);
await save(standalone, null, month, '보험', 30, 31, true);
await save(stopped, null, month, '렌탈', 20, 10, true);
await as(users.owner, 'SELECT public.save_recurring_fixed_expense($1, $2, $3, $4, $5, $6, $7, NULL, NULL, 1)', [stopped, store, next, '렌탈', 20, 10, false]);

const sql = await migration('20261202120000_fixed_expense_schedule_reader.sql');
await db.exec(sql);
await db.exec(sql); // 재실행 안전

for (const m of [previous, month, next]) {
  const admin = await adminView(users.owner, store, m);
  const expected = { adoptedSourceIds: admin.adoptedSourceIds, occurrences: admin.occurrences };
  check(await schedule(users.owner, store, m), expected, `owner sees the same schedule as the admin view (${m})`);
  check(await schedule(users.manager, store, m), expected, `manager (part_time row) reads as admin (${m})`);
  check(await schedule(users.regular, store, m), expected, `regular reads the same schedule (${m})`);
}
const current = await schedule(users.regular, store, month);
check(current.occurrences.map(o => o.name), ['임대료', '렌탈', '보험'], 'this month occurrences in date order');
check(current.adoptedSourceIds, [source], 'adopted legacy source is reported so it is not added twice');
check((await schedule(users.regular, store, next)).occurrences.map(o => o.name), ['임대료', '보험'], 'stopped rule disappears next month');
check(Object.keys(current).sort(), ['adoptedSourceIds', 'occurrences'], 'no rule list or version details');

await forbidden(schedule(users.part, store, month), 'part-timer blocked even when sharing is on');
await forbidden(schedule(users.resigned, store, month), 'inactive regular blocked');
await forbidden(schedule(users.pending, store, month), 'pending member blocked');
await forbidden(schedule(users.outside, store, month), 'other store member blocked');
await forbidden(schedule(users.regular, otherStore, month), 'regular cannot read another store');
await forbidden(schedule(users.regular, deletedStore, month), 'deleted store blocked');
await forbidden(adminView(users.regular, store, month).then(() => { throw new Error('FIXED_EXPENSE_READ_FORBIDDEN: admin view must stay admin only'); },
  e => { if (/FINANCE_ADMIN_REQUIRED/.test(String(e.message))) throw new Error('FIXED_EXPENSE_READ_FORBIDDEN'); throw e; }), 'admin view stays admin only');
await assert.rejects(schedule(users.regular, store, '2026-13'), /INVALID_YEAR_MONTH/); checks++;

await db.exec(`UPDATE public.stores SET financial_share_scope = 'regular_only' WHERE id = '${store}'`);
check((await schedule(users.regular, store, month)).occurrences.length, 3, 'regular_only: regular reads');
await db.exec(`UPDATE public.stores SET financial_share_scope = 'none' WHERE id = '${store}'`);
await forbidden(schedule(users.regular, store, month), 'sharing off: regular blocked');
check((await schedule(users.owner, store, month)).occurrences.length, 3, 'sharing off: owner still reads');

const grants = await db.query(`SELECT has_function_privilege('anon', 'public.get_fixed_expense_schedule(uuid,text)', 'EXECUTE') AS anon,
  has_function_privilege('authenticated', 'public.get_fixed_expense_schedule(uuid,text)', 'EXECUTE') AS auth,
  has_function_privilege('anon', 'public.can_read_fixed_expense_schedule(uuid)', 'EXECUTE') AS helper_anon,
  has_function_privilege('authenticated', 'public.can_read_fixed_expense_schedule(uuid)', 'EXECUTE') AS helper_auth`);
check(grants.rows[0], { anon: false, auth: true, helper_anon: false, helper_auth: false }, 'function grants (helper is internal only)');

console.log(`fixed expense schedule reader SQL: ${checks} checks passed`);
