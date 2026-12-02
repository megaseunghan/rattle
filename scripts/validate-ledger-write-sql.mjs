// Local PGlite only: no environment credentials or remote writes. QA-20261202-ledger-write.
// 20261202130000_ledger_write_roles.sql을 실제 매입 쓰기 함수 본문(마이그레이션 파일에서 함수 이름으로 잘라 옴)에 적용해,
// 손익을 공유받은 파트타이머는 매입·비용을 직접(테이블·SECURITY DEFINER 함수) 쓰지 못하고, 사장·점장·정규직은 그대로 쓰며,
// 읽기·함수 권한·소유자·인자·반환형은 그대로인지 확인한다. 이후 마이그레이션이 이 함수들을 다시 정의해 가드를 빠뜨리지 않는지도 본다.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const MIGRATION = '20261202130000_ledger_write_roles.sql';
const GUARDED = ['create_purchase_entry', 'create_purchase_with_amounts', 'create_purchase_with_evidence', 'create_purchase_with_items', 'update_purchase_item_amount'];
const dir = new URL('../supabase/migrations/', import.meta.url);
const migration = name => readFile(new URL(name, dir), 'utf8');
/** 마이그레이션 파일에서 함수 정의 하나를 CREATE 줄부터 첫 `$$;`로 끝나는 줄까지 잘라 온다. */
async function definitionOf(file, qualifiedName) {
  const lines = (await migration(file)).split('\n');
  const start = lines.findIndex(line => line.startsWith(`CREATE OR REPLACE FUNCTION ${qualifiedName}(`));
  assert.ok(start >= 0, `${file}: ${qualifiedName} not found`);
  const end = lines.findIndex((line, i) => i > start && /\$\$;\s*$/.test(line));
  return lines.slice(start, end + 1).join('\n');
}

const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const users = { owner: id(1), manager: id(2), regular: id(3), part: id(4), outsider: id(5) };
const store = id(21);
let checks = 0;
const check = (actual, expected, name) => { assert.deepEqual(actual, expected, name); checks++; };
async function rejects(promise, pattern, name) { await assert.rejects(promise, e => pattern.test(String(e.message)), name); checks++; }
const RLS = /row-level security/i;

async function as(user, sql, params = []) {
  return db.transaction(async tx => {
    await tx.exec('SET LOCAL ROLE authenticated');
    await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user]);
    return tx.query(sql, params);
  });
}

await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth; CREATE SCHEMA private;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  GRANT USAGE ON SCHEMA public, auth TO anon, authenticated;
  GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated;
  CREATE TABLE public.stores(id uuid PRIMARY KEY, owner_id uuid, deleted_at timestamptz, financial_share_scope text NOT NULL DEFAULT 'all_staff');
  CREATE TABLE public.store_members(id serial PRIMARY KEY, store_id uuid, user_id uuid, status text);
  CREATE TABLE public.employees(id serial PRIMARY KEY, store_id uuid, user_id uuid, employment_type text NOT NULL, is_active boolean NOT NULL DEFAULT true);
  CREATE TABLE private.managers(store_id uuid, user_id uuid);
  CREATE TABLE public.manual_sales(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL, date date NOT NULL);
  CREATE TABLE public.ingredients(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid, unit text, current_stock numeric DEFAULT 0, last_price numeric, updated_at timestamptz);
  CREATE TABLE public.store_taxonomies(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid, domain text, name text, is_active boolean DEFAULT true);
  CREATE TABLE public.purchases(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL, date date, supplier text, amount numeric DEFAULT 0,
    category text, category_id uuid, type text, note text, edit_version bigint NOT NULL DEFAULT 1);
  CREATE TABLE public.purchase_items(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), purchase_id uuid REFERENCES public.purchases(id) ON DELETE CASCADE,
    store_id uuid, category_id uuid, ingredient_id uuid, name text, quantity numeric, unit text, unit_price numeric, subtotal numeric, category text);
  CREATE TABLE public.purchase_amount_lines(purchase_id uuid, category_id uuid, amount numeric);
  CREATE TABLE public.expenses(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL, category text NOT NULL, amount numeric NOT NULL);
  CREATE FUNCTION public.map_purchase_category(p text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT p $$;
  CREATE FUNCTION private.refresh_purchase_totals(p_id uuid) RETURNS void LANGUAGE sql SET search_path = '' AS $$ SELECT $$;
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
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.manual_sales, public.purchases, public.expenses TO authenticated;
  GRANT SELECT ON public.purchase_items TO authenticated;
  DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['manual_sales','purchases','purchase_items','expenses'] LOOP
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
      EXECUTE format('CREATE POLICY member_all ON public.%I FOR ALL USING (public.is_store_member(store_id)) WITH CHECK (public.is_store_member(store_id))', t);
      EXECUTE format('CREATE POLICY financial_sharing_gate ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING (public.can_read_store_financials(store_id)) WITH CHECK (public.can_read_store_financials(store_id))', t);
    END LOOP; END $$;`);

// 실제 쓰기 함수 본문(현재 원본 마이그레이션의 최신 정의).
const ENTRY = '20261120121000_purchase_entry_modes.sql';
const AMOUNTS = '20261120120000_purchase_explicit_category_amounts.sql';
const EVIDENCE = '20261119141000_evidence_cleanup_purchase_rpc.sql';
for (const [file, name] of [[ENTRY, 'public.create_purchase_entry'], [AMOUNTS, 'public.create_purchase_with_amounts'], [EVIDENCE, 'public.create_purchase_with_evidence'],
  [EVIDENCE, 'public.create_purchase_with_items'], [ENTRY, 'private.edit_purchase_item'], [ENTRY, 'public.update_purchase_item_amount'], [ENTRY, 'public.delete_purchase_entry']]) {
  await db.exec(await definitionOf(file, name));
}
await db.exec(`REVOKE ALL ON FUNCTION public.create_purchase_entry(uuid,date,text,text,text,jsonb,uuid,bigint), public.create_purchase_with_amounts(uuid,date,text,text,text,jsonb),
    public.create_purchase_with_evidence(uuid,date,text,text,jsonb), public.create_purchase_with_items(uuid,date,text,text,jsonb),
    public.update_purchase_item_amount(uuid,numeric,numeric,bigint), public.delete_purchase_entry(uuid) FROM PUBLIC, anon;
  REVOKE ALL ON FUNCTION private.edit_purchase_item(uuid,numeric,numeric,bigint) FROM PUBLIC, anon, authenticated;
  GRANT USAGE ON SCHEMA private TO authenticated;
  GRANT EXECUTE ON FUNCTION public.create_purchase_entry(uuid,date,text,text,text,jsonb,uuid,bigint), public.create_purchase_with_amounts(uuid,date,text,text,text,jsonb),
    public.create_purchase_with_evidence(uuid,date,text,text,jsonb), public.create_purchase_with_items(uuid,date,text,text,jsonb),
    public.update_purchase_item_amount(uuid,numeric,numeric,bigint), public.delete_purchase_entry(uuid) TO authenticated, service_role;

  INSERT INTO public.stores(id, owner_id) VALUES ('${store}', '${users.owner}');
  INSERT INTO private.managers VALUES ('${store}', '${users.manager}');
  INSERT INTO public.store_members(store_id, user_id, status) VALUES ('${store}', '${users.manager}', 'approved'), ('${store}', '${users.regular}', 'approved'), ('${store}', '${users.part}', 'approved');
  INSERT INTO public.employees(store_id, user_id, employment_type) VALUES ('${store}', '${users.manager}', 'part_time'), ('${store}', '${users.regular}', 'regular'), ('${store}', '${users.part}', 'part_time');
  INSERT INTO public.store_taxonomies(store_id, domain, name) VALUES ('${store}', 'purchase', '식자재');
  INSERT INTO public.purchases(id, store_id, supplier) VALUES ('${id(31)}', '${store}', '기존 거래처');
  INSERT INTO public.purchase_items(id, purchase_id, store_id, name, quantity, unit_price, subtotal) VALUES ('${id(41)}', '${id(31)}', '${store}', '기존 품목', 1, 1000, 1000);
  INSERT INTO public.expenses(store_id, category, amount) VALUES ('${store}', '소모품', 5000);`);

const directInsertPurchase = user => as(user, `INSERT INTO public.purchases(store_id, supplier) VALUES ($1, '새 거래처') RETURNING id`, [store]);
const directInsertExpense = user => as(user, `INSERT INTO public.expenses(store_id, category, amount) VALUES ($1, '소모품', 100) RETURNING id`, [store]);
const rpcEntry = user => as(user, `SELECT public.create_purchase_entry($1, '2026-12-02', '거래처', 'goods', 'amounts', '[{"category":"식자재","amount":100}]'::jsonb) AS id`, [store]);
const rpcAmounts = user => as(user, `SELECT public.create_purchase_with_amounts($1, '2026-12-02', '거래처', 'goods', '식자재', '[{"name":"n","amount":100}]'::jsonb) AS id`, [store]);
const rpcEvidence = user => as(user, `SELECT public.create_purchase_with_evidence($1, '2026-12-02', '거래처', 'goods', '[{"name":"n","quantity":1,"unit_price":100}]'::jsonb) AS id`, [store]);
const rpcItems = user => as(user, `SELECT public.create_purchase_with_items($1, '2026-12-02', '거래처', 'goods', '[{"name":"n","quantity":1,"unit_price":100}]'::jsonb)`, [store]);
const itemVersion = async () => (await db.query(`SELECT edit_version::int AS v FROM public.purchases WHERE id = '${id(31)}'`)).rows[0].v;
const rpcItemAmount = async (user, itemId, amount) => as(user, 'SELECT public.update_purchase_item_amount($1, 1, $2, $3)', [itemId, amount, await itemVersion()]);
const counts = async () => (await db.query(`SELECT (SELECT count(*) FROM public.purchases)::int AS purchases, (SELECT count(*) FROM public.expenses)::int AS expenses,
  (SELECT count(*) FROM public.purchase_items)::int AS items`)).rows[0];
const contract = async () => (await db.query(`SELECT p.proname, p.proacl::text AS acl, pg_get_userbyid(p.proowner) AS owner, p.proconfig::text AS config,
  p.prosecdef, pg_get_function_arguments(p.oid) AS args, pg_get_function_result(p.oid) AS result
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = ANY($1) ORDER BY p.proname`, [GUARDED])).rows;

// 선행: can_write_store_sales(매출과 같은 쓰기 기준)를 만드는 20261201150000.
await db.exec(await migration('20261201150000_manual_sales_write_roles.sql'));

// 적용 전: 손익을 공유받은 파트타이머가 매입·비용을 직접·함수로 쓸 수 있었다(이번 보정의 이유).
check((await directInsertPurchase(users.part)).rows.length, 1, 'before: part-timer inserts purchase');
check(typeof (await rpcEntry(users.part)).rows[0].id, 'string', 'before: part-timer creates purchase entry');
await db.exec(`DELETE FROM public.purchases WHERE id <> '${id(31)}'`);

const before = await contract();
const sql = await migration(MIGRATION);
await db.exec(sql);
await db.exec(sql); // 재실행 안전(가드를 두 번 넣지 않음)
const guardCount = await db.query(`SELECT (length(prosrc) - length(replace(prosrc, 'ledger_write_roles_guard', ''))) / length('ledger_write_roles_guard') AS n
  FROM pg_proc WHERE proname IN ('create_purchase_entry','create_purchase_with_amounts','create_purchase_with_evidence') ORDER BY proname`);
check(guardCount.rows.map(r => r.n), [1, 1, 1], 'guard injected exactly once');
check(await contract(), before, 'functions keep ACL, owner, search_path, SECURITY DEFINER, arguments and result');

// 사장·점장·정규직: 테이블과 네 가지 등록 함수, 품목 수정, 수정·삭제를 그대로 쓴다.
for (const who of ['owner', 'manager', 'regular']) {
  check((await directInsertPurchase(users[who])).rows.length, 1, `${who} inserts purchase directly`);
  check((await directInsertExpense(users[who])).rows.length, 1, `${who} inserts expense directly`);
  check(typeof (await rpcEntry(users[who])).rows[0].id, 'string', `${who} creates purchase entry (default args)`);
  check(typeof (await rpcAmounts(users[who])).rows[0].id, 'string', `${who} creates purchase with amounts`);
  check(typeof (await rpcEvidence(users[who])).rows[0].id, 'string', `${who} creates purchase with evidence`);
  await rpcItems(users[who]); checks++;
}
await rpcItemAmount(users.regular, id(41), 2000);
check((await db.query(`SELECT subtotal::int AS v FROM public.purchase_items WHERE id = '${id(41)}'`)).rows[0].v, 2000, 'regular edits item amount');
check((await as(users.regular, `UPDATE public.expenses SET amount = amount + 1 WHERE store_id = $1 RETURNING id`, [store])).rows.length > 0, true, 'regular updates expenses');
const regularPurchase = (await rpcEntry(users.regular)).rows[0].id;
check((await as(users.regular, 'SELECT public.delete_purchase_entry($1) AS ok', [regularPurchase])).rows[0].ok, true, 'regular deletes purchase entry');

// 파트타이머(손익 공유됨): 읽기는 되고 쓰기는 모든 경로에서 막힌다.
const snapshot = await counts();
check((await as(users.part, 'SELECT count(*)::int AS n FROM public.purchases')).rows[0].n, snapshot.purchases, 'part-timer still reads purchases');
check((await as(users.part, 'SELECT count(*)::int AS n FROM public.purchase_items')).rows[0].n, snapshot.items, 'part-timer still reads purchase items');
check((await as(users.part, 'SELECT count(*)::int AS n FROM public.expenses')).rows[0].n, snapshot.expenses, 'part-timer still reads expenses');
await rejects(directInsertPurchase(users.part), RLS, 'part-timer purchase insert blocked');
await rejects(directInsertExpense(users.part), RLS, 'part-timer expense insert blocked');
check((await as(users.part, `UPDATE public.expenses SET amount = amount + 1 WHERE store_id = $1 RETURNING id`, [store])).rows.length, 0, 'part-timer expense update blocked');
check((await as(users.part, `DELETE FROM public.expenses WHERE store_id = $1 RETURNING id`, [store])).rows.length, 0, 'part-timer expense delete blocked');
check((await as(users.part, 'SELECT public.delete_purchase_entry($1) AS ok', [id(31)])).rows[0].ok, false, 'part-timer delete_purchase_entry blocked');
await rejects(rpcEntry(users.part), /LEDGER_WRITE_DENIED/, 'part-timer create_purchase_entry blocked');
await rejects(rpcAmounts(users.part), /LEDGER_WRITE_DENIED/, 'part-timer create_purchase_with_amounts blocked');
await rejects(rpcEvidence(users.part), /LEDGER_WRITE_DENIED/, 'part-timer create_purchase_with_evidence blocked');
await rejects(rpcItems(users.part), /LEDGER_WRITE_DENIED/, 'part-timer legacy create_purchase_with_items blocked');
await rejects(rpcItemAmount(users.part, id(41), 1), /LEDGER_WRITE_DENIED/, 'part-timer item amount edit blocked');
check(await counts(), snapshot, 'part-timer attempts changed nothing');

// 품목 수정 응답이 품목 존재 여부를 드러내지 않는다: 손익을 못 보는 사람에게는 있든 없든 내부 함수의 원래 응답.
await rejects(rpcItemAmount(users.outsider, id(41), 1), /FINANCIAL_SHARING_DENIED/, 'outsider existing foreign item keeps inner response');
await rejects(rpcItemAmount(users.outsider, id(99), 1), /FINANCIAL_SHARING_DENIED/, 'outsider missing item keeps inner response');
await rejects(rpcItemAmount(users.regular, id(99), 1), /FINANCIAL_SHARING_DENIED/, 'missing item keeps inner response for staff');

// 손익 공유가 꺼지면 정규직도 기존 손익 게이트로 막히고 사장은 그대로 쓴다.
await db.exec(`UPDATE public.stores SET financial_share_scope = 'none' WHERE id = '${store}'`);
await rejects(directInsertPurchase(users.regular), RLS, 'sharing off: regular purchase insert blocked');
check((await directInsertPurchase(users.owner)).rows.length, 1, 'sharing off: owner still writes');

// 가드가 주석·문자열·따옴표 식별자 안에 들어가거나 바깥 예외 처리기에 삼켜지는 모양이면 꺼진 채 지나가지 않고 멈춘다
// (원격 정의가 파일과 다를 때 대비). 표식이 있어도 바로 뒤가 가드 문장이 아니면 멈춘다.
const trapBodies = {
  comment: `DECLARE x int; -- begin of vars\n  BEGIN RETURN 1; END`,
  dollarString: `DECLARE s text := $q$BEGIN$q$;\n  BEGIN RETURN 1; END`,
  quotedIdentifier: `DECLARE "begin" int;\n  BEGIN RETURN 1; END`,
  outerHandler: `BEGIN RETURN 1; EXCEPTION WHEN others THEN RETURN 2; END`,
  tamperedMarker: `BEGIN /* ledger_write_roles_guard */ RETURN 1; END`,
};
for (const [label, body] of Object.entries(trapBodies)) {
  await db.exec(`CREATE FUNCTION public.create_purchase_entry(p_store_id uuid) RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
  ${body} $f$;`);
  await rejects(db.exec(sql), /guard is not at body start/, `${label}: odd function shape stops the migration`);
  await db.exec('ROLLBACK');
  await db.exec('DROP FUNCTION public.create_purchase_entry(uuid)');
}

// 이후 마이그레이션이 이 함수들을 다시 정의하면 쓰기 기준을 유지해야 한다(주석을 뺀 본문 기준).
// create_purchase_with_items는 가드가 있는 create_purchase_with_evidence를 불러야 한다. 동적 재정의·변경·삭제는 따로 검토하도록 실패시킨다.
const NAME = `(?:"?public"?\\s*\\.\\s*)?"?(${GUARDED.join('|')})"?`;
const REDEFINITION = new RegExp(`CREATE\\s+(?:OR\\s+REPLACE\\s+)?FUNCTION\\s+${NAME}\\s*\\(`, 'gi');
const DYNAMIC = new RegExp(`(pg_get_functiondef|ALTER\\s+FUNCTION|DROP\\s+FUNCTION)[\\s\\S]{0,400}${NAME}|${NAME}[\\s\\S]{0,400}pg_get_functiondef`, 'i');
const stripComments = text => text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ');
/** SQL 원문에서 감시 대상 함수 재정의마다 [이름, 가드 유지 여부]를 돌려준다. */
function redefinitions(sqlText) {
  const source = stripComments(sqlText);
  return [...source.matchAll(REDEFINITION)].map(match => {
    const tag = /\bAS\s+(\$[A-Za-z_]*\$)/i.exec(source.slice(match.index));
    assert.ok(tag, `${match[1]}: body not found`);
    const bodyStart = match.index + tag.index + tag[0].length;
    const body = source.slice(bodyStart, source.indexOf(tag[1], bodyStart));
    const name = match[1].toLowerCase();
    return [name, name === 'create_purchase_with_items' ? /create_purchase_with_evidence\s*\(/i.test(body) : /can_write_store_sales\s*\(/i.test(body)];
  });
}
const hasDynamicRewrite = sqlText => DYNAMIC.test(stripComments(sqlText));

const later = (await readdir(dir)).filter(name => name.endsWith('.sql') && name > MIGRATION).sort();
for (const file of later) {
  const text = await migration(file);
  for (const [name, keepsGuard] of redefinitions(text)) check(keepsGuard, true, `${file}: ${name} keeps the ledger write guard`);
  check(hasDynamicRewrite(text), false, `${file}: no dynamic rewrite, alter or drop of guarded purchase write functions`);
}

// 감시 자체가 동작하는지: 가드 있는 재정의는 통과, 가드 없는 재정의·따옴표 이름·다른 달러 태그·주석 속 문자열·동적 재정의는 잡는다.
const watchCases = [
  ['guarded', true, 'CREATE OR REPLACE FUNCTION public.create_purchase_entry(p_store_id uuid) RETURNS uuid LANGUAGE plpgsql AS $$ BEGIN IF NOT public.can_write_store_sales(p_store_id) THEN RAISE EXCEPTION \'x\'; END IF; RETURN NULL; END $$;'],
  ['itemsCallsEvidence', true, 'CREATE OR REPLACE FUNCTION public.create_purchase_with_items(p_store_id uuid) RETURNS void LANGUAGE plpgsql AS $$ BEGIN PERFORM public.create_purchase_with_evidence(p_store_id); END $$;'],
  ['plain', false, 'CREATE OR REPLACE FUNCTION public.create_purchase_with_evidence(p_store_id uuid) RETURNS uuid LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$;'],
  ['quoted', false, 'CREATE OR REPLACE FUNCTION "public"."create_purchase_entry"(p_store_id uuid) RETURNS uuid LANGUAGE plpgsql AS $function$ BEGIN RETURN NULL; END $function$;'],
  ['commentOnly', false, 'CREATE FUNCTION create_purchase_with_amounts(p_store_id uuid) RETURNS uuid LANGUAGE plpgsql AS $x$ BEGIN -- can_write_store_sales(p_store_id)\n RETURN NULL; END $x$;'],
  ['itemsSkipsEvidence', false, 'CREATE OR REPLACE FUNCTION public.create_purchase_with_items(p_store_id uuid) RETURNS void LANGUAGE plpgsql AS $$ BEGIN INSERT INTO public.purchases(store_id) VALUES (p_store_id); END $$;'],
];
for (const [label, expected, text] of watchCases) check(redefinitions(text).map(([, kept]) => kept), [expected], `watch case: ${label}`);
check(hasDynamicRewrite("DO $$ BEGIN EXECUTE replace(pg_get_functiondef('public.create_purchase_entry(uuid,date,text,text,text,jsonb,uuid,bigint)'::regprocedure), 'a', 'b'); END $$;"),
  true, 'watch catches dynamic rewrite');

console.log(`ledger write roles SQL: ${checks} checks passed (real purchase function bodies, local PGlite)`);
