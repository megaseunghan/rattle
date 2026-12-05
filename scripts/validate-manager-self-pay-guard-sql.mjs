// Local PGlite only: no environment credentials or remote writes. QA-20261202-manager-self-pay.
// 20261202200000_manager_self_pay_guard.sql을 실제 점장·사장 판정 함수(role_model_core에서 잘라 옴)와 함께 적용해,
// 사장이 아닌 점장은 본인 급여 명세·급여 조건 이력·직원 정보 중 급여 조건을 (직접이든 SECURITY DEFINER 함수 안이든) 바꾸지 못하고
// 본인 정산 완료를 직접 되돌리지도 못하며(docs/intent/점장-권한.md 2026-12-03), 본인 연락처·계좌, 서버 함수가 정산 완료만 푸는 수정,
// 다른 직원 행, 사장, 로그인 없는 서버 작업은 그대로인지 확인한다.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const MIGRATION = '20261202200000_manager_self_pay_guard.sql';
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
const users = { owner: id(1), manager: id(2), regular: id(3), otherOwner: id(4) };
const store = id(21);
const otherStore = id(22);
const emp = { manager: id(31), regular: id(32), unlinked: id(33) };
let checks = 0;
const ok = async (promise, name) => { await promise; checks++; void name; };
async function rejects(promise, name) {
  await assert.rejects(promise, e => /PAYROLL_OWNER_REQUIRED/.test(String(e.message)), name); checks++;
}
const check = (actual, expected, name) => { assert.deepEqual(actual, expected, name); checks++; };

async function as(user, sql, params = []) {
  return db.transaction(async tx => {
    await tx.exec('SET LOCAL ROLE authenticated');
    await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user ?? '']);
    return tx.query(sql, params);
  });
}

await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth; CREATE SCHEMA private;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  CREATE TABLE auth.users(id uuid PRIMARY KEY);
  GRANT USAGE ON SCHEMA public, auth TO anon, authenticated;
  GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated;
  CREATE TABLE public.stores(id uuid PRIMARY KEY, owner_id uuid, deleted_at timestamptz);
  CREATE TABLE public.store_members(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid, user_id uuid, status text);
  CREATE TABLE public.employees(id uuid PRIMARY KEY, store_id uuid NOT NULL, user_id uuid, name text, phone text, bank_name text, account_number text,
    account_last4 text GENERATED ALWAYS AS (CASE WHEN account_number LIKE 'enc:v1:%' THEN split_part(account_number, ':', 3) END) STORED,
    base_salary numeric, joined_at date, is_probation boolean NOT NULL DEFAULT false, dependents integer NOT NULL DEFAULT 1,
    is_active boolean NOT NULL DEFAULT true);
  CREATE TABLE private.store_managers(store_id uuid, user_id uuid, member_id uuid, employee_id uuid);
  CREATE TABLE public.payroll(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL, employee_id uuid, year_month text,
    gross numeric, is_settled boolean NOT NULL DEFAULT false, settled_at timestamptz, revision integer NOT NULL DEFAULT 0, updated_at timestamptz,
    UNIQUE(employee_id, year_month));
  CREATE TABLE public.employee_wage_history(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL, employee_id uuid NOT NULL,
    effective_date date, base_salary numeric);
  -- 실제 prepare_payroll_work처럼 수정마다 revision·updated_at을 바꾸는 BEFORE 트리거(가드는 이보다 먼저 돌아야 함).
  CREATE FUNCTION public.prepare_payroll_work() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF TG_OP='UPDATE' THEN NEW.revision := OLD.revision + 1; END IF; NEW.updated_at := clock_timestamp(); RETURN NEW; END $$;
  CREATE TRIGGER prepare_payroll_work BEFORE INSERT OR UPDATE ON public.payroll FOR EACH ROW EXECUTE FUNCTION public.prepare_payroll_work();
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.employees, public.payroll, public.employee_wage_history TO authenticated;
  -- 실제 protect_account_number처럼 평문 계좌번호를 'enc:v1:<끝 4자리>:<암호문>' 토큰으로 바꾸고 토큰은 그대로 둔다(가드보다 뒤에 돈다).
  CREATE FUNCTION private.guard_account_number() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$ BEGIN
    IF NEW.account_number IS NOT NULL AND NEW.account_number NOT LIKE 'enc:v1:%' THEN
      NEW.account_number := 'enc:v1:' || right(regexp_replace(NEW.account_number, '[^0-9]', '', 'g'), 4) || ':qa-cipher';
    END IF; RETURN NEW; END $$;
  CREATE TRIGGER protect_account_number BEFORE INSERT OR UPDATE ON public.employees FOR EACH ROW EXECUTE FUNCTION private.guard_account_number();
  -- 실제 QR 출퇴근 기록처럼, 다른 표의 AFTER 트리거가 SECURITY DEFINER 함수로 정산 완료만 푼다(점장 본인 QR 퇴근 경로).
  CREATE TABLE public.qa_punches(id serial PRIMARY KEY, employee_id uuid NOT NULL);
  CREATE FUNCTION private.qa_refresh_after_punch() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$ BEGIN
    UPDATE public.payroll SET is_settled=false, settled_at=NULL WHERE employee_id=NEW.employee_id AND is_settled; RETURN NEW; END $$;
  CREATE TRIGGER qa_refresh_after_punch AFTER INSERT ON public.qa_punches FOR EACH ROW EXECUTE FUNCTION private.qa_refresh_after_punch();
  GRANT SELECT, INSERT ON public.qa_punches TO authenticated; GRANT USAGE ON SEQUENCE public.qa_punches_id_seq TO authenticated;`);
for (const name of ['public.is_store_owner', 'public.is_store_manager']) {
  await db.exec(await definitionOf('20261117150000_role_model_core.sql', name));
}
// 서버 함수 흉내: 본인 근무 제출·정정 때 정산 완료만 푸는 함수, 급여를 다시 계산하는 함수(둘 다 SECURITY DEFINER).
await db.exec(`CREATE FUNCTION public.qa_unsettle(p_emp uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=public AS $$
    UPDATE public.payroll SET is_settled=false, settled_at=NULL WHERE employee_id=p_emp AND is_settled $$;
  CREATE FUNCTION public.qa_recalc(p_emp uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=public AS $$
    UPDATE public.payroll SET gross=gross+1 WHERE employee_id=p_emp $$;
  GRANT EXECUTE ON FUNCTION public.qa_unsettle(uuid), public.qa_recalc(uuid) TO authenticated;`);

const sql = await migration(MIGRATION);
await db.exec(sql);
await db.exec(sql); // 재실행해도 같은 결과

await db.query('INSERT INTO auth.users(id) SELECT unnest($1::uuid[])', [Object.values(users)]);
await db.query('INSERT INTO public.stores(id, owner_id) VALUES ($1, $2), ($3, $4)', [store, users.owner, otherStore, users.otherOwner]);
const member = (await db.query(`INSERT INTO public.store_members(store_id, user_id, status) VALUES ($1, $2, 'approved'), ($1, $3, 'approved') RETURNING id, user_id`,
  [store, users.manager, users.regular])).rows.find(row => row.user_id === users.manager).id;
await db.query(`INSERT INTO public.employees(id, store_id, user_id, name, phone, account_number, base_salary) VALUES
  ($1, $4, $5, '점장', '010-0000-0001', '111', 3000000), ($2, $4, $6, '정규', '010-0000-0002', '222', 2500000), ($3, $4, NULL, '미연결', NULL, NULL, 2000000)`,
  [emp.manager, emp.regular, emp.unlinked, store, users.manager, users.regular]);
await db.query('INSERT INTO private.store_managers VALUES ($1, $2, $3, $4)', [store, users.manager, member, emp.manager]);
await db.query(`INSERT INTO public.payroll(store_id, employee_id, year_month, gross, is_settled, settled_at) VALUES
  ($1, $2, '2026-11', 3000000, true, now()), ($1, $3, '2026-11', 2500000, false, NULL)`, [store, emp.manager, emp.regular]);
await db.query(`INSERT INTO public.employee_wage_history(store_id, employee_id, effective_date, base_salary) VALUES
  ($1, $2, '2026-01-01', 3000000), ($1, $3, '2026-01-01', 2500000)`, [store, emp.manager, emp.regular]);

// 1) 점장 본인 직원 정보: 연락처·계좌(이름·휴대폰·은행·계좌번호)는 직접 고치고, 급여 조건·세금·수습·재직은 막는다.
await ok(as(users.manager, "UPDATE public.employees SET name='바꾼 이름', phone='010-9999-9999', bank_name='QA은행', account_number='9999999' WHERE id=$1", [emp.manager]), 'manager self contact');
check((await db.query('SELECT name, phone, bank_name, account_last4 FROM public.employees WHERE id=$1', [emp.manager])).rows[0],
  { name: '바꾼 이름', phone: '010-9999-9999', bank_name: 'QA은행', account_last4: '9999' }, 'manager self contact saved');
for (const [column, value] of [['base_salary', '9000000'], ['joined_at', '2026-01-02'], ['is_probation', 'true'], ['dependents', '3'], ['is_active', 'false'], ['user_id', null]]) {
  await rejects(as(users.manager, `UPDATE public.employees SET ${column}=$1 WHERE id=$2`, [value, emp.manager]), `manager self ${column}`);
}
await rejects(as(users.manager, "UPDATE public.employees SET phone='010-0000-1111', base_salary=9000000 WHERE id=$1", [emp.manager]), 'contact with pay condition');
// 계좌 토큰을 직접 넣는 것(위조·다른 직원 토큰 복사)은 막고, 바뀌지 않은 토큰을 함께 보내는 것은 통과한다.
await rejects(as(users.manager, "UPDATE public.employees SET account_number='enc:v1:1234:forged' WHERE id=$1", [emp.manager]), 'manager self forged account token');
const ownToken = (await db.query('SELECT account_number FROM public.employees WHERE id=$1', [emp.manager])).rows[0].account_number;
check(ownToken, 'enc:v1:9999:qa-cipher', 'plain account number encrypted after guard');
await ok(as(users.manager, "UPDATE public.employees SET phone='010-9999-0000', account_number=$1 WHERE id=$2", [ownToken, emp.manager]), 'unchanged token with contact');
// 계좌를 비우는 것(NULL·빈 문자열)도 연락처 수정으로 통과한다. 다시 평문 번호를 넣으면 암호화된다.
await ok(as(users.manager, 'UPDATE public.employees SET account_number=NULL WHERE id=$1', [emp.manager]), 'manager clears own account (NULL)');
await ok(as(users.manager, "UPDATE public.employees SET account_number='9999999' WHERE id=$1", [emp.manager]), 'manager re-enters own account');
await rejects(as(users.manager, 'DELETE FROM public.employees WHERE id=$1', [emp.manager]), 'manager self delete');
await rejects(as(users.manager, 'UPDATE public.employees SET user_id=$1 WHERE id=$2', [users.manager, emp.unlinked]), 'manager links another row to self');
await rejects(as(users.manager, "INSERT INTO public.employees(id, store_id, user_id, name) VALUES ($1, $2, $3, '새 본인')", [id(39), store, users.manager]), 'manager inserts own row');
// 다른 직원 행은 그대로 바꿀 수 있다.
await ok(as(users.manager, "UPDATE public.employees SET phone='010-1111-2222' WHERE id=$1", [emp.regular]), 'manager edits regular');
// 사장·로그인 없는 서버 작업은 점장 행도 바꿀 수 있다.
await ok(as(users.owner, "UPDATE public.employees SET phone='010-3333-4444', base_salary=3100000 WHERE id=$1", [emp.manager]), 'owner edits manager');
await ok(as(null, "UPDATE public.employees SET name='서버 작업' WHERE id=$1", [emp.manager]), 'service edits manager');
// 직원 본인(점장 아님)은 이 가드에 걸리지 않는다(권한은 RLS가 따로 판단).
await ok(as(users.regular, "UPDATE public.employees SET phone='010-5555-6666' WHERE id=$1", [emp.regular]), 'regular self not blocked by this guard');
check((await db.query('SELECT name, phone, account_number, base_salary::int AS base, is_active FROM public.employees WHERE id=$1', [emp.manager])).rows[0],
  { name: '서버 작업', phone: '010-3333-4444', account_number: 'enc:v1:9999:qa-cipher', base: 3100000, is_active: true }, 'pay condition only changed by owner/service');

// 2) 점장 본인 급여 명세: 추가·금액 수정·정산 완료·삭제, 다른 사람 명세를 본인에게 옮기기, SECURITY DEFINER 계산을 막는다.
await rejects(as(users.manager, "INSERT INTO public.payroll(store_id, employee_id, year_month, gross) VALUES ($1, $2, '2026-12', 1)", [store, emp.manager]), 'manager self payroll insert');
await rejects(as(users.manager, 'UPDATE public.payroll SET gross=1 WHERE employee_id=$1', [emp.manager]), 'manager self gross');
await rejects(as(users.manager, 'SELECT public.qa_recalc($1)', [emp.manager]), 'manager self recalc via definer');
await rejects(as(users.manager, "DELETE FROM public.payroll WHERE employee_id=$1", [emp.manager]), 'manager self payroll delete');
await rejects(as(users.manager, "UPDATE public.payroll SET employee_id=$1, year_month='2026-10' WHERE employee_id=$2", [emp.manager, emp.regular]), 'manager moves payroll to self');
// 서버가 정산 완료만 푸는 수정은 허용(본인 근무 제출·출퇴근 정정 흐름). 금액을 같이 바꾸면 막는다.
await rejects(as(users.manager, 'UPDATE public.payroll SET is_settled=false, settled_at=NULL, gross=gross+1 WHERE employee_id=$1', [emp.manager]), 'unsettle with amount change');
await ok(as(users.manager, 'SELECT public.qa_unsettle($1)', [emp.manager]), 'server unsettles manager self');
check((await db.query('SELECT is_settled, gross::int AS gross FROM public.payroll WHERE employee_id=$1', [emp.manager])).rows[0], { is_settled: false, gross: 3000000 }, 'unsettled only');
// 점장이 정산 완료된 본인 급여를 직접 '정산 전'으로 되돌리는 것은 막고(질문함 #23 → 권한 표 '막기'), 서버 함수 안에서는 그대로 풀린다.
await ok(as(users.owner, 'UPDATE public.payroll SET is_settled=true, settled_at=now() WHERE employee_id=$1', [emp.manager]), 'owner settles manager again');
await rejects(as(users.manager, 'UPDATE public.payroll SET is_settled=false, settled_at=NULL WHERE employee_id=$1', [emp.manager]), 'manager direct unsettle blocked');
await ok(as(users.manager, 'SELECT public.qa_unsettle($1)', [emp.manager]), 'server function still unsettles manager self');
check((await db.query('SELECT bool_or(is_settled) AS s FROM public.payroll WHERE employee_id=$1', [emp.manager])).rows[0].s, false, 'unsettled by server function');
// 같은 트랜잭션에서 서버 함수가 먼저 급여를 고쳐 역할 기록이 남아 있어도, 이어지는 직접 수정은 다시 기록돼 막힌다.
await ok(as(users.owner, 'UPDATE public.payroll SET is_settled=true, settled_at=now() WHERE employee_id=$1', [emp.manager]), 'owner settles manager for stale check');
await rejects(db.transaction(async tx => {
  await tx.exec('SET LOCAL ROLE authenticated');
  await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [users.manager]);
  await tx.query('SELECT public.qa_recalc($1)', [emp.regular]);
  check((await tx.query("SELECT current_setting('rattle.payroll_writer', true) AS w")).rows[0].w, 'postgres', 'server function recorded as writer');
  await tx.query('UPDATE public.payroll SET is_settled=false, settled_at=NULL WHERE employee_id=$1', [emp.manager]);
}), 'direct unsettle after server function in same transaction');
await ok(as(users.manager, 'SELECT public.qa_unsettle($1)', [emp.manager]), 'reset manager unsettled');
// 점장 본인 QR 출퇴근처럼 다른 표의 AFTER 트리거(SECURITY DEFINER)가 푸는 것은 통과한다.
await ok(as(users.owner, 'UPDATE public.payroll SET is_settled=true, settled_at=now() WHERE employee_id=$1', [emp.manager]), 'owner settles manager before punch');
await ok(as(users.manager, 'INSERT INTO public.qa_punches(employee_id) VALUES ($1)', [emp.manager]), 'manager own punch');
check((await db.query('SELECT bool_or(is_settled) AS s FROM public.payroll WHERE employee_id=$1', [emp.manager])).rows[0].s, false, 'own punch unsettles through after trigger');
// 본인 정산 완료는 막는다.
await rejects(as(users.manager, 'UPDATE public.payroll SET is_settled=true, settled_at=now() WHERE employee_id=$1', [emp.manager]), 'manager self settle');
// 다른 직원 명세는 점장이 계산·정산할 수 있다.
await ok(as(users.manager, 'UPDATE public.payroll SET gross=2600000, is_settled=true, settled_at=now() WHERE employee_id=$1', [emp.regular]), 'manager settles regular');
await ok(as(users.manager, 'SELECT public.qa_recalc($1)', [emp.regular]), 'manager recalcs regular');
// 사장은 점장 명세를 작성·정산할 수 있다.
await ok(as(users.owner, 'UPDATE public.payroll SET gross=3050000, is_settled=true, settled_at=now() WHERE employee_id=$1', [emp.manager]), 'owner settles manager');
await ok(as(users.owner, "INSERT INTO public.payroll(store_id, employee_id, year_month, gross) VALUES ($1, $2, '2026-12', 3000000)", [store, emp.manager]), 'owner inserts manager payroll');

// 3) 점장 본인 급여 조건 이력: 추가·수정·삭제를 막고, 다른 직원·사장은 그대로.
await rejects(as(users.manager, "INSERT INTO public.employee_wage_history(store_id, employee_id, effective_date, base_salary) VALUES ($1, $2, '2026-12-01', 9000000)", [store, emp.manager]), 'manager self wage insert');
await rejects(as(users.manager, 'UPDATE public.employee_wage_history SET base_salary=9000000 WHERE employee_id=$1', [emp.manager]), 'manager self wage update');
await rejects(as(users.manager, 'DELETE FROM public.employee_wage_history WHERE employee_id=$1', [emp.manager]), 'manager self wage delete');
await rejects(as(users.manager, 'UPDATE public.employee_wage_history SET employee_id=$1 WHERE employee_id=$2', [emp.manager, emp.regular]), 'manager moves wage row to self');
await ok(as(users.manager, "INSERT INTO public.employee_wage_history(store_id, employee_id, effective_date, base_salary) VALUES ($1, $2, '2026-12-01', 2700000)", [store, emp.regular]), 'manager wage for regular');
await ok(as(users.owner, "INSERT INTO public.employee_wage_history(store_id, employee_id, effective_date, base_salary) VALUES ($1, $2, '2026-12-01', 3200000)", [store, emp.manager]), 'owner wage for manager');

// 3-1) 교차검증 보강: 여러 행 한 번에 정산(본인 행 섞임), ON CONFLICT, 이미 풀린 행 다시 풀기, 다른 매장 본인 행, 삭제된 매장.
await ok(as(users.owner, "INSERT INTO public.payroll(store_id, employee_id, year_month, gross) VALUES ($1, $2, '2026-12', 2500000)", [store, emp.regular]), 'owner inserts regular payroll');
await rejects(as(users.manager, 'UPDATE public.payroll SET is_settled=true, settled_at=now() WHERE store_id=$1 AND NOT is_settled', [store]), 'bulk settle including own row');
check((await db.query("SELECT is_settled FROM public.payroll WHERE employee_id=$1 AND year_month='2026-12'", [emp.regular])).rows[0].is_settled, false, 'bulk settle rolled back as a whole');
await rejects(as(users.manager, "INSERT INTO public.payroll(store_id, employee_id, year_month, gross) VALUES ($1, $2, '2026-12', 1) ON CONFLICT (employee_id, year_month) DO UPDATE SET gross=excluded.gross", [store, emp.manager]), 'manager self upsert');
await rejects(as(users.manager, "UPDATE public.payroll SET is_settled=false, settled_at=NULL WHERE employee_id=$1 AND year_month='2026-12'", [emp.manager]), 'no-op unsettle on already unsettled own row');
// 다른 매장(점장이 아니라 직원인 매장)의 본인 행은 이 가드가 막지 않는다(권한은 그 매장 RLS가 판단).
await db.query("INSERT INTO public.employees(id, store_id, user_id, name) VALUES ($1, $2, $3, '다른 매장 본인')", [id(34), otherStore, users.manager]);
await ok(as(users.manager, 'UPDATE public.employees SET base_salary=2000000 WHERE id=$1', [id(34)]), 'own row in store where not manager');
// 매장이 삭제(소프트 삭제)되면 점장 판정이 풀려 가드도 걸리지 않는다.
await db.query('UPDATE public.stores SET deleted_at=now() WHERE id=$1', [store]);
await ok(as(users.manager, 'UPDATE public.employees SET base_salary=3200000 WHERE id=$1', [emp.manager]), 'deleted store is not managed');
await db.query('UPDATE public.stores SET deleted_at=NULL WHERE id=$1', [store]);
await rejects(as(users.manager, 'UPDATE public.employees SET base_salary=3300000 WHERE id=$1', [emp.manager]), 'guard back after restore');

// 4) 점장에서 빠지면(사장이 지정 해제) 본인 행 가드도 풀린다 — 판정은 현재 점장 여부 기준.
await db.query('DELETE FROM private.store_managers WHERE user_id=$1', [users.manager]);
await ok(as(users.manager, 'UPDATE public.employees SET base_salary=3300000 WHERE id=$1', [emp.manager]), 'not manager anymore');
await db.query('INSERT INTO private.store_managers VALUES ($1, $2, $3, $4)', [store, users.manager, member, emp.manager]);

// 5) 함수 권한·트리거 순서·이후 마이그레이션.
for (const fn of ['private.is_manager_self_row(uuid,uuid)', 'private.guard_manager_self_pay()', 'private.note_payroll_writer()']) {
  for (const role of ['anon', 'authenticated', 'service_role']) {
    check((await db.query('SELECT has_function_privilege($1, $2, $3) AS ok', [role, fn, 'EXECUTE'])).rows[0].ok, false, `${role} cannot execute ${fn}`);
  }
}
for (const [table, expected] of [['employees', ['a_manager_self_pay_guard', 'protect_account_number']], ['employee_wage_history', ['a_manager_self_pay_guard']],
  ['payroll', ['a_manager_self_pay_caller', 'a_manager_self_pay_guard', 'prepare_payroll_work']]]) {
  const names = (await db.query(`SELECT tgname FROM pg_trigger WHERE tgrelid=$1::regclass AND NOT tgisinternal ORDER BY tgname COLLATE "C"`, [`public.${table}`])).rows.map(row => row.tgname);
  check(names, expected, `trigger order on ${table}`);
}
await db.exec(`CREATE FUNCTION public.qa_noop() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
  CREATE TRIGGER "A_early" BEFORE UPDATE ON public.payroll FOR EACH ROW EXECUTE FUNCTION public.qa_noop();`);
await assert.rejects(db.exec(sql), e => /MANAGER_SELF_PAY_GUARD_ORDER/.test(String(e.message)), 'earlier BEFORE trigger stops the migration'); checks++;
await db.exec('ROLLBACK').catch(() => {});
await db.exec('DROP TRIGGER "A_early" ON public.payroll');
// payroll을 쓰는 문(UPDATE·INSERT·MERGE, 흔한 형태)이 있는 마이그레이션 목록을 고정한다. 새 함수가 payroll을 고치면(특히 정산만 푸는 SECURITY DEFINER 함수)
// 점장 직접 되돌리기 우회로가 될 수 있으므로, 목록이 바뀌면 이 가드를 다시 검토하고 여기를 고친다.
const PAYROLL_WRITERS = {'20261016_manual_work_minutes.sql':2,'20261019_payroll_submissions.sql':1,'20261027011000_daily_work_snapshots.sql':3,
  '20261117170000_manager_rpc_policy.sql':3,'20261118120000_qr_attendance_daily_work.sql':1,'20261118140000_attendance_auto_apply.sql':1,
  '20261119130000_attendance_kind_corrections.sql':1,
  // 휴게: 일별 근무 자동 반영 재정의의 정산 해제 1문(기존과 같음). '휴게 못 줬어요'는 사장·본인 아닌 점장만 불러 점장 본인 우회로가 아니다.
  '20261206120000_break_rules.sql':1,
  // 결원·주휴(검토함): apply_daily_payroll 재정의 INSERT 1(기존과 같은 is_store_admin 확인), first_settled_at 백필 UPDATE 2(지금 정산된 줄·이력으로 풀린 줄, 마이그레이션 때만),
  // 일별 근무·예외 변경 때 정산만 푸는 UPDATE 1, confirm_weekly_rest UPDATE 1(can_manage_employee_attendance — 점장 본인 명세 불가).
  '20261206130000_rest_days_weekly_rest.sql':5};
const writers = {};
for (const name of (await readdir(dir)).filter(name => name.endsWith('.sql')).sort()) {
  const text = await migration(name);
  // 흔한 형태만 센다(UPDATE [ONLY]·INSERT INTO·MERGE INTO, 따옴표·스키마 유무). EXECUTE 안 동적 SQL은 세지 못한다.
  const count = (text.match(/(UPDATE\s+(ONLY\s+)?|MERGE\s+INTO\s+|INSERT\s+INTO\s+)("?public"?\.)?"?payroll"?(?![a-z_])/gi) ?? []).length;
  if (count) writers[name] = count;
}
check(writers, PAYROLL_WRITERS, 'payroll writer migrations unchanged (review manager self pay guard when this changes)');
const later = (await readdir(dir)).filter(name => name.endsWith('.sql') && name > MIGRATION);
for (const name of later) {
  const text = await migration(name);
  assert.ok(!/guard_manager_self_pay|a_manager_self_pay_guard|a_manager_self_pay_caller|note_payroll_writer|is_manager_self_row/.test(text), `${name} must not redefine or drop the manager self pay guard`);
  checks++;
}

console.log(`PASS: manager self pay guard SQL (${checks} checks). Local PGlite only; not remote deployment proof.`);
