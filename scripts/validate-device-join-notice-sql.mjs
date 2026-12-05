// Local PGlite only: no environment credentials, no network, no remote writes. QA-20261205-device-join-notice (가상 자료만).
// 20261205213000_attendance_device_join_notice.sql 검사(design.md 7절 '검사' 1~9).
//   켜진 휴대폰이 있는 사람이 새 매장에 재직을 시작하면 그 매장에 '출퇴근 휴대폰이 등록돼 있어요',
//   승인 대기 중이면 '출퇴근 휴대폰 승인을 기다려요'. 직원 연결·멤버 승인 어느 쪽이 나중이든, 재입사면 닫힌 알림을 다시 연다.
// 실제 정의를 쓰는 것: is_store_owner·is_store_manager·is_store_admin(20261117150000), is_store_active, attendance_member_approved,
//   알림 읽기 관문·서버 전용 쓰기 감시(20261203160000)와 정책(20261119131000), 퇴사 자동 해제 트리거(20261117130000 모양, 함수는 20261204181000),
//   기기 RPC(20261204173000·20261204181000·20261205210000 전체), 합류 경로 approve_store_member·trg_member_approve_employee(20261019),
//   create_employee_on_member_approve·create_employee_from_join·resolve_store_member_approval(20261022).
//   최종 합류 approve_join_onboarding(20261118160000)은 급여 검토·지연 제약 의존이 커 태우지 않는다. 그 함수는 위 두 함수
//   (approve_store_member / resolve_store_member_approval)를 불러 employees·store_members를 바꾸므로 그 두 함수를 태운다.
// 표는 축약 스키마다. 단일 연결이라 동시 트랜잭션(합류와 승인이 겹침)은 보증하지 않는다.
// 3차 교차검증: 실제 외래 키(계정 삭제·매장 삭제 CASCADE/SET NULL), 게시판 알림 제약·감시(20261205150000), 삭제 대기 매장
//   쓰기 감시(20261114120000의 guard_deleted_store_write와 표마다 다는 실제 DO 블록)를 붙여 STORE_DELETED 회귀를 본다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const { PGlite } = await import(process.env.RATTLE_PGLITE_MODULE ?? '@electric-sql/pglite');
const { pgcrypto } = await import('@electric-sql/pglite/contrib/pgcrypto');

const db = new PGlite({ extensions: { pgcrypto } });
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const MIGRATION = '20261205213000_attendance_device_join_notice.sql';
// oA = A 사장, mA = A 점장, oN = 새 매장 N·지운 매장 D 사장, mN = N 점장, selfOwner = 자기 매장 Own 사장이면서 A 직원, p* = 시나리오별 직원.
const U = {
  oA: id(1), mA: id(2), oN: id(3), mN: id(4), selfOwner: id(5),
  p0: id(10), p1: id(11), p2: id(12), p3: id(13), p4: id(14), p5: id(15), p6: id(16), p7: id(17), p8: id(18), p9: id(19), p10: id(20), p11: id(21),
  q1: id(41), q2: id(42), q3: id(43), q4: id(44), q5: id(45), q6: id(46), q7: id(47), q8: id(48),
  r1: id(51), r2: id(52), r3: id(53), r4: id(54), r5: id(55), r6: id(56), r7: id(57), m1: id(61), m2: id(62), k1: id(63), k2: id(64),
  z1: id(71), z2: id(72), z3: id(73),
};
const S = { A: id(31), N: id(32), Own: id(33), D: id(34), A2: id(35), Own2: id(36), X: id(37), P: id(38), H: id(39) };
let n = 100;
const E = {}; // 직원 행 ID: E[`${user}@${store}`]
let checks = 0;
const check = (actual, expected, name) => { assert.deepEqual(actual, expected, name); checks++; };
async function rejects(promise, code, name) { await assert.rejects(promise, e => String(e.message).includes(code), name); checks++; }
const migration = name => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8');
const extract = (sql, pattern, name) => { const found = sql.match(pattern)?.[0]; assert.ok(found, `${name} definition found`); return found; };
const rows = r => r.rows;

async function as(user, sql, params = []) {
  return db.transaction(async tx => {
    await tx.exec(user ? 'SET LOCAL ROLE authenticated' : 'SET LOCAL ROLE anon');
    await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user ?? '']);
    return tx.query(sql, params);
  });
}
// 서버 쪽 문장(관리자 RPC·트리거가 auth.uid()로 관리자 확인): 역할은 그대로, JWT 사용자만 정한다.
async function sys(user, sql, params = []) {
  return db.transaction(async tx => {
    await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user ?? '']);
    return tx.query(sql, params);
  });
}

await db.exec(`CREATE EXTENSION IF NOT EXISTS pgcrypto; CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE SCHEMA auth; CREATE SCHEMA private; CREATE SCHEMA rls;
  CREATE TABLE auth.users(id uuid PRIMARY KEY);
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
  GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated;
  CREATE TABLE public.stores(id uuid PRIMARY KEY, owner_id uuid, name text, deleted_at timestamptz);
  CREATE TABLE public.store_members(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid, user_id uuid, user_email text, applicant_name text,
    phone text, role text NOT NULL DEFAULT 'member', status text, UNIQUE(store_id, user_id));
  CREATE TABLE public.employees(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid, user_id uuid, name text, phone text,
    joined_at date, is_active boolean NOT NULL DEFAULT true, employment_type text NOT NULL DEFAULT 'regular', hourly_wage numeric,
    weekly_hours numeric, base_salary numeric, non_taxable numeric, bank_name text, account_number text);
  CREATE UNIQUE INDEX uq_employees_store_user ON public.employees(store_id, user_id) WHERE user_id IS NOT NULL;
  CREATE TABLE public.store_join_profiles(member_id uuid PRIMARY KEY, store_id uuid, applicant_user_id uuid, submitted_by uuid, revision integer,
    reviewed_revision integer, reviewed_by uuid, reviewed_profile jsonb, reviewed_at timestamptz, joined_at date, employment_type text,
    hourly_wage numeric, weekly_hours numeric, base_salary numeric, non_taxable numeric, bank_name text, account_number text, created_employee_id uuid);
  CREATE TABLE private.store_managers(store_id uuid PRIMARY KEY, member_id uuid, employee_id uuid, user_id uuid);
  GRANT SELECT ON public.employees, public.stores, public.store_members TO authenticated;
  CREATE TABLE public.attendance_devices(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, label text NOT NULL DEFAULT '',
    status text NOT NULL CHECK (status IN ('pending', 'active', 'revoked')), requested_at timestamptz NOT NULL DEFAULT now(),
    activated_at timestamptz, activated_by uuid, revoked_at timestamptz, revoked_by uuid, revoked_reason text, first_punch_at timestamptz,
    CHECK ((status = 'active') = (activated_at IS NOT NULL AND revoked_at IS NULL) OR status <> 'active'),
    CHECK (status <> 'revoked' OR revoked_at IS NOT NULL));
  CREATE UNIQUE INDEX attendance_devices_one_active ON public.attendance_devices(user_id) WHERE status = 'active';
  CREATE UNIQUE INDEX attendance_devices_one_pending ON public.attendance_devices(user_id) WHERE status = 'pending';
  CREATE TABLE private.attendance_device_secrets(device_id uuid PRIMARY KEY REFERENCES public.attendance_devices(id) ON DELETE CASCADE,
    secret bytea NOT NULL CHECK (length(secret) = 32));
  CREATE TABLE public.notifications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL, category text NOT NULL, type text NOT NULL,
    title text NOT NULL, message text NOT NULL, dedupe_key text, is_read boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(),
    attendance_employee_id uuid, attendance_punch_id uuid, attendance_work_date date, resolved_at timestamptz, UNIQUE(store_id, dedupe_key));
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.notifications TO authenticated;`);

// ── 실제 외래 키·게시판 알림 제약·삭제 대기 매장 쓰기 감시(3차 교차검증) ──
// 외래 키는 실제 마이그레이션 순서대로 만든다(계정 삭제 때 auth.users의 RI 트리거가 만든 순서로 돈다:
//   멤버 → 직원 → 개인 숨김 → 기기 → 게시판 받는 사람). 매장 삭제는 멤버·직원·알림·숨김이 함께 지워진다.
await db.exec(`
  ALTER TABLE public.store_members ADD FOREIGN KEY (store_id) REFERENCES public.stores(id) ON DELETE CASCADE,
    ADD FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
  ALTER TABLE public.employees ADD FOREIGN KEY (store_id) REFERENCES public.stores(id) ON DELETE CASCADE,
    ADD FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;
  ALTER TABLE public.notifications ADD FOREIGN KEY (store_id) REFERENCES public.stores(id) ON DELETE CASCADE,
    ADD FOREIGN KEY (attendance_employee_id) REFERENCES public.employees(id) ON DELETE CASCADE;
  CREATE TABLE public.notification_dismissals(user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    notification_id uuid NOT NULL REFERENCES public.notifications(id) ON DELETE CASCADE,
    store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE, created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, notification_id));
  ALTER TABLE public.attendance_devices ADD FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
  ALTER TABLE public.notifications ADD COLUMN recipient_user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
    ADD COLUMN board_post_id uuid, ADD COLUMN board_comment_id uuid, ADD COLUMN push_claimed_at timestamptz;`);
const boardSql = await migration('20261205150000_store_board.sql');
await db.exec(extract(boardSql, /ALTER TABLE public\.notifications ADD CONSTRAINT notifications_board_shape CHECK \([\s\S]*?\)\);/, 'notifications_board_shape'));
await db.exec(extract(boardSql, /CREATE OR REPLACE FUNCTION public\.guard_board_notification_write\(\)[\s\S]*?\nEND \$\$;/, 'guard_board_notification_write'));
await db.exec(extract(boardSql, /CREATE TRIGGER guard_board_notification_write[\s\S]*?;/, 'guard_board_notification_write trigger'));
// 삭제 대기 매장 감시(20261114120000): 매장을 참조하는 public 표마다 RESTRICTIVE 읽기 정책과 BEFORE INSERT OR UPDATE 쓰기 감시 트리거를
// 다는 실제 DO 블록을 그대로 돌린다(알림·직원·멤버·개인 숨김에 붙는다). 파기 중(rattle.store_purge=on)만 통과한다.
const softDelete = await migration('20261114120000_store_soft_delete.sql');
await db.exec(extract(softDelete, /CREATE OR REPLACE FUNCTION public\.deleted_store_ids\(\)[\s\S]*?\n\$\$;/, 'deleted_store_ids'));
await db.exec(extract(softDelete, /CREATE OR REPLACE FUNCTION public\.guard_deleted_store_write\(\)[\s\S]*?\n\$\$;/, 'guard_deleted_store_write'));
await db.exec(`REVOKE ALL ON FUNCTION public.deleted_store_ids() FROM PUBLIC, anon; GRANT EXECUTE ON FUNCTION public.deleted_store_ids() TO authenticated;
  REVOKE ALL ON FUNCTION public.guard_deleted_store_write() FROM PUBLIC, anon, authenticated;`);
await db.exec(extract(softDelete, /DO \$\$\nDECLARE r record; policy_name text; trigger_name text;[\s\S]*?\nEND \$\$;/, 'deleted store guard loop'));
check((await db.query(`SELECT c.relname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE t.tgname = 'guard_deleted_store_store_id' ORDER BY 1`)).rows
  .map(r => r.relname), ['employees', 'notification_dismissals', 'notifications', 'store_members'], 'schema: deleted-store write guard on store tables');

// ── 실제 권한 함수·관문·트리거 정의 ──
const core = await migration('20261117150000_role_model_core.sql');
for (const name of ['is_store_owner', 'is_store_manager', 'is_store_admin']) {
  await db.exec(extract(core, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`), name));
}
await db.exec(extract(await migration('20261114120000_store_soft_delete.sql'), /CREATE OR REPLACE FUNCTION public\.is_store_active\([\s\S]*?\n\$\$;/, 'is_store_active'));
await db.exec(extract(await migration('20261116130000_qr_attendance_fixes.sql'), /CREATE OR REPLACE FUNCTION public\.attendance_member_approved\([\s\S]*?\n\$\$;/, 'attendance_member_approved'));
await db.exec(`REVOKE ALL ON FUNCTION public.is_store_owner(uuid), public.is_store_manager(uuid), public.is_store_admin(uuid) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.is_store_owner(uuid), public.is_store_manager(uuid), public.is_store_admin(uuid) TO authenticated;
  REVOKE ALL ON FUNCTION public.attendance_member_approved(uuid, uuid) FROM PUBLIC, anon, authenticated;`);
const notif = await migration('20261119131000_attendance_unprocessed_notifications.sql');
const ownSchedule = await migration('20261203160000_manager_own_schedule_device_change.sql');
await db.exec(extract(ownSchedule, /CREATE OR REPLACE FUNCTION public\.can_read_attendance_notification\([\s\S]*?\n\$\$;/, 'can_read_attendance_notification'));
await db.exec(extract(ownSchedule, /CREATE OR REPLACE FUNCTION public\.guard_attendance_notification_write\(\)[\s\S]*?\nEND \$\$;/, 'guard_attendance_notification_write'));
await db.exec(`REVOKE ALL ON FUNCTION public.can_read_attendance_notification(uuid,uuid,text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.can_read_attendance_notification(uuid,uuid,text) TO authenticated;
  CREATE TRIGGER guard_attendance_notification_write BEFORE INSERT OR UPDATE OR DELETE ON public.notifications
    FOR EACH ROW EXECUTE FUNCTION public.guard_attendance_notification_write();
  ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
  CREATE POLICY notifications_store_member ON public.notifications FOR ALL TO authenticated
    USING (public.is_store_admin(store_id) OR EXISTS (SELECT 1 FROM public.store_members m WHERE m.store_id = notifications.store_id
      AND m.user_id = (SELECT auth.uid()) AND m.status = 'approved'))
    WITH CHECK (public.is_store_admin(store_id) OR EXISTS (SELECT 1 FROM public.store_members m WHERE m.store_id = notifications.store_id
      AND m.user_id = (SELECT auth.uid()) AND m.status = 'approved'));`);
await db.exec(extract(notif, /CREATE POLICY visibility_attendance_notification_gate[\s\S]*?;/, 'visibility_attendance_notification_gate'));
await db.exec(extract(notif, /CREATE POLICY attendance_notification_update_gate[\s\S]*?;\n/, 'attendance_notification_update_gate'));
await db.exec(extract(await migration('20261116120000_qr_attendance.sql'), /CREATE OR REPLACE FUNCTION public\.attendance_can_manage_user\([\s\S]*?\n\$\$;/, 'attendance_can_manage_user'));
await db.exec(`REVOKE ALL ON FUNCTION public.attendance_can_manage_user(uuid) FROM PUBLIC, anon, authenticated;
  CREATE FUNCTION public.revoke_attendance_devices_on_resign() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$;`);
await db.exec(extract(await migration('20261117130000_qr_attendance_hardening.sql'),
  /CREATE TRIGGER revoke_attendance_devices_on_resign[\s\S]*?;/, 'revoke_attendance_devices_on_resign trigger'));
await db.exec(await migration('20261204173000_attendance_device_change_approval.sql'));
await db.exec(await migration('20261204181000_attendance_device_notice_followups.sql')); // 퇴사 트리거 함수 최신 정의
// 선행 확인: 20261205210000 없이 이 파일만 적용하면 맨 앞에서 멈춘다.
await rejects(db.exec(await migration(MIGRATION)), '20261205210000_attendance_device_all_stores_approval.sql을 먼저 적용해 주세요', 'precheck: 210000 required');
await db.exec('ROLLBACK');
check((await db.query(`SELECT count(*)::int AS c FROM pg_trigger WHERE tgname LIKE 'track_attendance_device_%'`)).rows[0].c, 0, 'precheck: nothing created');
await db.exec(await migration('20261205210000_attendance_device_all_stores_approval.sql'));
// 개인 숨김 표(20261106092915)가 없어도 맨 앞에서 멈춘다(트리거가 실행 중에 실패해 합류·퇴사가 막히지 않게).
await db.exec('ALTER TABLE public.notification_dismissals RENAME TO notification_dismissals_hidden');
await rejects(db.exec(await migration(MIGRATION)), '20261106092915_notification_personal_dismissals.sql을 먼저 적용해 주세요', 'precheck: dismissals table required');
await db.exec('ROLLBACK');
await db.exec('ALTER TABLE public.notification_dismissals_hidden RENAME TO notification_dismissals');
// 실제 합류 경로.
const autoLink = await migration('20261019_member_employee_auto_link.sql');
const onboarding = await migration('20261022_employee_join_onboarding.sql');
await db.exec(extract(onboarding, /CREATE FUNCTION public\.create_employee_from_join\([\s\S]*?\n\$\$;/, 'create_employee_from_join'));
await db.exec(extract(onboarding, /CREATE OR REPLACE FUNCTION public\.create_employee_on_member_approve\(\)[\s\S]*?\n\$\$;/, 'create_employee_on_member_approve'));
await db.exec(extract(onboarding, /CREATE OR REPLACE FUNCTION public\.resolve_store_member_approval\([\s\S]*?\n\$\$;/, 'resolve_store_member_approval'));
await db.exec(extract(autoLink, /CREATE OR REPLACE FUNCTION public\.approve_store_member\([\s\S]*?\n\$\$;/, 'approve_store_member'));
await db.exec(extract(autoLink, /CREATE TRIGGER trg_member_approve_employee[\s\S]*?;/, 'trg_member_approve_employee'));

// ── 가상 자료 ──
await db.exec(`INSERT INTO auth.users VALUES ${Object.values(U).map(u => `('${u}')`).join(', ')};`);
for (const [sid, owner, name, deleted] of [[S.A, U.oA, 'QA-A 매장', null], [S.N, U.oN, 'QA-새 매장', null],
  [S.Own, U.selfOwner, 'QA-자기 매장', null], [S.D, U.oN, 'QA-지운 매장', '2026-12-01'], [S.A2, U.oA, 'QA-A 2호점', null],
  [S.Own2, U.q8, 'QA-큐팔 매장', null], [S.X, U.oN, 'QA-지울 매장', null], [S.P, U.oN, 'QA-파기할 매장', null], [S.H, U.oN, 'QA-바로 지울 매장', null]]) {
  await db.query('INSERT INTO public.stores VALUES ($1, $2, $3, $4)', [sid, owner, name, deleted]);
}
const member = (user, store, status, extra = {}) => db.query(`INSERT INTO public.store_members(store_id, user_id, status, applicant_name, phone)
  VALUES ($1, $2, $3, $4, $5) RETURNING id`, [store, user, status, extra.name ?? null, extra.phone ?? null]).then(r => r.rows[0].id);
async function employee(user, store, name, { active = true, phone = null } = {}) {
  const eid = id(n++);
  E[`${user}@${store}`] = eid;
  await db.query('INSERT INTO public.employees(id, store_id, user_id, name, phone, is_active) VALUES ($1, $2, $3, $4, $5, $6)', [eid, store, user, name, phone, active]);
  return eid;
}
const approveMember = (user, store) => sys(store === S.N || store === S.D ? U.oN : U.oA,
  `UPDATE public.store_members SET status = 'approved' WHERE store_id = $1 AND user_id = $2`, [store, user]);
async function hireAt(user, store, name) { await member(user, store, 'approved'); return employee(user, store, name); }

for (const [user, name] of [[U.mA, 'A점장'], [U.selfOwner, '자기사장'], [U.p0, '영번'], [U.p1, '일번'], [U.p2, '이번'], [U.p3, '삼번'], [U.p4, '사번'],
  [U.p5, '오번'], [U.p6, '육번'], [U.p7, '칠번'], [U.p8, '팔번'], [U.p9, '구번'], [U.p10, '십번'], [U.p11, '십일번']]) {
  await hireAt(user, S.A, name);
}
await hireAt(U.mN, S.N, 'N점장');
await hireAt(U.p8, S.N, '팔번'); // 7: 처음부터 두 매장
// 10(재직 끝): 처음부터 A·N 재직(q2는 A2도, q8은 자기 매장 Own2 + N).
for (const [user, name] of [[U.q1, '큐일'], [U.q2, '큐이'], [U.q3, '큐삼'], [U.q4, '큐사'], [U.q5, '큐오'], [U.q6, '큐육'], [U.q7, '큐칠']]) {
  await hireAt(user, S.A, name);
  await hireAt(user, S.N, name);
}
await hireAt(U.q2, S.A2, '큐이');
await hireAt(U.q8, S.Own2, '큐팔');
await hireAt(U.q8, S.N, '큐팔');
// 11(삭제 대기 매장 X): r*는 A·X 재직(r4·r7은 N도). 12(멤버 행으로 떠남)·13(개인 숨김)·14(계정 삭제·파기·바로 삭제): A·N/P/H 재직.
for (const [user, name, extra] of [[U.r1, '알일'], [U.r2, '알이'], [U.r3, '알삼'], [U.r4, '알사', S.N], [U.r5, '알오'], [U.r6, '알육'], [U.r7, '알칠', S.N]]) {
  await hireAt(user, S.A, name);
  await hireAt(user, S.X, name);
  if (extra) await hireAt(user, extra, name);
}
for (const [user, name, other] of [[U.m1, '엠일', S.N], [U.m2, '엠이', S.N], [U.k1, '케일', S.N], [U.k2, '케이', S.N],
  [U.z1, '지일', S.N], [U.z2, '지이', S.P], [U.z3, '지삼', S.H]]) {
  await hireAt(user, S.A, name);
  await hireAt(user, other, name);
}
const memberId = async (user, store) => (await db.query('SELECT id FROM public.store_members WHERE store_id = $1 AND user_id = $2', [store, user])).rows[0].id;
await db.query('INSERT INTO private.store_managers VALUES ($1, $2, $3, $4), ($5, $6, $7, $8)',
  [S.A, await memberId(U.mA, S.A), E[`${U.mA}@${S.A}`], U.mA, S.N, await memberId(U.mN, S.N), E[`${U.mN}@${S.N}`], U.mN]);

const register = (user, label = '폰') => as(user, 'SELECT public.register_attendance_device($1) AS r', [label]).then(r => r.rows[0].r);
const approve = (user, deviceId) => as(user, 'SELECT public.approve_attendance_device($1)', [deviceId]);
const revoke = (user, deviceId) => as(user, 'SELECT public.revoke_attendance_device($1, $2)', [deviceId, '승인하지 않음']);
const statusOf = deviceId => db.query('SELECT status FROM public.attendance_devices WHERE id = $1', [deviceId]).then(r => r.rows[0]?.status);
const key = deviceId => `attendance_device_changed:${deviceId}`;
const noticeAt = (deviceId, store) => db.query(`SELECT title, message, attendance_employee_id AS emp, resolved_at IS NOT NULL AS resolved, is_read
  FROM public.notifications WHERE dedupe_key = $1 AND store_id = $2`, [key(deviceId), store]).then(r => r.rows[0] ?? null);
const storeNotices = (store, user) => db.query(`SELECT n.dedupe_key, n.title FROM public.notifications n JOIN public.employees e ON e.id = n.attendance_employee_id
  WHERE n.store_id = $1 AND e.user_id = $2 ORDER BY n.title`, [store, user]).then(rows);
const visibleKeys = user => as(user, `SELECT dedupe_key FROM public.notifications WHERE type = 'attendance_device_changed' ORDER BY dedupe_key`)
  .then(r => r.rows.map(x => x.dedupe_key));
const sees = async (user, deviceId) => (await visibleKeys(user)).includes(key(deviceId));
const pendingRow = (user, store, deviceId) => as(user, 'SELECT device_id, can_approve FROM public.list_pending_attendance_devices($1)', [store])
  .then(r => r.rows.find(x => x.device_id === deviceId) ?? null);
const ageRequests = user => db.query(`UPDATE public.attendance_devices SET requested_at = requested_at - interval '2 days' WHERE user_id = $1`, [user]);
const snapshotA = () => db.query(`SELECT dedupe_key, title, resolved_at IS NOT NULL AS resolved, is_read FROM public.notifications
  WHERE store_id = $1 ORDER BY dedupe_key`, [S.A]).then(rows);
const registered = (who, name) => ({ title: '출퇴근 휴대폰이 등록돼 있어요', message: `${name}님의 출퇴근 휴대폰이 등록돼 있어요`, emp: E[`${who}@${S.N}`], resolved: false, is_read: false });
const waiting = (who, name) => ({ title: '출퇴근 휴대폰 승인을 기다려요', message: `${name}님이 새 휴대폰으로 출퇴근하려고 해요. 승인해 주세요`, emp: E[`${who}@${S.N}`], resolved: false, is_read: false });

// ── 직전 상태: 켜진 휴대폰이 있어도 새 매장 합류에 알림이 없었다(고치려는 경로) ──
const d0 = (await register(U.p0, 'QA-영번 폰')).device_id;
await member(U.p0, S.N, 'pending');
await employee(U.p0, S.N, '영번');
await approveMember(U.p0, S.N);
check(await noticeAt(d0, S.N), null, 'before: join gave the new store no device notice');

await db.exec(await migration(MIGRATION));
await db.exec(await migration(MIGRATION)); // 재실행해도 같은 결과
check(await noticeAt(d0, S.N), null, 'no retroactive notice for people who already joined');

// ── 1. 켜진 휴대폰 + 새 매장 합류(두 순서) ──
const d1 = (await register(U.p1, 'QA-일번 폰')).device_id;
const aBefore1 = await snapshotA();
await member(U.p1, S.N, 'pending');
await employee(U.p1, S.N, '일번'); // 직원 연결 먼저(멤버는 아직 대기)
check(await noticeAt(d1, S.N), null, '1: linked employee with pending member → no notice yet');
await approveMember(U.p1, S.N); // 마지막 조각: 멤버 승인
check(await noticeAt(d1, S.N), registered(U.p1, '일번'), '1: member approval completes join → registered notice');
check([await sees(U.oN, d1), await sees(U.mN, d1), await sees(U.p1, d1), await sees(U.oA, d1)], [true, true, false, true],
  '1: new store owner/manager read it, employee does not (owner A still reads own store notice)');
check(await snapshotA(), aBefore1, '1: other store notices unchanged');
const d2 = (await register(U.p2, 'QA-이번 폰')).device_id;
await member(U.p2, S.N, 'approved'); // 멤버 승인 먼저(직원 행 없음)
check(await noticeAt(d2, S.N), null, '1: approved member without employee row → no notice yet');
await employee(U.p2, S.N, '이번'); // 마지막 조각: 직원 행
check(await noticeAt(d2, S.N), registered(U.p2, '이번'), '1: employee row completes join → registered notice');
check(await sees(U.mN, d2), true, '1: manager reads it (member-first order)');
check((await storeNotices(S.N, U.p2)).length, 1, '1: exactly one notice for the new store');

// ── 2. 승인 대기 + 새 매장 합류 ──
const d3old = (await register(U.p3, 'QA-삼번 첫 폰')).device_id;
await revoke(U.oA, d3old); // 쓰던 폰 해제 → 다음 등록은 바꾸기(승인 대기)
await ageRequests(U.p3);
const d3 = (await register(U.p3, 'QA-삼번 새 폰')).device_id;
check(await statusOf(d3), 'pending', '2: change waits for approval');
await member(U.p3, S.N, 'pending');
await employee(U.p3, S.N, '삼번');
await approveMember(U.p3, S.N);
check(await noticeAt(d3, S.N), waiting(U.p3, '삼번'), '2: new store gets approval request notice');
check((await storeNotices(S.N, U.p3)).map(x => x.title), ['출퇴근 휴대폰 승인을 기다려요'], '2: no registered notice without an active phone');
check(await sees(U.oN, d3), true, '2: new store owner reads approval request');
await approve(U.oA, d3);
check(await statusOf(d3), 'pending', '2: not active before the new store approves');
await approve(U.oN, d3);
check(await statusOf(d3), 'active', '2: all stores approved → active');
check([(await noticeAt(d3, S.A)).resolved, (await noticeAt(d3, S.N)).resolved], [true, true], '2: approval notices resolved');

// ── 3. 켜진 기기 + 대기 기기 둘 다 ──
const d4old = (await register(U.p4, 'QA-사번 첫 폰')).device_id;
await ageRequests(U.p4);
const d4 = (await register(U.p4, 'QA-사번 새 폰')).device_id;
await member(U.p4, S.N, 'pending');
await employee(U.p4, S.N, '사번');
await approveMember(U.p4, S.N);
check([await noticeAt(d4old, S.N), await noticeAt(d4, S.N)], [registered(U.p4, '사번'), waiting(U.p4, '사번')], '3: both notices at the new store');
await approve(U.oA, d4);
await approve(U.oN, d4);
check(await statusOf(d4), 'active', '3: pending phone activated');
check([(await noticeAt(d4old, S.A)).resolved, (await noticeAt(d4old, S.N)).resolved], [true, true], '3: old phone notices resolved everywhere');
check([await sees(U.oN, d4old), await sees(U.mN, d4old)], [false, false], '3: old phone notice hidden at the new store');

// ── 4. 본인이 사장인 매장·기기 없음·해제된 기기뿐 ──
const dSelf = (await register(U.selfOwner, 'QA-자기사장 폰')).device_id;
await employee(U.selfOwner, S.Own, '자기사장'); // 사장 본인 매장(멤버 행 없이도 사장은 승인된 것으로 본다)
check(await noticeAt(dSelf, S.Own), null, '4: own store gets no notice');
await member(U.p5, S.N, 'pending');
await employee(U.p5, S.N, '오번');
await approveMember(U.p5, S.N);
check(await storeNotices(S.N, U.p5), [], '4: no device → no notice');
const d6 = (await register(U.p6, 'QA-육번 폰')).device_id;
await revoke(U.oA, d6);
await member(U.p6, S.N, 'pending');
await employee(U.p6, S.N, '육번');
await approveMember(U.p6, S.N);
check(await storeNotices(S.N, U.p6), [], '4: revoked device only → no notice');

// ── 5. 멤버 대기면 없음 → 승인되는 순간. 지운 매장은 없음 ──
const d7 = (await register(U.p7, 'QA-칠번 폰')).device_id;
await member(U.p7, S.N, 'pending');
await employee(U.p7, S.N, '칠번');
check(await noticeAt(d7, S.N), null, '5: pending member → no notice');
await approveMember(U.p7, S.N);
check(await noticeAt(d7, S.N), registered(U.p7, '칠번'), '5: notice at the moment of approval');
// 삭제 대기 매장에는 쓰기 감시로 멤버·직원 행을 넣을 수 없다. 감시를 통과하는 유일한 경로(파기 중 rattle.store_purge=on)로 넣어도
// 합류 트리거는 활성 매장이 아니라 알림을 남기지 않는다.
await rejects(member(U.p7, S.D, 'approved'), 'STORE_DELETED', '5: deleted store refuses member rows');
E[`${U.p7}@${S.D}`] = id(n++);
await db.transaction(async tx => {
  await tx.exec("SET LOCAL rattle.store_purge = 'on'");
  await tx.query(`INSERT INTO public.store_members(store_id, user_id, status) VALUES ($1, $2, 'approved')`, [S.D, U.p7]);
  await tx.query('INSERT INTO public.employees(id, store_id, user_id, name) VALUES ($1, $2, $3, $4)', [E[`${U.p7}@${S.D}`], S.D, U.p7, '칠번']);
});
check(await noticeAt(d7, S.D), null, '5: deleted store gets no notice');

// ── 6. 재입사: 닫힌 알림을 다시 연다. 다른 칸 수정은 다시 열지 않는다. 열린 알림은 읽음 유지 ──
await db.query('UPDATE public.employees SET is_active = false WHERE id = $1', [E[`${U.p1}@${S.N}`]]); // N 퇴사(A는 재직 → 기기 유지)
check([await statusOf(d1), (await noticeAt(d1, S.N)).resolved], ['active', true], '6: resign at N resolves N notice, phone kept (still at A)');
await db.query('UPDATE public.employees SET is_active = true WHERE id = $1', [E[`${U.p1}@${S.N}`]]); // 재입사
check(await noticeAt(d1, S.N), registered(U.p1, '일번'), '6: rehire reopens the notice');
check(await sees(U.mN, d1), true, '6: manager reads it again');
await db.query(`UPDATE public.notifications SET resolved_at = now(), is_read = true WHERE dedupe_key = $1 AND store_id = $2`, [key(d1), S.N]);
await db.query(`UPDATE public.employees SET hourly_wage = 11000, name = '일번님' WHERE id = $1`, [E[`${U.p1}@${S.N}`]]);
await db.query('UPDATE public.employees SET is_active = true, user_id = $2 WHERE id = $1', [E[`${U.p1}@${S.N}`], U.p1]); // 같은 값을 다시 보냄
check((await noticeAt(d1, S.N)).resolved, true, '6: wage/name edit or same-value update does not reopen');
await db.query(`UPDATE public.notifications SET resolved_at = NULL, is_read = true WHERE dedupe_key = $1 AND store_id = $2`, [key(d1), S.N]);
await db.query('SELECT private.notify_attendance_device_on_join($1, $2)', [S.N, U.p1]); // 합류 처리가 다시 불려도
check([(await noticeAt(d1, S.N)).resolved, (await noticeAt(d1, S.N)).is_read], [false, true], '6: open notice untouched (read state kept)');
// 멤버 승인이 풀리면(직원 행은 활성) 그 매장 알림이 닫히고, 다시 승인되면 안 읽은 채로 다시 열린다.
await sys(U.oN, `UPDATE public.store_members SET status = 'pending' WHERE store_id = $1 AND user_id = $2`, [S.N, U.p1]);
check([(await noticeAt(d1, S.N)).resolved, await sees(U.mN, d1)], [true, false], '6: member approval revoked → that store notice closed');
await approveMember(U.p1, S.N);
check(await noticeAt(d1, S.N), registered(U.p1, '일번님'), '6: member re-approved → reopened unread');

// ── 7. 승인은 재직 기간에 묶인다: 재직이 이어지는 동안은 유지, 퇴사 후 재입사하면 이 매장 승인 기록이 지워져 다시 승인해야 켜진다 ──
const approvalStores = deviceId => db.query('SELECT store_id FROM private.attendance_device_store_approvals WHERE device_id = $1 ORDER BY store_id', [deviceId])
  .then(r => r.rows.map(x => x.store_id));
const d8old = (await register(U.p8, 'QA-팔번 첫 폰')).device_id;
await ageRequests(U.p8);
const d8 = (await register(U.p8, 'QA-팔번 새 폰')).device_id;
await approve(U.oN, d8); // N 승인, A 대기
check([await statusOf(d8), (await noticeAt(d8, S.N)).resolved, await approvalStores(d8)], ['pending', true, [S.N]], '7: N approved, still waiting for A');
// 재직이 이어지는 동안(전이 없음): 급여·이름 수정, 같은 값 다시 보내기 → 승인 기록·닫힌 알림 그대로.
await db.query(`UPDATE public.employees SET hourly_wage = 12000, name = '팔번' WHERE id = $1`, [E[`${U.p8}@${S.N}`]]);
await db.query('UPDATE public.employees SET is_active = true, user_id = $2 WHERE id = $1', [E[`${U.p8}@${S.N}`], U.p8]);
check([await approvalStores(d8), (await noticeAt(d8, S.N)).resolved], [[S.N], true], '7: continuing employment keeps the approval record');
// N 퇴사 → 재입사(재직 다시 시작).
await db.query('UPDATE public.employees SET is_active = false WHERE id = $1', [E[`${U.p8}@${S.N}`]]);
check([await statusOf(d8), await approvalStores(d8)], ['pending', [S.N]], '7: resign at N alone keeps the request (still at A)');
await db.query('UPDATE public.employees SET is_active = true WHERE id = $1', [E[`${U.p8}@${S.N}`]]);
check(await approvalStores(d8), [], '7: rehire at N clears the old-tenure approval');
check(await noticeAt(d8, S.N), waiting(U.p8, '팔번'), '7: approval request reopened at N');
check(await noticeAt(d8old, S.N), registered(U.p8, '팔번'), '7: active phone notice reopened on rehire');
check(await sees(U.oN, d8), true, '7: N owner reads the reopened request');
await approve(U.oA, d8);
check(await statusOf(d8), 'pending', '7: other store approval alone does not activate');
check((await pendingRow(U.oN, S.N, d8))?.can_approve, true, '7: N must approve again');
await approve(U.oN, d8); // N 다시 승인 → 모두 승인돼 켜짐
check(await statusOf(d8), 'active', '7: re-approved by N → active');
// 한 거래에서 퇴사·재입사·멤버 재승인(두 트리거 모두 불림) → 결과 같음(멱등).
const d8c = await (async () => { await ageRequests(U.p8); return (await register(U.p8, 'QA-팔번 세 번째 폰')).device_id; })();
await approve(U.oN, d8c);
check(await approvalStores(d8c), [S.N], '7: N approved the next request');
await db.transaction(async tx => {
  await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [U.oN]);
  await tx.query('UPDATE public.employees SET is_active = false WHERE id = $1', [E[`${U.p8}@${S.N}`]]);
  await tx.query('UPDATE public.employees SET is_active = true WHERE id = $1', [E[`${U.p8}@${S.N}`]]);
  await tx.query(`UPDATE public.store_members SET status = 'pending' WHERE store_id = $1 AND user_id = $2`, [S.N, U.p8]);
  await tx.query(`UPDATE public.store_members SET status = 'approved' WHERE store_id = $1 AND user_id = $2`, [S.N, U.p8]);
});
check([await approvalStores(d8c), await noticeAt(d8c, S.N)], [[], waiting(U.p8, '팔번')], '7: employee + member triggers in one transaction → same result');
check((await db.query('SELECT count(*)::int AS c FROM public.notifications WHERE dedupe_key = $1', [key(d8c)])).rows[0].c, 2, '7: one notice per store (A, N)');
// 다른 매장(A)의 승인 기록은 N 재입사로 지워지지 않는다.
await approve(U.oA, d8c);
check([await statusOf(d8c), await approvalStores(d8c)], ['pending', [S.A]], '7: A approved, N cleared → still pending');
await db.query('UPDATE public.employees SET is_active = false WHERE id = $1', [E[`${U.p8}@${S.N}`]]);
await db.query('UPDATE public.employees SET is_active = true WHERE id = $1', [E[`${U.p8}@${S.N}`]]);
check(await approvalStores(d8c), [S.A], '7: rehire at N keeps other store approvals');
await approve(U.oN, d8c);
check(await statusOf(d8c), 'active', '7: N approval completes → active');

// ── 8. 실제 합류 RPC ──
// resolve_store_member_approval(새 직원): create_employee_from_join이 INSERT, 이어서 멤버 승인.
const d9 = (await register(U.p9, 'QA-구번 폰')).device_id;
const m9 = await member(U.p9, S.N, 'pending', { name: '구번', phone: '01012345609' });
const r9 = (await sys(U.oN, 'SELECT * FROM public.resolve_store_member_approval($1, NULL)', [m9])).rows[0];
E[`${U.p9}@${S.N}`] = r9.employee_id;
check(await noticeAt(d9, S.N), registered(U.p9, '구번'), '8: resolve_store_member_approval (new employee) → notice');
// approve_store_member: 멤버 승인 트리거가 같은 이름·번호의 미연결 직원 행에 user_id를 연결(퇴사 트리거와 같은 UPDATE, 순서 확인).
const d10 = (await register(U.p10, 'QA-십번 폰')).device_id;
const e10 = await employee(null, S.N, '십번', { phone: '01012345610' });
E[`${U.p10}@${S.N}`] = e10;
const m10 = await member(U.p10, S.N, 'pending', { name: '십번', phone: '01012345610' });
await sys(U.oN, 'SELECT * FROM public.approve_store_member($1)', [m10]);
check((await db.query('SELECT user_id FROM public.employees WHERE id = $1', [e10])).rows[0].user_id, U.p10, '8: approve_store_member linked the employee row');
check(await noticeAt(d10, S.N), registered(U.p10, '십번'), '8: link via member approval → notice stays open (runs after resign trigger)');
// resolve_store_member_approval(재입사): UPDATE employees SET user_id, is_active=true → 멤버 승인.
const d11 = (await register(U.p11, 'QA-십일번 폰')).device_id;
const e11 = await employee(U.p11, S.N, '십일번', { active: false, phone: '01012345611' });
const m11 = await member(U.p11, S.N, 'pending', { name: '십일번', phone: '01012345611' });
await sys(U.oN, 'SELECT * FROM public.resolve_store_member_approval($1, $2)', [m11, e11]);
check(await noticeAt(d11, S.N), registered(U.p11, '십일번'), '8: resolve_store_member_approval (rehire) → notice');
await rejects(sys(U.p5, 'SELECT * FROM public.approve_store_member($1)', [m11]), '승인할 권한이 없습니다', '8: non-admin approval still refused (unchanged)');

// ── 10. 재직이 끝나 필요한 매장이 줄었을 때(2차 교차검증 MEDIUM) ──
const pendingOf = async (user, label) => { await register(user, `${label} 첫 폰`); await ageRequests(user); return (await register(user, `${label} 새 폰`)).device_id; };
const waitingAt = (who, store, name) => ({ title: '출퇴근 휴대폰 승인을 기다려요', message: `${name}님이 새 휴대폰으로 출퇴근하려고 해요. 승인해 주세요`,
  emp: E[`${who}@${store}`], resolved: false, is_read: false });
// 10a. A 승인 → N 퇴사: 남은 A가 이미 승인 → A 알림 다시 열림, A가 한 번 더 누르면 켜짐. 떠난 N 알림은 닫힌 채.
const q1p = await pendingOf(U.q1, 'QA-큐일');
await approve(U.oA, q1p);
check([await statusOf(q1p), (await noticeAt(q1p, S.A)).resolved], ['pending', true], '10a: A approved, waiting for N');
await db.query('UPDATE public.employees SET is_active = false WHERE id = $1', [E[`${U.q1}@${S.N}`]]);
check(await noticeAt(q1p, S.A), waitingAt(U.q1, S.A, '큐일'), '10a: leaving N reopens A request');
check([await sees(U.oA, q1p), await sees(U.mA, q1p), await sees(U.q1, q1p)], [true, true, false], '10a: A owner/manager read it, employee does not');
check((await noticeAt(q1p, S.N)).resolved, true, '10a: left store notice stays resolved');
check((await pendingRow(U.oA, S.A, q1p))?.can_approve, true, '10a: A can approve again');
check(await statusOf(q1p), 'pending', '10a: server does not activate by itself');
await approve(U.mA, q1p);
check([await statusOf(q1p), (await noticeAt(q1p, S.A)).resolved], ['active', true], '10a: second press activates, notice resolved');
// 10b. 남은 매장 중 아직 승인 안 한 곳(A2)이 있으면 다시 열지 않음.
const q2p = await pendingOf(U.q2, 'QA-큐이');
await approve(U.mA, q2p); // 점장: A만
await db.query(`UPDATE public.notifications SET is_read = true WHERE dedupe_key = $1 AND store_id = $2`, [key(q2p), S.A2]);
await db.query('UPDATE public.employees SET is_active = false WHERE id = $1', [E[`${U.q2}@${S.N}`]]);
check([(await noticeAt(q2p, S.A)).resolved, (await noticeAt(q2p, S.A2)).resolved, (await noticeAt(q2p, S.A2)).is_read], [true, false, true],
  '10b: A2 still to approve → A not reopened, A2 notice untouched');
check(await statusOf(q2p), 'pending', '10b: still pending');
// 10c. 재직이 모두 끝나면 기기 해제·열린 알림 없음.
const q3p = await pendingOf(U.q3, 'QA-큐삼');
await approve(U.oA, q3p);
await db.query('UPDATE public.employees SET is_active = false WHERE id = $1', [E[`${U.q3}@${S.N}`]]); // A 다시 열림
await db.query('UPDATE public.employees SET is_active = false WHERE id = $1', [E[`${U.q3}@${S.A}`]]); // 모두 끝
check(await statusOf(q3p), 'revoked', '10c: all employment ended → device revoked');
check((await db.query(`SELECT count(*)::int AS c FROM public.notifications n JOIN public.employees e ON e.id = n.attendance_employee_id
  WHERE e.user_id = $1 AND n.resolved_at IS NULL`, [U.q3])).rows[0].c, 0, '10c: no open notice left');
// 10d. 대기 기기가 없으면 아무 일 없음.
const q4d = (await register(U.q4, 'QA-큐사 폰')).device_id;
const q4Before = await noticeAt(q4d, S.A);
await db.query('UPDATE public.employees SET is_active = false WHERE id = $1', [E[`${U.q4}@${S.N}`]]);
check([await noticeAt(q4d, S.A), await statusOf(q4d)], [q4Before, 'active'], '10d: no pending device → nothing changes');
// 10e. 멤버 승인이 풀리는 경로: 멤버 행 삭제 / 상태 변경.
const q5p = await pendingOf(U.q5, 'QA-큐오');
await approve(U.oA, q5p);
await sys(U.oN, 'DELETE FROM public.store_members WHERE store_id = $1 AND user_id = $2', [S.N, U.q5]);
check(await noticeAt(q5p, S.A), waitingAt(U.q5, S.A, '큐오'), '10e: member row deleted at N → A request reopened');
const q6p = await pendingOf(U.q6, 'QA-큐육');
await approve(U.oA, q6p);
await sys(U.oN, `UPDATE public.store_members SET status = 'rejected' WHERE store_id = $1 AND user_id = $2`, [S.N, U.q6]);
check(await noticeAt(q6p, S.A), waitingAt(U.q6, S.A, '큐육'), '10e: member status leaves approved at N → A request reopened');
// 10f. 직원 행 삭제.
const q7p = await pendingOf(U.q7, 'QA-큐칠');
await approve(U.oA, q7p);
await db.query('DELETE FROM public.employees WHERE id = $1', [E[`${U.q7}@${S.N}`]]);
check(await noticeAt(q7p, S.A), waitingAt(U.q7, S.A, '큐칠'), '10f: employee row deleted at N → A request reopened');
// 10g. 필요한 매장이 0곳(본인 매장만 남음): 그대로 둔다(다시 등록하면 바로 켜짐).
const q8p = await pendingOf(U.q8, 'QA-큐팔');
await db.query('UPDATE public.employees SET is_active = false WHERE id = $1', [E[`${U.q8}@${S.N}`]]);
check([await statusOf(q8p), await noticeAt(q8p, S.Own2)], ['pending', null], '10g: only own store left → stays pending, no notice');
await ageRequests(U.q8);
check((await register(U.q8, 'QA-큐팔 다시')).status, 'active', '10g: re-register activates immediately');
// 10h. 일반 수정(급여·이름)에는 돌지 않는다.
check((await db.query(`SELECT count(*)::int AS c FROM pg_trigger t WHERE t.tgname = 'track_attendance_device_leave'
  AND pg_get_triggerdef(t.oid) LIKE '%UPDATE OF user_id, is_active, store_id%'`)).rows[0].c, 1, '10h: employee leave trigger limited to user_id/is_active/store_id');

// ── 11. 삭제 대기 매장이 있을 때(3차 교차검증 HIGH): 알림 쓰기 감시(STORE_DELETED)에 걸려 퇴사·승인·다시 등록·거절이 막히지 않는다 ──
const pendingOf2 = async (user, label) => { await register(user, `${label} 첫 폰`); await ageRequests(user); return (await register(user, `${label} 새 폰`)).device_id; };
const r1d = (await register(U.r1, 'QA-알일 폰')).device_id; // 처음 등록 → A·X에 '등록됐어요'
const r2p = await pendingOf2(U.r2, 'QA-알이');
const r3p = await pendingOf2(U.r3, 'QA-알삼');
const r4p = await pendingOf2(U.r4, 'QA-알사');
const r5p = await pendingOf2(U.r5, 'QA-알오');
const r6p = await pendingOf2(U.r6, 'QA-알육');
const r7p = await pendingOf2(U.r7, 'QA-알칠');
await approve(U.oA, r7p); // 삭제 전 A 승인(남은 N을 기다림)
check([(await noticeAt(r1d, S.X))?.resolved, (await noticeAt(r2p, S.X))?.resolved], [false, false], '11: X notices exist before deletion');
await db.query(`UPDATE public.stores SET deleted_at = now() WHERE id = $1`, [S.X]); // X 삭제 대기
await rejects(db.query(`UPDATE public.notifications SET is_read = true WHERE store_id = $1`, [S.X]), 'STORE_DELETED', '11: guard really blocks X notice writes');
// (c) 다른 매장(X)이 삭제 대기인 동안 A에서 퇴사 처리 → 재직이 모두 끝나 기기 해제, A 알림만 닫힘.
await sys(U.oA, 'UPDATE public.employees SET is_active = false WHERE id = $1', [E[`${U.r1}@${S.A}`]]);
check([await statusOf(r1d), (await noticeAt(r1d, S.A)).resolved, (await noticeAt(r1d, S.X)).resolved], ['revoked', true, false],
  '11c: resign at A works, device revoked, X notice left as is');
check(await sees(U.oN, r1d), false, '11c: X notice hidden while X is pending deletion');
// (a) A 승인 → X는 필요한 매장에서 빠져 바로 켜짐.
await approve(U.oA, r2p);
check([await statusOf(r2p), (await noticeAt(r2p, S.A)).resolved, (await noticeAt(r2p, S.X)).resolved], ['active', true, false], '11a: approve works, X notice left');
// (b) 다시 등록(앞 요청 대체).
await ageRequests(U.r3);
const r3again = await register(U.r3, 'QA-알삼 다시');
check([r3again.status, await statusOf(r3p), (await noticeAt(r3p, S.A)).resolved, (await noticeAt(r3again.device_id, S.A))?.resolved],
  ['pending', 'revoked', true, false], '11b: re-register works');
// 일부 승인(N) → 아직 대기, 전부 승인(A) → 켜짐.
await approve(U.mN, r4p);
check([await statusOf(r4p), (await noticeAt(r4p, S.N)).resolved, (await noticeAt(r4p, S.A)).resolved], ['pending', true, false], '11: partial approval works');
await approve(U.mA, r4p);
check([await statusOf(r4p), (await noticeAt(r4p, S.X)).resolved], ['active', false], '11: full approval works');
// 거절.
await revoke(U.oA, r5p);
check([await statusOf(r5p), (await noticeAt(r5p, S.A)).resolved], ['revoked', true], '11: reject works');
// 합류.
await hireAt(U.r6, S.N, '알육');
check(await noticeAt(r6p, S.N), { ...waiting(U.r6, '알육') }, '11: join works, new store gets the request');
// 삭제 대기 매장의 멤버 행 삭제(쓰기 감시는 INSERT·UPDATE에만 걸려 DELETE는 지나간다, 서버 쪽 정리 경로): 그 매장 알림은 건드리지 않는다.
await db.query('DELETE FROM public.store_members WHERE store_id = $1 AND user_id = $2', [S.X, U.r2]);
check((await noticeAt(r2p, S.X)).resolved, false, '11: member row removed at pending-deletion X works, X notice left');
// 재직 끝(멤버 행 삭제): N 알림 닫힘, 남은 A(이미 승인)가 다시 열림. X는 그대로.
await sys(U.oN, 'DELETE FROM public.store_members WHERE store_id = $1 AND user_id = $2', [S.N, U.r7]);
check([(await noticeAt(r7p, S.N)).resolved, (await noticeAt(r7p, S.A)).resolved, (await noticeAt(r7p, S.X)).resolved], [true, false, false],
  '11: leave works, A reopened');
await approve(U.oA, r7p);
check(await statusOf(r7p), 'active', '11: A presses again → active');

// ── 12. 멤버 행 쪽으로 매장을 떠나면 그 매장 알림을 닫는다(3차 교차검증 MEDIUM) ──
const m1p = await pendingOf2(U.m1, 'QA-엠일');
check(await sees(U.oN, m1p), true, '12: N owner sees the request');
await sys(U.oN, 'DELETE FROM public.store_members WHERE store_id = $1 AND user_id = $2', [S.N, U.m1]); // 직원 행은 활성인 채
check([(await noticeAt(m1p, S.N)).resolved, await sees(U.oN, m1p), (await noticeAt(m1p, S.A)).resolved], [true, false, false],
  '12: member row deleted → N request closed, A untouched');
await approve(U.oA, m1p);
check(await statusOf(m1p), 'active', '12: A alone activates (N no longer required)');
const m2d = (await register(U.m2, 'QA-엠이 폰')).device_id; // 처음 등록 → N에 '등록됐어요'
check((await noticeAt(m2d, S.N)).resolved, false, '12: first registration notice open at N');
// 트리거 경로만 확인한다. 실제 DB는 clear_rejected_member_identity(20261204160000)가 approved → rejected를 막고, 앱의 실제 경로는 멤버 행 DELETE다(위 m1).
await sys(U.oN, `UPDATE public.store_members SET status = 'rejected' WHERE store_id = $1 AND user_id = $2`, [S.N, U.m2]);
check([(await noticeAt(m2d, S.N)).resolved, (await noticeAt(m2d, S.A)).resolved], [true, false], '12: member approval revoked → active phone notice closed at N only');
await approveMember(U.m2, S.N);
check(await noticeAt(m2d, S.N), registered(U.m2, '엠이'), '12: re-approved at N → reopened as registered');

// ── 13. 다시 연 알림은 개인 숨김을 지워 다시 보이게 한다(3차 교차검증 LOW) ──
const noticeId = (deviceId, store) => db.query('SELECT id FROM public.notifications WHERE dedupe_key = $1 AND store_id = $2', [key(deviceId), store]).then(r => r.rows[0].id);
const dismiss = async (user, deviceId, store) => db.query('INSERT INTO public.notification_dismissals(user_id, notification_id, store_id) VALUES ($1, $2, $3)',
  [user, await noticeId(deviceId, store), store]);
const dismissed = (user, deviceId, store) => db.query(`SELECT count(*)::int AS c FROM public.notification_dismissals d JOIN public.notifications n ON n.id = d.notification_id
  WHERE d.user_id = $1 AND n.dedupe_key = $2 AND n.store_id = $3`, [user, key(deviceId), store]).then(r => r.rows[0].c);
const k1first = (await register(U.k1, 'QA-케일 첫 폰')).device_id;
await ageRequests(U.k1);
const k1p = (await register(U.k1, 'QA-케일 새 폰')).device_id;
await approve(U.oA, k1p);
await dismiss(U.oA, k1p, S.A);
await dismiss(U.mA, k1first, S.A); // 다른 알림의 숨김
await db.query('UPDATE public.employees SET is_active = false WHERE id = $1', [E[`${U.k1}@${S.N}`]]); // 재직 끝 → A 다시 열림
check([(await noticeAt(k1p, S.A)).resolved, await dismissed(U.oA, k1p, S.A), await dismissed(U.mA, k1first, S.A)], [false, 0, 1],
  '13: leave reopen clears the dismissal of that notice only');
const k2d = (await register(U.k2, 'QA-케이 폰')).device_id;
await dismiss(U.mN, k2d, S.N);
await db.query('UPDATE public.employees SET is_active = false WHERE id = $1', [E[`${U.k2}@${S.N}`]]);
await db.query('UPDATE public.employees SET is_active = true WHERE id = $1', [E[`${U.k2}@${S.N}`]]); // 재입사 → 다시 열림
check([(await noticeAt(k2d, S.N)).resolved, await dismissed(U.mN, k2d, S.N)], [false, 0], '13: join reopen clears the dismissal');

// ── 14. 계정 삭제·매장 파기·삭제 대기 아닌 매장 바로 삭제가 오류 없이 끝난다(실제 외래 키·게시판 제약·쓰기 감시) ──
const z1p = await pendingOf2(U.z1, 'QA-지일');
await approve(U.oA, z1p);
const z1emps = [E[`${U.z1}@${S.A}`], E[`${U.z1}@${S.N}`]];
await db.query('DELETE FROM auth.users WHERE id = $1', [U.z1]);
check([(await db.query('SELECT count(*)::int AS c FROM public.attendance_devices WHERE user_id = $1', [U.z1])).rows[0].c,
  (await db.query('SELECT count(*)::int AS c FROM public.notifications WHERE attendance_employee_id = ANY($1::uuid[]) AND resolved_at IS NULL', [z1emps])).rows[0].c,
  (await db.query('SELECT count(*)::int AS c FROM public.employees WHERE id = ANY($1::uuid[]) AND user_id IS NULL', [z1emps])).rows[0].c],
  [0, 0, 2], '14: account deletion ends cleanly (devices gone, employee rows unlinked, no open notices)');
const z2p = await pendingOf2(U.z2, 'QA-지이');
await approve(U.oA, z2p);
await db.query(`UPDATE public.stores SET deleted_at = now() WHERE id = $1`, [S.P]);
await db.transaction(async tx => {
  await tx.exec("SET LOCAL rattle.store_purge = 'on'");
  await tx.query('DELETE FROM public.stores WHERE id = $1', [S.P]);
});
check([(await noticeAt(z2p, S.A)).resolved, (await db.query('SELECT count(*)::int AS c FROM private.attendance_device_store_approvals WHERE store_id = $1', [S.P])).rows[0].c],
  [false, 0], '14: purge ends cleanly, remaining store A request reopened');
await approve(U.oA, z2p);
check(await statusOf(z2p), 'active', '14: after purge A activates');
const z3p = await pendingOf2(U.z3, 'QA-지삼');
await approve(U.oA, z3p);
await db.query('DELETE FROM public.stores WHERE id = $1', [S.H]); // 삭제 대기 없이 바로 삭제(빈 매장 즉시 삭제 경로)
check([(await noticeAt(z3p, S.A)).resolved, (await db.query('SELECT count(*)::int AS c FROM public.notifications WHERE store_id = $1', [S.H])).rows[0].c],
  [false, 0], '14: direct store delete ends cleanly, A request reopened');

// ── 9. 권한·search_path·트리거·재실행 ──
check((await db.query(`SELECT p.proname, has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
    has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth, has_function_privilege('service_role', p.oid, 'EXECUTE') AS service,
    p.prosecdef AS definer, coalesce((SELECT bool_or(c LIKE 'search_path=%') FROM unnest(p.proconfig) c), false) AS pinned
  FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
  WHERE ns.nspname = 'private' AND p.proname IN ('notify_attendance_device_on_join', 'attendance_device_join_from_employee', 'attendance_device_join_from_member',
    'reopen_attendance_device_request_on_leave', 'attendance_device_leave_from_employee', 'attendance_device_leave_from_member')
  ORDER BY p.proname`)).rows, ['attendance_device_join_from_employee', 'attendance_device_join_from_member', 'attendance_device_leave_from_employee',
    'attendance_device_leave_from_member', 'notify_attendance_device_on_join', 'reopen_attendance_device_request_on_leave']
  .map(proname => ({ proname, anon: false, auth: false, service: false, definer: true, pinned: true })), '9: private functions: no client EXECUTE, DEFINER, search_path');
await rejects(as(U.oN, 'SELECT private.notify_attendance_device_on_join($1, $2)', [S.N, U.p5]), 'permission denied', '9: client cannot call the helper');
const triggerSnapshot = async () => (await db.query(`SELECT t.tgrelid::regclass::text AS tbl, t.tgname, md5(pg_get_triggerdef(t.oid)) AS def
  FROM pg_trigger t WHERE t.tgname LIKE 'track_attendance_device_%' ORDER BY 1, 2`)).rows;
const triggers = await triggerSnapshot();
check(triggers.map(t => [t.tbl, t.tgname]), ['employees', 'store_members'].flatMap(tbl => ['track_attendance_device_join', 'track_attendance_device_join_insert',
  'track_attendance_device_leave', 'track_attendance_device_leave_delete'].map(name => [tbl, name])), '9: eight triggers');
check((await db.query(`SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.employees'::regclass AND NOT tgisinternal
  AND tgname IN ('revoke_attendance_devices_on_resign', 'track_attendance_device_join', 'track_attendance_device_leave') ORDER BY tgname`)).rows.map(r => r.tgname),
  ['revoke_attendance_devices_on_resign', 'track_attendance_device_join', 'track_attendance_device_leave'], '9: join/leave triggers fire after the resign trigger (name order)');
const fnSnapshot = async () => (await db.query(`SELECT p.proname, md5(pg_get_functiondef(p.oid)) AS def, p.proacl::text AS acl FROM pg_proc p
  JOIN pg_namespace ns ON ns.oid = p.pronamespace WHERE ns.nspname = 'private'
    AND (p.proname LIKE '%attendance_device%join%' OR p.proname LIKE '%attendance_device%leave%') ORDER BY 1`)).rows;
const fns = await fnSnapshot();
const noticeCount = async () => (await db.query('SELECT count(*)::int AS c FROM public.notifications')).rows[0].c;
const before = await noticeCount();
await db.exec(await migration(MIGRATION));
check({ triggers: await triggerSnapshot(), fns: await fnSnapshot(), notices: await noticeCount() }, { triggers, fns, notices: before },
  '9: re-apply gives the same triggers/functions and creates no notices');

console.log(`device join notice SQL checks passed (${checks})`);
