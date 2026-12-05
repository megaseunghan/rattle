// 로컬 PGlite 전용(원격·자격증명 없음). QA-20261206-schedule-history, 가상 계정·매장만 사용.
// 20261206100000_schedule_history_and_day_exceptions: 근무표 이력(값이 바뀔 때만, 한 번 채우기, 신청 승인 표시),
// schedule_on 날짜별 조회, 공휴일·설정 표, 날짜별 예외 유일 색인, 앱 직접 쓰기 거절, get_store_day_exceptions 보이는 범위.
// 권한 함수(is_store_owner·is_store_manager·is_store_admin·is_store_member·is_current_store_member)는 실제 마이그레이션 정의를 쓰고,
// rls.admin_store_ids·rls.my_employee_keys는 같은 뜻의 축약본이다. 단일 연결이라 실제 동시 트랜잭션은 검사하지 않는다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const { PGlite } = await import(process.env.RATTLE_PGLITE_MODULE ?? '@electric-sql/pglite');

const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const u = { owner: id(1), manager: id(2), staff: id(3), part: id(4), part2: id(5), outside: id(6), resigned: id(7) };
const store = id(21), otherStore = id(22);
const e = { manager: id(41), staff: id(42), part: id(43), part2: id(44), outside: id(45), resigned: id(46), temp: id(47) };
let checks = 0;
const check = (actual, expected, name) => { assert.deepEqual(actual, expected, name); checks++; };
async function rejects(promise, pattern, name) { await assert.rejects(promise, err => new RegExp(pattern).test(String(err.message)), name); checks++; }
const migration = name => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8');
const extract = (sql, pattern, name) => { const found = sql.match(pattern)?.[0]; assert.ok(found, `${name} definition found`); return found; };
const rows = (sql, params = []) => db.query(sql, params).then(r => r.rows);
const dowOf = date => new Date(`${date}T00:00:00Z`).getUTCDay();
async function as(user, sql, params = []) {
  return db.transaction(async tx => {
    await tx.exec(user ? 'SET LOCAL ROLE authenticated' : 'SET LOCAL ROLE anon');
    await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user ?? '']);
    return tx.query(sql, params);
  });
}
const actor = user => db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user ?? '']);
const FILE = '20261206100000_schedule_history_and_day_exceptions.sql';

await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE SCHEMA auth; CREATE SCHEMA private; CREATE SCHEMA rls;
  CREATE TABLE auth.users(id uuid PRIMARY KEY);
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  GRANT USAGE ON SCHEMA public, auth, rls TO anon, authenticated, service_role;
  GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated;
  CREATE TABLE public.stores(id uuid PRIMARY KEY, owner_id uuid, name text, deleted_at timestamptz);
  CREATE TABLE public.store_members(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid, user_id uuid, role text NOT NULL DEFAULT 'member', status text);
  CREATE TABLE public.employees(id uuid PRIMARY KEY, store_id uuid REFERENCES public.stores(id) ON DELETE CASCADE, user_id uuid, name text,
    is_active boolean NOT NULL DEFAULT true, employment_type text NOT NULL DEFAULT 'regular');
  CREATE TABLE private.store_managers(store_id uuid PRIMARY KEY, member_id uuid, employee_id uuid, user_id uuid);
  CREATE TABLE public.employee_schedules(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE, employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    day_of_week smallint NOT NULL CHECK (day_of_week BETWEEN 0 AND 6), is_working boolean NOT NULL DEFAULT false, start_time time, end_time time,
    updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(employee_id, day_of_week));
  CREATE TABLE public.schedule_requests(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL, employee_id uuid NOT NULL,
    days jsonb NOT NULL, status text NOT NULL DEFAULT 'pending', reviewed_at timestamptz, reviewed_by uuid);
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.employee_schedules TO authenticated;`);
const core = await migration('20261117150000_role_model_core.sql');
for (const name of ['is_store_owner', 'is_store_manager', 'is_store_admin']) {
  await db.exec(extract(core, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`), name));
}
const resigned = await migration('20261204233000_resigned_member_access.sql');
await db.exec(extract(resigned, /CREATE OR REPLACE FUNCTION private\.is_current_store_member\([\s\S]*?\n\$\$;/, 'is_current_store_member'));
await db.exec(extract(resigned, /CREATE OR REPLACE FUNCTION public\.is_store_member\([\s\S]*?\n\$\$;/, 'is_store_member'));
// rls.* 축약본(20261202235000과 같은 뜻: 관리자 매장 목록, 본인 직원 행).
await db.exec(`CREATE FUNCTION rls.admin_store_ids() RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
    SELECT coalesce(array_agg(s.id ORDER BY s.id), '{}'::uuid[]) FROM public.stores s WHERE public.is_store_admin(s.id) $$;
  CREATE FUNCTION rls.my_employee_keys() RETURNS TABLE(store_id uuid, employee_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
    SELECT e.store_id, e.id FROM public.employees e WHERE e.user_id = (SELECT auth.uid()) $$;
  GRANT EXECUTE ON FUNCTION rls.admin_store_ids(), rls.my_employee_keys() TO authenticated;`);

await db.exec(`INSERT INTO auth.users VALUES ${Object.values(u).map(x => `('${x}')`).join(', ')};
  INSERT INTO public.stores VALUES ('${store}', '${u.owner}', 'QA-본점', NULL), ('${otherStore}', '${u.outside}', 'QA-옆 매장', NULL);
  INSERT INTO public.store_members(id, store_id, user_id, status) VALUES
    ('${id(61)}', '${store}', '${u.manager}', 'approved'), ('${id(62)}', '${store}', '${u.staff}', 'approved'),
    ('${id(63)}', '${store}', '${u.part}', 'approved'), ('${id(64)}', '${store}', '${u.part2}', 'approved'),
    ('${id(65)}', '${otherStore}', '${u.outside}', 'approved'), ('${id(66)}', '${store}', '${u.resigned}', 'approved');
  INSERT INTO public.employees(id, store_id, user_id, name, is_active, employment_type) VALUES
    ('${e.manager}', '${store}', '${u.manager}', '점장', true, 'regular'), ('${e.staff}', '${store}', '${u.staff}', '정규', true, 'regular'),
    ('${e.part}', '${store}', '${u.part}', '파트', true, 'part_time'), ('${e.part2}', '${store}', '${u.part2}', '파트둘', true, 'part_time'),
    ('${e.outside}', '${otherStore}', '${u.outside}', '옆', true, 'part_time'), ('${e.resigned}', '${store}', '${u.resigned}', '퇴사', false, 'part_time');
  INSERT INTO private.store_managers VALUES ('${store}', '${id(61)}', '${e.manager}', '${u.manager}');
  -- 배포 전 근무표: 정규 월요일(UTC 11-30 16:30 = 한국 12-01), 정규 토요일 휴무, 파트 화요일.
  INSERT INTO public.employee_schedules(store_id, employee_id, day_of_week, is_working, start_time, end_time, updated_at) VALUES
    ('${store}', '${e.staff}', 1, true, '09:00', '18:00', '2026-11-30T16:30:00Z'),
    ('${store}', '${e.staff}', 6, false, '10:00', '11:00', '2026-10-01T00:00:00Z'),
    ('${store}', '${e.part}', 2, true, '11:00', '17:00', '2026-11-15T03:00:00Z');`);

// ── 1. 한 번 채우기(두 번 실행해도 같음) ──
await db.exec(await migration(FILE));
await db.exec(await migration(FILE));
check(await rows(`SELECT employee_id, day_of_week, is_working, start_time, end_time, valid_from::text, source, changed_by
  FROM public.employee_schedule_history ORDER BY employee_id, day_of_week`), [
  { employee_id: e.staff, day_of_week: 1, is_working: true, start_time: '09:00:00', end_time: '18:00:00', valid_from: '2026-12-01', source: 'backfill', changed_by: null },
  { employee_id: e.staff, day_of_week: 6, is_working: false, start_time: null, end_time: null, valid_from: '2026-10-01', source: 'backfill', changed_by: null },
  { employee_id: e.part, day_of_week: 2, is_working: true, start_time: '11:00:00', end_time: '17:00:00', valid_from: '2026-11-15', source: 'backfill', changed_by: null },
], 'backfill: one row per schedule, KST date of updated_at, off day without times, rerun adds nothing');

// ── 2. 값이 실제로 바뀔 때만 한 줄 ──
const kstToday = (await rows(`SELECT ((now() AT TIME ZONE 'Asia/Seoul')::date)::text AS d`))[0].d;
const historyCount = async () => Number((await rows('SELECT count(*)::int AS n FROM public.employee_schedule_history'))[0].n);
await actor(u.owner);
let before = await historyCount();
await db.query(`UPDATE public.employee_schedules SET updated_at = now(), start_time = '09:00' WHERE employee_id = $1 AND day_of_week = 1`, [e.staff]);
check(await historyCount(), before, 'same values (only updated_at) adds no row');
await db.query(`UPDATE public.employee_schedules SET start_time = '12:00', end_time = '13:00' WHERE employee_id = $1 AND day_of_week = 6`, [e.staff]);
check(await historyCount(), before, 'changing times of an off day adds no row');
await db.query(`UPDATE public.employee_schedules SET start_time = '10:00' WHERE employee_id = $1 AND day_of_week = 1`, [e.staff]);
check(await rows(`SELECT is_working, start_time, end_time, valid_from::text, source, changed_by FROM public.employee_schedule_history
  WHERE employee_id = $1 AND day_of_week = 1 ORDER BY id DESC LIMIT 1`, [e.staff]),
  [{ is_working: true, start_time: '10:00:00', end_time: '18:00:00', valid_from: kstToday, source: 'edit', changed_by: u.owner }],
  'real change: one edit row, valid_from = KST today, changed_by = caller');
await db.query(`INSERT INTO public.employee_schedules(store_id, employee_id, day_of_week, is_working, start_time, end_time)
  VALUES ($1, $2, 3, true, '18:00', '02:00')`, [store, e.part]);
await db.query(`DELETE FROM public.employee_schedules WHERE employee_id = $1 AND day_of_week = 3`, [e.part]);
check(await rows(`SELECT is_working, start_time, end_time, source FROM public.employee_schedule_history
  WHERE employee_id = $1 AND day_of_week = 3 ORDER BY id`, [e.part]),
  [{ is_working: true, start_time: '18:00:00', end_time: '02:00:00', source: 'edit' }, { is_working: false, start_time: null, end_time: null, source: 'edit' }],
  'insert records the new day, delete records an off day');
await db.query(`UPDATE public.employee_schedules SET is_working = false, start_time = NULL, end_time = NULL WHERE employee_id = $1 AND day_of_week = 2`, [e.part]);
check((await rows(`SELECT is_working FROM public.employee_schedule_history WHERE employee_id = $1 AND day_of_week = 2 ORDER BY id DESC LIMIT 1`, [e.part]))[0],
  { is_working: false }, 'working → off recorded');

// 신청 승인(같은 트랜잭션에서 근무표를 쓰고 신청을 approved로) → 'request'. 다른 트랜잭션의 편집은 'edit' 그대로.
const req = id(300);
await db.query(`INSERT INTO public.schedule_requests(id, store_id, employee_id, days) VALUES ($1, $2, $3, '[]')`, [req, store, e.part]);
// 승인 표시는 '같은 트랜잭션 시각(now())의 줄'로 찾는다. PGlite의 시계는 밀리초 단위라 앞의 편집과 같은 시각이 될 수 있어
// (실제 Postgres는 마이크로초), 앞 편집과 시각이 겹치지 않게 잠깐 쉰다.
await new Promise(resolve => setTimeout(resolve, 5));
await db.transaction(async tx => {
  await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [u.manager]);
  await tx.query(`INSERT INTO public.employee_schedules(store_id, employee_id, day_of_week, is_working, start_time, end_time)
    VALUES ($1, $2, 4, true, '10:00', '15:00')`, [store, e.part]);
  await tx.query(`UPDATE public.schedule_requests SET status = 'approved', reviewed_at = now() WHERE id = $1`, [req]);
});
check(await rows(`SELECT source, changed_by FROM public.employee_schedule_history WHERE employee_id = $1 AND day_of_week = 4`, [e.part]),
  [{ source: 'request', changed_by: u.manager }], 'approval in the same transaction marks the row as request');
check((await rows(`SELECT source FROM public.employee_schedule_history WHERE employee_id = $1 AND day_of_week = 3 ORDER BY id LIMIT 1`, [e.part]))[0].source,
  'edit', 'earlier edit in another transaction stays edit');
const req2 = id(301);
await db.query(`INSERT INTO public.schedule_requests(id, store_id, employee_id, days) VALUES ($1, $2, $3, '[]')`, [req2, store, e.part]);
await db.query(`UPDATE public.schedule_requests SET status = 'rejected' WHERE id = $1`, [req2]);
check((await rows(`SELECT count(*)::int AS n FROM public.employee_schedule_history WHERE source = 'request'`))[0].n, 1, 'rejection marks nothing');

// 직원·매장이 지워지면(연쇄 삭제) 이력도 함께 사라지고 오류가 나지 않는다.
await db.query(`INSERT INTO public.employees(id, store_id, user_id, name) VALUES ($1, $2, NULL, '임시')`, [e.temp, store]);
await db.query(`INSERT INTO public.employee_schedules(store_id, employee_id, day_of_week, is_working, start_time, end_time) VALUES ($1, $2, 5, true, '09:00', '12:00')`, [store, e.temp]);
await db.query('DELETE FROM public.employees WHERE id = $1', [e.temp]);
check((await rows('SELECT count(*)::int AS n FROM public.employee_schedule_history WHERE employee_id = $1', [e.temp]))[0].n, 0, 'cascade delete leaves no orphan history');

// ── 3. schedule_on: 날짜별 근무표 ──
// part2: 이력을 직접 넣어 날짜를 고정한다. 월 = 2026-11-02의 요일, 금 = 2026-11-06의 요일, 수 = 2026-11-04의 요일.
const MON = dowOf('2026-11-02'), FRI = dowOf('2026-11-06'), WED = dowOf('2026-11-04'), TUE = dowOf('2026-11-03');
await db.query(`INSERT INTO public.employee_schedule_history(store_id, employee_id, day_of_week, is_working, start_time, end_time, valid_from, source) VALUES
  ($1, $2, $3, true, '09:00', '18:00', '2026-11-01', 'backfill'),
  ($1, $2, $4, true, '12:00', '20:00', '2026-12-01', 'backfill'),
  ($1, $2, $3, true, '10:00', '19:00', '2026-12-10', 'edit'),
  ($1, $2, $3, true, '11:00', '19:00', '2026-12-10', 'edit'),
  ($1, $2, $5, true, '08:00', '12:00', '2026-12-15', 'edit')`, [store, e.part2, MON, FRI, WED]);
const on = (emp, date) => rows('SELECT is_working, start_time, end_time FROM private.schedule_on($1, $2)', [emp, date]);
check(await on(e.part2, '2026-10-26'), [], 'before the earliest valid_from: unknown');
check(await on(e.part2, '2026-11-02'), [{ is_working: true, start_time: '09:00:00', end_time: '18:00:00' }], 'backfilled Monday');
check(await on(e.part2, '2026-12-14'), [{ is_working: true, start_time: '11:00:00', end_time: '19:00:00' }], 'same-day changes: last row wins');
check(await on(e.part2, '2026-12-07'), [{ is_working: true, start_time: '09:00:00', end_time: '18:00:00' }], 'before the change: previous value');
check(await on(e.part2, '2026-11-06'), [], 'weekday whose backfill date is later: unknown (same rule as lib/work/schedule.ts)');
check(await on(e.part2, '2026-12-04'), [{ is_working: true, start_time: '12:00:00', end_time: '20:00:00' }], 'Friday after its backfill date');
check(await on(e.part2, '2026-11-04'), [{ is_working: false, start_time: null, end_time: null }], 'weekday added later by edit: off before that');
check(await on(e.part2, '2026-12-16'), [{ is_working: true, start_time: '08:00:00', end_time: '12:00:00' }], 'weekday added by edit applies from its date');
check(await on(e.part2, '2026-11-03'), [{ is_working: false, start_time: null, end_time: null }], `weekday without rows (${TUE}): off`);
check(await on(e.manager, '2026-12-14'), [], 'employee without any history: unknown');
assert.equal(dowOf('2026-10-10'), 6);
check(await on(e.staff, '2026-10-10'), [{ is_working: false, start_time: null, end_time: null }], 'backfilled off day (Saturday)');
assert.equal(dowOf('2026-10-05'), 1);
check(await on(e.staff, '2026-10-05'), [], 'Monday before its own backfill date stays unknown even after the employee earliest date');

// ── 4. 설정·공휴일 ──
check((await rows('SELECT private.absence_rules_start()::text AS d'))[0].d, '2027-01-01', 'absence rules start defaults to 2027-01-01');
await db.query(`UPDATE private.payroll_rule_settings SET value = '2026-12-01' WHERE key = 'absence_rules_start'`);
await db.exec(await migration(FILE));
check((await rows('SELECT private.absence_rules_start()::text AS d'))[0].d, '2026-12-01', 'rerun keeps an overridden start date');
await db.query(`DELETE FROM private.payroll_rule_settings`);
check((await rows('SELECT private.absence_rules_start()::text AS d'))[0].d, '2027-01-01', 'missing setting falls back to 2027-01-01');
await db.exec(await migration(FILE));
await rejects(as(u.owner, 'SELECT private.absence_rules_start()'), 'permission denied', 'client cannot call private functions');
await rejects(as(u.owner, 'SELECT * FROM private.payroll_rule_settings'), 'permission denied', 'client cannot read rule settings');
check((await as(u.part, 'SELECT count(*)::int AS n FROM public.public_holidays')).rows[0].n, 28, 'logged-in user reads holidays');
check((await as(u.part, `SELECT name FROM public.public_holidays WHERE holiday_date = '2026-09-25'`)).rows, [{ name: '추석' }], 'holiday names');
await rejects(as(u.owner, `INSERT INTO public.public_holidays VALUES ('2027-02-07', '임의')`), 'permission denied', 'client cannot add holidays');
await rejects(as(null, 'SELECT * FROM public.public_holidays'), 'permission denied', 'anon cannot read holidays');

// ── 5. 앱 직접 쓰기 거절·읽기 범위 ──
await rejects(as(u.owner, `INSERT INTO public.employee_schedule_history(store_id, employee_id, day_of_week, is_working, valid_from, source)
  VALUES ('${store}', '${e.part}', 1, false, '2026-12-01', 'edit')`), 'permission denied', 'client cannot insert history');
await rejects(as(u.owner, `UPDATE public.employee_schedule_history SET source = 'edit'`), 'permission denied', 'client cannot update history');
await rejects(as(u.owner, 'DELETE FROM public.employee_schedule_history'), 'permission denied', 'client cannot delete history');
const visible = async user => (await as(user, 'SELECT DISTINCT employee_id FROM public.employee_schedule_history ORDER BY 1')).rows.map(r => r.employee_id);
const mainStoreEmployees = [e.staff, e.part, e.part2].sort();
check(await visible(u.owner), mainStoreEmployees, 'owner reads all history of the store');
check(await visible(u.manager), mainStoreEmployees, 'manager reads all history of the store');
check(await visible(u.staff), [e.staff], 'staff reads only own history');
check(await visible(u.outside), [], 'other store reads nothing');

// ── 6. 날짜별 예외: 유일 색인·쓰기 거절 ──
const addEx = (emp, date, kind, extra = {}) => db.query(`INSERT INTO public.schedule_day_exceptions(store_id, employee_id, work_date, kind, start_time, end_time,
  counterpart_employee_id, deduct_amount, is_paid) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
  [store, emp, date, kind, extra.start ?? null, extra.end ?? null, extra.counterpart ?? null, extra.amount ?? null, extra.paid ?? null]).then(r => r.rows[0].id);
const first = await addEx(e.staff, '2027-01-04', 'absence_approved', { paid: true });
await rejects(addEx(e.staff, '2027-01-04', 'absence_unexcused'), 'schedule_day_exceptions_one_live', 'second live non-cover row on the same day rejected');
await rejects(addEx(e.staff, '2027-01-04', 'cover_out', { start: '09:00', end: '18:00', counterpart: e.manager }), 'schedule_day_exceptions_one_live', 'cover_out also counts as the one live row');
await db.query('UPDATE public.schedule_day_exceptions SET revoked_at = now() WHERE id = $1', [first]);
await addEx(e.staff, '2027-01-04', 'absence_unexcused', { amount: 83871 });
await addEx(e.part, '2027-01-05', 'cover_in', { start: '09:00', end: '12:00', counterpart: e.part2 });
await addEx(e.part, '2027-01-05', 'cover_in', { start: '18:00', end: '22:00', counterpart: e.part2 });
await rejects(addEx(e.part, '2027-01-05', 'cover_in', { start: '09:00', end: '13:00', counterpart: e.part2 }), 'schedule_day_exceptions_one_live_cover_in', 'same start cover_in rejected');
await rejects(addEx(e.part2, '2027-01-05', 'cover_out'), 'schedule_day_exceptions_cover_times', 'cover row needs a time snapshot');
await rejects(addEx(e.part2, '2027-01-05', 'vacation'), 'schedule_day_exceptions_kind_check', 'unknown kind rejected');
await addEx(e.part2, '2027-01-05', 'cover_out', { start: '09:00', end: '12:00', counterpart: e.part });
await rejects(as(u.owner, `INSERT INTO public.schedule_day_exceptions(store_id, employee_id, work_date, kind) VALUES ('${store}', '${e.part}', '2027-01-06', 'store_closed')`),
  'permission denied', 'client cannot insert exceptions');
await rejects(as(u.owner, `UPDATE public.schedule_day_exceptions SET revoked_at = now()`), 'permission denied', 'client cannot revoke exceptions');
check((await as(u.part, 'SELECT DISTINCT employee_id FROM public.schedule_day_exceptions')).rows, [{ employee_id: e.part }], 'direct read: staff sees only own rows');
check((await as(u.manager, 'SELECT count(*)::int AS n FROM public.schedule_day_exceptions')).rows[0].n, 5, 'direct read: manager sees all rows');

// ── 7. get_store_day_exceptions ──
const dayEx = (user, from = '2027-01-01', to = '2027-01-31', storeId = store) =>
  as(user, 'SELECT * FROM public.get_store_day_exceptions($1, $2, $3)', [storeId, from, to]).then(r => r.rows);
const shape = list => list.map(r => `${r.employee_name}:${r.work_date.toISOString?.().slice(0, 10) ?? r.work_date}:${r.kind}:${r.counterpart_name ?? '-'}`);
const allRows = ['정규:2027-01-04:absence_unexcused:-', '파트:2027-01-05:cover_in:파트둘', '파트둘:2027-01-05:cover_out:파트', '파트:2027-01-05:cover_in:파트둘'];
check(shape(await dayEx(u.owner)), allRows, 'owner sees every live exception (revoked one hidden)');
check(shape(await dayEx(u.manager)), allRows, 'manager sees every live exception');
check(shape(await dayEx(u.staff)), allRows, 'staff sees own absence plus cover rows');
check(shape(await dayEx(u.part)), allRows.slice(1), 'peer sees only cover rows, not others\' absence');
check(Object.keys((await dayEx(u.owner))[0]).sort(), ['counterpart_name', 'employee_id', 'employee_name', 'end_time', 'kind', 'start_time', 'work_date'],
  'no amount columns returned');
await rejects(dayEx(u.outside), 'STORE_ACCESS_DENIED', 'other store denied');
await rejects(dayEx(u.resigned), 'STORE_ACCESS_DENIED', 'resigned member denied');
await rejects(dayEx(u.owner, '2027-01-01', '2027-03-04'), 'DAY_EXCEPTIONS_RANGE_INVALID', 'range over 62 days rejected');
await rejects(dayEx(u.owner, '2027-01-10', '2027-01-01'), 'DAY_EXCEPTIONS_RANGE_INVALID', 'reversed range rejected');
check((await dayEx(u.owner, '2027-01-01', '2027-03-03')).length, 4, '62-day range allowed');
await rejects(dayEx(null), 'permission denied', 'anon cannot execute');

// ── 8. 함수 속성 ──
check(await rows(`SELECT p.proname, p.prosecdef AS definer, p.proconfig AS config,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'get_store_day_exceptions'`),
  [{ proname: 'get_store_day_exceptions', definer: true, config: ['search_path=pg_catalog, public, private, pg_temp'], anon: false, auth: true }],
  'public RPC: definer, fixed search_path, logged-in only');
for (const fn of ['kst_today', 'schedule_on', 'absence_rules_start', 'record_schedule_history', 'mark_schedule_history_request']) {
  const r = (await rows(`SELECT has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth, has_function_privilege('service_role', p.oid, 'EXECUTE') AS service,
    p.proconfig IS NOT NULL AS fixed FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'private' AND p.proname = $1`, [fn]))[0];
  check(r, { auth: false, service: false, fixed: true }, `private.${fn}: no client execute, fixed search_path`);
}
for (const table of ['employee_schedule_history', 'schedule_day_exceptions', 'public_holidays']) {
  check((await rows(`SELECT relrowsecurity AS rls FROM pg_class WHERE oid = $1::regclass`, [`public.${table}`]))[0], { rls: true }, `${table}: RLS on`);
}

console.log(`schedule history SQL checks passed (${checks})`);
