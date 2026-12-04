// Local PGlite only: no environment credentials, no network, no remote writes. QA-20261204-security-privacy (가상 자료만).
// 묶음 1 세션 B의 SQL 세 개와 기존 거절 행 정리 스크립트를 축약 스키마에 올려 확인한다.
//   20261204160000_join_reject_purge.sql — 합류 거절 때 신청자 이름·연락처·이메일·계좌·급여 조건 지우기, 거절자·시각만 남기기
//   20261204161000_personal_info_access_log.sql — 계좌 보기(서버 기록)·CSV·연락처 열람 기록, 사장님만 읽기, 클라이언트 쓰기 불가
//   20261204162000_app_version_requirements.sql — 로그인 전에도 최소 runtimeVersion을 읽고 표는 못 건드리기
//   supabase/operations/join-rejected-purge-20261204.sql — 마이그레이션 전에 거절된 행 정리
// 한계: is_store_owner·is_store_admin·RLS 정책·reveal_account_token은 축약 정의다(원본 판정은 전체 체인에서 따로 확인).
//   store_members의 다른 트리거(알림·승인·점장 해제)는 올리지 않는다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const root = new URL('../', import.meta.url);
const file = path => readFile(new URL(path, root), 'utf8');
const MIGRATIONS = ['20261204160000_join_reject_purge.sql', '20261204161000_personal_info_access_log.sql', '20261204162000_app_version_requirements.sql']
  .map(name => `supabase/migrations/${name}`);
const OPERATION = 'supabase/operations/join-rejected-purge-20261204.sql';

const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const users = { owner: id(1), manager: id(2), regular: id(3), part: id(4), applicant: id(5), otherOwner: id(6), oldApplicant: id(7) };
const store = id(21), otherStore = id(22);
const employee = { regular: id(31), part: id(32), other: id(33) };
const laborer = id(41);
const member = { applicant: id(51), regular: id(52), old: id(53), undo: id(54), deletedStore: id(55) };
const deletedStore = id(23);
let checks = 0;
const check = (actual, expected, name) => { assert.deepEqual(actual, expected, name); checks++; };
async function rejects(promise, pattern, name) {
  await assert.rejects(promise, e => pattern.test(String(e.message)), name); checks++;
}
async function asRole(role, user, sql, params = []) {
  return db.transaction(async tx => {
    await tx.exec(`SET LOCAL ROLE ${role}`);
    await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user ?? '']);
    return tx.query(sql, params);
  });
}
const as = (user, sql, params) => asRole('authenticated', user, sql, params);
const anon = (sql, params) => asRole('anon', null, sql, params);

await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth; CREATE SCHEMA private;
  CREATE TABLE auth.users(id uuid PRIMARY KEY);
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
  GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
  -- Supabase 기본값처럼 public의 새 표는 anon·authenticated에 열린다(마이그레이션이 회수하는지 확인하려고).
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated;
  CREATE TABLE public.stores(id uuid PRIMARY KEY, owner_id uuid NOT NULL, deleted_at timestamptz);
  CREATE TABLE public.store_admins(store_id uuid, user_id uuid);
  CREATE FUNCTION public.is_store_owner(p_store_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
    SELECT auth.uid() IS NOT NULL AND EXISTS(SELECT 1 FROM public.stores s WHERE s.id = p_store_id AND s.owner_id = auth.uid() AND s.deleted_at IS NULL) $$;
  CREATE FUNCTION public.is_store_admin(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
    SELECT public.is_store_owner(sid) OR EXISTS(SELECT 1 FROM public.store_admins a WHERE a.store_id = sid AND a.user_id = auth.uid()) $$;
  CREATE TABLE public.store_members(id uuid PRIMARY KEY, store_id uuid NOT NULL, user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    user_email text, applicant_name text, phone text, role text NOT NULL DEFAULT 'member',
    status text NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')) DEFAULT 'pending');
  ALTER TABLE public.store_members ENABLE ROW LEVEL SECURITY;
  CREATE POLICY qa_members_read ON public.store_members FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()) OR public.is_store_admin(store_id));
  CREATE POLICY qa_members_update ON public.store_members FOR UPDATE TO authenticated USING (public.is_store_admin(store_id)) WITH CHECK (public.is_store_admin(store_id));
  CREATE TABLE public.store_join_profiles(member_id uuid PRIMARY KEY REFERENCES public.store_members(id) ON DELETE CASCADE, store_id uuid NOT NULL,
    applicant_user_id uuid NOT NULL, bank_name text NOT NULL, account_number text NOT NULL, base_salary numeric NOT NULL DEFAULT 0, hourly_wage numeric,
    reviewed_profile jsonb);
  ALTER TABLE public.store_join_profiles ENABLE ROW LEVEL SECURITY;
  CREATE POLICY qa_join_read ON public.store_join_profiles FOR SELECT TO authenticated USING (applicant_user_id = (SELECT auth.uid()) OR public.is_store_admin(store_id));
  REVOKE ALL ON public.store_join_profiles FROM anon, authenticated; GRANT SELECT ON public.store_join_profiles TO authenticated;
  CREATE TABLE public.notifications(id serial PRIMARY KEY, store_id uuid NOT NULL, message text NOT NULL, dedupe_key text, is_read boolean NOT NULL DEFAULT false);
  REVOKE ALL ON public.notifications FROM anon, authenticated;
  CREATE TABLE public.employees(id uuid PRIMARY KEY, store_id uuid NOT NULL, user_id uuid, account_number text);
  CREATE TABLE public.daily_laborers(id uuid PRIMARY KEY, store_id uuid NOT NULL, account_number text);
  REVOKE ALL ON public.employees, public.daily_laborers FROM anon, authenticated;
  -- 축약: 복호화 대신 표시용 값을 돌려준다.
  CREATE FUNCTION private.reveal_account_token(p_token text) RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'plain:' || p_token $$;`);

for (const user of Object.values(users)) await db.query('INSERT INTO auth.users VALUES ($1)', [user]);
await db.query('INSERT INTO public.stores VALUES ($1, $2, NULL), ($3, $4, NULL)', [store, users.owner, otherStore, users.otherOwner]);
await db.query('INSERT INTO public.store_admins VALUES ($1, $2)', [store, users.manager]);
await db.query(`INSERT INTO public.employees VALUES ($1, $4, $5, 'enc:v1:1111:a'), ($2, $4, $6, 'enc:v1:2222:b'), ($3, $7, NULL, 'enc:v1:3333:c')`,
  [employee.regular, employee.part, employee.other, store, users.regular, users.part, otherStore]);
await db.query(`INSERT INTO public.daily_laborers VALUES ($1, $2, 'enc:v1:4444:d')`, [laborer, store]);
await db.query(`INSERT INTO public.store_members(id, store_id, user_id, user_email, applicant_name, phone, status) VALUES
  ($1, $4, $5, 'applicant@qa.invalid', '가상신청자', '01000000005', 'pending'),
  ($2, $4, $6, 'regular@qa.invalid', '가상정규', '01000000003', 'approved'),
  ($3, $4, $7, 'old@qa.invalid', '가상옛거절', '01000000007', 'rejected')`,
  [member.applicant, member.regular, member.old, store, users.applicant, users.regular, users.oldApplicant]);
await db.query(`INSERT INTO public.store_join_profiles VALUES ($1, $3, $4, '가상은행', 'enc:v1:5555:e', 0, 12000, '{"account_number":"enc:v1:5555:e"}'),
  ($2, $3, $5, '가상은행', 'enc:v1:7777:f', 0, 12000, NULL)`, [member.applicant, member.old, store, users.applicant, users.oldApplicant]);
await db.query(`INSERT INTO public.notifications(store_id, message, dedupe_key) VALUES ($1, '가상신청자 님이 매장 참여를 요청했어요.', $2), ($1, '가상옛거절 님이 매장 참여를 요청했어요.', $3)`,
  [store, `membership_request:${member.applicant}`, `membership_request:${member.old}`]);

for (const path of MIGRATIONS) await db.exec(await file(path));
for (const path of MIGRATIONS) await db.exec(await file(path)); // 재실행해도 같은 결과

const memberRow = async memberId => (await db.query(`SELECT status, applicant_name, phone, user_email, rejected_by, rejected_at IS NOT NULL AS has_rejected_at
  FROM public.store_members WHERE id = $1`, [memberId])).rows[0];
const profileCount = async memberId => (await db.query('SELECT count(*)::int AS c FROM public.store_join_profiles WHERE member_id = $1', [memberId])).rows[0].c;
const notice = async memberId => (await db.query('SELECT message, is_read FROM public.notifications WHERE dedupe_key = $1', [`membership_request:${memberId}`])).rows[0];

// 1-8) 점장이 거절하면(앱의 rejectStoreMember와 같은 UPDATE) 신청 자료가 지워지고 거절자·시각만 남는다.
check((await as(users.manager, "UPDATE public.store_members SET status = 'rejected' WHERE id = $1 AND status = 'pending' RETURNING id", [member.applicant])).rows.length, 1, 'manager rejects');
check(await memberRow(member.applicant), { status: 'rejected', applicant_name: null, phone: null, user_email: null, rejected_by: users.manager, has_rejected_at: true }, 'applicant identity cleared');
check(await profileCount(member.applicant), 0, 'join profile (account token, wage) deleted');
check(await notice(member.applicant), { message: '매장 참여 요청을 거절했어요.', is_read: true }, 'notification no longer names the applicant');
// 거절 뒤 다시 채우거나 거절 기록을 바꾸지 못한다.
const refill = await as(users.owner, `UPDATE public.store_members SET applicant_name = '다시', phone = '01011112222', user_email = 'x@qa.invalid', rejected_by = $2
  WHERE id = $1 RETURNING applicant_name, phone, user_email, rejected_by`, [member.applicant, users.owner]);
check(refill.rows, [{ applicant_name: null, phone: null, user_email: null, rejected_by: users.manager }], 'rejected row stays empty, rejector unchanged');
// 승인된 직원 행은 그대로다.
check((await memberRow(member.regular)).applicant_name, '가상정규', 'approved member untouched');
// 거절은 승인 전 신청만: 이미 승인된 멤버를 거절로 바꾸면 막고 합류 기록도 그대로 둔다.
await rejects(as(users.owner, "UPDATE public.store_members SET status = 'rejected' WHERE id = $1", [member.regular]), /MEMBER_REJECT_NOT_PENDING/, 'approved member cannot be rejected');
check((await memberRow(member.regular)).status, 'approved', 'approved member stays approved');
// 거절을 풀면(rejected → pending) 거절 기록 칸도 비운다.
await db.query(`INSERT INTO public.store_members(id, store_id, user_id, user_email, status) VALUES ($1, $2, $3, 'undo@qa.invalid', 'pending')`, [member.undo, store, users.otherOwner]);
await as(users.owner, "UPDATE public.store_members SET status = 'rejected' WHERE id = $1", [member.undo]);
check((await memberRow(member.undo)).rejected_by, users.owner, 'owner rejection recorded');
await as(users.owner, "UPDATE public.store_members SET status = 'pending' WHERE id = $1", [member.undo]);
check(await memberRow(member.undo), { status: 'pending', applicant_name: null, phone: null, user_email: null, rejected_by: null, has_rejected_at: false }, 'un-rejecting clears rejection record');
// 거절 상태가 아닌 행에는 거절 기록을 넣을 수 없다(새 신청 INSERT·대기 행 UPDATE 모두).
await as(users.owner, 'UPDATE public.store_members SET rejected_by = $2, rejected_at = now() WHERE id = $1', [member.undo, users.owner]);
check((await memberRow(member.undo)).rejected_by, null, 'pending row cannot carry a fake rejection');
await db.query(`INSERT INTO public.store_members(id, store_id, user_id, status, rejected_by, rejected_at) VALUES ($1, $2, $3, 'pending', $4, now())`, [id(56), otherStore, users.part, users.owner]);
check(await memberRow(id(56)), { status: 'pending', applicant_name: null, phone: null, user_email: null, rejected_by: null, has_rejected_at: false }, 'new application cannot carry a fake rejection');
// 거절한 계정이 탈퇴해도 실패하지 않는다(외래키 없음 — 삭제 대기 매장의 쓰기 가드에 걸리지 않게). 거절 기록은 그대로 남는다.
await db.query('DELETE FROM auth.users WHERE id = $1', [users.manager]);
check((await memberRow(member.applicant)).rejected_by, users.manager, 'rejector account deletion keeps the rejection record');
check((await db.query("SELECT count(*)::int AS c FROM pg_constraint WHERE conrelid = 'public.store_members'::regclass AND contype = 'f' AND conkey = ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid = 'public.store_members'::regclass AND attname = 'rejected_by')]::smallint[]")).rows[0].c, 0, 'rejected_by has no foreign key');

// 1-9) 계좌 보기: 서버가 기록한다(사장·본인), 권한 없는 사람은 보기도 기록도 없다.
check((await as(users.owner, "SELECT public.reveal_account_number('employee', $1) AS v", [employee.regular])).rows[0].v, 'plain:enc:v1:1111:a', 'owner reveals');
check((await as(users.regular, "SELECT public.reveal_account_number('employee', $1) AS v", [employee.regular])).rows[0].v, 'plain:enc:v1:1111:a', 'self reveals');
await rejects(as(users.part, "SELECT public.reveal_account_number('employee', $1)", [employee.regular]), /ACCOUNT_NUMBER_FORBIDDEN/, 'part cannot reveal others');
await rejects(as(users.owner, "SELECT public.reveal_account_number('employee', $1)", [employee.other]), /ACCOUNT_NUMBER_FORBIDDEN/, 'owner cannot reveal other store');
check((await as(users.owner, "SELECT public.reveal_account_number('daily_laborer', $1) AS v", [laborer])).rows[0].v, 'plain:enc:v1:4444:d', 'owner reveals laborer');
const logs = async () => (await db.query('SELECT store_id, actor_id, actor_role, action, target_kind, target_id, target_count, scope FROM public.personal_info_access_logs ORDER BY id')).rows;
check(await logs(), [
  { store_id: store, actor_id: users.owner, actor_role: 'owner', action: 'account_number_reveal', target_kind: 'employee', target_id: employee.regular, target_count: 1, scope: null },
  { store_id: store, actor_id: users.regular, actor_role: 'self', action: 'account_number_reveal', target_kind: 'employee', target_id: employee.regular, target_count: 1, scope: null },
  { store_id: store, actor_id: users.owner, actor_role: 'owner', action: 'account_number_reveal', target_kind: 'daily_laborer', target_id: laborer, target_count: 1, scope: null },
], 'reveal logs written by the server, failed attempts not logged');
check((await db.query("SELECT has_sequence_privilege('authenticated', 'public.personal_info_access_logs_id_seq', 'USAGE') OR has_sequence_privilege('anon', 'public.personal_info_access_logs_id_seq', 'USAGE') AS open")).rows[0].open, false, 'log id sequence closed to clients');
check((await db.query("SELECT provolatile FROM pg_proc WHERE oid = 'public.reveal_account_number(text,uuid)'::regprocedure")).rows[0].provolatile, 'v', 'reveal is volatile');

// CSV·연락처 열람 기록: 사장·점장만, 자기 매장 대상만, 계좌 보기 흉내는 못 낸다.
await db.query('INSERT INTO public.store_admins VALUES ($1, $2)', [store, users.part]); // 축약: 점장 역할을 파트 계정에 임시로 준다
await as(users.part, "SELECT public.log_personal_info_access($1, 'payroll_csv_export', 'payroll', NULL, 12, '2026-11')", [store]);
await db.query('DELETE FROM public.store_admins WHERE user_id = $1', [users.part]);
await as(users.owner, "SELECT public.log_personal_info_access($1, 'staff_contact_view', 'employee', $2, 1, NULL)", [store, employee.regular]);
await as(users.owner, "SELECT public.log_personal_info_access($1, 'staff_contact_view', 'store_members', NULL, 2, NULL)", [store]);
await rejects(as(users.regular, "SELECT public.log_personal_info_access($1, 'payroll_csv_export', 'payroll', NULL, 1, 'all')", [store]), /ACCESS_LOG_FORBIDDEN/, 'regular cannot log');
await rejects(as(users.otherOwner, "SELECT public.log_personal_info_access($1, 'payroll_csv_export', 'payroll', NULL, 1, 'all')", [store]), /ACCESS_LOG_FORBIDDEN/, 'other owner cannot log here');
await rejects(anon("SELECT public.log_personal_info_access($1, 'payroll_csv_export', 'payroll', NULL, 1, 'all')", [store]), /permission denied/, 'anon cannot call');
await rejects(as(users.owner, "SELECT public.log_personal_info_access($1, 'account_number_reveal', 'employee', $2, 1, NULL)", [store, employee.regular]), /ACCESS_LOG_INVALID/, 'cannot fake a reveal');
await rejects(as(users.owner, "SELECT public.log_personal_info_access($1, 'staff_contact_view', 'employee', $2, 1, NULL)", [store, employee.other]), /ACCESS_LOG_INVALID/, 'other store target');
await rejects(as(users.owner, "SELECT public.log_personal_info_access($1, 'payroll_csv_export', 'payroll', NULL, 1, 'last-year')", [store]), /ACCESS_LOG_INVALID/, 'bad scope');
check((await logs()).slice(3).map(r => [r.actor_role, r.action, r.target_kind, r.target_count, r.scope]), [
  ['manager', 'payroll_csv_export', 'payroll', 12, '2026-11'], ['owner', 'staff_contact_view', 'employee', 1, null], ['owner', 'staff_contact_view', 'store_members', 2, null],
], 'app-initiated logs');

// 읽기는 그 매장 사장님만. 쓰기·고치기·지우기는 사장님도 못 한다.
check((await as(users.owner, 'SELECT count(*)::int AS c FROM public.personal_info_access_logs')).rows[0].c, 6, 'owner reads own store logs');
for (const user of [users.regular, users.part, users.otherOwner, users.applicant]) {
  check((await as(user, 'SELECT count(*)::int AS c FROM public.personal_info_access_logs')).rows[0].c, 0, `${user} reads no logs`);
}
await rejects(anon('SELECT count(*) FROM public.personal_info_access_logs'), /permission denied/, 'anon cannot read logs');
await rejects(as(users.owner, `INSERT INTO public.personal_info_access_logs(store_id, actor_id, actor_role, action, target_kind) VALUES ($1, $2, 'owner', 'payroll_csv_export', 'payroll')`, [store, users.owner]), /permission denied/, 'owner cannot insert');
await rejects(as(users.owner, 'UPDATE public.personal_info_access_logs SET actor_id = $1', [users.part]), /permission denied/, 'owner cannot update');
await rejects(as(users.owner, 'DELETE FROM public.personal_info_access_logs'), /permission denied/, 'owner cannot delete');
await rejects(as(users.owner, 'SELECT private.write_personal_info_access($1, $2, $3, NULL, NULL, NULL)', [store, 'payroll_csv_export', 'payroll']), /permission denied/, 'internal writer is private');

// 1-11) 최소 버전: 로그인 전에도 읽고, 표는 못 건드린다. 지금 값은 현재 production runtime과 같다.
check((await anon("SELECT * FROM public.get_app_version_requirement('ios')")).rows, [{ min_runtime_version: '1.1.0-sdk57', store_url: 'https://apps.apple.com/app/id6825832614' }], 'anon reads ios');
check((await as(users.part, "SELECT min_runtime_version FROM public.get_app_version_requirement('android')")).rows, [{ min_runtime_version: '1.1.0-sdk57' }], 'signed-in reads android');
check((await anon("SELECT * FROM public.get_app_version_requirement('web')")).rows, [], 'unknown platform returns nothing');
await rejects(anon('SELECT * FROM public.app_version_requirements'), /permission denied/, 'anon cannot read table');
await rejects(as(users.owner, "UPDATE public.app_version_requirements SET min_runtime_version = '9.9.9'"), /permission denied/, 'owner cannot raise the minimum');
await db.exec("UPDATE public.app_version_requirements SET min_runtime_version = '1.2.0-sdk58' WHERE platform = 'ios'");
await db.exec(await file(MIGRATIONS[2]));
check((await anon("SELECT min_runtime_version FROM public.get_app_version_requirement('ios')")).rows[0].min_runtime_version, '1.2.0-sdk58', 'rerun keeps operator value');
await rejects(db.exec("UPDATE public.app_version_requirements SET store_url = 'http://evil.example' WHERE platform = 'ios'"), /check constraint/, 'store url must be a store https link');

// 기존 거절 행 정리 스크립트: 옛 거절 행만 지우고, 삭제 대기 매장은 건너뛰고, 두 번 돌려도 같다.
await db.query('INSERT INTO public.stores VALUES ($1, $2, now())', [deletedStore, users.otherOwner]);
// 마이그레이션 전에 거절된 행을 흉내 내려고 넣는 동안만 거절 트리거를 끈다.
await db.exec('ALTER TABLE public.store_members DISABLE TRIGGER clear_rejected_member_identity');
await db.query(`INSERT INTO public.store_members(id, store_id, user_id, applicant_name, status) VALUES ($1, $2, $3, '가상삭제매장', 'rejected')`, [member.deletedStore, deletedStore, users.part]);
await db.exec('ALTER TABLE public.store_members ENABLE TRIGGER clear_rejected_member_identity');
await db.query(`INSERT INTO public.store_join_profiles VALUES ($1, $2, $3, '가상은행', 'enc:v1:9999:g', 0, 12000, NULL)`, [member.deletedStore, deletedStore, users.part]);
await db.query(`INSERT INTO public.notifications(store_id, message, dedupe_key) VALUES ($1, '가상삭제매장 님이 매장 참여를 요청했어요.', $2)`, [deletedStore, `membership_request:${member.deletedStore}`]);
// 실제 삭제 대기 쓰기 가드(20261114120000 guard_deleted_store_write)처럼 삭제 대기 매장 행의 INSERT·UPDATE를 막는다.
await db.exec(`CREATE FUNCTION public.qa_guard_deleted_store() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN IF EXISTS (SELECT 1 FROM public.stores s WHERE s.id = NEW.store_id AND s.deleted_at IS NOT NULL) THEN RAISE EXCEPTION 'STORE_DELETED'; END IF; RETURN NEW; END $$;
  CREATE TRIGGER qa_guard_deleted_store BEFORE INSERT OR UPDATE ON public.store_members FOR EACH ROW EXECUTE FUNCTION public.qa_guard_deleted_store();
  CREATE TRIGGER qa_guard_deleted_store BEFORE INSERT OR UPDATE ON public.notifications FOR EACH ROW EXECUTE FUNCTION public.qa_guard_deleted_store();
  CREATE TRIGGER qa_guard_deleted_store BEFORE INSERT OR UPDATE ON public.store_join_profiles FOR EACH ROW EXECUTE FUNCTION public.qa_guard_deleted_store();`);
await db.exec(await file(OPERATION));
check(await memberRow(member.old), { status: 'rejected', applicant_name: null, phone: null, user_email: null, rejected_by: null, has_rejected_at: false }, 'old rejected row cleared');
check(await profileCount(member.old), 0, 'old rejected profile deleted');
check(await notice(member.old), { message: '매장 참여 요청을 거절했어요.', is_read: true }, 'old notification scrubbed');
check((await memberRow(member.regular)).applicant_name, '가상정규', 'operation leaves approved rows');
check((await memberRow(member.deletedStore)).applicant_name, '가상삭제매장', 'operation skips names in stores waiting for deletion');
check(await profileCount(member.deletedStore), 0, 'operation still deletes account tokens in stores waiting for deletion');
check((await notice(member.deletedStore)).message, '가상삭제매장 님이 매장 참여를 요청했어요.', 'operation skips notifications in stores waiting for deletion');
await db.exec(await file(OPERATION));
check(await profileCount(member.old), 0, 'operation rerun');

console.log(`security-privacy SQL checks passed (${checks})`);
