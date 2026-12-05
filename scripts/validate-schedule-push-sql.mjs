// 로컬 PGlite 전용(원격·자격증명·네트워크 없음, 실제 푸시 발송 없음). QA-20261206-schedule-push, 가상 계정·매장·토큰만 사용.
// 20261206100000 + 110000 + 150000의 claim_schedule_push: 대타 알림 줄을 한 번만 집는다, 받는 사람(끈 사람·행동한 본인 제외,
// 다른 매장 사람 없음, 매장 줄은 사장·점장), 신청자는 요청 알림만·수락자는 수락·정해짐 알림만, 신청자·수락자 아닌 사람 거절,
// 15분 지난 줄 제외, 클라이언트 역할 실행 거절. 날짜에 기대는 대타 함수는 안쪽 함수(private.*_at)에 시각을 넘겨 고정한다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const { PGlite } = await import(process.env.RATTLE_PGLITE_MODULE ?? '@electric-sql/pglite');

const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const names = ['owner', 'manager', 'staff', 'p1', 'p2', 'p3', 'p4', 'pending', 'outside', 'outsideOwner'];
const u = Object.fromEntries(names.map((n, i) => [n, id(i + 1)]));
const e = Object.fromEntries(names.map((n, i) => [n, id(i + 41)]));
const store = id(21), otherStore = id(22);
const whoUser = Object.fromEntries(Object.entries(u).map(([k, v]) => [v, k]));
let checks = 0;
const check = (actual, expected, name) => { assert.deepEqual(actual, expected, name); checks++; };
async function rejects(promise, pattern, name) { await assert.rejects(promise, err => new RegExp(pattern).test(String(err.message)), name); checks++; }
const migration = name => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8');
const extract = (sql, pattern, name) => { const found = sql.match(pattern)?.[0]; assert.ok(found, `${name} definition found`); return found; };
const rows = (sql, params = []) => db.query(sql, params).then(r => r.rows);
async function asRole(role, user, sql, params = []) {
  return db.transaction(async tx => {
    await tx.exec(`SET LOCAL ROLE ${role}`);
    await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user ?? '']);
    return tx.query(sql, params);
  });
}

await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE SCHEMA auth; CREATE SCHEMA private; CREATE SCHEMA rls;
  CREATE TABLE auth.users(id uuid PRIMARY KEY);
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  GRANT USAGE ON SCHEMA public, auth, rls TO anon, authenticated, service_role;
  GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
  CREATE TABLE public.stores(id uuid PRIMARY KEY, owner_id uuid, name text, deleted_at timestamptz, headcount_class text);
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
  -- 20261205151000의 push_tokens 모양(토큰 → 계정). 클라이언트 권한 없음.
  CREATE TABLE public.push_tokens(token text PRIMARY KEY, user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE, platform text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now());
  ALTER TABLE public.push_tokens ENABLE ROW LEVEL SECURITY;
  -- 150000의 안내 함수가 만들어질 때 필요한 최소 출퇴근 모양(이 검사에서는 쓰지 않는다).
  CREATE TABLE public.attendance_punches(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid, employee_id uuid, kind text,
    punched_at timestamptz, work_date date, is_void boolean NOT NULL DEFAULT false, supersedes_id uuid, event_order bigint GENERATED ALWAYS AS IDENTITY);
  CREATE VIEW public.attendance_effective_punches AS SELECT p.* FROM public.attendance_punches p WHERE NOT p.is_void;
  CREATE FUNCTION public.attendance_shift_partner(p_target_punch_id uuid) RETURNS public.attendance_punches LANGUAGE sql STABLE AS $$ SELECT NULL::public.attendance_punches $$;`);
const core = await migration('20261117150000_role_model_core.sql');
for (const name of ['is_store_owner', 'is_store_manager', 'is_store_admin']) {
  await db.exec(extract(core, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`), name));
}
const resigned = await migration('20261204233000_resigned_member_access.sql');
await db.exec(extract(resigned, /CREATE OR REPLACE FUNCTION private\.is_current_store_member\([\s\S]*?\n\$\$;/, 'is_current_store_member'));
await db.exec(extract(resigned, /CREATE OR REPLACE FUNCTION public\.is_store_member\([\s\S]*?\n\$\$;/, 'is_store_member'));
await db.exec(`CREATE FUNCTION rls.admin_store_ids() RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
    SELECT coalesce(array_agg(s.id ORDER BY s.id), '{}'::uuid[]) FROM public.stores s WHERE public.is_store_admin(s.id) $$;
  CREATE FUNCTION rls.my_employee_keys() RETURNS TABLE(store_id uuid, employee_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
    SELECT e.store_id, e.id FROM public.employees e WHERE e.user_id = (SELECT auth.uid()) $$;
  GRANT EXECUTE ON FUNCTION rls.admin_store_ids(), rls.my_employee_keys() TO authenticated;`);

// 사람: 사장(직원 기록 없음), 점장·정규(정규직), 파트 넷(p4는 대타 알림 끔), 대기 계정 파트, 옆 매장 파트.
await db.exec(`INSERT INTO auth.users VALUES ${Object.values(u).map(x => `('${x}')`).join(', ')};
  INSERT INTO public.stores VALUES ('${store}', '${u.owner}', 'QA-본점', NULL, NULL), ('${otherStore}', '${u.outsideOwner}', 'QA-옆 매장', NULL, NULL);`);
const people = [['manager', 'regular', 'approved'], ['staff', 'regular', 'approved'], ['p1', 'part_time', 'approved'], ['p2', 'part_time', 'approved'],
  ['p3', 'part_time', 'approved'], ['p4', 'part_time', 'approved'], ['pending', 'part_time', 'pending']];
for (const [n, type, status] of people) {
  await db.query('INSERT INTO public.store_members(id, store_id, user_id, status) VALUES ($1, $2, $3, $4)', [id(100 + names.indexOf(n)), store, u[n], status]);
  await db.query('INSERT INTO public.employees VALUES ($1, $2, $3, $4, true, $5)', [e[n], store, u[n], `직원-${n}`, type]);
}
await db.query(`INSERT INTO public.store_members(store_id, user_id, status) VALUES ($1, $2, 'approved')`, [otherStore, u.outside]);
await db.query(`INSERT INTO public.employees VALUES ($1, $2, $3, '직원-outside', true, 'part_time')`, [e.outside, otherStore, u.outside]);
await db.query(`INSERT INTO private.store_managers VALUES ($1, $2, $3, $4)`, [store, id(100 + names.indexOf('manager')), e.manager, u.manager]);
// 기기 토큰: 모두 하나씩, p2는 둘.
for (const n of names) await db.query(`INSERT INTO public.push_tokens(token, user_id, platform) VALUES ($1, $2, 'ios')`, [`ExponentPushToken[${n}-1]`, u[n]]);
await db.query(`INSERT INTO public.push_tokens(token, user_id, platform) VALUES ('ExponentPushToken[p2-2]', $1, 'android')`, [u.p2]);

for (const file of ['20261206100000_schedule_history_and_day_exceptions.sql', '20261206110000_shift_cover.sql',
  '20261206150000_close_notices_and_schedule_push.sql', '20261206150000_close_notices_and_schedule_push.sql']) {
  await db.exec(await migration(file));
}
// 알림 끄기: p4(대타 요청 알림), 옆 매장 사람은 상관없음.
await db.query(`INSERT INTO public.notification_user_settings VALUES ($1, $2, 'shift_cover', false), ($1, $3, 'shift_cover', true)`, [store, u.p4, u.p3]);

// 근무표: p1 토 11–17, p2 일 11–17, 정규 토 09–18. 기준 2027-01-15(금) 10:00 KST.
for (const [n, dow, s, t] of [['p1', 6, '11:00', '17:00'], ['p2', 0, '11:00', '17:00'], ['staff', 6, '09:00', '18:00']]) {
  await db.query(`INSERT INTO public.employee_schedules(store_id, employee_id, day_of_week, is_working, start_time, end_time) VALUES ($1, $2, $3, true, $4, $5)`,
    [store, e[n], dow, s, t]);
}
await db.exec(`UPDATE public.employee_schedule_history SET valid_from = '2026-01-01'`);
const NOW = '2027-01-15T10:00:00+09:00';
const request = (user, date) => db.query('SELECT private.request_shift_cover_at($1, $2, $3, $4) AS r', [u[user], store, date, NOW]).then(r => r.rows[0].r);
const accept = (user, req) => db.query('SELECT private.accept_shift_cover_at($1, $2, $3) AS r', [u[user], req, NOW]);
// Edge Function과 같은 역할(service_role)로 부른다.
const claim = (actor, req) => asRole('service_role', null, 'SELECT * FROM public.claim_schedule_push($1, $2)', [actor ? u[actor] : null, req])
  .then(r => r.rows);
const show = list => list.map(r => `${r.kind}:${r.token}`).sort();
const unclaimed = req => rows(`SELECT type FROM public.notifications WHERE dedupe_key LIKE $1 AND push_claimed_at IS NULL ORDER BY type`, [`shift_cover:${req}:%`])
  .then(list => list.map(r => r.type));

// ── 1. 파트타이머 대타: p1 신청 → p2 수락 ──
const r1 = await request('p1', '2027-01-16');
check(await unclaimed(r1), ['cover_requested', 'cover_requested', 'cover_requested'], 'requested rows for p2, p3, p4 (pending/other store not created)');
await rejects(claim('p2', r1), 'SCHEDULE_PUSH_FORBIDDEN', 'colleague (not yet acceptor) cannot claim');
await rejects(claim('owner', r1), 'SCHEDULE_PUSH_FORBIDDEN', 'owner is neither requester nor acceptor');
await rejects(claim('outside', r1), 'SCHEDULE_PUSH_FORBIDDEN', 'other store user rejected');
await rejects(claim(null, r1), 'SCHEDULE_PUSH_FORBIDDEN', 'missing actor rejected');
await rejects(claim('p1', id(999)), 'SCHEDULE_PUSH_FORBIDDEN', 'unknown request rejected');
const first = await claim('p1', r1);
check(show(first), ['cover_requested:ExponentPushToken[p2-1]', 'cover_requested:ExponentPushToken[p2-2]', 'cover_requested:ExponentPushToken[p3-1]'],
  'requested push: each colleague device, p4 opted out, no actor, no other store');
check(first.every(r => r.title === '직원-p1 님이 대타를 구해요' && r.body === '1월 16일(토) 11:00–17:00' && r.store_name === 'QA-본점' && r.store_id === store), true,
  'title/body/store come from the server row');
check(await unclaimed(r1), [], 'all requested rows claimed (opted-out row too)');
check(await claim('p1', r1), [], 'claiming again returns nothing (once only)');

await accept('p2', r1);
check(await claim('p1', r1), [], 'requester cannot pull accepted/filled rows');
check(await unclaimed(r1), ['cover_accepted', 'cover_filled'], 'accepted/filled rows still waiting for the acceptor');
const second = await claim('p2', r1);
check(show(second), ['cover_accepted:ExponentPushToken[p1-1]', 'cover_filled:ExponentPushToken[manager-1]', 'cover_filled:ExponentPushToken[owner-1]'],
  'acceptor push: requester + store row to owner and manager');
check(second.find(r => r.kind === 'cover_filled').title, '대타가 정해졌어요', 'store row title');
check(await claim('p2', r1), [], 'acceptor claim is once only');

// ── 2. 정규직 대타: 정규 신청 → 점장 수락(매장 줄에서 행동한 점장은 빠지고, 사장은 알림을 껐다) ──
const r2 = await request('staff', '2027-01-16');
check(show(await claim('staff', r2)), ['cover_requested:ExponentPushToken[manager-1]'], 'regular request goes to the other regular (manager) only');
await db.query(`INSERT INTO public.notification_user_settings VALUES ($1, $2, 'shift_cover', false)`, [store, u.owner]);
await accept('manager', r2);
check(show(await claim('manager', r2)), ['cover_accepted:ExponentPushToken[staff-1]'], 'acting manager and opted-out owner get no store push');
check(await unclaimed(r2), [], 'store row marked claimed even with no device to send');

// ── 3. 15분이 지난 줄, 받는 사람이 매장을 떠난 경우 ──
const r3 = await request('p2', '2027-01-17');
await db.query(`UPDATE public.notifications SET created_at = now() - interval '20 minutes' WHERE dedupe_key LIKE $1`, [`shift_cover:${r3}:%`]);
check(await claim('p2', r3), [], 'rows older than 15 minutes are not claimed');
check((await unclaimed(r3)).length, 3, 'old rows stay unclaimed');
await db.query(`UPDATE public.notifications SET created_at = now() WHERE dedupe_key LIKE $1`, [`shift_cover:${r3}:%`]);
await db.query(`UPDATE public.store_members SET status = 'left' WHERE user_id = $1 AND store_id = $2`, [u.p3, store]);
check(show(await claim('p2', r3)), ['cover_requested:ExponentPushToken[p1-1]'], 'member who left in the meantime is skipped (p4 still opted out)');

// ── 4. 클라이언트 역할 거절·함수 속성 ──
for (const role of ['authenticated', 'anon']) {
  await rejects(asRole(role, u.p1, 'SELECT * FROM public.claim_schedule_push($1, $2)', [u.p1, r1]), 'permission denied', `${role} cannot execute claim`);
}
const fn = (await rows(`SELECT p.prosecdef AS definer, p.proconfig IS NOT NULL AS fixed,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth,
  has_function_privilege('service_role', p.oid, 'EXECUTE') AS service
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'claim_schedule_push'`));
check(fn, [{ definer: true, fixed: true, anon: false, auth: false, service: true }], 'claim_schedule_push: definer, fixed search_path, service_role only');
check((await rows(`SELECT count(*)::int AS n FROM pg_proc WHERE proname = 'claim_pay_reduction_push'`))[0].n, 0, 'pay reduction claim is not defined here (140000)');

console.log(`schedule push SQL checks passed (${checks})`);
