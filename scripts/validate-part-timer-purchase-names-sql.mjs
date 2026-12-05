// Local PGlite only: no environment credentials, no network, no remote writes. QA-20261205-part-timer-purchase-names (가상 자료만).
// PN2 — 20261205212000_part_timer_purchase_names_only.sql 검사.
//   파트타이머는 매입에서 품목 이름만 본다: purchases·purchase_amount_lines·purchase_items 0행, get_purchase_item_lines 수량·단위 NULL,
//   list_purchase_suppliers 0행, 새 get_purchase_name_rows는 날짜·거래처·품목 이름·카테고리 이름만(금액·수량 칸 없음).
//   사장·점장·정규직(손익 공유 매장)은 그대로, 공유 안 한 매장·다른 매장·퇴사·대기·로그인 전은 표도 함수도 거절.
// 실제 정의를 쓰는 것: is_store_owner·is_store_manager·is_store_admin(20261117150000), is_store_member·private.is_current_store_member
//   (20261204233000 전체), private.can_read_shared_domain·can_read_store_financials(20261117160000), is_store_part_timer(20260609),
//   can_manage_recipes(20261117170000), rls.candidate/member/admin/financial_store_ids(20261202235000),
//   rls.cost_store_ids·purchase_items_cost_gate·get_purchase_item_lines(20261204171000 전체), list_purchase_suppliers(20261120120000),
//   category_amounts(20261120121000). 20261204180000(증빙 판정)은 이 검사와 무관한 표를 참조하므로 함수 본문 검사를 끄고 적용만 한다.
// 쓰기 경로(PN2 뒤에도 사장·점장·정규직 쓰기 유지): can_write_store_sales(20261201150000), ledger_write_roles_* 정책 DO 블록(20261202130000),
//   delete_purchase_entry(20261120121000, SECURITY INVOKER)를 실제 정의에서 뽑는다. 등록·수정 RPC(create_purchase_entry 등, SECURITY DEFINER)는
//   재고·분류·버전 의존이 커 여기서 재현하지 않는다(정책을 거치지 않으며 쓰기 가드는 validate-ledger-write-sql.mjs가 본다).
// 표·허용 정책은 축약 스키마(20260602 purchases_store_member, 20261023123000 financial_sharing_gate를 20261202235000 이후 모양으로).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const { PGlite } = await import(process.env.RATTLE_PGLITE_MODULE ?? '@electric-sql/pglite');

const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const MIGRATION = '20261205212000_part_timer_purchase_names_only.sql';
const migration = name => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8');
const extract = (sql, pattern, name) => { const found = sql.match(pattern)?.[0]; assert.ok(found, `${name} definition found`); return found; };
let checks = 0;
const check = (actual, expected, name) => { assert.deepEqual(actual, expected, name); checks++; };
async function rejects(promise, code, name) { await assert.rejects(promise, e => String(e.message).includes(code), name); checks++; }
async function as(user, sql, params = []) {
  return db.transaction(async tx => {
    await tx.exec(user ? 'SET LOCAL ROLE authenticated' : 'SET LOCAL ROLE anon');
    await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user ?? '']);
    return (await tx.query(sql, params)).rows;
  });
}
// P = 손익 공유 '직원과 파트타이머', N = 공유 안 함(같은 사장), Q = 다른 사장 매장.
const U = { owner: id(1), manager: id(2), regular: id(3), part: id(4), resigned: id(5), pending: id(6), outsider: id(7) };
const S = { P: id(21), N: id(22), Q: id(23) };
const T = { equip: id(31), supply: id(32) };
const PUR = { items: id(41), amounts: id(42), legacy: id(43), blank: id(44), old: id(45), noShare: id(46), other: id(47) };

await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth; CREATE SCHEMA private; CREATE SCHEMA rls;
  CREATE TABLE auth.users(id uuid PRIMARY KEY);
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
  GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
  CREATE TABLE public.stores(id uuid PRIMARY KEY, owner_id uuid NOT NULL, name text NOT NULL, deleted_at timestamptz,
    financial_share_scope text NOT NULL DEFAULT 'none', attendance_share_scope text NOT NULL DEFAULT 'none', payroll_share_scope text NOT NULL DEFAULT 'none');
  CREATE TABLE public.store_members(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL, user_id uuid NOT NULL,
    role text NOT NULL DEFAULT 'member', status text NOT NULL, UNIQUE(store_id, user_id));
  CREATE TABLE public.employees(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL, user_id uuid, is_active boolean NOT NULL DEFAULT true,
    employment_type text NOT NULL DEFAULT 'regular');
  CREATE UNIQUE INDEX uq_employees_store_user ON public.employees(store_id, user_id) WHERE user_id IS NOT NULL; -- 실제 색인(20260608_employee_user_link)
  CREATE TABLE public.expenses(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL); -- ledger_write_roles DO 블록 대상(쓰지 않음)
  CREATE TABLE private.store_managers(store_id uuid PRIMARY KEY, member_id uuid, employee_id uuid, user_id uuid, revision bigint NOT NULL DEFAULT 0);
  CREATE TABLE public.store_taxonomies(id uuid PRIMARY KEY, store_id uuid NOT NULL, domain text NOT NULL, name text NOT NULL,
    sort_order integer NOT NULL DEFAULT 0, is_active boolean NOT NULL DEFAULT true);
  CREATE TABLE public.purchases(id uuid PRIMARY KEY, store_id uuid NOT NULL REFERENCES public.stores(id), date date NOT NULL, supplier text NOT NULL DEFAULT '',
    amount numeric(12,0) NOT NULL DEFAULT 0, category text NOT NULL DEFAULT '기타', created_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE public.purchase_items(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), purchase_id uuid NOT NULL REFERENCES public.purchases(id), store_id uuid NOT NULL,
    ingredient_id uuid, name text NOT NULL DEFAULT '', quantity numeric NOT NULL DEFAULT 0, unit text NOT NULL DEFAULT '', unit_price numeric NOT NULL DEFAULT 0,
    subtotal numeric NOT NULL DEFAULT 0, category text, category_id uuid, created_at timestamptz NOT NULL DEFAULT clock_timestamp());
  CREATE TABLE public.purchase_amount_lines(purchase_id uuid NOT NULL REFERENCES public.purchases(id), category_id uuid NOT NULL REFERENCES public.store_taxonomies(id),
    amount numeric(12,0) NOT NULL CHECK (amount > 0), PRIMARY KEY (purchase_id, category_id));
  GRANT SELECT ON public.purchases, public.purchase_items, public.purchase_amount_lines, public.store_taxonomies TO authenticated;
  GRANT SELECT ON public.stores, public.store_members TO authenticated; -- 허용 정책(purchases_store_member)의 하위 조회용
  GRANT INSERT, UPDATE, DELETE ON public.purchases TO authenticated; -- purchases 표 쓰기 권한은 회수되지 않았다(purchase_items만 회수)`);

// ── 실제 권한 함수 정의 ──
const core = await migration('20261117150000_role_model_core.sql');
for (const name of ['is_store_owner', 'is_store_manager', 'is_store_admin']) {
  await db.exec(extract(core, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`), name));
}
await db.exec(`REVOKE ALL ON FUNCTION public.is_store_owner(uuid), public.is_store_manager(uuid), public.is_store_admin(uuid) FROM PUBLIC, anon, authenticated, service_role;
  GRANT EXECUTE ON FUNCTION public.is_store_owner(uuid), public.is_store_manager(uuid), public.is_store_admin(uuid) TO authenticated;`);
await db.exec(await migration('20261204233000_resigned_member_access.sql')); // is_store_member·user_has_store_access·is_current_store_member
const visibility = await migration('20261117160000_store_visibility.sql');
await db.exec(extract(visibility, /CREATE OR REPLACE FUNCTION private\.can_read_shared_domain\([\s\S]*?\n\$\$;/, 'can_read_shared_domain'));
await db.exec(extract(visibility, /CREATE OR REPLACE FUNCTION public\.can_read_store_financials\([\s\S]*?\n\$\$;/, 'can_read_store_financials'));
await db.exec('REVOKE ALL ON FUNCTION private.can_read_shared_domain(uuid, text) FROM PUBLIC, anon, authenticated, service_role;');
await db.exec(extract(await migration('20260609_stock_member_access.sql'), /CREATE OR REPLACE FUNCTION is_store_part_timer[\s\S]*?\n\$\$;/, 'is_store_part_timer'));
await db.exec(extract(await migration('20261117170000_manager_rpc_policy.sql'), /CREATE OR REPLACE FUNCTION public\.can_manage_recipes[\s\S]*?\n\$\$;/, 'can_manage_recipes'));
const initplan = await migration('20261202235000_rls_store_ids_initplan.sql');
for (const name of ['candidate_store_ids', 'member_store_ids', 'admin_store_ids', 'financial_store_ids']) {
  await db.exec(extract(initplan, new RegExp(`CREATE OR REPLACE FUNCTION rls\\.${name}\\(\\)[\\s\\S]*?\\n\\$\\$;`), name));
}
await db.exec(`REVOKE ALL ON FUNCTION rls.candidate_store_ids(), rls.member_store_ids(), rls.admin_store_ids(), rls.financial_store_ids() FROM PUBLIC, anon, authenticated, service_role;
  GRANT EXECUTE ON FUNCTION rls.member_store_ids() TO anon, authenticated;
  GRANT EXECUTE ON FUNCTION rls.admin_store_ids(), rls.financial_store_ids() TO authenticated;`);
await db.exec(extract(await migration('20261120120000_purchase_explicit_category_amounts.sql'),
  /CREATE OR REPLACE FUNCTION public\.list_purchase_suppliers\([\s\S]*?\n\$\$;/, 'list_purchase_suppliers'));
await db.exec(extract(await migration('20261120121000_purchase_entry_modes.sql'),
  /CREATE OR REPLACE FUNCTION public\.category_amounts\(public\.purchases\)[\s\S]*?\n\$\$;/, 'category_amounts'));
await db.exec(`REVOKE ALL ON FUNCTION public.list_purchase_suppliers(uuid), public.category_amounts(public.purchases) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.list_purchase_suppliers(uuid), public.category_amounts(public.purchases) TO authenticated;`);

// 쓰기 판정·삭제 함수(실제 정의).
await db.exec(extract(await migration('20261201150000_manual_sales_write_roles.sql'),
  /CREATE OR REPLACE FUNCTION public\.can_write_store_sales\([\s\S]*?\n\$\$;/, 'can_write_store_sales'));
await db.exec(`REVOKE ALL ON FUNCTION public.can_write_store_sales(uuid) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.can_write_store_sales(uuid) TO authenticated;`);
await db.exec(extract(await migration('20261120121000_purchase_entry_modes.sql'),
  /CREATE OR REPLACE FUNCTION public\.delete_purchase_entry\([\s\S]*?\n\$\$;/, 'delete_purchase_entry'));
await db.exec(`REVOKE ALL ON FUNCTION public.delete_purchase_entry(uuid) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.delete_purchase_entry(uuid) TO authenticated;`);

// ── 표 정책(현재 모양) ──
await db.exec(`ALTER TABLE public.purchases ENABLE ROW LEVEL SECURITY;
  CREATE POLICY purchases_store_member ON public.purchases FOR ALL USING (store_id IN (
    SELECT s.id FROM public.stores s WHERE s.owner_id = (SELECT auth.uid())
    UNION SELECT m.store_id FROM public.store_members m WHERE m.user_id = (SELECT auth.uid()) AND m.status = 'approved'));
  CREATE POLICY financial_sharing_gate ON public.purchases AS RESTRICTIVE FOR ALL TO authenticated
    USING (COALESCE(store_id = ANY ((SELECT rls.financial_store_ids())::uuid[]), false))
    WITH CHECK (COALESCE(store_id = ANY ((SELECT rls.financial_store_ids())::uuid[]), false));
  ALTER TABLE public.purchase_items ENABLE ROW LEVEL SECURITY;
  CREATE POLICY purchase_items_member ON public.purchase_items FOR ALL USING (COALESCE(store_id = ANY ((SELECT rls.member_store_ids())::uuid[]), false));
  CREATE POLICY financial_sharing_gate ON public.purchase_items AS RESTRICTIVE FOR ALL TO authenticated
    USING (COALESCE(store_id = ANY ((SELECT rls.financial_store_ids())::uuid[]), false));
  ALTER TABLE public.purchase_amount_lines ENABLE ROW LEVEL SECURITY;
  CREATE POLICY purchase_amount_read ON public.purchase_amount_lines FOR SELECT TO authenticated
    USING (EXISTS (SELECT 1 FROM public.purchases p WHERE p.id = purchase_id
      AND COALESCE(p.store_id = ANY ((SELECT rls.member_store_ids())::uuid[]), false)
      AND COALESCE(p.store_id = ANY ((SELECT rls.financial_store_ids())::uuid[]), false)));
  ALTER TABLE public.store_taxonomies ENABLE ROW LEVEL SECURITY;
  CREATE POLICY taxonomy_member_read ON public.store_taxonomies FOR SELECT TO authenticated
    USING (COALESCE(store_id = ANY ((SELECT rls.member_store_ids())::uuid[]), false));`);

// 매입·비용 쓰기 역할 정책(20261202130000의 정책 DO 블록 그대로. 함수 가드 블록은 등록 RPC가 없어 적용하지 않는다).
await db.exec(extract(await migration('20261202130000_ledger_write_roles.sql'), /DO \$policy\$[\s\S]*?END \$policy\$;/, 'ledger_write_roles policies'));
// 직전 상태: 20261204171000(품목 단가 숨김) → 20261204180000(증빙 숨김, 본문 검사 없이 적용).
await db.exec(await migration('20261204171000_part_timer_purchase_item_prices.sql'));
await db.exec(`SET check_function_bodies = off; ${await migration('20261204180000_part_timer_purchase_evidence_hidden.sql')} RESET check_function_bodies;`);

// ── 가상 자료 ──
await db.exec(`INSERT INTO auth.users VALUES ${Object.values(U).map(u => `('${u}')`).join(', ')};`);
await db.query(`INSERT INTO public.stores(id, owner_id, name, financial_share_scope) VALUES
  ($1, $2, 'QA-공유 매장', 'all_staff'), ($3, $2, 'QA-공유 안 함', 'none'), ($4, $5, 'QA-다른 매장', 'all_staff')`, [S.P, U.owner, S.N, S.Q, U.outsider]);
async function hire(user, store, type, { member = 'approved', active = true } = {}) {
  await db.query('INSERT INTO public.store_members(store_id, user_id, status) VALUES ($1, $2, $3)', [store, user, member]);
  return (await db.query('INSERT INTO public.employees(store_id, user_id, is_active, employment_type) VALUES ($1, $2, $3, $4) RETURNING id',
    [store, user, active, type])).rows[0].id;
}
const managerEmployee = await hire(U.manager, S.P, 'regular');
await hire(U.regular, S.P, 'regular');
await hire(U.part, S.P, 'part_time');
await hire(U.resigned, S.P, 'part_time', { active: false });
await hire(U.pending, S.P, 'part_time', { member: 'pending' });
await hire(U.regular, S.N, 'regular');
await hire(U.part, S.N, 'part_time');
await db.query(`INSERT INTO private.store_managers(store_id, member_id, employee_id, user_id)
  SELECT $1, m.id, $2, $3 FROM public.store_members m WHERE m.store_id = $1 AND m.user_id = $3`, [S.P, managerEmployee, U.manager]);
await db.query(`INSERT INTO public.store_taxonomies(id, store_id, domain, name, sort_order) VALUES ($1, $3, 'purchase', '비품', 1), ($2, $3, 'purchase', '소모품', 2)`,
  [T.equip, T.supply, S.P]);
await db.query(`INSERT INTO public.purchases(id, store_id, date, supplier, amount, category, created_at) VALUES
  ($1, $8, '2026-12-04', '가상상회', 31000, '식자재', '2026-12-04 10:00+09'),
  ($2, $8, '2026-12-05', '', 50000, '비품', '2026-12-05 09:00+09'),
  ($3, $8, '2026-12-05', ' 옛상회 ', 9000, '기타', '2026-12-05 11:00+09'),
  ($4, $8, '2026-12-05', '설탕가게', 4000, '식자재', '2026-12-05 10:00+09'),
  ($5, $8, '2026-08-01', '오래된 상회', 7000, '식자재', '2026-08-01 10:00+09'),
  ($6, $9, '2026-12-05', '공유 안 한 상회', 8000, '식자재', now()),
  ($7, $10, '2026-12-05', '남의 상회', 6000, '식자재', now())`,
  [PUR.items, PUR.amounts, PUR.legacy, PUR.blank, PUR.old, PUR.noShare, PUR.other, S.P, S.N, S.Q]);
await db.query(`INSERT INTO public.purchase_items(purchase_id, store_id, name, quantity, unit, unit_price, subtotal, category, created_at) VALUES
  ($1, $4, '우유', 2, 'L', 3000, 6000, '식자재', '2026-12-04 10:00+09'), ($1, $4, '원두', 1, 'kg', 25000, 25000, '식자재', '2026-12-04 10:01+09'),
  ($2, $4, '  ', 1, '개', 1000, 1000, '식자재', '2026-12-05 10:00+09'), ($2, $4, '설탕', 3, 'kg', 1000, 3000, '식자재', '2026-12-05 10:01+09'),
  ($3, $5, '남의 우유', 1, 'L', 6000, 6000, '식자재', now())`, [PUR.items, PUR.blank, PUR.other, S.P, S.Q]);
await db.query('INSERT INTO public.purchase_amount_lines VALUES ($1, $2, 30000), ($1, $3, 20000)', [PUR.amounts, T.equip, T.supply]);

const ledger = user => as(user, 'SELECT id, amount::text FROM public.purchases ORDER BY date, created_at, id');
const storeLedger = (user, store) => as(user, 'SELECT count(*)::int AS n, coalesce(sum(amount), 0)::text AS total FROM public.purchases WHERE store_id = $1', [store]).then(r => r[0]);
const lines = (user, purchase) => as(user, 'SELECT name, quantity::text, unit FROM public.get_purchase_item_lines($1)', [purchase]);
const names = (user, store, from, to) => as(user, 'SELECT * FROM public.get_purchase_name_rows($1, $2, $3)', [store, from, to]);
const amountLines = user => as(user, 'SELECT count(*)::int AS n FROM public.purchase_amount_lines').then(r => r[0].n);
const itemRows = user => as(user, 'SELECT count(*)::int AS n FROM public.purchase_items').then(r => r[0].n);
const suppliers = (user, store) => as(user, 'SELECT supplier FROM public.list_purchase_suppliers($1)', [store]).then(r => r.map(x => x.supplier));
const categoryAmounts = user => as(user, 'SELECT public.category_amounts(p) AS c FROM public.purchases p WHERE p.id = $1', [PUR.amounts]);
const itemLinesResult = async () => (await db.query(`SELECT pg_get_function_result('public.get_purchase_item_lines(uuid)'::regprocedure) AS r,
  pg_get_function_arguments('public.get_purchase_item_lines(uuid)'::regprocedure) AS a`)).rows[0];

// ── 직전 상태: 파트타이머가 매입 합계·카테고리별 금액·수량을 받았다(고치려는 경로) ──
check((await storeLedger(U.part, S.P)).total, '101000', 'before: part-timer reads purchase totals');
check(await amountLines(U.part), 2, 'before: part-timer reads category amount lines');
check(await lines(U.part, PUR.items), [{ name: '우유', quantity: '2', unit: 'L' }, { name: '원두', quantity: '1', unit: 'kg' }], 'before: part-timer gets quantity');
check((await suppliers(U.part, S.P)).length > 0, true, 'before: part-timer lists suppliers');
const itemLinesSignature = await itemLinesResult();

await db.exec(await migration(MIGRATION));
await db.exec(await migration(MIGRATION)); // 재실행해도 같은 결과

// ── 1. 파트타이머 매입 금액·수량 거절(손익 공유 매장) ──
check(await ledger(U.part), [], '1: part-timer gets no purchase rows');
check(await as(U.part, 'SELECT id FROM public.purchases WHERE amount > 0'), [], '1: part-timer cannot probe by amount');
check(await storeLedger(U.part, S.P), { n: 0, total: '0' }, '1: part-timer total is unavailable');
check(await amountLines(U.part), 0, '1: part-timer gets no amount lines');
check(await itemRows(U.part), 0, '1: part-timer gets no item rows (171000 kept)');
check(await categoryAmounts(U.part), [], '1: category_amounts has no rows to read');
check(await lines(U.part, PUR.items), [{ name: '우유', quantity: null, unit: null }, { name: '원두', quantity: null, unit: null }],
  '1: item lines without quantity/unit for part-timer');
check(await suppliers(U.part, S.P), [], '1: supplier list empty for part-timer');
check(await itemLinesResult(), itemLinesSignature, '1: get_purchase_item_lines signature unchanged');

// ── 2. 이름 목록: 날짜·거래처·품목 이름·카테고리 이름만 ──
const december = [
  { purchase_id: PUR.amounts, purchase_date: new Date('2026-12-05T00:00:00Z'), supplier: '', item_names: [], category_names: ['비품', '소모품'] },
  { purchase_id: PUR.blank, purchase_date: new Date('2026-12-05T00:00:00Z'), supplier: '설탕가게', item_names: ['설탕'], category_names: [] },
  { purchase_id: PUR.legacy, purchase_date: new Date('2026-12-05T00:00:00Z'), supplier: '옛상회', item_names: [], category_names: ['기타'] },
  { purchase_id: PUR.items, purchase_date: new Date('2026-12-04T00:00:00Z'), supplier: '가상상회', item_names: ['우유', '원두'], category_names: [] },
];
const normalize = rs => rs.map(r => ({ ...r, purchase_date: new Date(`${new Date(r.purchase_date).toISOString().slice(0, 10)}T00:00:00Z`) }));
check(normalize(await names(U.part, S.P, '2026-12-01', '2026-12-31')), december, '2: part-timer gets names only (date desc, created_at, id)');
check((await names(U.part, S.P, '2026-08-01', '2026-08-31')).map(r => r.item_names), [[]], '2: other month in range');
const resultColumns = (await db.query(`SELECT array_agg(a ORDER BY o) AS cols FROM unnest(
    (SELECT proargnames FROM pg_proc WHERE oid = 'public.get_purchase_name_rows(uuid,date,date)'::regprocedure),
    (SELECT proargmodes::text[] FROM pg_proc WHERE oid = 'public.get_purchase_name_rows(uuid,date,date)'::regprocedure)) WITH ORDINALITY AS t(a, m, o)
  WHERE m = 't'`)).rows[0].cols;
check(resultColumns, ['purchase_id', 'purchase_date', 'supplier', 'item_names', 'category_names'], '2: result columns');
check(resultColumns.some(c => /amount|price|quantity|qty|unit|subtotal|total|cost/.test(c)), false, '2: no amount/quantity/unit/price column');
const rawRow = (await as(U.part, 'SELECT row_to_json(r)::text AS j FROM public.get_purchase_name_rows($1, $2, $3) r', [S.P, '2026-12-01', '2026-12-31'])).map(r => r.j).join('\n');
check(/31000|50000|25000|3000|"L"|kg/.test(rawRow), false, '2: no amount, quantity or unit value leaks in any row');

// ── 3. 사장·점장·정규직은 그대로 ──
for (const [who, user] of [['owner', U.owner], ['manager', U.manager], ['regular', U.regular]]) {
  check(await storeLedger(user, S.P), { n: 5, total: '101000' }, `3: ${who} reads purchase totals`);
  check(await amountLines(user), 2, `3: ${who} reads amount lines`);
  check(await lines(user, PUR.items), [{ name: '우유', quantity: '2', unit: 'L' }, { name: '원두', quantity: '1', unit: 'kg' }], `3: ${who} item lines keep quantity`);
  check(await suppliers(user, S.P), ['설탕가게', '옛상회', '가상상회', '오래된 상회'], `3: ${who} supplier list`);
  check(await categoryAmounts(user), [{ c: { 비품: 30000, 소모품: 20000 } }], `3: ${who} category amounts`);
  check(normalize(await names(user, S.P, '2026-12-01', '2026-12-31')), december, `3: ${who} can call the names function (preview)`);
}
check(await storeLedger(U.owner, S.N), { n: 1, total: '8000' }, '3: owner reads a non-shared own store');

// ── 4. 공유 안 한 매장·다른 매장·퇴사·대기·로그인 전은 표도 함수도 거절 ──
for (const [who, user, store] of [['regular at no-share store', U.regular, S.N], ['part-timer at no-share store', U.part, S.N],
  ['outsider', U.outsider, S.P], ['resigned part-timer', U.resigned, S.P], ['pending member', U.pending, S.P], ['part-timer at other store', U.part, S.Q]]) {
  check((await storeLedger(user, store)).n, 0, `4: ${who} reads no purchases`);
  await rejects(names(user, store, '2026-12-01', '2026-12-31'), 'PURCHASE_NAMES_FORBIDDEN', `4: ${who} names function refused`);
  check(await lines(user, { [S.P]: PUR.items, [S.N]: PUR.noShare, [S.Q]: PUR.other }[store]), [], `4: ${who} gets no item lines`);
}
check(await amountLines(U.outsider), 0, '4: outsider reads no amount lines of P');
await rejects(as(null, 'SELECT * FROM public.get_purchase_name_rows($1, $2, $3)', [S.P, '2026-12-01', '2026-12-31']), 'permission denied', '4: anon cannot call names');
await rejects(as(null, 'SELECT * FROM public.get_purchase_item_lines($1)', [PUR.items]), 'permission denied', '4: anon cannot call lines');
await rejects(as(null, 'SELECT id FROM public.purchases'), 'permission denied', '4: anon cannot read purchases');
await rejects(names(U.part, null, '2026-12-01', '2026-12-31'), 'PURCHASE_NAMES_FORBIDDEN', '4: null store refused');
// 권한이 없으면 기간이 잘못돼도 권한 오류가 먼저다(매장 존재·기간 규칙을 떠보지 못하게).
await rejects(names(U.outsider, S.P, '2026-12-31', '2026-12-01'), 'PURCHASE_NAMES_FORBIDDEN', '4: permission checked before range');

// ── 5. 기간 제한·권한·재실행 ──
await rejects(names(U.part, S.P, '2026-12-31', '2026-12-01'), 'PURCHASE_NAMES_RANGE', '5: reversed range refused');
check((await names(U.part, S.P, '2026-09-04', '2026-12-05')).length, 4, '5: 93 days (inclusive) allowed');
await rejects(names(U.part, S.P, '2026-09-03', '2026-12-05'), 'PURCHASE_NAMES_RANGE', '5: 94 days refused');
await rejects(names(U.part, S.P, null, '2026-12-05'), 'PURCHASE_NAMES_RANGE', '5: missing start refused');
check(await names(U.part, S.P, '2026-12-06', '2026-12-06'), [], '5: empty day');
check((await db.query(`SELECT p.proname, has_function_privilege('anon', p.oid, 'EXECUTE') AS anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth,
    has_function_privilege('service_role', p.oid, 'EXECUTE') AS service, p.prosecdef AS definer, p.provolatile AS vol,
    coalesce((SELECT bool_or(c LIKE 'search_path=%') FROM unnest(p.proconfig) c), false) AS pinned
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname IN ('get_purchase_name_rows', 'get_purchase_item_lines')
  ORDER BY p.proname`)).rows, ['get_purchase_item_lines', 'get_purchase_name_rows']
  .map(proname => ({ proname, anon: false, auth: true, service: false, definer: true, vol: 's', pinned: true })), '5: grants, SECURITY DEFINER, STABLE, search_path');
const policySnapshot = async () => (await db.query(`SELECT policyname, permissive, cmd, roles::text, qual FROM pg_policies
  WHERE schemaname = 'public' AND tablename = 'purchases' ORDER BY policyname`)).rows;
const policies = await policySnapshot();
check(policies.filter(p => p.policyname === 'purchases_cost_gate').map(p => [p.permissive, p.cmd, p.roles, /rls\.cost_store_ids\(\)/.test(p.qual)]),
  [['RESTRICTIVE', 'SELECT', '{authenticated}', true]], '5: one restrictive SELECT cost gate on purchases');
const fnSnapshot = async () => (await db.query(`SELECT p.proname, md5(pg_get_functiondef(p.oid)) AS def, p.proacl::text AS acl FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname IN ('get_purchase_name_rows', 'get_purchase_item_lines') ORDER BY p.proname`)).rows;
const fns = await fnSnapshot();
await db.exec(await migration(MIGRATION));
check({ policies: await policySnapshot(), fns: await fnSnapshot() }, { policies, fns }, '5: re-apply gives the same policies and functions');

// ── 6. 쓰기 경로: 새 SELECT 관문이 걸려도 사장·점장·정규직 쓰기는 그대로, 파트타이머 쓰기는 거절 ──
// 실제 앱: 등록·수정은 create_purchase_entry 등(SECURITY DEFINER, 정책 무관), 삭제는 delete_purchase_entry(INVOKER),
//   예전 앱 createPurchase는 표 INSERT ... RETURNING(.select().single()). 표 UPDATE는 앱이 쓰지 않지만 RLS 경로라 함께 본다.
const exists = pid => db.query('SELECT count(*)::int AS n FROM public.purchases WHERE id = $1', [pid]).then(r => r.rows[0].n === 1);
let w = 60;
for (const [who, user] of [['owner', U.owner], ['manager', U.manager], ['regular', U.regular]]) {
  const pid = id(w++);
  check(await as(user, `INSERT INTO public.purchases(id, store_id, date, supplier, amount, category) VALUES ($1, $2, '2026-12-05', 'QA-쓰기', 1200, '식자재')
    RETURNING id, amount::text`, [pid, S.P]), [{ id: pid, amount: '1200' }], `6: ${who} INSERT ... RETURNING works`);
  check(await as(user, `UPDATE public.purchases SET supplier = 'QA-고침' WHERE id = $1 RETURNING supplier`, [pid]), [{ supplier: 'QA-고침' }], `6: ${who} UPDATE works`);
  check(await as(user, 'SELECT public.delete_purchase_entry($1) AS ok', [pid]), [{ ok: true }], `6: ${who} delete_purchase_entry works`);
  check(await exists(pid), false, `6: ${who} row deleted`);
}
await rejects(as(U.part, `INSERT INTO public.purchases(id, store_id, date, supplier, amount) VALUES ($1, $2, '2026-12-05', 'QA-파트', 1000)`, [id(70), S.P]),
  'row-level security', '6: part-timer INSERT refused');
check(await as(U.part, `UPDATE public.purchases SET supplier = 'QA-파트' WHERE id = $1 RETURNING id`, [PUR.items]), [], '6: part-timer UPDATE touches nothing');
check(await as(U.part, 'SELECT public.delete_purchase_entry($1) AS ok', [PUR.items]), [{ ok: false }], '6: part-timer delete_purchase_entry refused');
check((await db.query('SELECT supplier FROM public.purchases WHERE id = $1', [PUR.items])).rows, [{ supplier: '가상상회' }], '6: part-timer write left the row unchanged');
await rejects(as(U.regular, `INSERT INTO public.purchases(id, store_id, date, supplier, amount) VALUES ($1, $2, '2026-12-05', 'QA-공유 안 함', 1000)`, [id(71), S.N]),
  'row-level security', '6: regular at no-share store still refused (unchanged)');
// 포함 관계 확인: 이 매장에서 쓸 수 있는 사람은 모두 원가를 볼 수 있다(직원 행은 매장당 하나).
check(await Promise.all(Object.values(U).map(user => as(user, 'SELECT public.can_write_store_sales($1) AS w, public.can_manage_recipes($1) AS c', [S.P])
  .then(r => !r[0].w || r[0].c))), Object.values(U).map(() => true), '6: can_write_store_sales implies can_manage_recipes for every fixture user');

console.log(`part-timer purchase names SQL checks passed (${checks})`);
