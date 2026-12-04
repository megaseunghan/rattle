// Local PGlite only: no environment credentials, no network, no remote writes. QA-20261204-review-decisions (가상 자료만).
// 질문함 결정 반영(D 세션) SQL 세 개를 축약 스키마에 올려 역할별로 확인한다.
//   20261204170000_join_request_self_delete_pending.sql — 신청자 본인은 승인 대기 신청만 지우기(#44)
//   20261204171000_part_timer_purchase_item_prices.sql — 파트타이머는 매입 품목 단가·금액을 받지 못함(#45)
//   20261204172000_account_number_owner_only.sql — 계좌 전체 보기는 사장·본인만, 점장 합류 승인은 신청 계좌 그대로(#49)
// 한계: is_store_member·is_store_admin·is_store_owner·can_read_store_financials·reveal_account_token·approve_join_onboarding은
//   축약 정의다(판정 규칙만 같게). rls.candidate_store_ids()·can_manage_recipes·is_store_part_timer는 원본 정의를 쓴다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const dir = new URL('../supabase/migrations/', import.meta.url);
const migration = name => readFile(new URL(name, dir), 'utf8');
const extract = (sql, pattern, name) => { const found = sql.match(pattern)?.[0]; assert.ok(found, `${name} definition found`); return found; };
const MIGRATIONS = ['20261204170000_join_request_self_delete_pending.sql', '20261204171000_part_timer_purchase_item_prices.sql',
  '20261204172000_account_number_owner_only.sql'];

const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const users = { owner: id(1), manager: id(2), regular: id(3), part: id(4), applicant: id(5), rejected: id(6), outsider: id(7), unlinked: id(8) };
const store = id(21), otherStore = id(22), noShareStore = id(23);
const member = { applicant: id(51), rejected: id(52), regular: id(53), part: id(54) };
const employee = { regular: id(31), part: id(32), manager: id(33), other: id(34) };
const purchase = { main: id(61), other: id(62), noShare: id(63) };
const item = { milk: id(71), bean: id(72), other: id(73), noShare: id(74) };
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

await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth; CREATE SCHEMA private; CREATE SCHEMA rls;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
  GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
  CREATE TABLE public.stores(id uuid PRIMARY KEY, owner_id uuid NOT NULL, financial_share_scope text NOT NULL DEFAULT 'all_staff', deleted_at timestamptz);
  CREATE TABLE public.store_members(id uuid PRIMARY KEY, store_id uuid NOT NULL, user_id uuid NOT NULL,
    status text NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')));
  CREATE TABLE public.employees(id uuid PRIMARY KEY, store_id uuid NOT NULL, user_id uuid, employment_type text NOT NULL DEFAULT 'regular',
    is_active boolean NOT NULL DEFAULT true, account_number text);
  CREATE TABLE private.store_managers(store_id uuid PRIMARY KEY, user_id uuid);
  CREATE TABLE public.daily_laborers(id uuid PRIMARY KEY, store_id uuid NOT NULL, account_number text);
  CREATE TABLE public.store_join_profiles(member_id uuid PRIMARY KEY, store_id uuid NOT NULL, applicant_user_id uuid NOT NULL, account_number text);
  CREATE TABLE public.personal_info_access_logs(id serial PRIMARY KEY, store_id uuid, actor_id uuid, action text, target_kind text, target_id uuid);
  CREATE TABLE public.purchase_items(id uuid PRIMARY KEY, purchase_id uuid NOT NULL, store_id uuid NOT NULL, ingredient_id uuid,
    name text NOT NULL DEFAULT '', quantity numeric NOT NULL DEFAULT 0, unit text NOT NULL DEFAULT '', unit_price numeric NOT NULL DEFAULT 0,
    subtotal numeric NOT NULL DEFAULT 0, category text, category_id uuid, created_at timestamptz NOT NULL DEFAULT now(),
    manual_price_version bigint NOT NULL DEFAULT 0);
  GRANT SELECT, DELETE ON public.store_members TO authenticated;
  GRANT SELECT ON public.purchase_items TO authenticated;
  -- 축약 권한 함수(판정 규칙만 원본과 같게).
  CREATE FUNCTION public.is_store_owner(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT EXISTS (SELECT 1 FROM public.stores s WHERE s.id = sid AND s.owner_id = auth.uid() AND s.deleted_at IS NULL) $$;
  CREATE FUNCTION public.is_store_admin(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, private AS $$
    SELECT public.is_store_owner(sid) OR EXISTS (SELECT 1 FROM private.store_managers m WHERE m.store_id = sid AND m.user_id = auth.uid()) $$;
  CREATE FUNCTION public.is_store_member(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT public.is_store_admin(sid) OR EXISTS (SELECT 1 FROM public.store_members m WHERE m.store_id = sid AND m.user_id = auth.uid() AND m.status = 'approved') $$;
  CREATE FUNCTION public.can_read_store_financials(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT public.is_store_admin(sid) OR (public.is_store_member(sid) AND EXISTS (SELECT 1 FROM public.stores s WHERE s.id = sid AND (
      s.financial_share_scope = 'all_staff' OR (s.financial_share_scope = 'regular_only'
        AND NOT EXISTS (SELECT 1 FROM public.employees e WHERE e.store_id = sid AND e.user_id = auth.uid() AND e.employment_type = 'part_time'))))) $$;
  CREATE FUNCTION private.reveal_account_token(p_token text) RETURNS text LANGUAGE sql STABLE AS $$
    SELECT CASE WHEN p_token LIKE 'enc:v1:%' THEN split_part(p_token, ':', 4) END $$;
  CREATE FUNCTION private.write_personal_info_access(p_store_id uuid, p_action text, p_target_kind text, p_target_id uuid, p_count integer, p_scope text)
    RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
    INSERT INTO public.personal_info_access_logs(store_id, actor_id, action, target_kind, target_id) VALUES (p_store_id, auth.uid(), p_action, p_target_kind, p_target_id) $$;
  -- 축약 합류 승인: 원본처럼 정확히 한 번 나오는 조각을 두고, 검토 값의 계좌를 돌려준다(관리자만).
  CREATE FUNCTION public.validate_join_profile(p_profile jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
  BEGIN
    IF NOT coalesce(p_profile->>'account_number' ~ '^[0-9]{6,30}$', false) THEN RAISE EXCEPTION 'INVALID_JOIN_PROFILE'; END IF;
    RETURN p_profile;
  END $$;
  CREATE FUNCTION public.approve_join_onboarding(p_member_id uuid,p_revision integer,p_review jsonb,p_choice text DEFAULT 'auto',p_employee_id uuid DEFAULT NULL)
  RETURNS TABLE(employee_id uuid,employee_name text)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,private,pg_temp AS $$
  DECLARE m public.store_members%ROWTYPE; reviewed jsonb;
  BEGIN
    SELECT * INTO m FROM public.store_members WHERE id=p_member_id;
    IF NOT FOUND OR NOT public.is_store_admin(m.store_id) THEN RAISE EXCEPTION '승인할 권한이 없습니다'; END IF;
    reviewed:=public.validate_join_profile(p_review);
    RETURN QUERY SELECT NULL::uuid, reviewed->>'account_number';
  END;
  $$;
  GRANT EXECUTE ON FUNCTION public.approve_join_onboarding(uuid,integer,jsonb,text,uuid) TO authenticated;
  ALTER TABLE public.store_members ENABLE ROW LEVEL SECURITY;
  CREATE POLICY qa_members_read ON public.store_members FOR SELECT TO authenticated USING (true);
  ALTER TABLE public.purchase_items ENABLE ROW LEVEL SECURITY;
  CREATE POLICY purchase_items_member ON public.purchase_items FOR ALL USING (public.is_store_member(store_id)) WITH CHECK (public.is_store_member(store_id));
  CREATE POLICY financial_sharing_gate ON public.purchase_items AS RESTRICTIVE FOR ALL TO authenticated
    USING (public.can_read_store_financials(store_id)) WITH CHECK (public.can_read_store_financials(store_id));`);

// 원본 정의: 후보 매장·관리자 목록(rls), 파트타이머 판정, 원가 관리 판정, 직전 계좌 보기 함수(20261204161000).
const initplan = await migration('20261202235000_rls_store_ids_initplan.sql');
await db.exec(extract(initplan, /CREATE OR REPLACE FUNCTION rls\.candidate_store_ids\(\)[\s\S]*?\n\$\$;/, 'candidate_store_ids'));
await db.exec(extract(initplan, /CREATE OR REPLACE FUNCTION rls\.admin_store_ids\(\)[\s\S]*?\n\$\$;/, 'admin_store_ids'));
await db.exec(`REVOKE ALL ON FUNCTION rls.candidate_store_ids(), rls.admin_store_ids() FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION rls.admin_store_ids() TO authenticated;`);
await db.exec(extract(await migration('20260609_stock_member_access.sql'), /CREATE OR REPLACE FUNCTION is_store_part_timer[\s\S]*?\n\$\$;/, 'is_store_part_timer'));
await db.exec(extract(await migration('20261117170000_manager_rpc_policy.sql'), /CREATE OR REPLACE FUNCTION public\.can_manage_recipes[\s\S]*?\n\$\$;/, 'can_manage_recipes'));
await db.exec(extract(await migration('20261204161000_personal_info_access_log.sql'), /CREATE OR REPLACE FUNCTION public\.reveal_account_number[\s\S]*?\nEND \$\$;/, 'reveal_account_number'));
// 직전 삭제 정책(20261117150000 + initplan 모양): 본인 행이면 상태와 관계없이 삭제.
await db.exec(`CREATE POLICY store_members_delete ON public.store_members FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()) OR COALESCE(store_id = ANY ((SELECT rls.admin_store_ids())::uuid[]), false));`);

await db.exec(`INSERT INTO public.stores VALUES ('${store}', '${users.owner}', 'all_staff', NULL), ('${otherStore}', '${users.outsider}', 'all_staff', NULL),
    ('${noShareStore}', '${users.owner}', 'none', NULL);
  INSERT INTO private.store_managers VALUES ('${store}', '${users.manager}');
  INSERT INTO public.store_members VALUES ('${member.applicant}', '${store}', '${users.applicant}', 'pending'),
    ('${member.rejected}', '${store}', '${users.rejected}', 'rejected'), ('${member.regular}', '${store}', '${users.regular}', 'approved'),
    ('${member.part}', '${store}', '${users.part}', 'approved'), ('${id(55)}', '${store}', '${users.manager}', 'approved'),
    ('${id(56)}', '${noShareStore}', '${users.part}', 'approved'), ('${id(57)}', '${store}', '${users.unlinked}', 'approved');
  INSERT INTO public.employees VALUES ('${employee.regular}', '${store}', '${users.regular}', 'regular', true, 'enc:v1:1111:1234561111'),
    ('${employee.part}', '${store}', '${users.part}', 'part_time', true, 'enc:v1:2222:1234562222'),
    ('${employee.manager}', '${store}', '${users.manager}', 'regular', true, 'enc:v1:3333:1234563333'),
    ('${employee.other}', '${otherStore}', NULL, 'regular', true, 'enc:v1:4444:1234564444'),
    ('${id(35)}', '${noShareStore}', '${users.part}', 'part_time', true, NULL);
  INSERT INTO public.daily_laborers VALUES ('${id(41)}', '${store}', 'enc:v1:5555:1234565555');
  INSERT INTO public.store_join_profiles VALUES ('${member.applicant}', '${store}', '${users.applicant}', 'enc:v1:6666:1234566666');
  INSERT INTO public.purchase_items(id, purchase_id, store_id, name, quantity, unit, unit_price, subtotal, category, created_at) VALUES
    ('${item.milk}', '${purchase.main}', '${store}', '우유', 2, 'L', 3000, 6000, '식자재', '2026-12-04 10:00+09'),
    ('${item.bean}', '${purchase.main}', '${store}', '원두', 1, 'kg', 25000, 25000, '식자재', '2026-12-04 10:01+09'),
    ('${item.other}', '${purchase.other}', '${otherStore}', '남의 우유', 1, 'L', 2900, 2900, '식자재', now()),
    ('${item.noShare}', '${purchase.noShare}', '${noShareStore}', '공유 안 한 매장 우유', 1, 'L', 2800, 2800, '식자재', now());`);

for (const name of MIGRATIONS) await db.exec(await migration(name));
for (const name of MIGRATIONS) await db.exec(await migration(name)); // 재실행해도 같은 결과

// ── #44 신청자 본인 삭제 ──
// 거절된 신청자는 자기 거절 기록을 지우지 못한다(다시 신청 방지 유지). 승인된 멤버도 본인 행을 지우지 못한다.
check((await rows(users.rejected, 'DELETE FROM public.store_members WHERE id = $1 RETURNING id', [member.rejected])).length, 0, 'rejected applicant cannot delete own rejection');
check((await rows(users.regular, 'DELETE FROM public.store_members WHERE id = $1 RETURNING id', [member.regular])).length, 0, 'approved member cannot delete own membership');
// 다른 사람의 대기 신청은 못 지운다.
check((await rows(users.regular, 'DELETE FROM public.store_members WHERE id = $1 RETURNING id', [member.applicant])).length, 0, 'member cannot delete others pending');
// 관리자(점장)는 거절 기록을 지울 수 있다(= 다시 신청 허용).
check((await rows(users.manager, 'DELETE FROM public.store_members WHERE id = $1 RETURNING id', [member.rejected])).length, 1, 'manager removes rejection (allow re-apply)');
// 본인 대기 신청은 본인이 지운다(맨 마지막: 아래 #49 합류 승인 검사에 쓰는 행이라 다시 넣는다).
check((await rows(users.applicant, 'DELETE FROM public.store_members WHERE id = $1 RETURNING id', [member.applicant])).length, 1, 'applicant deletes own pending request');
await db.query(`INSERT INTO public.store_members VALUES ($1, $2, $3, 'pending')`, [member.applicant, store, users.applicant]);
const policy = (await db.query(`SELECT qual FROM pg_policies WHERE tablename = 'store_members' AND policyname = 'store_members_delete'`)).rows;
check(policy.length, 1, 'one delete policy');

// ── #45 매입 품목 단가 ──
const itemRead = user => rows(user, 'SELECT name, unit_price, subtotal FROM public.purchase_items WHERE purchase_id = $1 ORDER BY created_at', [purchase.main]);
const fullItems = [{ name: '우유', unit_price: '3000', subtotal: '6000' }, { name: '원두', unit_price: '25000', subtotal: '25000' }];
// 사장·점장·정규직의 조회는 그대로다.
check(await itemRead(users.owner), fullItems, 'owner reads item prices');
check(await itemRead(users.manager), fullItems, 'manager reads item prices');
check(await itemRead(users.regular), fullItems, 'regular staff reads item prices (#21)');
// 손익을 공유받은 파트타이머는 품목 행(단가·금액)을 받지 못한다. 걸러 찾기·개수로도 못 본다.
check(await itemRead(users.part), [], 'part-timer gets no priced item rows');
check(await rows(users.part, 'SELECT id FROM public.purchase_items WHERE unit_price > 0'), [], 'part-timer cannot probe by price');
check(await rows(users.part, 'SELECT count(*)::int AS c FROM public.purchase_items'), [{ c: 0 }], 'part-timer count is zero');
// 대신 단가·금액 없는 품목 줄은 받는다(화면이 깨지지 않게).
const lines = user => rows(user, 'SELECT name, quantity::text, unit, category FROM public.get_purchase_item_lines($1)', [purchase.main]);
const plainLines = [{ name: '우유', quantity: '2', unit: 'L', category: '식자재' }, { name: '원두', quantity: '1', unit: 'kg', category: '식자재' }];
check(await lines(users.part), plainLines, 'part-timer gets lines without price');
check(await lines(users.owner), plainLines, 'owner can call lines too');
const lineColumns = (await db.query(`SELECT array_agg(a ORDER BY o) AS cols FROM unnest((SELECT proargnames FROM pg_proc WHERE proname = 'get_purchase_item_lines')) WITH ORDINALITY AS t(a, o)`)).rows[0].cols;
check(lineColumns.some(c => /price|subtotal/.test(c)), false, 'lines function returns no price column');
// 남의 매장·손익 공유 안 한 매장·로그인 전·연결 안 된 멤버의 단가 없는 줄도 막힌다.
check(await rows(users.part, 'SELECT id FROM public.get_purchase_item_lines($1)', [purchase.other]), [], 'other store lines hidden');
check(await rows(users.part, 'SELECT id FROM public.get_purchase_item_lines($1)', [purchase.noShare]), [], 'no-share store lines hidden for part-timer');
check(await rows(users.outsider, 'SELECT id FROM public.get_purchase_item_lines($1)', [purchase.main]), [], 'outsider lines hidden');
await rejects(as(null, 'SELECT * FROM public.get_purchase_item_lines($1)', [purchase.main]), /permission denied/, 'anon cannot call lines');
// 직원 연결 없는 승인 멤버(파트 아님)는 이전처럼 단가를 본다(can_manage_recipes와 같은 기준).
check((await itemRead(users.unlinked)).length, 2, 'unlinked approved member unchanged');
await rejects(as(users.part, 'SELECT rls.cost_store_ids()'), /permission denied/, 'rls schema not usable directly');

// ── #49 계좌 전체 보기 ──
const reveal = (user, kind, target) => rows(user, 'SELECT public.reveal_account_number($1, $2) AS n', [kind, target]);
check(await reveal(users.owner, 'employee', employee.regular), [{ n: '1234561111' }], 'owner reveals employee account');
check(await reveal(users.owner, 'daily_laborer', id(41)), [{ n: '1234565555' }], 'owner reveals laborer account');
check(await reveal(users.owner, 'join_profile', member.applicant), [{ n: '1234566666' }], 'owner reveals join profile account');
await rejects(reveal(users.manager, 'employee', employee.regular), /ACCOUNT_NUMBER_FORBIDDEN/, 'manager cannot reveal staff account');
await rejects(reveal(users.manager, 'daily_laborer', id(41)), /ACCOUNT_NUMBER_FORBIDDEN/, 'manager cannot reveal laborer account');
await rejects(reveal(users.manager, 'join_profile', member.applicant), /ACCOUNT_NUMBER_FORBIDDEN/, 'manager cannot reveal applicant account');
// 본인 것은 본인이 본다(점장 본인 포함).
check(await reveal(users.manager, 'employee', employee.manager), [{ n: '1234563333' }], 'manager reveals own account');
check(await reveal(users.part, 'employee', employee.part), [{ n: '1234562222' }], 'part-timer reveals own account');
check(await reveal(users.applicant, 'join_profile', member.applicant), [{ n: '1234566666' }], 'applicant reveals own submitted account');
await rejects(reveal(users.regular, 'employee', employee.part), /ACCOUNT_NUMBER_FORBIDDEN/, 'staff cannot reveal coworker');
await rejects(reveal(users.owner, 'employee', employee.other), /ACCOUNT_NUMBER_FORBIDDEN/, 'owner cannot reveal other store');
// 접근 기록은 성공한 보기만 남는다(사장 3 + 본인 3).
check((await db.query("SELECT count(*)::int AS c FROM public.personal_info_access_logs WHERE action = 'account_number_reveal'")).rows[0].c, 6, 'access log only for allowed reveals');
// 점장 합류 승인: 'keep_submitted'면 서버가 신청 계좌를 그대로 쓴다(평문은 앱으로 오지 않음, 축약 승인 함수는 검사용으로 돌려줌).
const approve = (user, account) => rows(user, `SELECT employee_name FROM public.approve_join_onboarding($1, 1, $2::jsonb)`,
  [member.applicant, JSON.stringify({ account_number: account, bank_name: '가상은행' })]);
check(await approve(users.manager, 'keep_submitted'), [{ employee_name: '1234566666' }], 'manager approval keeps submitted account');
check(await approve(users.manager, '9876543210'), [{ employee_name: '9876543210' }], 'manager can type a new account');
await rejects(approve(users.regular, 'keep_submitted'), /승인할 권한이 없습니다/, 'non-admin cannot approve');
// 신청 계좌가 없으면 멈춘다.
await db.query('UPDATE public.store_join_profiles SET account_number = NULL WHERE member_id = $1', [member.applicant]);
await rejects(approve(users.manager, 'keep_submitted'), /JOIN_ACCOUNT_UNAVAILABLE/, 'missing submitted account stops');
await rejects(as(users.manager, `SELECT private.join_review_with_submitted_account($1, '{}'::jsonb)`, [member.applicant]), /permission denied/, 'helper not callable');
const approveDef = (await db.query(`SELECT pg_get_functiondef('public.approve_join_onboarding(uuid,integer,jsonb,text,uuid)'::regprocedure) AS d`)).rows[0].d;
check(approveDef.split('join_review_with_submitted_account').length - 1, 1, 'approve fragment swapped exactly once after rerun');

console.log(`review decisions SQL: ${checks} checks passed`);
