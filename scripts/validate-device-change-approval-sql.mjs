// Local PGlite only: no environment credentials or remote writes. QA-20261204-device-change-approval (가상 자료만).
// 질문함 #48 — 20261204173000_attendance_device_change_approval.sql 검사.
//   처음 기기는 바로 사용, 바꾸기는 재직 매장 사장·점장 승인 뒤 사용(쓰던 기기는 그때까지 유지), 본인 기기 자기 승인 금지,
//   거절(해제)·승인 때 알림 해결 처리, 사장 본인만 있는 경우 바로 사용, 관리자 승인 목록·본인 기기 상태 조회.
// 권한 함수·트리거·알림 관문·기존 기기 RPC는 실제 마이그레이션 정의를 쓴다. 표는 축약 스키마(20261203160000 검사와 같은 구성).
// 단일 연결이라 동시 트랜잭션은 검사하지 않는다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const { PGlite } = await import(process.env.RATTLE_PGLITE_MODULE ?? '@electric-sql/pglite');
const { pgcrypto } = await import('@electric-sql/pglite/contrib/pgcrypto');

const db = new PGlite({ extensions: { pgcrypto } });
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const users = { owner: id(1), manager: id(2), regular: id(3), part: id(4), outside: id(5), resigned: id(6), newbie: id(7), pendingMember: id(8) };
const store = id(21), second = id(22), deletedStore = id(23), otherStore = id(24);
const emp = {
  manager: id(41), regular: id(42), part: id(43), resigned: id(44), other: id(45),
  partSecond: id(46), partDeleted: id(47), newbie: id(48), pendingMember: id(49),
};
const MIGRATION = '20261204173000_attendance_device_change_approval.sql';
let checks = 0;
const check = (actual, expected, name) => { assert.deepEqual(actual, expected, name); checks++; };
async function rejects(promise, code, name) { await assert.rejects(promise, e => String(e.message).includes(code), name); checks++; }
const migration = name => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8');
const extract = (sql, pattern, name) => { const found = sql.match(pattern)?.[0]; assert.ok(found, `${name} definition found`); return found; };

async function as(user, sql, params = []) {
  return db.transaction(async tx => {
    await tx.exec(user ? 'SET LOCAL ROLE authenticated' : 'SET LOCAL ROLE anon');
    await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user ?? '']);
    return tx.query(sql, params);
  });
}
const rows = r => r.rows;

await db.exec(`CREATE EXTENSION IF NOT EXISTS pgcrypto; CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth; CREATE SCHEMA private; CREATE SCHEMA rls;
  CREATE TABLE auth.users(id uuid PRIMARY KEY);
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
  GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated;
  CREATE TABLE public.stores(id uuid PRIMARY KEY, owner_id uuid, name text, deleted_at timestamptz);
  CREATE TABLE public.store_members(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid, user_id uuid, role text, status text);
  CREATE TABLE public.employees(id uuid PRIMARY KEY, store_id uuid, user_id uuid, name text, is_active boolean NOT NULL DEFAULT true);
  CREATE TABLE private.store_managers(store_id uuid PRIMARY KEY, member_id uuid, employee_id uuid, user_id uuid);
  CREATE TABLE public.employee_schedules(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL, employee_id uuid NOT NULL,
    day_of_week smallint NOT NULL CHECK (day_of_week BETWEEN 0 AND 6), is_working boolean NOT NULL DEFAULT false, start_time time, end_time time,
    updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(employee_id, day_of_week));
  CREATE TABLE public.schedule_requests(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL, employee_id uuid NOT NULL,
    days jsonb NOT NULL, status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    requested_at timestamptz NOT NULL DEFAULT now(), reviewed_at timestamptz, reviewed_by uuid, review_note text);
  CREATE TABLE public.attendance_corrections(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL, employee_id uuid NOT NULL,
    status text NOT NULL DEFAULT 'pending', reviewed_at timestamptz, reviewed_by uuid, review_note text);
  GRANT SELECT ON public.employees, public.stores, public.store_members TO authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.employee_schedules, public.schedule_requests, public.attendance_corrections TO authenticated;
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

// ── 실제 권한 함수·트리거 정의 ──
const core = await migration('20261117150000_role_model_core.sql');
for (const name of ['is_store_owner', 'is_store_manager', 'is_store_admin']) {
  await db.exec(extract(core, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`), name));
}
const softDelete = await migration('20261114120000_store_soft_delete.sql');
await db.exec(extract(softDelete, /CREATE OR REPLACE FUNCTION public\.is_store_active\([\s\S]*?\n\$\$;/, 'is_store_active'));
const qrFixes = await migration('20261116130000_qr_attendance_fixes.sql');
await db.exec(extract(qrFixes, /CREATE OR REPLACE FUNCTION public\.attendance_member_approved\([\s\S]*?\n\$\$;/, 'attendance_member_approved'));
const managerPolicy = await migration('20261117170000_manager_rpc_policy.sql');
await db.exec(extract(managerPolicy, /CREATE OR REPLACE FUNCTION public\.can_manage_employee_attendance\([\s\S]*?\n\$\$;/, 'can_manage_employee_attendance'));
const autoApply = await migration('20261118140000_attendance_auto_apply.sql');
await db.exec(extract(autoApply, /CREATE OR REPLACE FUNCTION private\.guard_manager_self_attendance\(\)[\s\S]*?\nEND \$\$;/, 'guard_manager_self_attendance'));
for (const table of ['employee_schedules', 'schedule_requests', 'attendance_corrections']) {
  await db.exec(`CREATE TRIGGER manager_self_attendance_guard BEFORE INSERT OR UPDATE OR DELETE ON public.${table}
    FOR EACH ROW EXECUTE FUNCTION private.guard_manager_self_attendance()`);
}
const initplan = await migration('20261202235000_rls_store_ids_initplan.sql');
await db.exec(extract(initplan, /CREATE OR REPLACE FUNCTION rls\.candidate_store_ids\(\)[\s\S]*?\n\$\$;/, 'candidate_store_ids'));
await db.exec(extract(initplan, /CREATE OR REPLACE FUNCTION rls\.admin_store_ids\(\)[\s\S]*?\n\$\$;/, 'admin_store_ids'));
await db.exec(`REVOKE ALL ON FUNCTION rls.candidate_store_ids(), rls.admin_store_ids() FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION rls.admin_store_ids() TO authenticated;`);
// 근태 알림 읽기 관문·클라이언트 쓰기 감시(20261119131000).
const notif = await migration('20261119131000_attendance_unprocessed_notifications.sql');
await db.exec(extract(notif, /CREATE OR REPLACE FUNCTION public\.can_read_attendance_notification\([\s\S]*?\n\$\$;/, 'can_read_attendance_notification'));
await db.exec(extract(notif, /CREATE FUNCTION public\.guard_attendance_notification_write\(\)[\s\S]*?\nEND \$\$;/, 'guard_attendance_notification_write'));
await db.exec(`CREATE TRIGGER guard_attendance_notification_write BEFORE INSERT OR UPDATE OR DELETE ON public.notifications
    FOR EACH ROW EXECUTE FUNCTION public.guard_attendance_notification_write();
  ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
  CREATE POLICY notifications_store_member ON public.notifications FOR ALL TO authenticated
    USING (public.is_store_admin(store_id) OR EXISTS (SELECT 1 FROM public.store_members m WHERE m.store_id = notifications.store_id
      AND m.user_id = auth.uid() AND m.status = 'approved'))
    WITH CHECK (public.is_store_admin(store_id) OR EXISTS (SELECT 1 FROM public.store_members m WHERE m.store_id = notifications.store_id
      AND m.user_id = auth.uid() AND m.status = 'approved'));`);
await db.exec(extract(notif, /CREATE POLICY visibility_attendance_notification_gate[\s\S]*?;/, 'visibility_attendance_notification_gate'));
await db.exec(extract(notif, /CREATE POLICY attendance_notification_update_gate[\s\S]*?;\n/, 'attendance_notification_update_gate'));
// 기기 등록 직전 정의(20261117130000).
const hardening = await migration('20261117130000_qr_attendance_hardening.sql');
await db.exec(extract(hardening, /CREATE OR REPLACE FUNCTION public\.register_attendance_device\([\s\S]*?\nEND \$\$;/, 'register_attendance_device'));
await db.exec(`REVOKE ALL ON FUNCTION public.register_attendance_device(text) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.register_attendance_device(text) TO authenticated;`);

// 근무표 표 직접 쓰기 정책(이전 상태: 20260910 + 20261117170000).
await db.exec(`ALTER TABLE public.employee_schedules ENABLE ROW LEVEL SECURITY; ALTER TABLE public.schedule_requests ENABLE ROW LEVEL SECURITY;
  CREATE POLICY employee_schedules_select ON public.employee_schedules FOR SELECT USING (public.is_store_admin(store_id)
    OR EXISTS (SELECT 1 FROM public.employees e WHERE e.store_id = employee_schedules.store_id AND e.user_id = auth.uid()));
  CREATE POLICY employee_schedules_write ON public.employee_schedules FOR ALL USING (public.is_store_admin(store_id)) WITH CHECK (public.is_store_admin(store_id));
  CREATE POLICY schedule_requests_select ON public.schedule_requests FOR SELECT USING (public.is_store_admin(store_id)
    OR EXISTS (SELECT 1 FROM public.employees e WHERE e.store_id = schedule_requests.store_id AND e.user_id = auth.uid()));
  CREATE POLICY schedule_requests_insert ON public.schedule_requests FOR INSERT
    WITH CHECK (EXISTS (SELECT 1 FROM public.employees e WHERE e.id = employee_id AND e.user_id = auth.uid()));
  CREATE POLICY schedule_requests_update ON public.schedule_requests FOR UPDATE USING (public.is_store_admin(store_id)) WITH CHECK (public.is_store_admin(store_id));`);
for (const block of managerPolicy.match(/DO \$\$DECLARE t text;(?: op text;)? BEGIN[\s\S]*?END \$\$;/g)
  .filter(sql => /employee_schedules|schedule_requests/.test(sql) && /POLICY/.test(sql) && !/TRIGGER/.test(sql))) {
  await db.exec(block.replace(/'attendance',/, '').replace(/,'attendance_corrections'/, ''));
}
await db.exec(extract(managerPolicy, /DROP POLICY IF EXISTS manager_target_insert ON public\.employee_schedules;\nCREATE POLICY[\s\S]*?;/, 'schedule insert policy'));

await db.exec(`INSERT INTO auth.users VALUES ${Object.values(users).map(u => `('${u}')`).join(', ')};
  INSERT INTO public.stores VALUES ('${store}', '${users.owner}', '래틀', NULL), ('${second}', '${users.owner}', '래틀 2호', NULL),
    ('${deletedStore}', '${users.owner}', '지운 매장', now()), ('${otherStore}', '${users.outside}', '옆 매장', NULL);
  INSERT INTO public.store_members(id, store_id, user_id, role, status) VALUES
    ('${id(61)}', '${store}', '${users.manager}', 'member', 'approved'), ('${id(62)}', '${store}', '${users.regular}', 'member', 'approved'),
    ('${id(63)}', '${store}', '${users.part}', 'member', 'approved'), ('${id(64)}', '${otherStore}', '${users.outside}', 'member', 'approved'),
    ('${id(65)}', '${second}', '${users.part}', 'member', 'approved'), ('${id(66)}', '${deletedStore}', '${users.part}', 'member', 'approved'),
    ('${id(67)}', '${store}', '${users.resigned}', 'member', 'approved'), ('${id(68)}', '${store}', '${users.newbie}', 'member', 'approved'),
    ('${id(69)}', '${store}', '${users.pendingMember}', 'member', 'pending');
  INSERT INTO public.employees(id, store_id, user_id, name, is_active) VALUES
    ('${emp.manager}', '${store}', '${users.manager}', '점장', true), ('${emp.regular}', '${store}', '${users.regular}', '정규', true),
    ('${emp.part}', '${store}', '${users.part}', '파트', true), ('${emp.resigned}', '${store}', '${users.resigned}', '퇴사', false),
    ('${emp.other}', '${otherStore}', '${users.outside}', '옆', true), ('${emp.partSecond}', '${second}', '${users.part}', '파트', true),
    ('${emp.partDeleted}', '${deletedStore}', '${users.part}', '파트', true), ('${emp.newbie}', '${store}', '${users.newbie}', '새직원', true),
    ('${emp.pendingMember}', '${store}', '${users.pendingMember}', '대기', true);
  INSERT INTO private.store_managers VALUES ('${store}', '${id(61)}', '${emp.manager}', '${users.manager}');
  INSERT INTO public.employee_schedules(store_id, employee_id, day_of_week, is_working, start_time, end_time) VALUES
    ('${store}', '${emp.regular}', 1, true, '09:00', '18:00'), ('${store}', '${emp.manager}', 1, true, '10:00', '19:00');`);

// 직전 상태: 기존 기기 RPC(승인·해제·목록·관리 판정, 20261116120000)와 20261203160000(바로 사용 + 알림)까지 적용.
const qr = await migration('20261116120000_qr_attendance.sql');
for (const [pattern, name] of [[/CREATE OR REPLACE FUNCTION public\.attendance_can_manage_user\([\s\S]*?\n\$\$;/, 'attendance_can_manage_user'],
  [/CREATE OR REPLACE FUNCTION public\.approve_attendance_device\([\s\S]*?\nEND \$\$;/, 'approve_attendance_device'],
  [/CREATE OR REPLACE FUNCTION public\.revoke_attendance_device\([\s\S]*?\nEND \$\$;/, 'revoke_attendance_device']]) {
  await db.exec(extract(qr, pattern, name));
}
await db.exec(`REVOKE ALL ON FUNCTION public.attendance_can_manage_user(uuid) FROM PUBLIC, anon, authenticated;
  REVOKE ALL ON FUNCTION public.approve_attendance_device(uuid), public.revoke_attendance_device(uuid, text) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.approve_attendance_device(uuid), public.revoke_attendance_device(uuid, text) TO authenticated;`);
for (const file of ['20261201131000_review_schedule_request_rpc.sql', '20261201132000_save_store_schedules_rpc.sql',
  '20261203160000_manager_own_schedule_device_change.sql']) {
  await db.exec(await migration(file));
}
const register = (user, label = '폰') => as(user, 'SELECT public.register_attendance_device($1) AS r', [label]).then(r => r.rows[0].r);
const approve = (user, deviceId) => as(user, 'SELECT public.approve_attendance_device($1)', [deviceId]);
const revoke = (user, deviceId) => as(user, 'SELECT public.revoke_attendance_device($1, $2)', [deviceId, '승인하지 않음']);
const statusOf = deviceId => db.query('SELECT status FROM public.attendance_devices WHERE id = $1', [deviceId]).then(r => r.rows[0]?.status);
const activeLabel = user => db.query(`SELECT label FROM public.attendance_devices WHERE user_id = $1 AND status = 'active'`, [user]).then(r => r.rows[0]?.label ?? null);
const notices = deviceId => db.query(`SELECT store_id, title, resolved_at IS NOT NULL AS resolved FROM public.notifications
  WHERE dedupe_key = $1 ORDER BY store_id`, [`attendance_device_changed:${deviceId}`]).then(rows);
const visibleNotices = user => as(user, `SELECT dedupe_key FROM public.notifications WHERE type = 'attendance_device_changed' ORDER BY dedupe_key`)
  .then(r => r.rows.map(x => x.dedupe_key));
const pendingList = (user, storeId = store) => as(user, 'SELECT employee_id, label, can_approve FROM public.list_pending_attendance_devices($1)', [storeId]).then(rows);
const myStatus = (user, deviceId) => as(user, 'SELECT public.get_my_attendance_device_status($1) AS s', [deviceId]).then(r => r.rows[0].s);

// 직전 상태 확인: 바꾸기가 바로 사용이었다.
check((await register(users.regular, 'QA-정규 첫 폰')).status, 'active', 'before: first device active');
check((await register(users.regular, 'QA-정규 새 폰')).status, 'active', 'before: change was immediate');

await db.exec(await migration(MIGRATION));
await db.exec(await migration(MIGRATION)); // 재실행해도 같은 결과

// ── 처음 등록은 바로 사용 ──
check((await register(users.newbie, 'QA-새직원 폰')).status, 'active', 'first device stays immediate');
check(rows(await db.query(`SELECT count(*)::int n FROM public.notifications WHERE attendance_employee_id = $1`, [emp.newbie])), [{ n: 0 }], 'first device: no notice');

// ── 바꾸기는 승인 대기, 쓰던 기기는 그대로 ──
check((await register(users.part, 'QA-파트 첫 폰')).status, 'active', 'part first device');
const change = await register(users.part, 'QA-파트 새 폰');
check(change.status, 'pending', 'device change waits for approval');
check(await activeLabel(users.part), 'QA-파트 첫 폰', 'old phone keeps working until approval');
check(await myStatus(users.part, change.device_id), 'pending', 'employee sees own pending status');
check(await myStatus(users.regular, change.device_id), null, 'cannot read another person device status');
// 파트가 일하는 활성 매장 두 곳에 '승인을 기다려요' 알림(지운 매장 제외).
check(await notices(change.device_id), [
  { store_id: store, title: '출퇴근 휴대폰 승인을 기다려요', resolved: false },
  { store_id: second, title: '출퇴근 휴대폰 승인을 기다려요', resolved: false },
], 'pending notice per active store');
check(await visibleNotices(users.part), [], 'employee does not see the admin notice');
// 관리자 목록: 사장·점장만, 직원·파트는 못 부른다.
check(await pendingList(users.owner), [{ employee_id: emp.part, label: 'QA-파트 새 폰', can_approve: true }], 'owner sees pending list');
check(await pendingList(users.manager), [{ employee_id: emp.part, label: 'QA-파트 새 폰', can_approve: true }], 'manager sees pending list');
await rejects(pendingList(users.regular), 'ATTENDANCE_ADMIN_REQUIRED', 'staff cannot list');
await rejects(pendingList(users.outside), 'ATTENDANCE_ADMIN_REQUIRED', 'other store owner cannot list');
// 직원·다른 매장 사장은 승인하지 못한다.
await rejects(approve(users.regular, change.device_id), 'ATTENDANCE_ADMIN_REQUIRED', 'staff cannot approve');
await rejects(approve(users.outside, change.device_id), 'ATTENDANCE_ADMIN_REQUIRED', 'outsider cannot approve');
await rejects(approve(users.part, change.device_id), 'ATTENDANCE_DEVICE_SELF_APPROVAL', 'employee cannot approve own device');
// 다시 신청하면 앞의 대기 요청은 대체되고 그 알림은 해결 처리된다.
const again = await register(users.part, 'QA-파트 새 폰 2');
check(again.status, 'pending', 're-request is pending');
check(await statusOf(change.device_id), 'revoked', 'previous pending replaced');
check(await notices(change.device_id).then(rows => rows.length > 0 && rows.every(n => n.resolved)), true, 'replaced request notice resolved');
check(await myStatus(users.part, change.device_id), 'revoked', 'employee sees replaced request as revoked');
// 점장이 승인하면 새 폰이 켜지고 쓰던 폰은 풀린다. 알림은 해결 처리(목록에서 빠짐).
await approve(users.manager, again.device_id);
check(await activeLabel(users.part), 'QA-파트 새 폰 2', 'approved phone active');
check(rows(await db.query(`SELECT count(*)::int n FROM public.attendance_devices WHERE user_id = $1 AND status = 'active'`, [users.part])), [{ n: 1 }], 'one active device');
check(await notices(again.device_id).then(rows => rows.length > 0 && rows.every(n => n.resolved)), true, 'approved notice resolved');
const partNoticeKeys = [change.device_id, again.device_id].map(d => `attendance_device_changed:${d}`);
check((await visibleNotices(users.owner)).filter(k => partNoticeKeys.includes(k)), [], 'resolved notices hidden from admins');
await rejects(approve(users.owner, again.device_id), 'ATTENDANCE_DEVICE_NOT_PENDING', 'cannot approve twice');

// ── 거절(관리자 해제) ──
const declined = await register(users.part, 'QA-파트 거절될 폰');
check(declined.status, 'pending', 'another change pending');
await revoke(users.owner, declined.device_id);
check(await statusOf(declined.device_id), 'revoked', 'owner declines');
check(await myStatus(users.part, declined.device_id), 'revoked', 'employee sees declined');
check(await activeLabel(users.part), 'QA-파트 새 폰 2', 'declined change keeps current phone');
check(await notices(declined.device_id).then(rows => rows.length > 0 && rows.every(n => n.resolved)), true, 'declined notice resolved');

// ── 점장 본인 기기: 자기가 승인하지 못하고 사장이 승인 ──
check((await register(users.manager, 'QA-점장 첫 폰')).status, 'active', 'manager first device');
const managerChange = await register(users.manager, 'QA-점장 새 폰');
check(managerChange.status, 'pending', 'manager change also needs approval');
check(await pendingList(users.manager), [{ employee_id: emp.manager, label: 'QA-점장 새 폰', can_approve: false }], 'manager sees own request as not approvable');
check((await visibleNotices(users.manager)).includes(`attendance_device_changed:${managerChange.device_id}`), false, 'manager does not see own device notice');
check((await visibleNotices(users.owner)).includes(`attendance_device_changed:${managerChange.device_id}`), true, 'owner sees manager device notice');
await rejects(approve(users.manager, managerChange.device_id), 'ATTENDANCE_DEVICE_SELF_APPROVAL', 'manager cannot self-approve');
await approve(users.owner, managerChange.device_id);
check(await activeLabel(users.manager), 'QA-점장 새 폰', 'owner approved manager device');

// ── 사장 본인(재직 매장이 모두 본인 매장): 바로 사용 + '바뀌었어요' 알림 ──
const ownerEmp = id(990);
await db.query(`INSERT INTO public.employees(id, store_id, user_id, name, is_active) VALUES ($1, $2, $3, '사장', true)`, [ownerEmp, store, users.owner]);
check((await register(users.owner, 'QA-사장 첫 폰')).status, 'active', 'owner first device');
const ownerChange = await register(users.owner, 'QA-사장 새 폰');
check(ownerChange.status, 'active', 'owner-only change is immediate');
check(await notices(ownerChange.device_id), [{ store_id: store, title: '출퇴근 휴대폰이 바뀌었어요', resolved: false }], 'owner change notice for managers');

// ── 막힘 유지·권한 ──
await rejects(register(users.resigned), 'ATTENDANCE_EMPLOYEE_REQUIRED', 'resigned staff cannot register');
await rejects(register(users.pendingMember), 'ATTENDANCE_EMPLOYEE_REQUIRED', 'pending member cannot register');
await rejects(as(null, 'SELECT public.list_pending_attendance_devices($1)', [store]), 'permission denied', 'anon cannot list');
await rejects(as(null, 'SELECT public.get_my_attendance_device_status($1)', [again.device_id]), 'permission denied', 'anon cannot read status');
await rejects(as(users.owner, `SELECT private.resolve_attendance_device_notice($1)`, [again.device_id]), 'permission denied', 'resolve helper not callable');
check(rows(await db.query(`SELECT p.proname, has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
    has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth, p.prosecdef AS definer
  FROM pg_proc p WHERE p.proname IN ('register_attendance_device', 'approve_attendance_device', 'revoke_attendance_device',
    'list_pending_attendance_devices', 'get_my_attendance_device_status') ORDER BY p.proname`)),
  ['approve_attendance_device', 'get_my_attendance_device_status', 'list_pending_attendance_devices', 'register_attendance_device', 'revoke_attendance_device']
    .map(proname => ({ proname, anon: false, auth: true, definer: true })), 'execute grants and SECURITY DEFINER');

console.log(`device change approval SQL checks passed (${checks})`);
