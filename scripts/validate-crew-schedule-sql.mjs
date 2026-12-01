// Local PGlite only: no environment credentials or remote writes. QA-20261201-crew-schedule.
// 20261201120000_store_crew_schedule_read.sql을 축약 스키마에 적용해, 매장 구성원은 동료 근무(이름·구분·요일·시간)만 받고
// 승인 대기·다른 매장·익명은 거절되며 급여·연락처는 함수 결과에 없는지 확인한다.
// is_store_member는 20261114120000_store_soft_delete.sql의 실제 정의를 그대로 쓴다. 표 권한은 본인/관리자만 읽는 제한을 흉내 낸다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const users = { owner: id(1), regular: id(2), part: id(3), pending: id(4), outside: id(5), resigned: id(6), legacy: id(7), legacyGone: id(8) };
const store = id(21), otherStore = id(22), deletedStore = id(23);
const emp = { owner: id(41), regular: id(42), part: id(43), resigned: id(44), other: id(45), legacy: id(46), legacyGone: id(47) };
let checks = 0;
const check = (actual, expected, name) => { assert.deepEqual(actual, expected, name); checks++; };
async function rejects(promise, code, name) { await assert.rejects(promise, e => String(e.message).includes(code), name); checks++; }
const migration = name => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8');

async function as(user, sql, params = []) {
  return db.transaction(async tx => {
    await tx.exec(user ? 'SET LOCAL ROLE authenticated' : 'SET LOCAL ROLE anon');
    await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user ?? '']);
    return tx.query(sql, params);
  });
}
const crew = (user, storeId = store) => as(user, 'SELECT * FROM public.get_store_crew_schedule($1)', [storeId]).then(r => r.rows);

await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
  GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated;
  CREATE TABLE public.stores(id uuid PRIMARY KEY, owner_id uuid, name text, deleted_at timestamptz);
  CREATE TABLE public.store_members(id serial PRIMARY KEY, store_id uuid, user_id uuid, role text, status text);
  CREATE TABLE public.employees(id uuid PRIMARY KEY, store_id uuid, user_id uuid, name text, employment_type text NOT NULL DEFAULT 'regular',
    is_active boolean NOT NULL DEFAULT true, base_salary numeric, hourly_wage numeric, bank_name text, account_number text, phone text);
  CREATE TABLE public.employee_schedules(id serial PRIMARY KEY, store_id uuid, employee_id uuid, day_of_week smallint,
    is_working boolean NOT NULL DEFAULT false, start_time time, end_time time, UNIQUE(employee_id, day_of_week));
  GRANT SELECT ON public.employees, public.employee_schedules, public.stores TO authenticated;
  ALTER TABLE public.employees ENABLE ROW LEVEL SECURITY; ALTER TABLE public.employee_schedules ENABLE ROW LEVEL SECURITY;
  CREATE POLICY own_or_owner ON public.employees FOR SELECT TO authenticated
    USING (user_id = auth.uid() OR EXISTS (SELECT 1 FROM public.stores s WHERE s.id = store_id AND s.owner_id = auth.uid()));
  CREATE POLICY own_or_owner ON public.employee_schedules FOR SELECT TO authenticated
    USING (EXISTS (SELECT 1 FROM public.employees e WHERE e.id = employee_id AND e.user_id = auth.uid())
      OR EXISTS (SELECT 1 FROM public.stores s WHERE s.id = store_id AND s.owner_id = auth.uid()));`);
const softDelete = await migration('20261114120000_store_soft_delete.sql');
const isStoreMember = softDelete.match(/CREATE OR REPLACE FUNCTION is_store_member\(sid UUID\)[\s\S]*?\n\$\$;/)?.[0];
assert.ok(isStoreMember, 'is_store_member definition found');
await db.exec(isStoreMember);

await db.exec(`INSERT INTO public.stores VALUES ('${store}', '${users.owner}', '래틀', NULL), ('${otherStore}', '${users.outside}', '옆 매장', NULL),
    ('${deletedStore}', '${users.owner}', '지운 매장', now());
  INSERT INTO public.store_members(store_id, user_id, role, status) VALUES ('${store}', '${users.regular}', 'member', 'approved'),
    ('${store}', '${users.part}', 'member', 'approved'), ('${store}', '${users.pending}', 'member', 'pending'),
    ('${store}', '${users.resigned}', 'member', 'approved'), ('${otherStore}', '${users.outside}', 'member', 'approved'),
    ('${deletedStore}', '${users.regular}', 'member', 'approved');
  INSERT INTO public.employees(id, store_id, user_id, name, employment_type, is_active, base_salary, hourly_wage, bank_name, account_number, phone) VALUES
    ('${emp.owner}', '${store}', '${users.owner}', '사장', 'regular', true, 3000000, NULL, '은행', 'enc:v1:x', '010'),
    ('${emp.regular}', '${store}', '${users.regular}', '정규', 'regular', true, 2500000, NULL, '은행', 'enc:v1:y', '011'),
    ('${emp.part}', '${store}', '${users.part}', '파트', 'part_time', true, 0, 11000, '은행', 'enc:v1:z', '012'),
    ('${emp.resigned}', '${store}', '${users.resigned}', '퇴사', 'part_time', false, 0, 10000, NULL, NULL, NULL),
    ('${emp.other}', '${otherStore}', '${users.outside}', '옆', 'regular', true, 1, NULL, NULL, NULL, NULL),
    ('${emp.legacy}', '${store}', '${users.legacy}', '예전', 'part_time', true, 0, 10000, NULL, NULL, NULL),
    ('${emp.legacyGone}', '${store}', '${users.legacyGone}', '예전퇴사', 'part_time', false, 0, 10000, NULL, NULL, NULL);
  INSERT INTO public.employee_schedules(store_id, employee_id, day_of_week, is_working, start_time, end_time) VALUES
    ('${store}', '${emp.owner}', 2, true, '10:00', '19:00'), ('${store}', '${emp.regular}', 2, true, '09:00', '18:00'),
    ('${store}', '${emp.regular}', 3, false, NULL, NULL), ('${store}', '${emp.part}', 5, true, '22:00', '02:00'),
    ('${store}', '${emp.resigned}', 2, true, '12:00', '16:00'), ('${otherStore}', '${emp.other}', 2, true, '08:00', '12:00');`);
await db.exec(await migration('20261201120000_store_crew_schedule_read.sql'));

const expected = [
  { employee_id: emp.regular, employee_name: '정규', employment_type: 'regular', day_of_week: 2, start_time: '09:00:00', end_time: '18:00:00' },
  { employee_id: emp.owner, employee_name: '사장', employment_type: 'regular', day_of_week: 2, start_time: '10:00:00', end_time: '19:00:00' },
  { employee_id: emp.part, employee_name: '파트', employment_type: 'part_time', day_of_week: 5, start_time: '22:00:00', end_time: '02:00:00' },
];
for (const who of ['owner', 'regular', 'part']) check(await crew(users[who]), expected, `${who} sees colleagues' working days only`);
check(Object.keys((await crew(users.part))[0]).sort(), ['day_of_week', 'employee_id', 'employee_name', 'employment_type', 'end_time', 'start_time'],
  'no wage, bank or phone fields');
// 퇴사 처리돼 is_active=false인 사람의 근무는 빠지고, 그 사람이 승인 멤버로 남아 있어도 다른 사람 근무만 본다.
check((await crew(users.resigned)).map(r => r.employee_name), ['정규', '사장', '파트'], 'inactive employee excluded');
// 멤버 행 없이 직원만 연결된 예전 계정: 재직 중이면 받고(근무 없는 본인은 목록에 없음), 퇴사했으면 거절.
check((await crew(users.legacy)).map(r => r.employee_name), ['정규', '사장', '파트'], 'linked active employee without member row');
await rejects(crew(users.legacyGone), 'STORE_ACCESS_DENIED', 'linked inactive employee without member row rejected');
await rejects(crew(users.pending), 'STORE_ACCESS_DENIED', 'pending member rejected');
await rejects(crew(users.outside), 'STORE_ACCESS_DENIED', 'other store member rejected');
await rejects(crew(users.regular, deletedStore), 'STORE_ACCESS_DENIED', 'deleted store rejected');
await rejects(crew(null), 'permission denied', 'anon cannot execute');
await rejects(crew(users.regular, null), 'STORE_ACCESS_DENIED', 'null store rejected');

// 표 권한은 그대로: 직원이 표를 직접 읽으면 여전히 본인 것만 보인다.
check((await as(users.part, 'SELECT name FROM public.employees ORDER BY name')).rows, [{ name: '파트' }], 'employees table still own row only');
check((await as(users.part, 'SELECT count(*)::int AS n FROM public.employee_schedules')).rows, [{ n: 1 }], 'schedules table still own rows only');
check((await db.query(`SELECT has_function_privilege('anon', 'public.get_store_crew_schedule(uuid)', 'EXECUTE') AS anon,
  has_function_privilege('authenticated', 'public.get_store_crew_schedule(uuid)', 'EXECUTE') AS auth,
  p.prosecdef AS definer, p.proconfig AS config FROM pg_proc p WHERE p.proname = 'get_store_crew_schedule'`)).rows,
  [{ anon: false, auth: true, definer: true, config: ['search_path=pg_catalog, public, pg_temp'] }], 'grants and fixed search_path');

await db.exec(await migration('20261201120000_store_crew_schedule_read.sql'));
check(await crew(users.regular), expected, 'rerun keeps the same result');

console.log(`crew schedule SQL checks passed (${checks})`);
