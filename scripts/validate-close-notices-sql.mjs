// 로컬 PGlite 전용(원격·자격증명·네트워크 없음). QA-20261206-close-notices, 가상 계정·매장만 사용.
// 20261206100000 + 110000 + 150000: 급여 마감 안내(get_payroll_close_notices)와 상시 근로자 참고값(get_headcount_reference).
// 볼 것: 5인 이상 설정 매장에만 안내, 공휴일 근무·약속보다 더 일한 주·8시간 초과/야간 날 수, 금액 칸 없음,
//   상시 근로자 참고값은 설정과 어긋날 때만, 사장 매장 합산은 사장에게만(점장 null), 권한 없는 사람 거절, 공휴일 보정 줄.
// 날짜에 기대는 판단은 안쪽 함수(private.*_at)에 시각을 넘겨 고정한다. 공개 함수는 권한·모양만 본다.
// 출퇴근 짝 함수(public.attendance_shift_partner)는 정정 이력 없이 '바로 앞 출근과 16시간 안' 규칙만 쓰는 축약본으로 대신한다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const { PGlite } = await import(process.env.RATTLE_PGLITE_MODULE ?? '@electric-sql/pglite');

const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const names = ['owner', 'manager', 'staff', 'p1', 'p2', 'p3', 'p4', 'resigned', 'b1', 'b2', 'b3', 'dual', 'bManager', 'xOwner', 'x1', 'yOwner', 'y1', 'extra'];
const u = Object.fromEntries(names.map((n, i) => [n, id(i + 1)]));
const e = Object.fromEntries(names.map((n, i) => [n, id(i + 41)]));
const S = { a: id(21), b: id(22), bGone: id(23), x: id(24), y: id(25) };
let checks = 0;
const check = (actual, expected, name) => { assert.deepEqual(actual, expected, name); checks++; };
async function rejects(promise, pattern, name) { await assert.rejects(promise, err => new RegExp(pattern).test(String(err.message)), name); checks++; }
const migration = name => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8');
const extract = (sql, pattern, name) => { const found = sql.match(pattern)?.[0]; assert.ok(found, `${name} definition found`); return found; };
const rows = (sql, params = []) => db.query(sql, params).then(r => r.rows);
async function as(user, sql, params = []) {
  return db.transaction(async tx => {
    await tx.exec(user ? 'SET LOCAL ROLE authenticated' : 'SET LOCAL ROLE anon');
    await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user ?? '']);
    return tx.query(sql, params);
  });
}

await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE SCHEMA auth; CREATE SCHEMA private; CREATE SCHEMA rls;
  CREATE TABLE auth.users(id uuid PRIMARY KEY);
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  GRANT USAGE ON SCHEMA public, auth, rls TO anon, authenticated, service_role;
  GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated;
  CREATE TABLE public.stores(id uuid PRIMARY KEY, owner_id uuid, name text, deleted_at timestamptz, headcount_class text
    CHECK (headcount_class IS NULL OR headcount_class IN ('five_or_more', 'under_five', 'unknown')));
  CREATE TABLE public.store_members(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid, user_id uuid, role text NOT NULL DEFAULT 'member', status text);
  CREATE TABLE public.employees(id uuid PRIMARY KEY, store_id uuid REFERENCES public.stores(id) ON DELETE CASCADE, user_id uuid, name text,
    is_active boolean NOT NULL DEFAULT true, employment_type text NOT NULL DEFAULT 'regular');
  CREATE TABLE private.store_managers(store_id uuid PRIMARY KEY, member_id uuid, employee_id uuid, user_id uuid);
  CREATE TABLE public.employee_schedules(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE, employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    day_of_week smallint NOT NULL, is_working boolean NOT NULL DEFAULT false, start_time time, end_time time,
    updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(employee_id, day_of_week));
  CREATE TABLE public.schedule_requests(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL, employee_id uuid NOT NULL,
    days jsonb NOT NULL, status text NOT NULL DEFAULT 'pending', reviewed_at timestamptz, reviewed_by uuid);
  CREATE TABLE public.notifications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
    category text NOT NULL, type text NOT NULL, title text NOT NULL, message text NOT NULL, dedupe_key text,
    is_read boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(),
    recipient_user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE, board_post_id uuid, board_comment_id uuid, push_claimed_at timestamptz,
    UNIQUE(store_id, dedupe_key));
  ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
  CREATE TABLE public.notification_user_settings(store_id uuid NOT NULL, user_id uuid NOT NULL, setting_key text NOT NULL,
    enabled boolean NOT NULL, PRIMARY KEY(store_id, user_id, setting_key));
  CREATE TABLE public.push_tokens(token text PRIMARY KEY, user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE, platform text NOT NULL);
  -- 출퇴근 기록(20261116120000 + 20261118120000의 event_order·유효 기록 보기, 필요한 칸만).
  CREATE TABLE public.attendance_punches(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
    employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE, kind text NOT NULL CHECK (kind IN ('clock_in', 'clock_out')),
    punched_at timestamptz NOT NULL, work_date date NOT NULL, is_void boolean NOT NULL DEFAULT false,
    supersedes_id uuid REFERENCES public.attendance_punches(id) ON DELETE CASCADE, event_order bigint GENERATED ALWAYS AS IDENTITY);
  ALTER TABLE public.attendance_punches ENABLE ROW LEVEL SECURITY;
  CREATE VIEW public.attendance_effective_punches WITH (security_invoker = true) AS
    SELECT p.* FROM public.attendance_punches p
    WHERE NOT p.is_void AND NOT EXISTS (SELECT 1 FROM public.attendance_punches c WHERE c.supersedes_id = p.id);
  -- 축약본: 정정 이력 짝은 보지 않고 바로 앞(뒤) 유효 기록이 반대 종류이고 16시간 안이면 짝.
  CREATE FUNCTION public.attendance_shift_partner(p_target_punch_id uuid) RETURNS public.attendance_punches
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  DECLARE target public.attendance_punches; partner public.attendance_punches;
  BEGIN
    SELECT * INTO target FROM public.attendance_effective_punches WHERE id = p_target_punch_id;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF target.kind = 'clock_out' THEN
      SELECT * INTO partner FROM public.attendance_effective_punches p WHERE p.employee_id = target.employee_id
        AND (p.punched_at, p.event_order) < (target.punched_at, target.event_order) ORDER BY p.punched_at DESC, p.event_order DESC LIMIT 1;
      IF partner.kind = 'clock_in' AND target.punched_at - partner.punched_at <= interval '16 hours' THEN RETURN partner; END IF;
    END IF;
    RETURN NULL;
  END $$;
  REVOKE ALL ON FUNCTION public.attendance_shift_partner(uuid) FROM PUBLIC, anon, authenticated;`);
const core = await migration('20261117150000_role_model_core.sql');
for (const name of ['is_store_owner', 'is_store_manager', 'is_store_admin']) {
  await db.exec(extract(core, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`), name));
}
const resigned = await migration('20261204233000_resigned_member_access.sql');
await db.exec(extract(resigned, /CREATE OR REPLACE FUNCTION private\.is_current_store_member\([\s\S]*?\n\$\$;/, 'is_current_store_member'));
await db.exec(extract(resigned, /CREATE OR REPLACE FUNCTION public\.is_store_member\([\s\S]*?\n\$\$;/, 'is_store_member'));
await db.exec(`GRANT EXECUTE ON FUNCTION public.is_store_owner(uuid), public.is_store_manager(uuid), public.is_store_admin(uuid) TO authenticated;
  CREATE FUNCTION rls.admin_store_ids() RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
    SELECT coalesce(array_agg(s.id ORDER BY s.id), '{}'::uuid[]) FROM public.stores s WHERE public.is_store_admin(s.id) $$;
  CREATE FUNCTION rls.my_employee_keys() RETURNS TABLE(store_id uuid, employee_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
    SELECT e.store_id, e.id FROM public.employees e WHERE e.user_id = (SELECT auth.uid()) $$;
  GRANT EXECUTE ON FUNCTION rls.admin_store_ids(), rls.my_employee_keys() TO authenticated;`);

// 매장: A(5인 이상, 사장 owner), B(5인 미만, 같은 사장), B-삭제(같은 사장, 삭제됨), X(다른 사장), Y(다른 사장).
await db.exec(`INSERT INTO auth.users VALUES ${Object.values(u).map(x => `('${x}')`).join(', ')};
  INSERT INTO public.stores VALUES ('${S.a}', '${u.owner}', 'QA-A', NULL, 'five_or_more'), ('${S.b}', '${u.owner}', 'QA-B', NULL, 'under_five'),
    ('${S.bGone}', '${u.owner}', 'QA-B-삭제', now(), 'under_five'), ('${S.x}', '${u.xOwner}', 'QA-X', NULL, 'under_five'),
    ('${S.y}', '${u.yOwner}', 'QA-Y', NULL, 'unknown');`);
// [이름, 매장, 고용 형태, 재직]
const people = [['manager', 'a', 'regular', true], ['staff', 'a', 'regular', true], ['p1', 'a', 'part_time', true], ['p2', 'a', 'part_time', true],
  ['p3', 'a', 'part_time', true], ['p4', 'a', 'part_time', true], ['resigned', 'a', 'part_time', false],
  ['b1', 'b', 'part_time', true], ['b2', 'b', 'part_time', true], ['b3', 'b', 'part_time', true], ['bManager', 'b', 'regular', true],
  ['x1', 'x', 'part_time', true], ['y1', 'y', 'part_time', true], ['extra', 'b', 'part_time', true]];
for (const [n, s, type, active] of people) {
  await db.query('INSERT INTO public.store_members(id, store_id, user_id, status) VALUES ($1, $2, $3, $4)', [id(100 + names.indexOf(n)), S[s], u[n], 'approved']);
  await db.query('INSERT INTO public.employees VALUES ($1, $2, $3, $4, $5, $6)', [e[n], S[s], u[n], `직원-${n}`, active, type]);
}
// 같은 계정이 A·B 두 매장 직원(합산 때 한 사람으로 센다). B-삭제 매장 직원.
const dualA = id(80), dualB = id(81), gone1 = id(82);
await db.query(`INSERT INTO public.store_members(store_id, user_id, status) VALUES ($1, $3, 'approved'), ($2, $3, 'approved')`, [S.a, S.b, u.dual]);
await db.query(`INSERT INTO public.employees VALUES ($1, $3, $5, '직원-dualA', true, 'part_time'), ($2, $4, $5, '직원-dualB', true, 'part_time'),
  ($6, $7, NULL, '직원-gone', true, 'part_time')`, [dualA, dualB, S.a, S.b, u.dual, gone1, S.bGone]);
await db.query(`INSERT INTO private.store_managers VALUES ($1, $2, $3, $4), ($5, $6, $7, $8)`,
  [S.a, id(100 + names.indexOf('manager')), e.manager, u.manager, S.b, id(100 + names.indexOf('bManager')), e.bManager, u.bManager]);

for (const file of ['20261206100000_schedule_history_and_day_exceptions.sql', '20261206110000_shift_cover.sql',
  '20261206150000_close_notices_and_schedule_push.sql', '20261206150000_close_notices_and_schedule_push.sql']) {
  await db.exec(await migration(file));
}

// ── 0. 공휴일 보정 ──
check((await rows('SELECT count(*)::int AS n FROM public.public_holidays'))[0].n, 46, '28 base + 18 added holidays, rerun adds none');
check((await rows(`SELECT holiday_date::text AS d, name FROM public.public_holidays WHERE holiday_date IN ('2026-05-01', '2026-07-17', '2026-08-17', '2027-02-09', '2027-05-01', '2027-05-03', '2027-12-27') ORDER BY 1`)),
  [{ d: '2026-05-01', name: '노동절' }, { d: '2026-07-17', name: '제헌절' }, { d: '2026-08-17', name: '대체공휴일(광복절)' },
    { d: '2027-02-09', name: '대체공휴일(설날)' }, { d: '2027-05-01', name: '노동절' }, { d: '2027-05-03', name: '대체공휴일(노동절)' },
    { d: '2027-12-27', name: '대체공휴일(성탄절)' }], 'holiday names');

// 근무표(요일 0=일 … 6=토). 이력 적용일을 고정한다. p3는 근무표가 없다(모름).
const sched = [['p1', 6, '10:00', '16:00'], ['p2', 1, '09:00', '13:00'], ['p4', 2, '09:00', '12:00'], ['staff', 3, '09:00', '18:00'],
  ['resigned', 6, '10:00', '16:00'], ['manager', 4, '09:00', '18:00']];
for (const [n, dow, s, t] of sched) {
  await db.query(`INSERT INTO public.employee_schedules(store_id, employee_id, day_of_week, is_working, start_time, end_time) VALUES ($1, $2, $3, true, $4, $5)`,
    [S.a, e[n], dow, s, t]);
}
await db.exec(`UPDATE public.employee_schedule_history SET valid_from = '2026-01-01'`);
// p2는 2027-05-03(월, 대체공휴일) 대타로 쉼 → 근무표로는 세지 않는다. p3는 05-13(목, 부처님오신날) 대타 근무.
await db.query(`INSERT INTO public.schedule_day_exceptions(store_id, employee_id, work_date, kind, start_time, end_time, counterpart_employee_id)
  VALUES ($1, $2, '2027-05-03', 'cover_out', '09:00', '13:00', $3), ($1, $3, '2027-05-03', 'cover_in', '09:00', '13:00', $2),
    ($1, $3, '2027-05-13', 'cover_in', '10:00', '20:00', NULL)`, [S.a, e.p2, e.p3]);

// 출퇴근 기록(한국 시간). 끝 ≤ 시작이면 다음 날 퇴근. 기록 날짜는 출근 날짜.
const kst = (date, time) => `${date}T${time}:00+09:00`;
const nextDay = date => new Date(Date.parse(`${date}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
async function punch(emp, store, kind, at, workDate) {
  return (await rows(`INSERT INTO public.attendance_punches(store_id, employee_id, kind, punched_at, work_date) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [store, emp, kind, at, workDate]))[0].id;
}
async function pair(emp, store, date, start, end) {
  await punch(emp, store, 'clock_in', kst(date, start), date);
  return punch(emp, store, 'clock_out', kst(end <= start ? nextDay(date) : date, end), date);
}
const A = S.a;
await pair(e.p1, A, '2027-05-01', '10:00', '16:00');   // 노동절(토) 근무, 주(04-26~05-02) 360분 = 약속 360 → 안 셈
await pair(e.p1, A, '2027-05-04', '10:00', '11:30');   // 주(05-03~05-09) 90 + 360 = 450 ≥ 360 + 60 → 셈
await pair(e.p1, A, '2027-05-08', '10:00', '16:00');
await pair(e.p2, A, '2027-05-10', '09:00', '13:59');   // 299분, 약속 240 → 59분 더 → 안 셈
const replaced = await pair(e.p2, A, '2027-05-17', '09:00', '13:00'); // 정정으로 14:00 퇴근(300분, 60분 더 → 셈)
await db.query(`INSERT INTO public.attendance_punches(store_id, employee_id, kind, punched_at, work_date, supersedes_id) VALUES ($1, $2, 'clock_out', $3, '2027-05-17', $4)`,
  [A, e.p2, kst('2027-05-17', '14:00'), replaced]);
await pair(e.p3, A, '2027-05-13', '10:00', '20:00');   // 근무표 모름 → 주는 안 셈, 600분 → 긴 날
await punch(e.staff, A, 'clock_in', kst('2027-05-13', '09:00'), '2027-05-13'); // 정규직이 공휴일에 출근(퇴근 없음)
await pair(e.manager, A, '2027-05-20', '21:00', '22:30'); // 22시에 걸침 → 밤
await pair(e.manager, A, '2027-05-21', '06:00', '10:00'); // 06:00 시작 → 밤 아님
await pair(e.manager, A, '2027-05-22', '05:30', '09:00'); // 06시 전 → 밤
await pair(e.staff, A, '2027-05-26', '09:00', '13:00');   // 두 짝 합계 510분 → 긴 날
await pair(e.staff, A, '2027-05-26', '14:00', '18:30');
await pair(e.p1, A, '2027-05-31', '10:00', '18:00');      // 480분(초과 아님), 주 끝이 6월이라 5월 주에 안 들어감
await pair(e.p1, A, '2027-06-05', '10:00', '16:00');
await pair(e.b1, S.b, '2027-05-27', '09:00', '20:00');    // 다른 매장의 긴 날은 A에 안 들어감
await pair(e.x1, S.x, '2027-05-28', '22:00', '04:00');
await pair(e.p2, A, '2027-02-08', '09:00', '13:00');      // 설날 연휴(월) 근무
// 2027-02-09(화, 대체공휴일 설날): p4 근무표(화)로만 잡힌다.

const notices = (user, store, month, now = '2027-06-10T12:00:00+09:00') =>
  db.query('SELECT private.payroll_close_notices_at($1, $2, $3, $4) AS r', [u[user], store, month, now]).then(r => r.rows[0].r);
const keysOf = value => value && typeof value === 'object'
  ? Object.entries(value).flatMap(([k, v]) => [...(Array.isArray(value) ? [] : [k]), ...keysOf(v)]) : [];

// ── 1. 5인 이상 안내(A, 2027-05) ──
const may = await notices('owner', A, '2027-05');
check(may.five_or_more, {
  holiday_scheduled: { count: 3, names: ['직원-p1', '직원-p3', '직원-staff'] },
  over_promised_weeks: { count: 2, items: [
    { name: '직원-p1', week_start: '2027-05-03', week_end: '2027-05-09' },
    { name: '직원-p2', week_start: '2027-05-17', week_end: '2027-05-23' }] },
  long_or_night_days: { count: 4 },
}, 'May notices: holiday (part schedule 05-01, cover_in 05-13, regular punch), weeks (60-minute boundary, superseded punch), long/night days');
check(may.headcount, null, 'five_or_more setting never shows headcount');
check(keysOf(may).filter(k => /amount|pay|wage|gross|won|minutes/i.test(k)), [], 'no amount or minute fields anywhere');
check(await notices('manager', A, '2027-05'), may, 'manager gets the same store notices');
const feb = await notices('owner', A, '2027-02');
check(feb.five_or_more.holiday_scheduled, { count: 3, names: ['직원-p1', '직원-p2', '직원-p4'] },
  'Feb: 02-06(토) p1 schedule, 02-08 p2 punch, 02-09(대체공휴일) p4 schedule; resigned not counted');
check(feb.five_or_more.over_promised_weeks.count, 0, 'Feb no over weeks');
const june = await notices('owner', A, '2027-06');
check(june.five_or_more.over_promised_weeks.items, [{ name: '직원-p1', week_start: '2027-05-31', week_end: '2027-06-06' }], 'week ending in June belongs to June');
check(june.five_or_more.long_or_night_days.count, 0, '480 minutes exactly is not long');
check(await notices('owner', A, '2027-04'), { five_or_more: null, headcount: null }, 'all counts zero → five_or_more null');
check((await notices('owner', S.b, '2027-05')).five_or_more, null, 'under_five store never gets five_or_more');
check((await notices('xOwner', S.x, '2027-05')).five_or_more, null, 'other store: setting under_five → null');
for (const bad of ['2027-13', '2027-5', '0000-01', null]) {
  await rejects(notices('owner', A, bad), 'INVALID_YEAR_MONTH', `month ${bad} rejected`);
}

// ── 2. 상시 근로자 참고값 ──
// 창: 기준일 포함 30일. 2027-08-10 기준 → 07-12~08-10. 07-11(창 밖)에 사람을 더해도 바뀌지 않는다.
const days = ['2027-08-02', '2027-08-03', '2027-08-04'];
for (const d of days) {
  for (const emp of [e.b1, e.b2, e.b3]) await pair(emp, S.b, d, '10:00', '14:00');
  await punch(dualB, S.b, 'clock_in', kst(d, '09:00'), d);
  await punch(dualA, A, 'clock_in', kst(d, '15:00'), d);   // 같은 계정 → 합산에서 한 사람
  await pair(e.p1, A, d, '10:00', '14:00');
  await pair(gone1, S.bGone, d, '10:00', '14:00');          // 삭제한 매장은 합산에 넣지 않는다
  for (const emp of [e.x1]) await pair(emp, S.x, d, '10:00', '14:00');
}
await pair(e.extra, S.b, '2027-07-11', '10:00', '14:00');
const NOW_AUG = '2027-08-10T12:00:00+09:00';
const ref = user => db.query('SELECT private.headcount_reference_at($1, $2, $3) AS r', [u[user], S.b, NOW_AUG]).then(r => r.rows[0].r);
check(await ref('owner'), { store_avg: 4, owner_total_avg: 5, owner_store_count: 2 }, 'owner: store avg 4.0, owner total 5.0 over 2 live stores');
check(await ref('bManager'), { store_avg: 4, owner_total_avg: null, owner_store_count: null }, 'manager: no owner totals');
check((await notices('owner', S.b, '2027-08', NOW_AUG)).headcount,
  { setting: 'under_five', store_avg: 4, owner_total_avg: 5, owner_store_count: 2 }, 'under_five + owner total ≥ 5 → owner sees reference');
check((await notices('bManager', S.b, '2027-08', NOW_AUG)).headcount, null, 'same store for manager: no total → matches setting → null');
check((await notices('owner', S.b, '2027-07', NOW_AUG)).headcount, null, 'July anchor 07-31 window 07-02~07-31: one day with 1 person → matches');
// 3일 중 하루 사람을 더해 매장 평균을 5 이상으로(4, 4, 7 → 5.0).
for (const emp of [e.extra, e.bManager, id(83)]) {
  if (emp === id(83)) await db.query(`INSERT INTO public.employees VALUES ($1, $2, NULL, '직원-noUser', true, 'part_time')`, [emp, S.b]);
  await pair(emp, S.b, '2027-08-04', '15:00', '18:00');
}
check((await notices('bManager', S.b, '2027-08', NOW_AUG)).headcount, { setting: 'under_five', store_avg: 5, owner_total_avg: null, owner_store_count: null },
  'under_five + store avg ≥ 5 → manager sees store number only');
const xRef = (now = NOW_AUG, month = '2027-08') => db.query('SELECT private.payroll_close_notices_at($1, $2, $3, $4) AS r', [u.xOwner, S.x, month, now]).then(r => r.rows[0].r.headcount);
check(await xRef(), null, 'X: under_five, avg 1.0, own total 1.0 → null');
await db.query(`UPDATE public.stores SET headcount_class = 'unknown' WHERE id = $1`, [S.x]);
check(await xRef(), { setting: 'unknown', store_avg: 1, owner_total_avg: 1, owner_store_count: 1 }, 'unknown setting → always shows the number');
await db.query(`UPDATE public.stores SET headcount_class = NULL WHERE id = $1`, [S.x]);
check((await xRef()).setting, null, 'not chosen yet → shows the number');
await db.query(`UPDATE public.stores SET headcount_class = 'five_or_more' WHERE id = $1`, [S.x]);
check(await xRef(), null, 'five_or_more with low avg → hidden (cautious setting)');
check((await db.query('SELECT private.payroll_close_notices_at($1, $2, $3, $4) AS r', [u.yOwner, S.y, '2027-08', NOW_AUG])).rows[0].r,
  { five_or_more: null, headcount: null }, 'no records at all → null');
await db.query(`UPDATE public.stores SET headcount_class = 'unknown' WHERE id = $1`, [S.x]);
check((await xRef('2027-09-10T12:00:00+09:00')).store_avg, 1, 'past month anchors at its last day (08-31 window still has 08-02~04)');
check(await xRef('2027-09-10T12:00:00+09:00', '2027-09'), null, 'September (anchor 09-10, window 08-12~09-10) has no records → null');

// ── 3. 공개 함수: 권한·모양 ──
for (const n of ['owner', 'manager']) {
  const r = (await as(u[n], 'SELECT public.get_payroll_close_notices($1, $2) AS r', [A, '2027-05'])).rows[0].r;
  check(Object.keys(r).sort(), ['five_or_more', 'headcount'], `${n} can call notices`);
}
for (const n of ['staff', 'p1', 'xOwner', 'bManager', 'resigned']) {
  await rejects(as(u[n], 'SELECT public.get_payroll_close_notices($1, $2)', [A, '2027-05']), 'PAYROLL_CLOSE_FORBIDDEN', `${n} cannot read A notices`);
  await rejects(as(u[n], 'SELECT public.get_headcount_reference($1)', [A]), 'STORE_ACCESS_DENIED', `${n} cannot read A headcount`);
}
await rejects(as(u.owner, 'SELECT public.get_payroll_close_notices($1, $2)', [S.bGone, '2027-05']), 'PAYROLL_CLOSE_FORBIDDEN', 'deleted store rejected');
await rejects(as(null, 'SELECT public.get_payroll_close_notices($1, $2)', [A, '2027-05']), 'permission denied', 'anon cannot execute notices');
await rejects(as(null, 'SELECT public.get_headcount_reference($1)', [A]), 'permission denied', 'anon cannot execute headcount');
await rejects(as(u.owner, 'SELECT public.get_payroll_close_notices($1, $2)', [A, 'x']), 'INVALID_YEAR_MONTH', 'public validates month');
check(Object.keys((await as(u.owner, 'SELECT public.get_headcount_reference($1) AS r', [S.b])).rows[0].r).sort(),
  ['owner_store_count', 'owner_total_avg', 'store_avg'], 'headcount reference shape');
check((await as(u.owner, 'SELECT public.get_headcount_reference($1) AS r', [S.b])).rows[0].r.owner_store_count, 2, 'owner gets store count via public');
check((await as(u.bManager, 'SELECT public.get_headcount_reference($1) AS r', [S.b])).rows[0].r.owner_store_count, null, 'manager gets no store count via public');
await rejects(as(u.owner, 'SELECT private.payroll_close_notices_at($1, $2, $3, now())', [u.owner, A, '2027-05']), 'permission denied', 'client cannot call inner function');

// ── 4. 함수 속성 ──
const fns = await rows(`SELECT n.nspname, p.proname, p.prosecdef AS definer, p.proconfig IS NOT NULL AS fixed,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth,
  has_function_privilege('service_role', p.oid, 'EXECUTE') AS service
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE (n.nspname = 'public' AND p.proname IN ('get_payroll_close_notices', 'get_headcount_reference'))
     OR (n.nspname = 'private' AND p.proname IN ('store_work_pairs', 'promised_minutes_on', 'headcount_avg_at', 'headcount_values',
       'headcount_reference_at', 'payroll_close_notices_at')) ORDER BY 1, 2`);
check(fns.length, 8, 'function count');
for (const f of fns) {
  if (f.nspname === 'public') check([f.definer, f.fixed, f.anon, f.auth, f.service], [true, true, false, true, true], `public.${f.proname}`);
  else check([f.fixed, f.anon, f.auth, f.service], [true, false, false, false], `private.${f.proname}: no client execute`);
}
const source = await migration('20261206150000_close_notices_and_schedule_push.sql');
check(/\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+public\.payroll\b/i.test(source), false, 'migration never writes payroll');

console.log(`close notices SQL checks passed (${checks})`);
