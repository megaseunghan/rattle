// Local PGlite only: no environment credentials, no network, no remote writes. QA-20261205-device-all-stores (가상 자료만).
// N1·PN3 — 20261205210000_attendance_device_all_stores_approval.sql 검사.
//   휴대폰 바꾸기는 재직 매장(본인이 사장인 매장 제외) 모두의 사장·점장이 승인해야 켜진다. 매장 1개 직원은 그대로,
//   같은 사장의 여러 매장은 사장 한 번, 한 매장 거절이면 요청 전체 끝, 다시 요청은 승인 0부터, 재직 매장 변화는 승인 시점 기준.
//   처음 등록은 바로 사용 + 본인이 사장이 아닌 재직 매장에 '출퇴근 휴대폰이 등록됐어요' 알림(사장·점장만 읽음).
// 권한 함수(is_store_owner·is_store_manager·is_store_admin·is_store_active·attendance_member_approved·attendance_can_manage_user)·
//   알림 관문·서버 전용 쓰기 감시·퇴사 자동 해제 트리거·직전 기기 RPC(20261204173000·20261204181000)는 실제 마이그레이션 정의를 쓴다.
//   표는 축약 스키마다. 단일 연결이라 동시 트랜잭션(승인과 거절이 겹침)은 보증하지 않는다.
// 3차 교차검증: 실제 외래 키(계정 삭제·매장 삭제 CASCADE/SET NULL), 게시판 알림 제약·감시(20261205150000), 삭제 대기 매장
//   쓰기 감시(20261114120000의 guard_deleted_store_write와 표마다 다는 실제 DO 블록)를 붙여 STORE_DELETED 회귀를 본다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const { PGlite } = await import(process.env.RATTLE_PGLITE_MODULE ?? '@electric-sql/pglite');
const { pgcrypto } = await import('@electric-sql/pglite/contrib/pgcrypto');

const db = new PGlite({ extensions: { pgcrypto } });
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const MIGRATION = '20261205210000_attendance_device_all_stores_approval.sql';
// 사람: oA = A·A2 매장 사장, mA = A 점장, fr = 친구 매장 F 사장, boss = 자기 매장 B 사장이면서 A 직원, mB = B 점장,
//   outsider = 무관한 매장 O 사장, staffA = A 일반 직원, 그 밖은 시나리오별 직원.
const U = {
  oA: id(1), mA: id(2), fr: id(3), boss: id(4), mB: id(5), outsider: id(6), staffA: id(7),
  multi: id(11), single: id(12), twin: id(13), mover: id(14), joiner: id(15), newbie: id(16), newbie2: id(17), swapper: id(18),
  y1: id(31), y2: id(32), y3: id(33), y4: id(34), y5: id(35), w1: id(36), w2: id(37), w3: id(38),
};
const S = { A: id(21), A2: id(22), F: id(23), B: id(24), O: id(25), D: id(26), Y: id(27), P: id(28), H: id(29) };
let n = 100;
const E = {}; // 직원 행 ID: E[`${user}@${store}`]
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

await db.exec(`CREATE EXTENSION IF NOT EXISTS pgcrypto; CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE SCHEMA auth; CREATE SCHEMA private; CREATE SCHEMA rls;
  CREATE TABLE auth.users(id uuid PRIMARY KEY);
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
  GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated;
  CREATE TABLE public.stores(id uuid PRIMARY KEY, owner_id uuid, name text, deleted_at timestamptz);
  CREATE TABLE public.store_members(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid, user_id uuid, role text NOT NULL DEFAULT 'member',
    status text, UNIQUE(store_id, user_id));
  CREATE TABLE public.employees(id uuid PRIMARY KEY, store_id uuid, user_id uuid, name text, is_active boolean NOT NULL DEFAULT true);
  CREATE UNIQUE INDEX uq_employees_store_user ON public.employees(store_id, user_id) WHERE user_id IS NOT NULL;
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
// 근태 알림 읽기 관문·서버 전용 쓰기 감시: 정책은 20261119131000, 두 함수는 최신(20261203160000) 정의.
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
// 관리 판정(거절 경로가 씀, 20261116120000)과 퇴사 자동 해제 트리거(20261117130000 모양, 함수는 20261204181000이 바꿈).
await db.exec(extract(await migration('20261116120000_qr_attendance.sql'), /CREATE OR REPLACE FUNCTION public\.attendance_can_manage_user\([\s\S]*?\n\$\$;/, 'attendance_can_manage_user'));
await db.exec(`REVOKE ALL ON FUNCTION public.attendance_can_manage_user(uuid) FROM PUBLIC, anon, authenticated;
  CREATE FUNCTION public.revoke_attendance_devices_on_resign() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$;`);
await db.exec(extract(await migration('20261117130000_qr_attendance_hardening.sql'),
  /CREATE TRIGGER revoke_attendance_devices_on_resign[\s\S]*?;/, 'revoke_attendance_devices_on_resign trigger'));
// 직전 상태: 20261204173000(바꾸기 승인) → 20261204181000(퇴사 알림 정리·본인 기기 상태 이유).
await db.exec(await migration('20261204173000_attendance_device_change_approval.sql'));
await db.exec(await migration('20261204181000_attendance_device_notice_followups.sql'));

// ── 가상 자료 ──
const stores = [[S.A, U.oA, 'QA-A 본점', null], [S.A2, U.oA, 'QA-A 2호점', null], [S.F, U.fr, 'QA-친구 매장', null],
  [S.B, U.boss, 'QA-보스 매장', null], [S.O, U.outsider, 'QA-옆 매장', null], [S.D, U.oA, 'QA-지운 매장', null], [S.Y, U.fr, 'QA-지울 매장', null], [S.P, U.fr, 'QA-파기할 매장', null],
  [S.H, U.fr, 'QA-바로 지울 매장', null]];
await db.exec(`INSERT INTO auth.users VALUES ${Object.values(U).map(u => `('${u}')`).join(', ')};`);
for (const [sid, owner, name, deleted] of stores) {
  await db.query('INSERT INTO public.stores VALUES ($1, $2, $3, $4)', [sid, owner, name, deleted]);
}
async function hire(user, store, name, { member = 'approved', active = true } = {}) {
  const eid = id(n++);
  E[`${user}@${store}`] = eid;
  await db.query(`INSERT INTO public.store_members(store_id, user_id, status) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [store, user, member]);
  await db.query('INSERT INTO public.employees(id, store_id, user_id, name, is_active) VALUES ($1, $2, $3, $4, $5)', [eid, store, user, name, active]);
  return eid;
}
await hire(U.mA, S.A, '에이점장');
await hire(U.staffA, S.A, '에이직원');
await hire(U.mB, S.B, '비점장');
await hire(U.boss, S.B, '보스'); // 사장이 자기 매장 직원 행도 가진 경우
await hire(U.boss, S.A, '보스');
await hire(U.multi, S.A, '겸직');
await hire(U.multi, S.F, '겸직');
await hire(U.single, S.A, '한매장');
await hire(U.twin, S.A, '두매장');
await hire(U.twin, S.A2, '두매장');
await hire(U.mover, S.A, '이동');
await hire(U.mover, S.F, '이동');
await hire(U.joiner, S.A, '합류');
await hire(U.newbie, S.A, '새직원');
await hire(U.newbie2, S.A, '새직원둘');
await hire(U.newbie2, S.D, '새직원둘'); // 지운 매장
await hire(U.newbie2, S.F, '새직원둘', { member: 'pending' }); // 승인 안 된 멤버
await hire(U.swapper, S.A, '순서');
await hire(U.swapper, S.F, '순서');
await hire(U.oA, S.A, '에이사장'); // 사장 본인 직원 행(사장 본인 첫 등록 확인용)
// 13(삭제 대기 매장 Y·계정 삭제·파기·바로 삭제): A와 다른 매장 재직.
for (const [user, name, others] of [[U.y1, '와이일', [S.Y]], [U.y2, '와이이', [S.Y]], [U.y3, '와이삼', [S.Y]], [U.y4, '와이사', [S.F, S.Y]],
  [U.y5, '와이오', [S.Y]], [U.w1, '더블일', [S.F]], [U.w2, '더블이', [S.P]], [U.w3, '더블삼', [S.H]]]) {
  await hire(user, S.A, name);
  for (const other of others) await hire(user, other, name);
}
// D는 직원을 넣은 뒤 삭제 대기로 둔다(삭제 대기 매장에는 쓰기 감시로 직원·멤버를 넣을 수 없다).
await db.query(`UPDATE public.stores SET deleted_at = '2026-12-01' WHERE id = $1`, [S.D]);
const memberId = async (user, store) => (await db.query('SELECT id FROM public.store_members WHERE store_id = $1 AND user_id = $2', [store, user])).rows[0].id;
await db.query('INSERT INTO private.store_managers VALUES ($1, $2, $3, $4), ($5, $6, $7, $8)',
  [S.A, await memberId(U.mA, S.A), E[`${U.mA}@${S.A}`], U.mA, S.B, await memberId(U.mB, S.B), E[`${U.mB}@${S.B}`], U.mB]);

const register = (user, label = '폰') => as(user, 'SELECT public.register_attendance_device($1) AS r', [label]).then(r => r.rows[0].r);
const approve = (user, deviceId) => as(user, 'SELECT public.approve_attendance_device($1) AS r', [deviceId]).then(r => r.rows[0].r);
const revoke = (user, deviceId) => as(user, 'SELECT public.revoke_attendance_device($1, $2)', [deviceId, '승인하지 않음']);
const device = deviceId => db.query('SELECT status, activated_by, revoked_reason FROM public.attendance_devices WHERE id = $1', [deviceId]).then(r => r.rows[0]);
const statusOf = deviceId => device(deviceId).then(d => d?.status);
const activeId = user => db.query(`SELECT id FROM public.attendance_devices WHERE user_id = $1 AND status = 'active'`, [user]).then(r => r.rows[0]?.id ?? null);
const notices = deviceId => db.query(`SELECT store_id, title, message, resolved_at IS NOT NULL AS resolved FROM public.notifications
  WHERE dedupe_key = $1 ORDER BY store_id`, [`attendance_device_changed:${deviceId}`]).then(rows);
const resolvedBy = async deviceId => Object.fromEntries((await notices(deviceId)).map(x => [x.store_id, x.resolved]));
const visibleKeys = user => as(user, `SELECT dedupe_key FROM public.notifications WHERE type = 'attendance_device_changed' ORDER BY dedupe_key`)
  .then(r => r.rows.map(x => x.dedupe_key));
const key = deviceId => `attendance_device_changed:${deviceId}`;
const pendingList = (user, store) => as(user, `SELECT device_id, employee_id, label, can_approve, waiting_other_stores
  FROM public.list_pending_attendance_devices($1)`, [store]).then(rows);
const listRow = async (user, store, deviceId) => (await pendingList(user, store)).find(r => r.device_id === deviceId) ?? null;
const myState = (user, deviceId) => as(user, 'SELECT public.get_my_attendance_device_state($1) AS s', [deviceId]).then(r => r.rows[0].s);
const approvals = deviceId => db.query('SELECT store_id, approved_by FROM private.attendance_device_store_approvals WHERE device_id = $1 ORDER BY store_id', [deviceId]).then(rows);
// 하루 5번 제한을 피하려고 이전 요청 시각만 옮긴다(검사용, 판정과 무관).
const ageRequests = user => db.query(`UPDATE public.attendance_devices SET requested_at = requested_at - interval '2 days' WHERE user_id = $1`, [user]);
async function changeOf(user, label) {
  await ageRequests(user);
  const r = await register(user, label);
  check(r.status, 'pending', `${label}: change waits for approval`);
  return r.device_id;
}

// ── 직전 상태: 다른 매장(친구) 사장 혼자 승인해도 켜졌다(고치려는 경로) ──
check((await register(U.multi, 'QA-겸직 첫 폰')).status, 'active', 'before: first device active');
const beforeChange = await changeOf(U.multi, 'QA-겸직 직전 바꾸기');
await approve(U.fr, beforeChange);
check(await statusOf(beforeChange), 'active', 'before: friend store owner alone activated the device');
check(await resolvedBy(beforeChange), { [S.A]: true, [S.F]: true }, 'before: original store notice also resolved');
await db.exec('DELETE FROM public.notifications; DELETE FROM public.attendance_devices;');

await db.exec(await migration(MIGRATION));
await db.exec(await migration(MIGRATION)); // 재실행해도 같은 결과

// ── 11. 처음 등록(PN3): 바로 사용 + 본인이 사장이 아닌 재직 매장에 '등록됐어요' ──
const multiFirst = await register(U.multi, 'QA-겸직 첫 폰');
check(multiFirst.status, 'active', 'PN3: first device active');
check(await notices(multiFirst.device_id), [
  { store_id: S.A, title: '출퇴근 휴대폰이 등록됐어요', message: '겸직님의 출퇴근 휴대폰이 등록됐어요', resolved: false },
  { store_id: S.F, title: '출퇴근 휴대폰이 등록됐어요', message: '겸직님의 출퇴근 휴대폰이 등록됐어요', resolved: false },
], 'PN3: first registration notice per store');
const newbieFirst = await register(U.newbie, 'QA-새직원 첫 폰');
check(newbieFirst.status, 'active', 'PN3: newbie first device active');
check(await notices(newbieFirst.device_id), [
  { store_id: S.A, title: '출퇴근 휴대폰이 등록됐어요', message: '새직원님의 출퇴근 휴대폰이 등록됐어요', resolved: false },
], 'PN3: single store notice');
check((await visibleKeys(U.oA)).includes(key(newbieFirst.device_id)), true, 'PN3: owner reads first registration notice');
check((await visibleKeys(U.mA)).includes(key(newbieFirst.device_id)), true, 'PN3: manager reads first registration notice');
check((await visibleKeys(U.newbie)).includes(key(newbieFirst.device_id)), false, 'PN3: registering employee does not read it');
check((await visibleKeys(U.staffA)).includes(key(newbieFirst.device_id)), false, 'PN3: coworker does not read it');
check((await visibleKeys(U.fr)).includes(key(newbieFirst.device_id)), false, 'PN3: other store owner does not read it');
// 지운 매장·승인 안 된 멤버 매장에는 남기지 않는다.
const newbie2First = await register(U.newbie2, 'QA-새직원둘 첫 폰');
check((await notices(newbie2First.device_id)).map(x => x.store_id), [S.A], 'PN3: no notice for deleted store or pending membership');
// 사장 본인의 첫 등록(재직 매장이 본인 매장뿐)은 알림 없음.
const ownerFirst = await register(U.oA, 'QA-에이사장 첫 폰');
check(ownerFirst.status, 'active', 'PN3: owner first device active');
check(await notices(ownerFirst.device_id), [], 'PN3: owner own first registration has no notice');
// 본인이 사장인 매장(B)은 빼고 A에만.
const bossFirst = await register(U.boss, 'QA-보스 첫 폰');
check(bossFirst.status, 'active', 'PN3: boss first device active');
check((await notices(bossFirst.device_id)).map(x => x.store_id), [S.A], 'PN3: boss own store excluded');
check((await visibleKeys(U.mB)).includes(key(bossFirst.device_id)), false, 'PN3: own-store manager sees nothing');

// ── 1. 다른 매장(친구) 관리자만 승인 → 켜지지 않음 ──
const c1 = await changeOf(U.multi, 'QA-겸직 바꾸기 1');
check((await notices(c1)).map(x => [x.store_id, x.title]), [[S.A, '출퇴근 휴대폰 승인을 기다려요'], [S.F, '출퇴근 휴대폰 승인을 기다려요']], '1: pending notice per required store');
await approve(U.fr, c1); // 반환은 void(예전 앱은 빈 응답만 성공으로 본다, 아래 12에서 반환형 확인)
check(await statusOf(c1), 'pending', '1: friend approval alone keeps device pending');
check(await activeId(U.multi), multiFirst.device_id, '1: old phone keeps working');
check(await resolvedBy(c1), { [S.A]: false, [S.F]: true }, '1: only friend store notice resolved');
// 부분 승인(아직 대기)에서는 쓰던 기기의 '등록됐어요' 알림이 그대로 보인다.
check(await resolvedBy(multiFirst.device_id), { [S.A]: false, [S.F]: false }, '1: old phone notices untouched while pending');
check((await visibleKeys(U.oA)).includes(key(multiFirst.device_id)), true, '1: owner still reads old phone notice while pending');
check((await visibleKeys(U.fr)).includes(key(multiFirst.device_id)), true, '1: friend still reads old phone notice while pending');
check(await myState(U.multi, c1), 'pending', '1: employee still sees pending');
check(await listRow(U.fr, S.F, c1), { device_id: c1, employee_id: E[`${U.multi}@${S.F}`], label: 'QA-겸직 바꾸기 1', can_approve: false, waiting_other_stores: true },
  '1: friend list shows waiting for other stores');
check(await listRow(U.oA, S.A, c1), { device_id: c1, employee_id: E[`${U.multi}@${S.A}`], label: 'QA-겸직 바꾸기 1', can_approve: true, waiting_other_stores: false },
  '1: original store list can approve');
await approve(U.fr, c1); // 같은 매장이 한 번 더 눌러도 그대로
check(await statusOf(c1), 'pending', '1: repeated friend approval changes nothing');
check(await approvals(c1), [{ store_id: S.F, approved_by: U.fr }], '1: one store approval recorded');

// ── 2. 모든 매장 승인 뒤 켜짐(마지막 승인자가 activated_by) ──
await approve(U.oA, c1);
check(await device(c1), { status: 'active', activated_by: U.oA, revoked_reason: null }, '2: all stores approved → active, activated_by last approver');
check(await device(multiFirst.device_id), { status: 'revoked', activated_by: U.multi, revoked_reason: '새 기기 승인으로 대체' }, '2: old phone released');
check(await myState(U.multi, multiFirst.device_id), 'replaced', '2: old phone shows replaced (reason string kept)');
// 바꾸기 승인으로 켜지면 풀린 옛 기기의 '등록됐어요' 알림도 해결 처리된다(관리자 목록에서 사라짐).
check(await resolvedBy(multiFirst.device_id), { [S.A]: true, [S.F]: true }, '2: old phone notices resolved when replaced');
check((await visibleKeys(U.oA)).includes(key(multiFirst.device_id)), false, '2: owner no longer reads old phone notice');
check((await visibleKeys(U.fr)).includes(key(multiFirst.device_id)), false, '2: friend no longer reads old phone notice');
check((await visibleKeys(U.oA)).includes(key(newbieFirst.device_id)), true, '2: other employees first-registration notices untouched');
check(await resolvedBy(c1), { [S.A]: true, [S.F]: true }, '2: all notices resolved');
check((await visibleKeys(U.oA)).includes(key(c1)) || (await visibleKeys(U.fr)).includes(key(c1)), false, '2: resolved notices hidden');
await rejects(approve(U.oA, c1), 'ATTENDANCE_DEVICE_NOT_PENDING', '2: cannot approve twice');
// 순서를 바꿔도 같다: 원래 매장 점장 먼저 → 친구 사장이 마지막.
check((await register(U.swapper, 'QA-순서 첫 폰')).status, 'active', '2: swapper first device');
const c2 = await changeOf(U.swapper, 'QA-순서 바꾸기');
await approve(U.mA, c2);
check(await statusOf(c2), 'pending', '2: original manager first → still pending');
check(await resolvedBy(c2), { [S.A]: true, [S.F]: false }, '2: only original store notice resolved');
check((await listRow(U.mA, S.A, c2))?.waiting_other_stores, true, '2: manager list waiting');
await approve(U.fr, c2);
check(await device(c2), { status: 'active', activated_by: U.fr, revoked_reason: null }, '2: reverse order → active, activated_by friend');

// ── 3. 매장 1개 직원은 그대로(한 번 승인으로 켜짐) ──
check((await register(U.single, 'QA-한매장 첫 폰')).status, 'active', '3: single first device');
const c3 = await changeOf(U.single, 'QA-한매장 바꾸기');
check((await notices(c3)).map(x => x.store_id), [S.A], '3: one pending notice');
check(await listRow(U.mA, S.A, c3), { device_id: c3, employee_id: E[`${U.single}@${S.A}`], label: 'QA-한매장 바꾸기', can_approve: true, waiting_other_stores: false }, '3: list row');
await approve(U.mA, c3);
check(await device(c3), { status: 'active', activated_by: U.mA, revoked_reason: null }, '3: single approval activates');
check(await resolvedBy(c3), { [S.A]: true }, '3: notice resolved');
check((await notices(c3)).map(x => [x.store_id, x.title]), [[S.A, '출퇴근 휴대폰 승인을 기다려요']], '3: regular employee approval adds no changed notice');

// ── 4. 같은 사장의 두 매장: 점장(한 매장만)은 대기, 사장 한 번으로 켜짐 ──
check((await register(U.twin, 'QA-두매장 첫 폰')).status, 'active', '4: twin first device');
const c4 = await changeOf(U.twin, 'QA-두매장 바꾸기 1');
await approve(U.mA, c4);
check(await statusOf(c4), 'pending', '4: manager of one store → pending');
check(await listRow(U.mA, S.A, c4), { device_id: c4, employee_id: E[`${U.twin}@${S.A}`], label: 'QA-두매장 바꾸기 1', can_approve: false, waiting_other_stores: true }, '4: store A waiting');
check(await listRow(U.oA, S.A2, c4), { device_id: c4, employee_id: E[`${U.twin}@${S.A2}`], label: 'QA-두매장 바꾸기 1', can_approve: true, waiting_other_stores: false }, '4: store A2 can approve');
await approve(U.oA, c4);
check(await statusOf(c4), 'active', '4: owner approval completes');
const c4b = await changeOf(U.twin, 'QA-두매장 바꾸기 2');
await approve(U.oA, c4b);
check(await device(c4b), { status: 'active', activated_by: U.oA, revoked_reason: null }, '4: owner of both stores approves once');
check(await approvals(c4b), [{ store_id: S.A, approved_by: U.oA }, { store_id: S.A2, approved_by: U.oA }].sort((a, b) => a.store_id.localeCompare(b.store_id)), '4: both stores recorded at once');
check(await resolvedBy(c4b), { [S.A]: true, [S.A2]: true }, '4: both notices resolved');

// ── 5. 본인이 사장인 매장(B) + 다른 매장(A) 직원 ──
const c5 = await changeOf(U.boss, 'QA-보스 바꾸기');
check((await notices(c5)).map(x => x.store_id), [S.A], '5: pending notice only at A');
await rejects(approve(U.mB, c5), 'ATTENDANCE_ADMIN_REQUIRED', '5: own-store manager approval refused');
check(await pendingList(U.mB, S.B), [], '5: own store list hides the request');
check((await visibleKeys(U.mB)).includes(key(c5)), false, '5: own store manager sees no notice');
check((await listRow(U.oA, S.A, c5))?.can_approve, true, '5: other store can approve');
await approve(U.oA, c5);
check(await statusOf(c5), 'active', '5: other store approval activates');
check(await approvals(c5), [{ store_id: S.A, approved_by: U.oA }], '5: only A needed');
// 다른 매장에서도 일하는 사장의 바꾸기가 켜지면 본인 매장(B) 점장에게 '바뀌었어요'(20261203160000 '사장 본인 기기 변경은 같은 매장 점장이 본다').
check(await notices(c5), [
  { store_id: S.A, title: '출퇴근 휴대폰 승인을 기다려요', message: '보스님이 새 휴대폰으로 출퇴근하려고 해요. 승인해 주세요', resolved: true },
  { store_id: S.B, title: '출퇴근 휴대폰이 바뀌었어요', message: '보스님이 새 휴대폰으로 출퇴근해요', resolved: false },
].sort((x, y) => x.store_id.localeCompare(y.store_id)), '5: A request resolved, own store B gets changed notice');
check([(await visibleKeys(U.mB)).includes(key(c5)), (await visibleKeys(U.boss)).includes(key(c5)), (await visibleKeys(U.oA)).includes(key(c5))],
  [true, false, false], '5: B manager reads it, owner himself and A do not');

// ── 6. 자기 승인 금지, 무관한 사장·일반 직원·로그인 전 거절 ──
const c6 = await changeOf(U.single, 'QA-한매장 바꾸기 2');
await rejects(approve(U.single, c6), 'ATTENDANCE_DEVICE_SELF_APPROVAL', '6: self approval refused');
await rejects(approve(U.outsider, c6), 'ATTENDANCE_ADMIN_REQUIRED', '6: unrelated owner refused');
await rejects(approve(U.fr, c6), 'ATTENDANCE_ADMIN_REQUIRED', '6: owner of a store the employee does not work at refused');
await rejects(approve(U.staffA, c6), 'ATTENDANCE_ADMIN_REQUIRED', '6: coworker refused');
await rejects(as(null, 'SELECT public.approve_attendance_device($1)', [c6]), 'permission denied', '6: anon cannot call approve');
await rejects(pendingList(U.staffA, S.A), 'ATTENDANCE_ADMIN_REQUIRED', '6: coworker cannot list');
await rejects(pendingList(U.fr, S.A), 'ATTENDANCE_ADMIN_REQUIRED', '6: other store owner cannot list A');
await rejects(as(null, 'SELECT * FROM public.list_pending_attendance_devices($1)', [S.A]), 'permission denied', '6: anon cannot list');
check(await statusOf(c6), 'pending', '6: refused calls changed nothing');
check(await approvals(c6), [], '6: refused calls recorded no approval');
await approve(U.oA, c6);
check(await statusOf(c6), 'active', '6: owner approves');
// 점장 본인 기기는 점장이 승인하지 못하고 사장이 승인한다(기존 규칙 유지).
check((await register(U.mA, 'QA-에이점장 첫 폰')).status, 'active', '6: manager first device');
const c6m = await changeOf(U.mA, 'QA-에이점장 바꾸기');
await rejects(approve(U.mA, c6m), 'ATTENDANCE_DEVICE_SELF_APPROVAL', '6: manager cannot self-approve');
check((await listRow(U.mA, S.A, c6m))?.can_approve, false, '6: manager sees own request as not approvable');
await approve(U.oA, c6m);
check(await statusOf(c6m), 'active', '6: owner approves manager device');

// ── 7. 부분 승인 뒤 다른 매장이 거절 → 요청 전체 끝 ──
const c7 = await changeOf(U.multi, 'QA-겸직 바꾸기 거절');
await approve(U.fr, c7);
await revoke(U.oA, c7);
check(await statusOf(c7), 'revoked', '7: decline ends the request');
check(await resolvedBy(c7), { [S.A]: true, [S.F]: true }, '7: all notices resolved');
check(await activeId(U.multi), c1, '7: current phone kept');
check(await myState(U.multi, c7), 'declined', '7: employee sees declined');
await rejects(approve(U.fr, c7), 'ATTENDANCE_DEVICE_NOT_PENDING', '7: later approval refused');
await rejects(approve(U.oA, c7), 'ATTENDANCE_DEVICE_NOT_PENDING', '7: later approval refused (other store)');

// ── 8. 부분 승인 뒤 다시 요청 → 새 기기는 승인 0부터 ──
const c8a = await changeOf(U.multi, 'QA-겸직 다시 요청 앞');
await approve(U.fr, c8a);
const c8b = await changeOf(U.multi, 'QA-겸직 다시 요청 뒤');
check(await device(c8a), { status: 'revoked', activated_by: null, revoked_reason: '새 기기 등록 요청으로 대체' }, '8: earlier request superseded');
check(await myState(U.multi, c8a), 'superseded', '8: superseded state (reason string kept)');
check(await approvals(c8b), [], '8: new request starts with no approvals');
await approve(U.oA, c8b);
check(await statusOf(c8b), 'pending', '8: earlier friend approval does not carry over');
check((await listRow(U.fr, S.F, c8b))?.can_approve, true, '8: friend must approve again');
await approve(U.fr, c8b);
check(await statusOf(c8b), 'active', '8: approved by both → active');

// ── 9. 부분 승인 뒤 남은 매장에서 퇴사 → 승인한 매장이 다시 눌러 켬 ──
check((await register(U.mover, 'QA-이동 첫 폰')).status, 'active', '9: mover first device');
const c9 = await changeOf(U.mover, 'QA-이동 바꾸기');
await approve(U.oA, c9);
check(await statusOf(c9), 'pending', '9: waiting for F');
await db.query('UPDATE public.employees SET is_active = false WHERE id = $1', [E[`${U.mover}@${S.F}`]]);
check(await statusOf(c9), 'pending', '9: still employed at A → request kept');
check(await resolvedBy(c9), { [S.A]: true, [S.F]: true }, '9: F notice resolved by resignation');
check(await listRow(U.oA, S.A, c9), { device_id: c9, employee_id: E[`${U.mover}@${S.A}`], label: 'QA-이동 바꾸기', can_approve: true, waiting_other_stores: false }, '9: A can approve again');
await approve(U.oA, c9);
check(await statusOf(c9), 'active', '9: second press activates');

// ── 10. 승인 대기 중 새 매장 합류 → 그 매장 승인도 필요 ──
check((await register(U.joiner, 'QA-합류 첫 폰')).status, 'active', '10: joiner first device');
const c10 = await changeOf(U.joiner, 'QA-합류 바꾸기');
await hire(U.joiner, S.F, '합류');
await approve(U.oA, c10);
check(await statusOf(c10), 'pending', '10: new store approval also required');
check((await listRow(U.fr, S.F, c10))?.can_approve, true, '10: new store lists the request');
check((await notices(c10)).map(x => x.store_id), [S.A], '10: no pending notice was created for the new store (list only)');
await approve(U.fr, c10);
check(await statusOf(c10), 'active', '10: all current stores approved → active');
check((await notices(c10)).map(x => [x.store_id, x.title]), [[S.A, '출퇴근 휴대폰 승인을 기다려요']], '10: no changed notice for a non-owned store');

// ── 사장 본인 바꾸기(재직 매장이 본인 매장뿐): 바로 사용 + '바뀌었어요' (20261204173000과 같음) ──
await ageRequests(U.oA);
const ownerChange = await register(U.oA, 'QA-에이사장 새 폰');
check(ownerChange.status, 'active', 'owner-only change is immediate');
check((await notices(ownerChange.device_id)).map(x => [x.store_id, x.title]), [[S.A, '출퇴근 휴대폰이 바뀌었어요']], 'owner change notice kept');
check((await visibleKeys(U.mA)).includes(key(ownerChange.device_id)), true, 'owner change notice visible to the store manager');
// 사장 본인이 또 바꾸면: 옛 기기('바뀌었어요') 알림은 해결 처리, 새 기기의 '바뀌었어요'는 보인다.
await ageRequests(U.oA);
const ownerChange2 = await register(U.oA, 'QA-에이사장 새 폰 2');
check(ownerChange2.status, 'active', 'owner second change is immediate');
check(await device(ownerChange.device_id), { status: 'revoked', activated_by: U.oA, revoked_reason: '새 기기로 바꿈' }, 'owner old phone released (reason string kept)');
check(await resolvedBy(ownerChange.device_id), { [S.A]: true }, 'owner old phone notice resolved');
check(await notices(ownerChange2.device_id), [{ store_id: S.A, title: '출퇴근 휴대폰이 바뀌었어요', message: '에이사장님이 새 휴대폰으로 출퇴근해요', resolved: false }],
  'owner new phone notice unresolved');
check(await visibleKeys(U.mA).then(k => [k.includes(key(ownerChange.device_id)), k.includes(key(ownerChange2.device_id))]), [false, true],
  'manager sees only the new phone notice');

// ── 13. 삭제 대기 매장이 있을 때(3차 교차검증 HIGH): 알림 쓰기 감시(STORE_DELETED)에 걸려 퇴사·승인·다시 등록·거절이 막히지 않는다 ──
const y1d = (await register(U.y1, 'QA-와이일 폰')).device_id; // 처음 등록 → A·Y에 '등록됐어요'
await register(U.y2, 'QA-와이이 첫 폰'); const y2p = await changeOf(U.y2, 'QA-와이이 바꾸기');
await register(U.y3, 'QA-와이삼 첫 폰'); const y3p = await changeOf(U.y3, 'QA-와이삼 바꾸기');
await register(U.y4, 'QA-와이사 첫 폰'); const y4p = await changeOf(U.y4, 'QA-와이사 바꾸기');
await register(U.y5, 'QA-와이오 첫 폰'); const y5p = await changeOf(U.y5, 'QA-와이오 바꾸기');
check((await resolvedBy(y2p))[S.Y], false, '13: Y request notice exists before deletion');
await db.query('UPDATE public.stores SET deleted_at = now() WHERE id = $1', [S.Y]);
await rejects(db.query('UPDATE public.notifications SET is_read = true WHERE store_id = $1', [S.Y]), 'STORE_DELETED', '13: guard really blocks Y notice writes');
// (c) A에서 퇴사 처리(남은 재직은 삭제 대기 Y뿐 → 재직이 모두 끝남).
await db.query('UPDATE public.employees SET is_active = false WHERE id = $1', [E[`${U.y1}@${S.A}`]]);
check([await statusOf(y1d), await resolvedBy(y1d)], ['revoked', { [S.A]: true, [S.Y]: false }], '13c: resign at A works, Y notice left as is');
// (a) A 승인 → Y는 필요한 매장에서 빠져 켜짐.
await approve(U.oA, y2p);
check([await statusOf(y2p), await resolvedBy(y2p)], ['active', { [S.A]: true, [S.Y]: false }], '13a: approve works');
check((await visibleKeys(U.fr)).includes(key(y2p)), false, '13a: Y notice hidden while Y is pending deletion');
// (b) 다시 등록.
const y3again = await changeOf(U.y3, 'QA-와이삼 다시');
check([await statusOf(y3p), (await resolvedBy(y3p))[S.A], (await resolvedBy(y3again))[S.A]], ['revoked', true, false], '13b: re-register works');
// 일부(F) → 대기, 전부(A) → 켜짐.
await approve(U.fr, y4p);
check(await statusOf(y4p), 'pending', '13: partial approval works');
await approve(U.mA, y4p);
check(await statusOf(y4p), 'active', '13: full approval works');
// 거절.
await revoke(U.oA, y5p);
check([await statusOf(y5p), await resolvedBy(y5p)], ['revoked', { [S.A]: true, [S.Y]: false }], '13: reject works');
// 계정 삭제·파기·삭제 대기 아닌 매장 바로 삭제(실제 외래 키·게시판 제약·쓰기 감시).
await register(U.w1, 'QA-더블일 첫 폰'); const w1p = await changeOf(U.w1, 'QA-더블일 바꾸기');
await approve(U.oA, w1p);
await db.query('DELETE FROM auth.users WHERE id = $1', [U.w1]);
check([(await notices(w1p)).length, (await db.query('SELECT count(*)::int AS c FROM public.employees WHERE user_id = $1', [U.w1])).rows[0].c,
  (await db.query(`SELECT count(*)::int AS c FROM public.notifications WHERE attendance_employee_id = ANY($1::uuid[]) AND resolved_at IS NULL`,
    [[E[`${U.w1}@${S.A}`], E[`${U.w1}@${S.F}`]]])).rows[0].c], [2, 0, 0], '13: account deletion ends cleanly');
await register(U.w2, 'QA-더블이 첫 폰'); const w2p = await changeOf(U.w2, 'QA-더블이 바꾸기');
await approve(U.oA, w2p);
await db.query('UPDATE public.stores SET deleted_at = now() WHERE id = $1', [S.P]);
await db.transaction(async tx => { await tx.exec("SET LOCAL rattle.store_purge = 'on'"); await tx.query('DELETE FROM public.stores WHERE id = $1', [S.P]); });
check([(await notices(w2p)).map(x => x.store_id), await approvals(w2p)], [[S.A], [{ store_id: S.A, approved_by: U.oA }]], '13: purge ends cleanly');
await approve(U.oA, w2p);
check(await statusOf(w2p), 'active', '13: after purge A presses again → active');
await register(U.w3, 'QA-더블삼 첫 폰'); const w3p = await changeOf(U.w3, 'QA-더블삼 바꾸기');
await approve(U.oA, w3p);
await db.query('DELETE FROM public.stores WHERE id = $1', [S.H]);
check((await notices(w3p)).map(x => x.store_id), [S.A], '13: direct store delete ends cleanly');

// ── 12. 권한·재실행 ──
await rejects(as(U.oA, 'SELECT * FROM private.attendance_device_store_approvals'), 'permission denied', '12: approvals table not readable');
await rejects(as(U.oA, 'SELECT private.attendance_device_required_stores($1)', [U.multi]), 'permission denied', '12: helper not callable');
check(rows(await db.query(`SELECT r.rolname,
    has_table_privilege(r.rolname, 'private.attendance_device_store_approvals', 'SELECT') AS sel,
    has_table_privilege(r.rolname, 'private.attendance_device_store_approvals', 'INSERT') AS ins,
    has_function_privilege(r.rolname, 'private.attendance_device_required_stores(uuid)', 'EXECUTE') AS req,
    has_function_privilege(r.rolname, 'private.attendance_device_missing_stores(uuid,uuid)', 'EXECUTE') AS miss,
    has_function_privilege(r.rolname, 'private.resolve_attendance_device_store_notices(uuid,uuid[])', 'EXECUTE') AS res
  FROM pg_roles r WHERE r.rolname IN ('anon', 'authenticated', 'service_role') ORDER BY r.rolname`)),
  ['anon', 'authenticated', 'service_role'].map(rolname => ({ rolname, sel: false, ins: false, req: false, miss: false, res: false })), '12: private table/functions closed');
check(rows(await db.query(`SELECT relrowsecurity AS rls FROM pg_class WHERE oid = 'private.attendance_device_store_approvals'::regclass`)), [{ rls: true }], '12: RLS on');
check(rows(await db.query(`SELECT p.proname, has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
    has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth, p.prosecdef AS definer,
    coalesce((SELECT bool_or(c LIKE 'search_path=%') FROM unnest(p.proconfig) c), false) AS pinned
  FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
  WHERE ns.nspname = 'public' AND p.proname IN ('register_attendance_device', 'approve_attendance_device', 'revoke_attendance_device',
    'list_pending_attendance_devices', 'get_my_attendance_device_state') ORDER BY p.proname`)),
  ['approve_attendance_device', 'get_my_attendance_device_state', 'list_pending_attendance_devices', 'register_attendance_device', 'revoke_attendance_device']
    .map(proname => ({ proname, anon: false, auth: true, definer: true, pinned: true })), '12: public grants, SECURITY DEFINER, search_path');
check(rows(await db.query(`SELECT p.proname, p.prosecdef AS definer, coalesce((SELECT bool_or(c LIKE 'search_path=%') FROM unnest(p.proconfig) c), false) AS pinned
  FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace WHERE ns.nspname = 'private' AND (p.proname LIKE 'attendance_device_%' OR p.proname = 'resolve_attendance_device_store_notices')
  ORDER BY p.proname`)), ['attendance_device_missing_stores', 'attendance_device_required_stores', 'resolve_attendance_device_store_notices']
    .map(proname => ({ proname, definer: true, pinned: true })), '12: private helpers pinned');
// 다시 정의한 기존 함수(삭제 대기 매장 보정): 권한·DEFINER·search_path가 원래대로다.
check(rows(await db.query(`SELECT p.oid::regprocedure::text AS f, p.prosecdef AS definer,
    coalesce((SELECT bool_or(c LIKE 'search_path=%') FROM unnest(p.proconfig) c), false) AS pinned,
    has_function_privilege('anon', p.oid, 'EXECUTE') AS anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth,
    position('is_store_active(n.store_id)' in p.prosrc) > 0 AS active_only
  FROM pg_proc p WHERE p.oid IN ('private.resolve_attendance_device_notice(uuid)'::regprocedure, 'public.revoke_attendance_devices_on_resign()'::regprocedure,
    'private.resolve_attendance_device_store_notices(uuid,uuid[])'::regprocedure) ORDER BY 1`)),
  ['private.resolve_attendance_device_notice(uuid)', 'private.resolve_attendance_device_store_notices(uuid,uuid[])', 'revoke_attendance_devices_on_resign()']
    .map(f => ({ f, definer: true, pinned: true, anon: false, auth: false, active_only: true })), '12: notice writers limited to active stores, grants kept');
check(rows(await db.query(`SELECT pg_get_function_result('public.approve_attendance_device(uuid)'::regprocedure) AS r`)), [{ r: 'void' }], '12: approve still returns void');
check(rows(await db.query(`SELECT pg_get_function_result('public.list_pending_attendance_devices(uuid)'::regprocedure) AS r`)),
  [{ r: 'TABLE(device_id uuid, employee_id uuid, employee_name text, label text, requested_at timestamp with time zone, can_approve boolean, waiting_other_stores boolean)' }],
  '12: list keeps old columns and adds waiting_other_stores');
// 재실행해도 함수·권한·기록이 같다(승인 기록은 지워지지 않는다).
const snapshot = async () => rows(await db.query(`SELECT p.proname, md5(pg_get_functiondef(p.oid)) AS def, p.proacl::text AS acl
  FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
  WHERE (ns.nspname = 'public' AND p.proname IN ('register_attendance_device', 'approve_attendance_device', 'list_pending_attendance_devices'))
     OR (ns.nspname = 'private' AND p.proname IN ('attendance_device_required_stores', 'attendance_device_missing_stores', 'resolve_attendance_device_store_notices',
       'resolve_attendance_device_notice'))
     OR (ns.nspname = 'public' AND p.proname = 'revoke_attendance_devices_on_resign')
  ORDER BY p.proname`));
const before = { fns: await snapshot(), approvals: rows(await db.query('SELECT count(*)::int n FROM private.attendance_device_store_approvals')) };
await db.exec(await migration(MIGRATION));
check({ fns: await snapshot(), approvals: rows(await db.query('SELECT count(*)::int n FROM private.attendance_device_store_approvals')) }, before, '12: re-apply gives the same result');

console.log(`device all-stores approval SQL checks passed (${checks})`);
