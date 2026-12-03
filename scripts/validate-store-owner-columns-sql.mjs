// Local PGlite only: no environment credentials, no network, no remote writes. QA-20261203-store-owner-columns (가상 자료만).
// 20261203140000_store_owner_only_columns.sql을 133000의 마저 채우기 가드(파일에서 잘라 옴)와 실제 토스 웹훅 함수(20261020_03) 위에 올려,
// 매장의 돈·세금 기준 칸(사업자번호·POS 연결 번호·수습 기준·급여일·부가세·4대보험 등)은 사장님만 바꾸고(docs/intent/점장-권한.md 2026-12-03),
// 점장은 이름·주소·일 정산 시간 같은 칸을 계속 바꾸며, POS 연결 번호는 토스 웹훅(로그인 없음)만 연결하고 로그인한 사람은 사장님이 비우기만
// 할 수 있는지(매장 만들기 INSERT 포함) 확인한다.
// 한계: stores_update 정책은 is_store_admin 대신 축약 정책(사장·store_admins)으로 흉내 낸다. 다른 stores 가드 트리거는 올리지 않는다.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const MIGRATION = '20261203140000_store_owner_only_columns.sql';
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
const users = { owner: id(1), manager: id(2), regular: id(3), stranger: id(4) };
const store = id(21);
let checks = 0;
const check = (actual, expected, name) => { assert.deepEqual(actual, expected, name); checks++; };
const ok = async (promise, name) => { await promise; checks++; void name; };
async function rejects(promise, code, name) {
  await assert.rejects(promise, e => String(e.message).includes(code), `${name} (expected ${code})`); checks++;
}
async function asRole(role, user, sql, params = []) {
  return db.transaction(async tx => {
    await tx.exec(`SET LOCAL ROLE ${role}`);
    await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user ?? '']);
    return (await tx.query(sql, params));
  });
}
const as = (user, sql, params) => asRole('authenticated', user, sql, params);
const row = async () => (await db.query(`SELECT name, address, closing_time::text AS closing, business_number AS biz, toss_merchant_id AS toss,
  default_probation_months AS months, default_probation_rate::text AS rate, vat_type FROM public.stores WHERE id=$1`, [store])).rows[0];

await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth; CREATE SCHEMA private;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
  GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
  CREATE TABLE public.stores(id uuid PRIMARY KEY, name text NOT NULL, owner_id uuid NOT NULL, address text, closing_time time DEFAULT '23:00',
    is_open_24h boolean NOT NULL DEFAULT false, business_number text, toss_merchant_id text,
    default_probation_months smallint, default_probation_rate numeric(5,4) NOT NULL DEFAULT 0.9,
    payroll_close_day smallint, payday_month_offset smallint, payday_day smallint, payday_holiday_rule text, headcount_class text,
    business_entity_type text, vat_type text, social_insurance_enrolled boolean, industrial_accident_industry text);
  CREATE TABLE public.store_admins(store_id uuid, user_id uuid);
  ALTER TABLE public.stores ENABLE ROW LEVEL SECURITY;
  -- stores_update_owner_or_admin(is_store_admin) 축약: 사장 또는 점장(store_admins)만 행을 고칠 수 있다.
  CREATE POLICY qa_stores_select ON public.stores FOR SELECT TO authenticated USING (true);
  CREATE POLICY qa_stores_update ON public.stores FOR UPDATE TO authenticated
    USING (owner_id = (SELECT auth.uid()) OR EXISTS (SELECT 1 FROM public.store_admins a WHERE a.store_id = id AND a.user_id = (SELECT auth.uid())))
    WITH CHECK (owner_id = (SELECT auth.uid()) OR EXISTS (SELECT 1 FROM public.store_admins a WHERE a.store_id = id AND a.user_id = (SELECT auth.uid())));
  GRANT SELECT ON public.store_admins TO authenticated;
  GRANT SELECT, INSERT, UPDATE ON public.stores TO authenticated;
  CREATE POLICY qa_stores_insert ON public.stores FOR INSERT TO authenticated WITH CHECK (owner_id = (SELECT auth.uid()));
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.stores TO service_role;
  ALTER TABLE public.stores FORCE ROW LEVEL SECURITY;
  CREATE POLICY qa_service_all ON public.stores TO service_role USING (true) WITH CHECK (true);
  -- 토스 웹훅 함수가 쓰는 표·보조 함수(20260811_toss_webhook_matching 축약).
  CREATE TABLE public.toss_pending_installations(toss_merchant_id text UNIQUE NOT NULL, business_number text, merchant_name text, owner_name text,
    phone_number text, address text, raw_payload jsonb, status text, matched_store_id uuid);
  CREATE TABLE public.toss_webhook_events(event_id text PRIMARY KEY, event_type text);
  CREATE FUNCTION public.normalize_biz_number(v text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT regexp_replace(coalesce(v, ''), '[^0-9]', '', 'g') $$;
  CREATE FUNCTION public.find_store_by_biznum(p_biznum text) RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$;`);

// 133000의 가드 함수·트리거를 파일 그대로 올리고 기준 md5를 확인한다.
const base = await definitionOf('20261127133000_store_fill_and_setup_v2.sql', 'private.guard_store_fill_owner');
await db.exec(`${base}
  CREATE TRIGGER guard_store_fill_owner BEFORE UPDATE ON public.stores FOR EACH ROW EXECUTE FUNCTION private.guard_store_fill_owner();`);
const prosrc = async () => (await db.query("SELECT prosrc FROM pg_proc WHERE oid='private.guard_store_fill_owner()'::regprocedure")).rows[0].prosrc;
check(createHash('md5').update(await prosrc()).digest('hex'), '4b3604f20c1196ce3fd4ea8ee054554a', 'base 133000 body md5 matches migration guard');
await db.exec(await migration('20261020_03_webhook_transaction.sql'));

await db.query(`INSERT INTO public.stores(id, name, owner_id, address, business_number, default_probation_months)
  VALUES ($1, 'QA매장', $2, '서울 어딘가', '1234567890', 3)`, [store, users.owner]);
await db.query('INSERT INTO public.store_admins VALUES ($1, $2)', [store, users.manager]);

// 0) 마이그레이션 전: 점장이 사업자번호·POS 연결 번호·수습 기준을 바꿀 수 있었다(고칠 문제 재현).
await ok(as(users.manager, "UPDATE public.stores SET business_number='1111111111', toss_merchant_id='qa-m', default_probation_rate=0.8 WHERE id=$1", [store]), 'before: manager edits owner columns');
check(await row(), { name: 'QA매장', address: '서울 어딘가', closing: '23:00:00', biz: '1111111111', toss: 'qa-m', months: 3, rate: '0.8000', vat_type: null }, 'before: manager change saved');
await db.query("UPDATE public.stores SET business_number='1234567890', toss_merchant_id=NULL, default_probation_rate=0.9 WHERE id=$1", [store]);

const sql = await migration(MIGRATION);
await db.exec(sql);
const appliedMd5 = createHash('md5').update(await prosrc()).digest('hex');
await db.exec(sql); // 재실행해도 같은 결과
check(createHash('md5').update(await prosrc()).digest('hex'), appliedMd5, 'rerun keeps the same body');
assert.ok(sql.includes(`'${appliedMd5}'`), 'migration guard lists its own body md5'); checks++;

// 1) 점장: 사장님 전용 칸은 하나씩·같이 보내도 막히고, 값은 그대로다.
const ownerOnly = [['business_number', '9999999999'], ['business_number', null],
  ['default_probation_months', '1'], ['default_probation_months', null], ['default_probation_rate', '0.5'],
  ['payroll_close_day', '5'], ['payday_month_offset', '1'], ['payday_day', '10'], ['payday_holiday_rule', 'after'], ['headcount_class', 'unknown'],
  ['business_entity_type', 'individual'], ['vat_type', 'general'], ['social_insurance_enrolled', 'true'], ['industrial_accident_industry', 'x']];
for (const [column, value] of ownerOnly) {
  await rejects(as(users.manager, `UPDATE public.stores SET ${column}=$1 WHERE id=$2`, [value, store]), 'STORE_FILL_OWNER_REQUIRED', `manager cannot change ${column}=${value}`);
}
await rejects(as(users.manager, "UPDATE public.stores SET name='점장 이름', business_number='9999999999' WHERE id=$1", [store]), 'STORE_FILL_OWNER_REQUIRED', 'allowed column with owner column');
await rejects(as(users.manager, "UPDATE public.stores SET toss_merchant_id='qa-merchant' WHERE id=$1", [store]), 'STORE_POS_LINK_SERVER_ONLY', 'manager cannot set POS link');
check(await row(), { name: 'QA매장', address: '서울 어딘가', closing: '23:00:00', biz: '1234567890', toss: null, months: 3, rate: '0.9000', vat_type: null }, 'manager attempts changed nothing');

// 2) 점장: 이름·주소·일 정산 시간·24시간 영업은 그대로 바꾼다. 바뀌지 않은 사장님 칸을 같이 보내는 것도 통과한다(행 전체 저장).
await ok(as(users.manager, "UPDATE public.stores SET name='QA매장2', address='부산 어딘가', closing_time='02:00', is_open_24h=true WHERE id=$1", [store]), 'manager edits name/address/closing');
await ok(as(users.manager, "UPDATE public.stores SET name='QA매장3', business_number='1234567890', default_probation_months=3, toss_merchant_id=NULL WHERE id=$1", [store]), 'unchanged owner columns pass');
check(await row(), { name: 'QA매장3', address: '부산 어딘가', closing: '02:00:00', biz: '1234567890', toss: null, months: 3, rate: '0.9000', vat_type: null }, 'manager allowed changes saved');

// 3) 사장님은 돈·세금 기준 칸을 바꾼다. POS 연결 번호는 직접 넣지 못하고(남의 가맹점 연결 방지) 비우기만 한다.
await ok(as(users.owner, "UPDATE public.stores SET business_number='2222222222', default_probation_months=NULL, default_probation_rate=0.95, vat_type='general' WHERE id=$1", [store]), 'owner edits owner columns');
await rejects(as(users.owner, "UPDATE public.stores SET toss_merchant_id='qa-owner' WHERE id=$1", [store]), 'STORE_POS_LINK_SERVER_ONLY', 'owner cannot set POS link directly');
await db.query("UPDATE public.stores SET toss_merchant_id='qa-linked' WHERE id=$1", [store]);
await rejects(as(users.owner, "UPDATE public.stores SET toss_merchant_id='qa-other' WHERE id=$1", [store]), 'STORE_POS_LINK_SERVER_ONLY', 'owner cannot switch POS link');
await ok(as(users.owner, 'UPDATE public.stores SET toss_merchant_id=NULL WHERE id=$1', [store]), 'owner clears POS link');
check(await row(), { name: 'QA매장3', address: '부산 어딘가', closing: '02:00:00', biz: '2222222222', toss: null, months: null, rate: '0.9500', vat_type: 'general' }, 'owner changes saved');

// 4) 직원·다른 사람: RLS에서 행이 안 보이거나(0행) 가드에 막힌다. 어느 쪽이든 값은 그대로.
const stranger = await as(users.stranger, "UPDATE public.stores SET business_number='3333333333' WHERE id=$1", [store]);
check(stranger.affectedRows ?? 0, 0, 'stranger updates no row');
check((await row()).biz, '2222222222', 'stranger changed nothing');

// 5) 토스 웹훅(service_role, 로그인 없음): 사업자번호로 자동 연결·설치 삭제로 해제가 그대로 된다.
const event = (type, n) => ['ev-' + n, type, 'qa-toss-1', JSON.stringify({ data: { merchant: { businessNumber: '222-22-22222', name: 'QA' } } })];
await ok(asRole('service_role', null, 'SELECT public.process_toss_webhook($1, $2, $3, $4::jsonb)', event('app.installation.created.v1', 1)), 'webhook links');
check((await row()).toss, 'qa-toss-1', 'webhook linked merchant');
// 웹훅 연결 뒤 점장이 연결 번호를 바꾸거나 비우는 것은 막힌다.
await rejects(as(users.manager, 'UPDATE public.stores SET toss_merchant_id=NULL WHERE id=$1', [store]), 'STORE_POS_LINK_SERVER_ONLY', 'manager cannot unlink POS');
await ok(asRole('service_role', null, 'SELECT public.process_toss_webhook($1, $2, $3, $4::jsonb)', event('app.installation.deleted.v1', 2)), 'webhook unlinks');
check((await row()).toss, null, 'webhook unlinked merchant');
// 로그인 없는 서버 세션은 POS 연결 번호만 바꿀 수 있고, 사업자번호·수습 기준은 기존 마저 채우기 칸처럼 막힌다.
await ok(asRole('service_role', null, "UPDATE public.stores SET toss_merchant_id='qa-ops' WHERE id=$1", [store]), 'no-login session sets POS link');
await rejects(asRole('service_role', null, "UPDATE public.stores SET business_number='4444444444' WHERE id=$1", [store]), 'STORE_FILL_OWNER_REQUIRED', 'no-login session business number');
await rejects(asRole('service_role', null, 'UPDATE public.stores SET default_probation_rate=0.7 WHERE id=$1', [store]), 'STORE_FILL_OWNER_REQUIRED', 'no-login session probation');

// 5-1) 매장 만들기(INSERT): 로그인한 사람은 POS 연결 번호를 넣지 못하고, 넣지 않으면 그대로 만든다. 로그인 없는 서버 세션은 넣을 수 있다.
await rejects(as(users.stranger, "INSERT INTO public.stores(id, name, owner_id, toss_merchant_id) VALUES ($1, '새 매장', $2, 'qa-toss-1')", [id(22), users.stranger]), 'STORE_POS_LINK_SERVER_ONLY', 'insert with POS link');
await ok(as(users.stranger, "INSERT INTO public.stores(id, name, owner_id, business_number) VALUES ($1, '새 매장', $2, '5555555555')", [id(22), users.stranger]), 'insert without POS link');
await ok(asRole('service_role', null, "INSERT INTO public.stores(id, name, owner_id, toss_merchant_id) VALUES ($1, '서버 매장', $2, 'qa-srv')", [id(23), users.stranger]), 'server insert with POS link');
check((await db.query('SELECT count(*)::int AS n FROM public.stores WHERE id = ANY($1::uuid[])', [[id(22), id(23)]])).rows[0].n, 2, 'inserted stores');

// 6) 점장에서 빠지면 RLS에서 행이 안 보여 아무것도 못 바꾼다(가드는 사장 기준이라 판정이 바뀌지 않음).
await db.query('DELETE FROM public.store_admins WHERE user_id=$1', [users.manager]);
check((await as(users.manager, "UPDATE public.stores SET name='x' WHERE id=$1", [store])).affectedRows ?? 0, 0, 'former manager updates no row');

// 7) 함수 권한·트리거 하나·오류 코드·이후 마이그레이션.
for (const fn of ['private.guard_store_fill_owner()', 'private.guard_store_pos_link_insert()']) {
  for (const role of ['anon', 'authenticated', 'service_role']) {
    check((await db.query('SELECT has_function_privilege($1, $2, $3) AS ok', [role, fn, 'EXECUTE'])).rows[0].ok, false, `${role} cannot execute ${fn}`);
  }
}
check((await db.query("SELECT tgname FROM pg_trigger WHERE tgrelid='public.stores'::regclass AND NOT tgisinternal ORDER BY tgname")).rows.map(r => r.tgname),
  ['guard_store_fill_owner', 'guard_store_pos_link_insert'], 'one update guard and one insert guard (rerun safe)');
check((await db.query("SELECT prosecdef FROM pg_proc WHERE oid='private.guard_store_fill_owner()'::regprocedure")).rows[0].prosecdef, false, 'guard runs as caller (not SECURITY DEFINER)');
await db.exec("CREATE OR REPLACE FUNCTION private.guard_store_fill_owner() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;");
await assert.rejects(db.exec(sql), e => /STORE_OWNER_COLUMNS_BASE_CHANGED/.test(String(e.message)), 'changed base body stops the migration'); checks++;
await db.exec('ROLLBACK').catch(() => {});
for (const name of (await readdir(dir)).filter(name => name.endsWith('.sql') && name > MIGRATION)) {
  assert.ok(!/guard_store_fill_owner|guard_store_pos_link_insert/.test(await migration(name)), `${name} must not redefine or drop the store owner columns guards`);
  checks++;
}

console.log(`PASS: store owner columns SQL (${checks} checks). Local PGlite only; not remote deployment proof.`);
