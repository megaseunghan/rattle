// Local PGlite only: no environment credentials or remote writes. QA-20261201-schedule-edit.
// 근무표 편집(SCHED) 마이그레이션 3건을 축약 스키마에 적용해 확인한다.
//   20261201130000 반려 사유 칸 / 20261201131000 신청 승인·반려 RPC / 20261201132000 관리자 근무표 일괄 저장 RPC
// 권한 함수(is_store_owner·is_store_manager·is_store_admin·can_manage_employee_attendance)와 점장 본인 가드 트리거는
// 실제 마이그레이션 정의를 그대로 쓴다. 단일 연결이라 실제 동시 트랜잭션은 검사하지 않는다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const users = { owner: id(1), manager: id(2), regular: id(3), part: id(4), outside: id(5), resigned: id(6) };
const store = id(21), otherStore = id(22), deletedStore = id(23);
const emp = { manager: id(41), regular: id(42), part: id(43), resigned: id(44), other: id(45), deletedStoreEmp: id(46) };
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
const review = (user, requestId, approve, note = null) =>
  as(user, 'SELECT public.review_schedule_request($1, $2, $3) AS r', [requestId, approve, note]).then(r => r.rows[0].r);
const save = (user, changes, storeId = store) =>
  as(user, 'SELECT public.save_store_schedules($1, $2::jsonb) AS n', [storeId, JSON.stringify(changes)]).then(r => r.rows[0].n);
const schedules = employeeId => db.query(`SELECT day_of_week, is_working, start_time, end_time FROM public.employee_schedules
  WHERE employee_id = $1 ORDER BY day_of_week`, [employeeId]).then(r => r.rows);
const requestRow = requestId => db.query('SELECT status, review_note, reviewed_by FROM public.schedule_requests WHERE id = $1', [requestId]).then(r => r.rows[0]);
let nextRequest = 100;
async function addRequest(employeeId, days, storeId = store) {
  const requestId = id(nextRequest++);
  await db.query('INSERT INTO public.schedule_requests(id, store_id, employee_id, days) VALUES ($1, $2, $3, $4::jsonb)',
    [requestId, storeId, employeeId, JSON.stringify(days)]);
  return requestId;
}

await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth; CREATE SCHEMA private;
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
    requested_at timestamptz NOT NULL DEFAULT now(), reviewed_at timestamptz, reviewed_by uuid);
  GRANT SELECT ON public.employee_schedules, public.schedule_requests TO authenticated;`);

const core = await migration('20261117150000_role_model_core.sql');
for (const name of ['is_store_owner', 'is_store_manager', 'is_store_admin']) {
  await db.exec(extract(core, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`), name));
}
const managerPolicy = await migration('20261117170000_manager_rpc_policy.sql');
await db.exec(extract(managerPolicy, /CREATE OR REPLACE FUNCTION public\.can_manage_employee_attendance\([\s\S]*?\n\$\$;/, 'can_manage_employee_attendance'));
const autoApply = await migration('20261118140000_attendance_auto_apply.sql');
await db.exec(extract(autoApply, /CREATE OR REPLACE FUNCTION private\.guard_manager_self_attendance\(\)[\s\S]*?\nEND \$\$;/, 'guard_manager_self_attendance'));
for (const table of ['employee_schedules', 'schedule_requests']) {
  await db.exec(`CREATE TRIGGER manager_self_attendance_guard BEFORE INSERT OR UPDATE OR DELETE ON public.${table}
    FOR EACH ROW EXECUTE FUNCTION private.guard_manager_self_attendance()`);
}

await db.exec(`INSERT INTO auth.users VALUES ${Object.values(users).map(u => `('${u}')`).join(', ')};
  INSERT INTO public.stores VALUES ('${store}', '${users.owner}', '래틀', NULL), ('${otherStore}', '${users.outside}', '옆 매장', NULL),
    ('${deletedStore}', '${users.owner}', '지운 매장', now());
  INSERT INTO public.store_members(id, store_id, user_id, role, status) VALUES
    ('${id(61)}', '${store}', '${users.manager}', 'member', 'approved'), ('${id(62)}', '${store}', '${users.regular}', 'member', 'approved'),
    ('${id(63)}', '${store}', '${users.part}', 'member', 'approved'), ('${id(64)}', '${otherStore}', '${users.outside}', 'member', 'approved');
  INSERT INTO public.employees(id, store_id, user_id, name, is_active) VALUES
    ('${emp.manager}', '${store}', '${users.manager}', '점장', true), ('${emp.regular}', '${store}', '${users.regular}', '정규', true),
    ('${emp.part}', '${store}', '${users.part}', '파트', true), ('${emp.resigned}', '${store}', '${users.resigned}', '퇴사', false),
    ('${emp.other}', '${otherStore}', '${users.outside}', '옆', true), ('${emp.deletedStoreEmp}', '${deletedStore}', NULL, '지운', true);
  INSERT INTO private.store_managers VALUES ('${store}', '${id(61)}', '${emp.manager}', '${users.manager}');
  INSERT INTO public.employee_schedules(store_id, employee_id, day_of_week, is_working, start_time, end_time) VALUES
    ('${store}', '${emp.regular}', 1, true, '09:00', '18:00'), ('${store}', '${emp.regular}', 2, true, '09:00', '18:00'),
    ('${store}', '${emp.part}', 6, true, '12:00', '18:00'), ('${store}', '${emp.manager}', 1, true, '10:00', '19:00');`);

for (const file of ['20261130120000_schedule_same_time_check.sql', '20261201130000_schedule_request_review_note.sql',
  '20261201131000_review_schedule_request_rpc.sql', '20261201132000_save_store_schedules_rpc.sql']) {
  await db.exec(await migration(file));
}

// ── 1. 반려 사유 칸 ──
check((await db.query(`SELECT data_type FROM information_schema.columns WHERE table_name = 'schedule_requests' AND column_name = 'review_note'`)).rows,
  [{ data_type: 'text' }], 'review_note column added');
await rejects(db.query(`UPDATE public.schedule_requests SET review_note = repeat('가', 501)`).then(async () => {
  await addRequest(emp.part, [{ day_of_week: 3, is_working: false, start_time: null, end_time: null }]);
  return db.query(`UPDATE public.schedule_requests SET review_note = repeat('가', 501)`);
}), 'schedule_requests_review_note_length_check', 'review_note longer than 500 rejected');
await db.exec('DELETE FROM public.schedule_requests');

// ── 2. 승인·반려 RPC ──
const partDays = [
  { day_of_week: 6, is_working: true, start_time: '13:00', end_time: '19:00' },
  { day_of_week: 5, is_working: true, start_time: '22:00', end_time: '02:00' },
  { day_of_week: 3, is_working: false, start_time: null, end_time: null },
];
const approveMe = await addRequest(emp.part, partDays);
check(await review(users.owner, approveMe, true), { request_id: approveMe, status: 'approved' }, 'owner approves');
check(await schedules(emp.part), [
  { day_of_week: 3, is_working: false, start_time: null, end_time: null },
  { day_of_week: 5, is_working: true, start_time: '22:00:00', end_time: '02:00:00' },
  { day_of_week: 6, is_working: true, start_time: '13:00:00', end_time: '19:00:00' },
], 'approval writes requested days, overnight allowed, other days untouched');
check(await requestRow(approveMe), { status: 'approved', review_note: null, reviewed_by: users.owner }, 'approved status and reviewer');
await rejects(review(users.owner, approveMe, false, '다시'), 'SCHEDULE_REQUEST_ALREADY_REVIEWED', 'already reviewed rejected');

const rejectMe = await addRequest(emp.regular, [{ day_of_week: 1, is_working: false, start_time: null, end_time: null }]);
await rejects(review(users.manager, rejectMe, false, '   '), 'SCHEDULE_REJECT_NOTE_REQUIRED', 'blank reject note rejected');
await rejects(review(users.manager, rejectMe, false), 'SCHEDULE_REJECT_NOTE_REQUIRED', 'missing reject note rejected');
check(await review(users.manager, rejectMe, false, '  월요일은 사람이 모자라요  '), { request_id: rejectMe, status: 'rejected' }, 'manager rejects other employee');
check(await requestRow(rejectMe), { status: 'rejected', review_note: '월요일은 사람이 모자라요', reviewed_by: users.manager }, 'reject note trimmed and saved');
check((await schedules(emp.regular))[0], { day_of_week: 1, is_working: true, start_time: '09:00:00', end_time: '18:00:00' }, 'reject keeps schedule');

const managerOwn = await addRequest(emp.manager, [{ day_of_week: 5, is_working: true, start_time: '09:00', end_time: '15:00' }]);
await rejects(review(users.manager, managerOwn, true), 'SCHEDULE_OWNER_REQUIRED', 'manager cannot approve own request');
await rejects(review(users.manager, managerOwn, false, '본인'), 'SCHEDULE_OWNER_REQUIRED', 'manager cannot reject own request');
check((await requestRow(managerOwn)).status, 'pending', 'own request stays pending');
check(await review(users.owner, managerOwn, true), { request_id: managerOwn, status: 'approved' }, 'owner approves manager request');

const staffTry = await addRequest(emp.part, [{ day_of_week: 0, is_working: true, start_time: '10:00', end_time: '14:00' }]);
await rejects(review(users.regular, staffTry, true), 'SCHEDULE_REVIEW_FORBIDDEN', 'regular staff cannot review');
await rejects(review(users.part, staffTry, true), 'SCHEDULE_REVIEW_FORBIDDEN', 'requester cannot self approve');
await rejects(review(users.outside, staffTry, true), 'SCHEDULE_REVIEW_FORBIDDEN', 'other store cannot review');
await rejects(review(null, staffTry, true), 'permission denied', 'anon cannot execute');
await rejects(review(users.owner, id(999), true), 'SCHEDULE_REVIEW_FORBIDDEN', 'missing request looks like forbidden');
await rejects(review(users.owner, staffTry, false, '가'.repeat(501)), 'SCHEDULE_REJECT_NOTE_REQUIRED', 'reject note over 500 rejected, not cut');
await rejects(review(users.owner, staffTry, false, '\n\t '), 'SCHEDULE_REJECT_NOTE_REQUIRED', 'whitespace-only note rejected');

// 원자성: 근무표 반영 중 실패하면 신청도 대기로 남는다(같은 요일 두 번 → 형식 오류, 시작 = 끝 → 형식 오류).
const dup = await addRequest(emp.part, [{ day_of_week: 2, is_working: true, start_time: '10:00', end_time: '14:00' },
  { day_of_week: 2, is_working: false, start_time: null, end_time: null }]);
await rejects(review(users.owner, dup, true), 'SCHEDULE_INVALID_DAYS', 'duplicate weekday rejected');
// 시각 형식 오류('now' 등)는 표 제약(20261130120000)이 먼저 막아 신청 행이 생기지 않는다. RPC 형식 검사는 방어용이다.
const missingTime = await addRequest(emp.part, [{ day_of_week: 2, is_working: true, start_time: null, end_time: '14:00' }]);
await rejects(review(users.owner, missingTime, true), 'SCHEDULE_INVALID_DAYS', 'working day without start time rejected');
const badDay = await addRequest(emp.part, [{ day_of_week: 7, is_working: false }]);
await rejects(review(users.owner, badDay, true), 'SCHEDULE_INVALID_DAYS', 'weekday outside 0-6 rejected');
check((await requestRow(dup)).status, 'pending', 'failed approval keeps request pending');
check((await schedules(emp.part)).some(row => row.day_of_week === 2), false, 'failed approval writes nothing');
check((await review(users.owner, dup, false, '같은 요일이 두 번 있어요')).status, 'rejected', 'invalid request can still be rejected');

const resignedReq = await addRequest(emp.resigned, [{ day_of_week: 1, is_working: false }]);
await rejects(review(users.owner, resignedReq, true), 'SCHEDULE_EMPLOYEE_INACTIVE', 'resigned employee request not applied');
check((await review(users.owner, resignedReq, false, '퇴사했어요')).status, 'rejected', 'resigned employee request can be rejected');
const otherReq = await addRequest(emp.other, [{ day_of_week: 1, is_working: false }], otherStore);
await rejects(review(users.owner, otherReq, true), 'SCHEDULE_REVIEW_FORBIDDEN', 'other store request forbidden');
// 예전 자료: 신청 매장은 내 매장인데 직원은 다른 매장 → '점장 본인' 안내가 아니라 처리 불가.
const mismatchReq = await addRequest(emp.other, [{ day_of_week: 1, is_working: false }]);
await rejects(review(users.owner, mismatchReq, true), 'SCHEDULE_REVIEW_FORBIDDEN', 'request whose employee is in another store forbidden');
await rejects(review(users.owner, mismatchReq, false, '다른 매장'), 'SCHEDULE_REVIEW_FORBIDDEN', 'mismatched request cannot be rejected either');

// ── 3. 관리자 일괄 저장 RPC ──
check(await save(users.owner, [
  { employee_id: emp.regular, day_of_week: 1, is_working: true, start_time: '09:00', end_time: '18:30' },
  { employee_id: emp.regular, day_of_week: 2, is_working: false, start_time: '09:00', end_time: '18:00' },
  { employee_id: emp.part, day_of_week: 4, is_working: true, start_time: '18:00', end_time: '01:00' },
  { employee_id: emp.manager, day_of_week: 1, is_working: true, start_time: '10:00', end_time: '20:00' },
]), 4, 'owner saves several employees including manager');
check((await schedules(emp.regular)).slice(0, 2), [
  { day_of_week: 1, is_working: true, start_time: '09:00:00', end_time: '18:30:00' },
  { day_of_week: 2, is_working: false, start_time: null, end_time: null },
], 'saved values, day off drops times');
check((await schedules(emp.part)).find(row => row.day_of_week === 4), { day_of_week: 4, is_working: true, start_time: '18:00:00', end_time: '01:00:00' }, 'overnight saved');

check(await save(users.manager, [{ employee_id: emp.part, day_of_week: 0, is_working: true, start_time: '11:00', end_time: '15:00' }]), 1, 'manager saves other employee');
const before = await schedules(emp.regular);
await rejects(save(users.manager, [
  { employee_id: emp.regular, day_of_week: 3, is_working: true, start_time: '09:00', end_time: '18:00' },
  { employee_id: emp.manager, day_of_week: 2, is_working: true, start_time: '09:00', end_time: '18:00' },
]), 'SCHEDULE_OWNER_REQUIRED', 'manager own row rejects whole save');
check(await schedules(emp.regular), before, 'nothing saved when one row is rejected');
await rejects(save(users.owner, [
  { employee_id: emp.regular, day_of_week: 3, is_working: true, start_time: '09:00', end_time: '18:00' },
  { employee_id: emp.part, day_of_week: 3, is_working: true, start_time: '12:00', end_time: '12:00' },
]), 'SCHEDULE_INVALID_CHANGES', 'same start/end rejects whole save');
check(await schedules(emp.regular), before, 'nothing saved on invalid time');
await rejects(save(users.owner, [{ employee_id: emp.regular, day_of_week: 3, is_working: true, start_time: '09:00', end_time: '18:00' },
  { employee_id: emp.regular, day_of_week: 3, is_working: false }]), 'SCHEDULE_INVALID_CHANGES', 'duplicate employee/day rejected');
await rejects(save(users.owner, [{ employee_id: emp.other, day_of_week: 1, is_working: false }]), 'SCHEDULE_EMPLOYEE_NOT_FOUND', 'other store employee rejected');
await rejects(save(users.owner, [{ employee_id: emp.resigned, day_of_week: 1, is_working: false }]), 'SCHEDULE_EMPLOYEE_NOT_FOUND', 'resigned employee rejected');
await rejects(save(users.owner, [{ employee_id: 'not-a-uuid', day_of_week: 1, is_working: false }]), 'SCHEDULE_INVALID_CHANGES', 'bad uuid rejected');
await rejects(save(users.owner, [{ employee_id: emp.part, day_of_week: '1', is_working: 'yes' }]), 'SCHEDULE_INVALID_CHANGES', 'non boolean is_working rejected');
await rejects(save(users.owner, [{ employee_id: emp.part, day_of_week: 1, is_working: true, start_time: '25:00', end_time: '10:00' }]), 'SCHEDULE_INVALID_CHANGES', 'bad time rejected');
await rejects(save(users.owner, []), 'SCHEDULE_INVALID_CHANGES', 'empty list rejected');
await rejects(save(users.owner, Array.from({ length: 701 }, (_, i) => ({ employee_id: emp.part, day_of_week: i % 7, is_working: false }))),
  'SCHEDULE_INVALID_CHANGES', 'too many changes rejected');
for (const who of ['regular', 'part', 'outside']) {
  await rejects(save(users[who], [{ employee_id: emp.part, day_of_week: 1, is_working: false }]), 'SCHEDULE_ADMIN_REQUIRED', `${who} cannot save`);
}
await rejects(save(users.owner, [{ employee_id: emp.deletedStoreEmp, day_of_week: 1, is_working: false }], deletedStore), 'SCHEDULE_ADMIN_REQUIRED', 'deleted store rejected');
await rejects(save(null, [{ employee_id: emp.part, day_of_week: 1, is_working: false }]), 'permission denied', 'anon cannot execute save');

// ── 권한·설정 ──
check((await db.query(`SELECT p.proname, has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth, p.prosecdef AS definer, p.proconfig AS config
  FROM pg_proc p WHERE p.proname IN ('review_schedule_request', 'save_store_schedules') ORDER BY p.proname`)).rows,
  ['review_schedule_request', 'save_store_schedules'].map(proname => ({ proname, anon: false, auth: true, definer: true,
    config: ['search_path=pg_catalog, public, private, pg_temp'] })), 'grants and fixed search_path');

// ── 직원당 대기 신청 한 건(20261201140000) ──
await db.exec('DELETE FROM public.schedule_requests');
const insertPending = (id, employee) => db.query(`INSERT INTO public.schedule_requests(id, store_id, employee_id, days)
  VALUES ($1, $2, $3, '[]'::jsonb)`, [id, store, employee]);
const ONE_PENDING_FILE = '20261201140000_schedule_requests_one_pending.sql';
const pendA = '00000000-0000-4000-8000-00000000f001', pendB = '00000000-0000-4000-8000-00000000f002';
await insertPending(pendA, emp.part); await insertPending(pendB, emp.part);
await rejects(db.exec(await migration(ONE_PENDING_FILE)), 'SCHEDULE_PENDING_DUPLICATES', 'migration stops when duplicates exist');
await db.exec('ROLLBACK').catch(() => undefined);
check((await db.query(`SELECT count(*)::int AS n FROM pg_indexes WHERE indexname = 'schedule_requests_one_pending'`)).rows[0].n, 0,
  'no index created when stopped');
check((await db.query(`SELECT count(*)::int AS n FROM public.schedule_requests`)).rows[0].n, 2, 'duplicate rows left untouched');
await db.query(`DELETE FROM public.schedule_requests WHERE id = $1`, [pendB]);
const orphan = '00000000-0000-4000-8000-00000000f003';
await db.query(`INSERT INTO public.schedule_requests(id, store_id, employee_id, days) VALUES ($1, $2, $3, '[]'::jsonb)`, [orphan, otherStore, emp.regular]);
await rejects(db.exec(await migration(ONE_PENDING_FILE)), 'SCHEDULE_PENDING_ORPHANS', 'migration stops on store-mismatched pending');
await db.exec('ROLLBACK').catch(() => undefined);
await db.query(`DELETE FROM public.schedule_requests WHERE id = $1`, [orphan]);
await db.exec('CREATE INDEX schedule_requests_one_pending ON public.schedule_requests(employee_id)');
await rejects(db.exec(await migration(ONE_PENDING_FILE)), 'SCHEDULE_PENDING_INDEX_MISMATCH', 'migration stops on same-name different index');
await db.exec('ROLLBACK').catch(() => undefined);
await db.exec('DROP INDEX public.schedule_requests_one_pending');
await db.exec(await migration(ONE_PENDING_FILE));
await rejects(insertPending(pendB, emp.part), 'schedule_requests_one_pending', 'second pending for same employee rejected');
await db.query(`UPDATE public.schedule_requests SET status = 'rejected' WHERE id = $1`, [pendA]);
await insertPending(pendB, emp.part);
check((await db.query(`SELECT count(*)::int AS n FROM public.schedule_requests WHERE employee_id = $1`, [emp.part])).rows[0].n, 2,
  'new pending allowed after previous one handled');
await db.exec('DELETE FROM public.schedule_requests');

// ── 재실행 ──
for (const file of ['20261201130000_schedule_request_review_note.sql', '20261201131000_review_schedule_request_rpc.sql', '20261201132000_save_store_schedules_rpc.sql', ONE_PENDING_FILE]) {
  await db.exec(await migration(file));
}
check(await save(users.owner, [{ employee_id: emp.part, day_of_week: 1, is_working: false }]), 1, 'rerun keeps working');

console.log(`schedule edit SQL checks passed (${checks})`);
