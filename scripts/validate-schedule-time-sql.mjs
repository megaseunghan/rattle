// Local PGlite only: no environment credentials or remote writes. QA-20261130-schedule-time.
// 20261130120000_schedule_same_time_check.sql을 축약 스키마에 적용해 시작 = 끝 근무가 거절되는지 확인한다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const store = '00000000-0000-4000-8000-000000000010', employee = '00000000-0000-4000-8000-000000000020';
let checks = 0;
const check = (actual, expected, name) => { assert.deepEqual(actual, expected, name); checks++; };
async function rejects(promise, code, name) { await assert.rejects(promise, e => String(e.message).includes(code), name); checks++; }
const migration = await readFile(new URL('../supabase/migrations/20261130120000_schedule_same_time_check.sql', import.meta.url), 'utf8');

await db.exec(`CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
 GRANT USAGE ON SCHEMA public TO authenticated;
 CREATE TABLE public.employee_schedules(id serial PRIMARY KEY, store_id uuid, employee_id uuid, day_of_week smallint,
   is_working boolean NOT NULL DEFAULT false, start_time time, end_time time, UNIQUE(employee_id, day_of_week));
 CREATE TABLE public.schedule_requests(id serial PRIMARY KEY, store_id uuid, employee_id uuid, days jsonb NOT NULL);
 GRANT INSERT, SELECT ON public.schedule_requests TO authenticated;
 GRANT USAGE ON SEQUENCE public.schedule_requests_id_seq TO authenticated;
 INSERT INTO public.employee_schedules(store_id, employee_id, day_of_week, is_working, start_time, end_time)
   VALUES ('${store}', '${employee}', 1, true, '10:00', '19:00'), ('${store}', '${employee}', 2, false, '17:00', '21:00'),
          ('${store}', '${employee}', 3, false, NULL, NULL);`);
await db.exec(migration);

const upsert = (dow, start, end) => db.query(`INSERT INTO public.employee_schedules(store_id, employee_id, day_of_week, is_working, start_time, end_time)
  VALUES ($1, $2, $3, true, $4, $5) ON CONFLICT (employee_id, day_of_week) DO UPDATE SET start_time = excluded.start_time, end_time = excluded.end_time`,
  [store, employee, dow, start, end]);
await rejects(upsert(5, '09:00', '09:00'), 'employee_schedules_start_end_differ_check', 'same start/end rejected');
await rejects(upsert(1, '22:00:00', '22:00'), 'employee_schedules_start_end_differ_check', 'same time in other text form rejected');
await upsert(5, '22:00', '02:00');
await upsert(6, '00:00', '23:59');
check((await db.query('SELECT start_time, end_time FROM public.employee_schedules WHERE day_of_week = 5')).rows,
  [{ start_time: '22:00:00', end_time: '02:00:00' }], 'overnight shift allowed');

// 직원(authenticated)이 넣는 변경 요청: CHECK 함수가 그 역할로 실행돼야 한다.
const request = days => db.transaction(async tx => {
  await tx.exec('SET LOCAL ROLE authenticated');
  return tx.query('INSERT INTO public.schedule_requests(store_id, employee_id, days) VALUES ($1, $2, $3::jsonb) RETURNING id', [store, employee, JSON.stringify(days)]);
});
await rejects(request([{ day_of_week: 1, is_working: true, start_time: '10:00:00', end_time: '19:00:00' },
  { day_of_week: 5, is_working: true, start_time: '22:00:00', end_time: '22:00:00' }]), 'schedule_requests_start_end_differ_check', 'request with same start/end rejected');
await request([{ day_of_week: 5, is_working: true, start_time: '22:00:00', end_time: '02:00:00' },
  { day_of_week: 0, is_working: false, start_time: null, end_time: null }]);
check((await db.query('SELECT count(*)::int AS n FROM public.schedule_requests')).rows, [{ n: 1 }], 'overnight and day-off request allowed');
check((await db.query("SELECT public.schedule_days_have_no_same_time('{}'::jsonb) AS ok")).rows, [{ ok: true }], 'non-array days left to other checks');
// 형식이 틀린 시각은 형 변환 오류가 아니라 같은 제약(23514)으로 거절하고, 'now' 같은 특수 입력을 시각으로 읽지 않는다.
for (const [start, end] of [['now', '10:00'], ['', '10:00'], ['25:00', '10:00'], ['10:00', 'allballs'], ['24:00', '10:00']]) {
  await rejects(request([{ day_of_week: 2, is_working: true, start_time: start, end_time: end }]), 'schedule_requests_start_end_differ_check', `bad time ${start}-${end} rejected by check`);
}
check((await db.query(`SELECT public.schedule_days_have_no_same_time('[{"start_time":"9:00","end_time":"09:00:00"}]') AS same,
  public.schedule_days_have_no_same_time('[{"start_time":"00:00","end_time":"24:00"}]') AS full_day`)).rows, [{ same: false, full_day: true }], 'mixed formats compared as time');
check((await db.query("SELECT has_function_privilege('anon', 'public.schedule_days_have_no_same_time(jsonb)', 'EXECUTE') AS anon, has_function_privilege('authenticated', 'public.schedule_days_have_no_same_time(jsonb)', 'EXECUTE') AS auth")).rows,
  [{ anon: false, auth: true }], 'anon cannot call check function');

await db.exec(migration);
check((await db.query("SELECT count(*)::int AS n FROM pg_constraint WHERE conname LIKE '%start_end_differ_check'")).rows, [{ n: 2 }], 'rerun keeps one constraint each');

console.log(`schedule same-time SQL checks passed (${checks})`);
