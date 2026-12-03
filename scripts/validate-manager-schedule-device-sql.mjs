// Local PGlite only: no environment credentials or remote writes. QA-20261203-schedule-device-perms.
// 권한 표 ② 근무표·출퇴근(docs/intent/점장-권한.md) — 20261203160000_manager_own_schedule_device_change.sql 검사.
//   (1) 점장 본인 근무표 직접 편집·본인 신청 승인/반려(RPC·표 직접 쓰기), 출퇴근 정정의 점장 본인 차단은 유지.
//   (2) 기기 바꾸기는 바로 사용 + 재직 매장 관리자에게 앱 안 알림(직원·파트는 못 봄, 클라이언트 위조 불가).
// 권한 함수·트리거·알림 관문은 실제 마이그레이션 정의를 그대로 쓴다. 표는 축약 스키마. 단일 연결이라 동시 트랜잭션은 검사하지 않는다.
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
const MIGRATION = '20261203160000_manager_own_schedule_device_change.sql';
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

for (const file of ['20261201131000_review_schedule_request_rpc.sql', '20261201132000_save_store_schedules_rpc.sql']) {
  await db.exec(await migration(file));
}
const review = (user, requestId, approve, note = null) =>
  as(user, 'SELECT public.review_schedule_request($1, $2, $3) AS r', [requestId, approve, note]).then(r => r.rows[0].r);
const save = (user, changes, storeId = store) =>
  as(user, 'SELECT public.save_store_schedules($1, $2::jsonb) AS n', [storeId, JSON.stringify(changes)]).then(r => r.rows[0].n);
const schedule = (employeeId, day) => db.query(`SELECT is_working, start_time, end_time FROM public.employee_schedules
  WHERE employee_id = $1 AND day_of_week = $2`, [employeeId, day]).then(r => r.rows[0] ?? null);
let nextRequest = 100;
async function addRequest(employeeId, days, storeId = store) {
  const requestId = id(nextRequest++);
  await db.query('INSERT INTO public.schedule_requests(id, store_id, employee_id, days) VALUES ($1, $2, $3, $4::jsonb)',
    [requestId, storeId, employeeId, JSON.stringify(days)]);
  return requestId;
}
const register = (user, label = '폰') => as(user, 'SELECT public.register_attendance_device($1) AS r', [label]).then(r => r.rows[0].r);
const devices = user => db.query('SELECT label, status, revoked_reason FROM public.attendance_devices WHERE user_id = $1 ORDER BY requested_at, label', [user]).then(rows);

// ── 적용 전: 점장 본인 근무표·신청은 막히고, 기기 바꾸기는 승인 대기였다 ──
const managerShift = { employee_id: emp.manager, day_of_week: 2, is_working: true, start_time: '09:00', end_time: '15:00' };
await rejects(save(users.manager, [managerShift]), 'SCHEDULE_OWNER_REQUIRED', 'before: manager own row rejected');
const beforeOwn = await addRequest(emp.manager, [{ day_of_week: 3, is_working: false }]);
await rejects(review(users.manager, beforeOwn, true), 'SCHEDULE_OWNER_REQUIRED', 'before: manager cannot approve own request');
check(rows(await as(users.manager, `UPDATE public.employee_schedules SET end_time = '20:00' WHERE employee_id = $1 RETURNING day_of_week`, [emp.manager])),
  [], 'before: direct own schedule update hidden by restrictive policy');
check((await register(users.part, 'QA-첫 폰')).status, 'active', 'before: first device active');
check((await register(users.part, 'QA-대기 폰')).status, 'pending', 'before: device change waits for approval');
check((await db.query('SELECT count(*)::int n FROM public.notifications')).rows[0].n, 0, 'before: no device notification');

await db.exec(await migration(MIGRATION));

// ── (1) 점장 본인 근무표 ──
check(await save(users.manager, [managerShift]), 1, 'manager saves own row');
check(await schedule(emp.manager, 2), { is_working: true, start_time: '09:00:00', end_time: '15:00:00' }, 'own row saved');
check(await save(users.manager, [
  { employee_id: emp.manager, day_of_week: 4, is_working: true, start_time: '22:00', end_time: '02:00' },
  { employee_id: emp.regular, day_of_week: 4, is_working: false },
]), 2, 'manager saves own and other rows together');
check(await save(users.owner, [{ employee_id: emp.manager, day_of_week: 5, is_working: false }]), 1, 'owner still saves manager row');
for (const who of ['regular', 'part', 'outside']) {
  await rejects(save(users[who], [{ employee_id: emp[who === 'outside' ? 'other' : who], day_of_week: 1, is_working: false }]),
    'SCHEDULE_ADMIN_REQUIRED', `${who} still cannot save (even own row)`);
}
await rejects(save(users.manager, [{ employee_id: emp.other, day_of_week: 1, is_working: false }]), 'SCHEDULE_EMPLOYEE_NOT_FOUND', 'other store employee rejected');
await rejects(save(users.manager, [{ employee_id: emp.resigned, day_of_week: 1, is_working: false }]), 'SCHEDULE_EMPLOYEE_NOT_FOUND', 'resigned employee rejected');
await rejects(save(users.manager, [{ employee_id: emp.manager, day_of_week: 1, is_working: true, start_time: '10:00', end_time: '10:00' }]),
  'SCHEDULE_INVALID_CHANGES', 'same start/end still rejected for own row');

check(await review(users.manager, beforeOwn, true), { request_id: beforeOwn, status: 'approved' }, 'manager approves own request');
check(await schedule(emp.manager, 3), { is_working: false, start_time: null, end_time: null }, 'own approval applied');
const ownReject = await addRequest(emp.manager, [{ day_of_week: 6, is_working: true, start_time: '09:00', end_time: '13:00' }]);
check(await review(users.manager, ownReject, false, '다음 달에 다시'), { request_id: ownReject, status: 'rejected' }, 'manager rejects own request');
const staffReq = await addRequest(emp.part, [{ day_of_week: 0, is_working: true, start_time: '10:00', end_time: '14:00' }]);
await rejects(review(users.regular, staffReq, true), 'SCHEDULE_REVIEW_FORBIDDEN', 'regular staff still cannot review');
await rejects(review(users.part, staffReq, true), 'SCHEDULE_REVIEW_FORBIDDEN', 'requester still cannot self approve');
await rejects(review(users.outside, staffReq, true), 'SCHEDULE_REVIEW_FORBIDDEN', 'other store still cannot review');
check(await review(users.manager, staffReq, true), { request_id: staffReq, status: 'approved' }, 'manager approves staff request');
const mismatch = await addRequest(emp.other, [{ day_of_week: 1, is_working: false }]);
await rejects(review(users.owner, mismatch, true), 'SCHEDULE_REVIEW_FORBIDDEN', 'store-mismatched request still forbidden');

// 표 직접 쓰기(이전 설치본 경로)
check(rows(await as(users.manager, `UPDATE public.employee_schedules SET end_time = '20:00' WHERE employee_id = $1 AND day_of_week = 2 RETURNING day_of_week`,
  [emp.manager])), [{ day_of_week: 2 }], 'manager updates own schedule row directly');
check(rows(await as(users.manager, `INSERT INTO public.employee_schedules(store_id, employee_id, day_of_week, is_working) VALUES ($1, $2, 0, false)
  RETURNING day_of_week`, [store, emp.manager])), [{ day_of_week: 0 }], 'manager inserts own schedule row directly');
check(rows(await as(users.manager, 'DELETE FROM public.employee_schedules WHERE employee_id = $1 AND day_of_week = 0 RETURNING day_of_week',
  [emp.manager])), [{ day_of_week: 0 }], 'manager deletes own schedule row directly');
check(rows(await as(users.regular, `UPDATE public.employee_schedules SET end_time = '23:00' WHERE employee_id = $1 RETURNING day_of_week`, [emp.regular])),
  [], 'regular staff cannot update own schedule directly');
await rejects(as(users.manager, `INSERT INTO public.employee_schedules(store_id, employee_id, day_of_week, is_working) VALUES ($1, $2, 0, false)`,
  [store, emp.other]), 'row-level security', 'manager cannot attach other-store employee row');
await rejects(as(users.manager, `INSERT INTO public.employee_schedules(store_id, employee_id, day_of_week, is_working) VALUES ($1, $2, 0, false)`,
  [otherStore, emp.other]), 'row-level security', 'manager cannot write another store');
const directOwn = id(400);
check(rows(await as(users.manager, `INSERT INTO public.schedule_requests(id, store_id, employee_id, days) VALUES ($1, $2, $3, '[]'::jsonb) RETURNING status`,
  [directOwn, store, emp.manager])), [{ status: 'pending' }], 'manager files own pending request');
check(rows(await as(users.manager, `UPDATE public.schedule_requests SET status = 'rejected', reviewed_at = now(), reviewed_by = $2, review_note = '본인'
  WHERE id = $1 RETURNING status`, [directOwn, users.manager])), [{ status: 'rejected' }], 'manager reviews own request directly');
check(rows(await as(users.part, `INSERT INTO public.schedule_requests(store_id, employee_id, days) VALUES ($1, $2, '[]'::jsonb) RETURNING status`,
  [second, emp.partSecond])), [{ status: 'pending' }], 'staff files own pending request');
await rejects(as(users.part, `INSERT INTO public.schedule_requests(store_id, employee_id, days, status) VALUES ($1, $2, '[]'::jsonb, 'approved')`,
  [store, emp.part]), 'row-level security', 'staff cannot file pre-approved request');
await rejects(as(users.part, `INSERT INTO public.schedule_requests(store_id, employee_id, days) VALUES ($1, $2, '[]'::jsonb)`,
  [store, emp.regular]), 'row-level security', 'staff cannot file for coworker');
check(rows(await as(users.part, `UPDATE public.schedule_requests SET status = 'approved' WHERE employee_id = $1 RETURNING id`, [emp.part])), [],
  'staff cannot approve own request directly');

// 출퇴근 정정의 점장 본인 차단은 그대로
await db.query(`INSERT INTO public.attendance_corrections(id, store_id, employee_id) VALUES ($1, $2, $3), ($4, $2, $5)`,
  [id(500), store, emp.manager, id(501), emp.part]);
await rejects(as(users.manager, `UPDATE public.attendance_corrections SET status = 'approved', reviewed_by = $2 WHERE id = $1`, [id(500), users.manager]),
  'STORE_OWNER_REQUIRED', 'manager still cannot approve own attendance correction');
check(rows(await as(users.manager, `UPDATE public.attendance_corrections SET status = 'approved', reviewed_by = $2 WHERE id = $1 RETURNING status`,
  [id(501), users.manager])), [{ status: 'approved' }], 'manager approves staff attendance correction');
check(rows(await db.query(`SELECT c.relname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
  WHERE t.tgname = 'manager_self_attendance_guard' ORDER BY c.relname`)), [{ relname: 'attendance_corrections' }],
  'self guard removed only from schedule tables');

// ── (2) 기기 바꾸기 ──
check((await register(users.newbie, 'QA-새직원 폰')).status, 'active', 'first device active');
check((await db.query(`SELECT count(*)::int n FROM public.notifications WHERE attendance_employee_id = $1`, [emp.newbie])).rows[0].n, 0,
  'first registration does not notify');
const changed = await register(users.part, 'QA-새 폰');
check(changed.status, 'active', 'device change is active immediately');
check(typeof changed.secret === 'string' && Buffer.from(changed.secret, 'base64').length === 32, true, 'secret issued');
check(await devices(users.part), [
  { label: 'QA-첫 폰', status: 'revoked', revoked_reason: '새 기기로 바꿈' },
  { label: 'QA-대기 폰', status: 'revoked', revoked_reason: '새 기기 등록 요청으로 대체' },
  { label: 'QA-새 폰', status: 'active', revoked_reason: null },
], 'old active and legacy pending devices revoked, one active');
const sent = rows(await db.query(`SELECT store_id, category, type, attendance_employee_id, dedupe_key FROM public.notifications ORDER BY store_id`));
check(sent, [
  { store_id: store, category: 'attendance', type: 'attendance_device_changed', attendance_employee_id: emp.part, dedupe_key: `attendance_device_changed:${changed.device_id}` },
  { store_id: second, category: 'attendance', type: 'attendance_device_changed', attendance_employee_id: emp.partSecond, dedupe_key: `attendance_device_changed:${changed.device_id}` },
], 'one notification per active store (deleted store skipped)');
const visible = user => as(user, `SELECT store_id FROM public.notifications WHERE type = 'attendance_device_changed' ORDER BY store_id`).then(r => r.rows.map(x => x.store_id));
check(await visible(users.owner), [store, second], 'owner sees both stores');
check(await visible(users.manager), [store], 'manager sees own store only');
check(await visible(users.part), [], 'the staff member does not see it');
check(await visible(users.regular), [], 'coworker does not see it');
check(await visible(users.outside), [], 'outside account does not see it');
check(rows(await as(users.manager, `UPDATE public.notifications SET is_read = true WHERE type = 'attendance_device_changed' RETURNING store_id`)),
  [{ store_id: store }], 'manager can mark it read');
await rejects(as(users.owner, `UPDATE public.notifications SET message = '바꿈' WHERE type = 'attendance_device_changed'`), 'NOTIFICATION_SERVER_OWNED',
  'client cannot rewrite it');
await rejects(as(users.owner, `DELETE FROM public.notifications WHERE type = 'attendance_device_changed'`), 'NOTIFICATION_SERVER_OWNED', 'client cannot delete it');
await rejects(as(users.owner, `INSERT INTO public.notifications(store_id, category, type, title, message, dedupe_key)
  VALUES ($1, 'attendance', 'attendance_device_changed', 'QA-forged', 'QA', 'QA-forged')`, [store]), 'NOTIFICATION_SERVER_OWNED', 'client cannot forge one');
await rejects(as(users.owner, `UPDATE public.notifications SET type = 'attendance_device_changed' WHERE false`).then(() =>
  as(users.owner, `INSERT INTO public.notifications(store_id, category, type, title, message, dedupe_key)
    VALUES ($1, 'stock', 'low_stock', 'QA', 'QA', 'QA-stock')`, [store])).then(() =>
  as(users.owner, `UPDATE public.notifications SET type = 'attendance_device_changed' WHERE dedupe_key = 'QA-stock'`)),
  'NOTIFICATION_SERVER_OWNED', 'client cannot retag another notification as a device change');
check((await register(users.manager, 'QA-점장 첫 폰')).status, 'active', 'manager first device active');
const managerChange = await register(users.manager, 'QA-점장 새 폰');
check(managerChange.status, 'active', 'manager own device change also immediate');
check(await visible(users.owner), [store, store, second], 'owner sees manager change');
check(await visible(users.manager), [store], 'manager does not see own device change (no self review, shared is_read)');
check(rows(await as(users.manager, `UPDATE public.notifications SET is_read = true WHERE attendance_employee_id = $1 RETURNING id`, [emp.manager])), [],
  'manager cannot mark own device change read for the owner');
check(rows(await db.query(`SELECT message FROM public.notifications WHERE attendance_employee_id = $1`, [emp.manager])),
  [{ message: '점장님이 새 휴대폰으로 출퇴근해요' }], 'message names the person only');
// 다른 근태 알림 종류는 바뀌기 전과 같다(점장 본인 퇴근 누락은 점장이 보고, 파트 본인 퇴근 누락은 본인도 보며, 인건비 실패는 관리자만).
await db.query(`INSERT INTO public.notifications(store_id, category, type, title, message, dedupe_key, attendance_employee_id) VALUES
  ($1, 'attendance', 'attendance_missing_checkout', 'QA', 'QA', 'QA-miss-manager', $2), ($1, 'attendance', 'attendance_missing_checkout', 'QA', 'QA', 'QA-miss-part', $3),
  ($1, 'attendance', 'attendance_labor_failed', 'QA', 'QA', 'QA-labor-part', $3)`, [store, emp.manager, emp.part]);
const keysFor = user => as(user, `SELECT dedupe_key FROM public.notifications WHERE dedupe_key LIKE 'QA-%' AND type <> 'low_stock' ORDER BY dedupe_key`)
  .then(r => r.rows.map(x => x.dedupe_key));
check(await keysFor(users.manager), ['QA-labor-part', 'QA-miss-manager', 'QA-miss-part'], 'manager still sees own missing checkout and staff alerts');
check(await keysFor(users.owner), ['QA-labor-part', 'QA-miss-manager', 'QA-miss-part'], 'owner sees all attendance alerts');
check(await keysFor(users.part), ['QA-miss-part'], 'part sees only own missing checkout');
check(await keysFor(users.regular), [], 'coworker sees none');
check(rows(await as(users.manager, `UPDATE public.notifications SET is_read = true WHERE store_id = $1 AND is_read = false RETURNING dedupe_key`, [store]))
  .map(x => x.dedupe_key).sort(), ['QA-labor-part', 'QA-miss-manager', 'QA-miss-part', 'QA-stock'],
  'manager mark-all-read skips own device change without error');
check(rows(await db.query(`SELECT is_read FROM public.notifications WHERE attendance_employee_id = $1 AND type = 'attendance_device_changed'`, [emp.manager])),
  [{ is_read: false }], 'own device change stays unread for the owner');
// 직원이기도 한 사장이 기기를 바꾸면 사장 본인에게는 숨기고 같은 매장 점장이 본다
const ownerEmp = id(990);
await db.query(`INSERT INTO public.employees(id, store_id, user_id, name, is_active) VALUES ($1, $2, $3, '사장', true)`, [ownerEmp, store, users.owner]);
check((await register(users.owner, 'QA-사장 첫 폰')).status, 'active', 'owner first device');
await register(users.owner, 'QA-사장 새 폰');
const ownerChange = user => as(user, `SELECT count(*)::int n FROM public.notifications WHERE attendance_employee_id = $1`, [ownerEmp]).then(r => r.rows[0].n);
check(await ownerChange(users.owner), 0, 'owner does not see own device change');
check(await ownerChange(users.manager), 1, 'manager sees owner device change');
await rejects(register(users.resigned), 'ATTENDANCE_EMPLOYEE_REQUIRED', 'resigned staff cannot register');
await rejects(register(users.pendingMember), 'ATTENDANCE_EMPLOYEE_REQUIRED', 'pending member cannot register');
await rejects(register(null), 'permission denied', 'anon cannot register');
await rejects((async () => { for (let i = 0; i < 6; i++) await register(users.regular, `QA-${i}`); })(), 'ATTENDANCE_DEVICE_RATE_LIMIT',
  'sixth registration in a day still rejected');
check((await db.query(`SELECT count(*)::int n FROM public.attendance_devices WHERE user_id = $1 AND status = 'active'`, [users.regular])).rows[0].n, 1,
  'still one active device after many changes');

// ── 권한·설정·재실행 ──
check(rows(await db.query(`SELECT p.proname, has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth, p.prosecdef AS definer
  FROM pg_proc p WHERE p.proname IN ('review_schedule_request', 'save_store_schedules', 'register_attendance_device') ORDER BY p.proname`)),
  ['register_attendance_device', 'review_schedule_request', 'save_store_schedules'].map(proname => ({ proname, anon: false, auth: true, definer: true })),
  'grants unchanged');
check(rows(await db.query(`SELECT has_function_privilege('authenticated', 'public.guard_attendance_notification_write()', 'EXECUTE') AS auth`)),
  [{ auth: false }], 'guard function not client callable');
const policiesBefore = rows(await db.query(`SELECT tablename, policyname, cmd, permissive, qual, with_check FROM pg_policies
  WHERE tablename IN ('employee_schedules', 'schedule_requests') ORDER BY tablename, policyname`));
await db.exec(await migration(MIGRATION));
check(rows(await db.query(`SELECT tablename, policyname, cmd, permissive, qual, with_check FROM pg_policies
  WHERE tablename IN ('employee_schedules', 'schedule_requests') ORDER BY tablename, policyname`)), policiesBefore, 'rerun leaves same policies');
check(await save(users.manager, [{ employee_id: emp.manager, day_of_week: 6, is_working: false }]), 1, 'rerun keeps working');

console.log(`manager schedule/device SQL checks passed (${checks})`);
