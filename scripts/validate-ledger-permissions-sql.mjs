// Local PGlite only: no environment credentials or remote writes. QA-20261204-ledger-permissions.
// 20261204140000_ledger_permissions_regular_fixed_part_view.sql을 축약 스키마에 적용해 권한 표 ③(매입·비용)을 확인한다.
//   (1) 손익 공유 매장의 재직·승인 정규직은 고정비 행·매달 나가는 고정비 규칙·지난달 고정비 옮기기를 쓸 수 있고,
//       파트타이머·퇴사·대기·공유 꺼짐·다른 매장은 막힌다. 관리자 집계 경로(get_effective_expense_rows)는 관리자 전용 그대로다.
//   (2) 증빙: 정규직은 비용·매달 나가는 고정비에 올리기 가능, 파트타이머는 보기만(손익 공유 시).
//   (3) 매달 나가는 고정비 발생분 읽기가 손익을 공유받은 파트타이머까지 열리고, 'regular_only'·퇴사·대기는 막힌다.
// 실제 원격 정책 전체·동시 트랜잭션·Storage 정책은 검사하지 않는다(정책·판정 함수는 아래 축약 정의).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const MIGRATION = '20261204140000_ledger_permissions_regular_fixed_part_view.sql';
const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const U = { owner: id(1), manager: id(2), regular: id(3), part: id(4), resigned: id(5), outside: id(6), pending: id(7) };
const store = id(21), otherStore = id(22);
let checks = 0;
const check = (actual, expected, name) => { assert.deepEqual(actual, expected, name); checks++; };
async function rejects(promise, pattern, name) { await assert.rejects(promise, pattern, name); checks++; }
const migration = name => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8');

async function as(user, sql, params = []) {
  return db.transaction(async tx => {
    await tx.exec('SET LOCAL ROLE authenticated');
    await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user]);
    return tx.query(sql, params);
  });
}
const one = (user, sql, params) => as(user, sql, params).then(r => r.rows[0]?.v);

await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth; CREATE SCHEMA private; CREATE SCHEMA rls;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  GRANT USAGE ON SCHEMA public, auth, rls TO anon, authenticated;
  GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated;
  CREATE TABLE public.stores(id uuid PRIMARY KEY, owner_id uuid, deleted_at timestamptz, financial_share_scope text NOT NULL DEFAULT 'all_staff');
  CREATE TABLE public.store_members(id serial PRIMARY KEY, store_id uuid, user_id uuid, status text);
  CREATE TABLE public.employees(id serial PRIMARY KEY, store_id uuid, user_id uuid, employment_type text NOT NULL, is_active boolean NOT NULL DEFAULT true);
  CREATE TABLE private.managers(store_id uuid, user_id uuid);
  CREATE TABLE public.purchases(id uuid PRIMARY KEY, store_id uuid NOT NULL);
  CREATE TABLE public.expenses(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL REFERENCES public.stores(id),
    year_month text NOT NULL, category text NOT NULL, name text NOT NULL, amount numeric NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
  -- 판정 함수: 실제 정의(20261117150000·20261117160000·20261201150000)의 축약본.
  CREATE FUNCTION public.is_store_admin(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, private AS $$
    SELECT EXISTS (SELECT 1 FROM public.stores WHERE id = sid AND owner_id = auth.uid() AND deleted_at IS NULL)
      OR EXISTS (SELECT 1 FROM private.managers WHERE store_id = sid AND user_id = auth.uid()) $$;
  CREATE FUNCTION public.is_store_member(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT public.is_store_admin(sid) OR EXISTS (SELECT 1 FROM public.store_members WHERE store_id = sid AND user_id = auth.uid() AND status = 'approved') $$;
  CREATE FUNCTION public.can_read_store_financials(p_store_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT auth.uid() IS NOT NULL AND (public.is_store_admin(p_store_id) OR EXISTS (SELECT 1 FROM public.stores s
      JOIN public.store_members m ON m.store_id = s.id AND m.user_id = auth.uid() AND m.status = 'approved'
      JOIN public.employees e ON e.store_id = s.id AND e.user_id = auth.uid() AND e.is_active
      WHERE s.id = p_store_id AND s.deleted_at IS NULL AND (s.financial_share_scope = 'all_staff'
        OR (s.financial_share_scope = 'regular_only' AND e.employment_type = 'regular')))) $$;
  CREATE FUNCTION public.can_write_store_sales(p_store_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT auth.uid() IS NOT NULL AND (public.is_store_admin(p_store_id) OR EXISTS (SELECT 1 FROM public.stores s
      JOIN public.store_members m ON m.store_id = s.id AND m.user_id = auth.uid() AND m.status = 'approved'
      JOIN public.employees e ON e.store_id = s.id AND e.user_id = auth.uid() AND e.is_active AND e.employment_type = 'regular'
      WHERE s.id = p_store_id AND s.deleted_at IS NULL)) $$;
  CREATE FUNCTION public.assert_store_finance_access(p_store_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
    BEGIN IF NOT public.is_store_admin(p_store_id) THEN RAISE EXCEPTION 'FINANCE_ADMIN_REQUIRED'; END IF; END $$;
  CREATE FUNCTION rls.member_store_ids() RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT coalesce(array_agg(s.id), '{}'::uuid[]) FROM public.stores s WHERE public.is_store_member(s.id) $$;
  GRANT EXECUTE ON FUNCTION public.is_store_admin(uuid), public.is_store_member(uuid), public.can_read_store_financials(uuid),
    public.can_write_store_sales(uuid), public.assert_store_finance_access(uuid), rls.member_store_ids() TO authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.expenses TO authenticated;
  GRANT SELECT ON public.stores, public.store_members, public.employees, public.purchases TO authenticated;
  -- 비용 표 정책: 20260608 허용 정책(20261202235000 이후 모양) + 20261023123000 공유 관문 + 20261202130000 쓰기 역할.
  ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
  CREATE POLICY expenses_select ON public.expenses FOR SELECT USING (COALESCE(store_id = ANY ((SELECT rls.member_store_ids())::uuid[]), false));
  CREATE POLICY expenses_insert ON public.expenses FOR INSERT WITH CHECK (public.is_store_member(store_id) AND (category <> '고정비' OR public.is_store_admin(store_id)));
  CREATE POLICY expenses_update ON public.expenses FOR UPDATE USING (public.is_store_member(store_id) AND (category <> '고정비' OR public.is_store_admin(store_id)))
    WITH CHECK (public.is_store_member(store_id) AND (category <> '고정비' OR public.is_store_admin(store_id)));
  CREATE POLICY expenses_delete ON public.expenses FOR DELETE USING (public.is_store_member(store_id) AND (category <> '고정비' OR public.is_store_admin(store_id)));
  CREATE POLICY financial_sharing_gate ON public.expenses AS RESTRICTIVE FOR ALL TO authenticated
    USING (public.can_read_store_financials(store_id)) WITH CHECK (public.can_read_store_financials(store_id));
  CREATE POLICY ledger_write_roles_insert ON public.expenses AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (public.can_write_store_sales(store_id));
  CREATE POLICY ledger_write_roles_update ON public.expenses AS RESTRICTIVE FOR UPDATE TO authenticated USING (public.can_write_store_sales(store_id)) WITH CHECK (public.can_write_store_sales(store_id));
  CREATE POLICY ledger_write_roles_delete ON public.expenses AS RESTRICTIVE FOR DELETE TO authenticated USING (public.can_write_store_sales(store_id));
  INSERT INTO public.stores(id, owner_id) VALUES ('${store}', '${U.owner}'), ('${otherStore}', '${U.outside}');
  INSERT INTO private.managers VALUES ('${store}', '${U.manager}');
  INSERT INTO public.store_members(store_id, user_id, status) VALUES ('${store}', '${U.manager}', 'approved'), ('${store}', '${U.regular}', 'approved'),
    ('${store}', '${U.part}', 'approved'), ('${store}', '${U.resigned}', 'approved'), ('${store}', '${U.pending}', 'pending');
  INSERT INTO public.employees(store_id, user_id, employment_type, is_active) VALUES ('${store}', '${U.manager}', 'part_time', true),
    ('${store}', '${U.regular}', 'regular', true), ('${store}', '${U.part}', 'part_time', true), ('${store}', '${U.resigned}', 'regular', false),
    ('${store}', '${U.pending}', 'regular', true);`);

await db.exec(await migration('20261105120000_expense_occurrence_dates.sql'));
await db.exec(await migration('20261105130000_recurring_fixed_expenses.sql'));
await db.exec(await migration('20261119140000_evidence_review_fixes.sql').then(sql => sql.slice(0, sql.indexOf('-- Also install'))) + '\nCOMMIT;');
await db.exec(await migration('20261202120000_fixed_expense_schedule_reader.sql'));
await db.exec('GRANT SELECT ON public.recurring_fixed_expenses TO authenticated');

const month = (await db.query("SELECT to_char(timezone('Asia/Seoul', now()), 'YYYY-MM') AS ym")).rows[0].ym;
const shift = (m, delta) => { const d = new Date(`${m}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + delta); return d.toISOString().slice(0, 7); };
const previous = shift(month, -1);
const day = n => `${month}-${String(n).padStart(2, '0')}`;
const addFixed = (user, name, ym = month) => as(user, `INSERT INTO public.expenses(store_id, year_month, category, name, amount, occurred_on)
  VALUES ($1, $2, '고정비', $3, 100, $4) RETURNING id AS v`, [store, ym, name, ym === month ? day(1) : `${ym}-01`]).then(r => r.rows[0].v);
const addMarketing = user => as(user, `INSERT INTO public.expenses(store_id, year_month, category, name, amount, occurred_on)
  VALUES ($1, $2, '마케팅', '전단', 50, $3) RETURNING id AS v`, [store, month, day(2)]).then(r => r.rows[0].v);
const saveRule = (user, ruleId, name, storeId = store) => as(user,
  'SELECT public.save_recurring_fixed_expense($1, $2, $3, $4, 30, 5, true, NULL, NULL, NULL) AS v', [ruleId, storeId, month, name]);
const listRules = (user, storeId = store) => one(user, 'SELECT public.get_recurring_fixed_expenses($1, $2) AS v', [storeId, month]);
const schedule = (user, storeId = store) => one(user, 'SELECT public.get_fixed_expense_schedule($1, $2) AS v', [storeId, month]);
const evidence = (user, args) => one(user, 'SELECT public.evidence_target_access($1, $2, $3, $4, $5, $6) AS v', args);
const DENIED = /LEDGER_WRITE_DENIED|row-level security|violates row-level/;

// 적용 전: 정규직 고정비는 막혀 있다(기준선).
await rejects(addFixed(U.regular, '임대료(전)'), /FINANCE_ADMIN_REQUIRED|row-level/, 'before: regular cannot add fixed expense');
await rejects(saveRule(U.regular, id(40), '보험(전)'), /FINANCE_ADMIN_REQUIRED/, 'before: regular cannot save recurring rule');
await rejects(schedule(U.part), /FIXED_EXPENSE_READ_FORBIDDEN/, 'before: part-timer cannot read schedule');
await as(U.owner, `INSERT INTO public.expenses(store_id, year_month, category, name, amount) VALUES ($1, $2, '고정비', '관리비', 70)`, [store, previous]);

const sql = await migration(MIGRATION);
await db.exec(sql);
await db.exec(sql); // 재실행 안전

// ── (1) 고정비 쓰기 ──
const regularFixed = await addFixed(U.regular, '임대료');
check(typeof regularFixed, 'string', 'regular adds a fixed expense row');
await as(U.regular, "UPDATE public.expenses SET amount = 120 WHERE id = $1", [regularFixed]);
check(Number((await db.query('SELECT amount FROM public.expenses WHERE id = $1', [regularFixed])).rows[0].amount), 120, 'regular updates a fixed expense row');
check(typeof await addFixed(U.manager, '정수기'), 'string', 'manager adds a fixed expense row');
check(typeof await addMarketing(U.regular), 'string', 'regular still adds a variable expense');
await rejects(addFixed(U.part, '임대료(파트)'), DENIED, 'part-timer cannot add a fixed expense');
await rejects(addMarketing(U.part), DENIED, 'part-timer still cannot add any expense');
await rejects(addFixed(U.resigned, '임대료(퇴사)'), DENIED, 'resigned regular cannot add a fixed expense');
await rejects(addFixed(U.pending, '임대료(대기)'), DENIED, 'pending member cannot add a fixed expense');
await rejects(addFixed(U.outside, '임대료(밖)'), DENIED, 'other store member cannot add a fixed expense');
const partDelete = await as(U.part, 'DELETE FROM public.expenses WHERE id = $1 RETURNING id', [regularFixed]);
check(partDelete.rows.length, 0, 'part-timer cannot delete a fixed expense');
await rejects(as(U.part, "UPDATE public.expenses SET amount = 1 WHERE id = $1 RETURNING id", [regularFixed]).then(r => { if (!r.rows.length) throw new Error('row-level: no row'); }),
  /row-level|no row/, 'part-timer cannot update a fixed expense');

check(await saveRule(U.regular, id(41), '보험').then(r => r.rows[0].v), id(41), 'regular saves a recurring fixed expense rule');
check((await listRules(U.regular)).rules.length, 1, 'regular lists recurring rules for editing');
await rejects(saveRule(U.part, id(42), '렌탈'), /LEDGER_WRITE_DENIED/, 'part-timer cannot save a recurring rule');
await rejects(listRules(U.part), /LEDGER_WRITE_DENIED/, 'part-timer cannot list recurring rules');
await rejects(saveRule(U.resigned, id(43), '렌탈'), /LEDGER_WRITE_DENIED/, 'resigned regular cannot save a recurring rule');
await rejects(saveRule(U.regular, id(44), '렌탈', otherStore), /LEDGER_WRITE_DENIED/, 'regular cannot save into another store');
await rejects(one(U.regular, 'SELECT public.get_effective_expense_rows($1, $2) AS v', [store, month]), /FINANCE_ADMIN_REQUIRED/,
  'admin aggregate path stays admin only');

// ── (2) 증빙 ──
const ruleId = id(41);
await db.exec(`INSERT INTO public.purchases VALUES ('${id(51)}', '${store}')`);
check(await evidence(U.regular, [store, null, regularFixed, null, null, true]), true, 'regular uploads evidence to an expense');
check(await evidence(U.regular, [store, null, null, ruleId, month, true]), true, 'regular uploads evidence to a recurring fixed expense');
check(await evidence(U.regular, [store, id(51), null, null, null, true]), true, 'regular still uploads evidence to a purchase');
check(await evidence(U.part, [store, null, regularFixed, null, null, false]), true, 'part-timer reads expense evidence when sharing is on');
check(await evidence(U.part, [store, null, regularFixed, null, null, true]), false, 'part-timer cannot upload expense evidence');
check(await evidence(U.part, [store, null, null, ruleId, month, false]), true, 'part-timer reads recurring evidence when sharing is on');
check(await evidence(U.part, [store, null, null, ruleId, month, true]), false, 'part-timer cannot upload recurring evidence');
check(await evidence(U.part, [store, id(51), null, null, null, true]), false, 'part-timer still cannot upload purchase evidence');
check(await evidence(U.resigned, [store, null, regularFixed, null, null, true]), false, 'resigned regular cannot upload expense evidence');
check(await evidence(U.owner, [store, null, null, ruleId, month, true]), true, 'owner uploads recurring evidence');

// 지난달 고정비 옮기기(이번 달 고정비가 없을 때만). 다음 달로 옮겨 본다.
const next = shift(month, 1);
await db.exec(`DELETE FROM public.expenses WHERE store_id = '${store}' AND year_month = '${month}' AND category = '고정비'`);
const source = (await db.query(`SELECT id FROM public.expenses WHERE store_id = $1 AND year_month = $2 AND category = '고정비'`, [store, previous])).rows;
await as(U.regular, 'SELECT public.copy_fixed_expenses_with_dates($1, $2, $3::jsonb)',
  [store, month, JSON.stringify(source.map(r => ({ id: r.id, occurred_on: day(3) })))]);
check(Number((await db.query(`SELECT count(*) AS n FROM public.expenses WHERE store_id = $1 AND year_month = $2 AND category = '고정비'`, [store, month])).rows[0].n),
  source.length, 'regular copies last month fixed expenses');
await rejects(as(U.part, 'SELECT public.copy_fixed_expenses_with_dates($1, $2, $3::jsonb)', [store, next, '[]']), /LEDGER_WRITE_DENIED/,
  'part-timer cannot copy fixed expenses');

// ── (3) 발생분 읽기 ──
check((await schedule(U.part)).occurrences.map(o => o.name), ['보험'], 'part-timer reads this month schedule when sharing is on');
check(Object.keys(await schedule(U.part)).sort(), ['adoptedSourceIds', 'occurrences'], 'part-timer gets no rule list');
check((await schedule(U.regular)).occurrences.length, 1, 'regular still reads the schedule');
await rejects(schedule(U.resigned), /FIXED_EXPENSE_READ_FORBIDDEN/, 'resigned employee cannot read the schedule');
await rejects(schedule(U.pending), /FIXED_EXPENSE_READ_FORBIDDEN/, 'pending member cannot read the schedule');
await rejects(schedule(U.outside), /FIXED_EXPENSE_READ_FORBIDDEN/, 'other store member cannot read the schedule');

await db.exec(`UPDATE public.stores SET financial_share_scope = 'regular_only' WHERE id = '${store}'`);
await rejects(schedule(U.part), /FIXED_EXPENSE_READ_FORBIDDEN/, 'regular_only: part-timer cannot read the schedule');
check(await evidence(U.part, [store, null, null, ruleId, month, false]), false, 'regular_only: part-timer cannot read recurring evidence');
check(typeof await addFixed(U.regular, '임대료2'), 'string', 'regular_only: regular still adds a fixed expense');

await db.exec(`UPDATE public.stores SET financial_share_scope = 'none' WHERE id = '${store}'`);
await rejects(addFixed(U.regular, '임대료3'), DENIED, 'sharing off: regular cannot add a fixed expense');
await rejects(saveRule(U.regular, id(45), '렌탈'), /LEDGER_WRITE_DENIED/, 'sharing off: regular cannot save a recurring rule');
const copied = (await db.query(`SELECT id FROM public.expenses WHERE store_id = $1 AND year_month = $2 AND category = '고정비' LIMIT 1`, [store, month])).rows[0].id;
check(await evidence(U.regular, [store, null, copied, null, null, true]), false, 'sharing off: regular cannot upload expense evidence');
check(await evidence(U.owner, [store, null, copied, null, null, true]), true, 'sharing off: owner still uploads expense evidence');
check(typeof await addFixed(U.owner, '임대료4'), 'string', 'sharing off: owner still adds a fixed expense');
check((await listRules(U.manager)).rules.length, 1, 'sharing off: manager still lists recurring rules');

const grants = await db.query(`SELECT has_function_privilege('authenticated', 'public.can_write_fixed_expenses(uuid)', 'EXECUTE') AS helper_auth,
  has_function_privilege('anon', 'public.can_write_fixed_expenses(uuid)', 'EXECUTE') AS helper_anon,
  has_function_privilege('authenticated', 'public.assert_fixed_expense_write(uuid)', 'EXECUTE') AS assert_auth,
  has_function_privilege('anon', 'public.assert_fixed_expense_write(uuid)', 'EXECUTE') AS assert_anon,
  has_function_privilege('authenticated', 'public.can_read_fixed_expense_schedule(uuid)', 'EXECUTE') AS reader_auth`);
check(grants.rows[0], { helper_auth: false, helper_anon: false, assert_auth: true, assert_anon: false, reader_auth: false }, 'function grants');

// 정책 글에는 행마다 부르는 권한 함수가 없다(rls.*_store_ids() 모양).
for (const stmt of sql.replace(/--[^\n]*/g, '').match(/\balter\s+policy\b[\s\S]*?;/gi) ?? [])
  assert.doesNotMatch(stmt, /\b(is_store_member|is_store_admin|can_read_store_financials)\s*\(/, 'policy uses the rls.*_store_ids() form');
checks++;

console.log(`PASS: ledger permissions SQL (${checks} checks). Local PGlite only; not remote deployment proof.`);
