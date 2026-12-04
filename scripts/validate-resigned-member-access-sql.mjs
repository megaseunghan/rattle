// 로컬 PGlite 전용(원격·자격증명 없음). QA-RESIGNED-20261204, 가상 계정·매장만 사용.
// 20261204233000_resigned_member_access: 퇴사 처리된 직원은 승인된 멤버 행만으로 매장에 들어오지 못한다.
// 축약 스키마 검사라 실제 원격 정책 전부·다중 연결 경합은 보증하지 않는다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const { PGlite } = await import(process.env.RATTLE_PGLITE_MODULE ?? '@electric-sql/pglite');
const db = new PGlite();
const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const u = { owner: id(1), staff: id(2), resigned: id(3), rehired: id(4), admin: id(5), unlinked: id(6), pending: id(7), outside: id(8), manager: id(9) };
const s = { main: id(11), deleted: id(12) };
let checks = 0;
const check = (label, actual, expected) => { assert.deepEqual(actual, expected, label); checks++; };
async function as(user, sql, params = []) {
  await db.exec(user ? 'SET ROLE authenticated' : 'SET ROLE anon');
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [user ?? '']);
  try { return await db.query(sql, params); } finally { await db.exec('RESET ROLE'); }
}
const member = (user, store = s.main) => as(user, 'SELECT is_store_member($1) AS m, user_has_store_access($1) AS a', [store]).then(r => r.rows[0]);
const visibleStores = user => as(user, 'SELECT id FROM stores ORDER BY id').then(r => r.rows.map(x => x.id));
const access = user => as(user, 'SELECT get_my_store_access($1) AS r', [s.main]).then(r => r.rows[0].r, e => String(e.message));
const migration = await readFile(new URL('../supabase/migrations/20261204233000_resigned_member_access.sql', import.meta.url), 'utf8');
try {
  // 20261114120000·20261117150000 판의 축약본(판정에 쓰는 열·함수만).
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE SCHEMA auth; CREATE SCHEMA private;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
    CREATE TABLE stores(id uuid PRIMARY KEY, owner_id uuid NOT NULL, name text NOT NULL, deleted_at timestamptz);
    CREATE TABLE store_members(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL REFERENCES stores(id), user_id uuid NOT NULL,
      role text NOT NULL DEFAULT 'member', status text NOT NULL, UNIQUE(store_id,user_id));
    CREATE TABLE employees(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL REFERENCES stores(id), user_id uuid,
      is_active boolean NOT NULL DEFAULT true, employment_type text NOT NULL DEFAULT 'regular');
    CREATE UNIQUE INDEX uq_employees_store_user ON employees(store_id,user_id) WHERE user_id IS NOT NULL; -- 실제 색인: 재입사는 같은 행을 다시 활성화
    CREATE TABLE private.store_managers(store_id uuid PRIMARY KEY, member_id uuid, employee_id uuid, user_id uuid, revision bigint NOT NULL DEFAULT 0);
    CREATE FUNCTION is_store_member(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
      SELECT EXISTS (SELECT 1 FROM stores WHERE id = sid AND owner_id = auth.uid() AND deleted_at IS NULL
        UNION SELECT 1 FROM store_members m JOIN stores s ON s.id = m.store_id AND s.deleted_at IS NULL
        WHERE m.store_id = sid AND m.user_id = auth.uid() AND m.status = 'approved') $$;
    CREATE FUNCTION user_has_store_access(sid uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public, pg_temp AS $$
      SELECT EXISTS (SELECT 1 FROM stores WHERE id = sid AND owner_id = auth.uid() AND deleted_at IS NULL)
        OR EXISTS (SELECT 1 FROM store_members m JOIN stores s ON s.id = m.store_id AND s.deleted_at IS NULL
        WHERE m.store_id = sid AND m.user_id = auth.uid() AND m.status = 'approved') $$;
    CREATE FUNCTION public.is_store_owner(p uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
      SELECT EXISTS(SELECT 1 FROM stores WHERE id=p AND owner_id=auth.uid() AND deleted_at IS NULL) $$;
    CREATE FUNCTION public.is_store_manager(p uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,private AS $$
      SELECT EXISTS(SELECT 1 FROM private.store_managers sm JOIN employees e ON e.id=sm.employee_id AND e.is_active
        WHERE sm.store_id=p AND sm.user_id=auth.uid()) $$;
    CREATE FUNCTION public.get_my_store_access(p_store_id uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT NULL::jsonb $$;
    REVOKE ALL ON FUNCTION public.get_my_store_access(uuid) FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION public.get_my_store_access(uuid) TO authenticated;
    ALTER TABLE stores ENABLE ROW LEVEL SECURITY;
    CREATE POLICY stores_select_member ON stores FOR SELECT TO authenticated USING (owner_id = (SELECT auth.uid()) OR is_store_member(id));
    CREATE POLICY deleted_store_guard ON stores AS RESTRICTIVE FOR ALL TO authenticated USING (deleted_at IS NULL) WITH CHECK (deleted_at IS NULL);
    GRANT SELECT ON stores TO authenticated;
    -- 실제 표 정책 모양(20261202235000): 후보 매장 중 is_store_member가 참인 목록을 문장당 한 번 계산해 비교한다.
    CREATE SCHEMA rls;
    CREATE FUNCTION rls.candidate_store_ids() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
      SELECT s.id FROM public.stores s WHERE s.owner_id = (SELECT auth.uid())
      UNION SELECT m.store_id FROM public.store_members m WHERE m.user_id = (SELECT auth.uid())
      UNION SELECT e.store_id FROM public.employees e WHERE e.user_id = (SELECT auth.uid()) $$;
    CREATE FUNCTION rls.member_store_ids() RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
      SELECT coalesce(array_agg(c.id ORDER BY c.id), '{}'::uuid[]) FROM rls.candidate_store_ids() AS c(id) WHERE public.is_store_member(c.id) $$;
    CREATE FUNCTION rls.access_store_ids() RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp AS $$
      SELECT coalesce(array_agg(c.id ORDER BY c.id), '{}'::uuid[]) FROM rls.candidate_store_ids() AS c(id) WHERE public.user_has_store_access(c.id) $$;
    GRANT USAGE ON SCHEMA rls TO authenticated; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA rls TO authenticated;
    CREATE TABLE employee_schedules(id serial PRIMARY KEY, store_id uuid NOT NULL REFERENCES stores(id), memo text);
    CREATE TABLE toss_orders(id serial PRIMARY KEY, store_id uuid NOT NULL REFERENCES stores(id), amount int);
    ALTER TABLE employee_schedules ENABLE ROW LEVEL SECURITY; ALTER TABLE toss_orders ENABLE ROW LEVEL SECURITY;
    CREATE POLICY employee_schedules_select ON employee_schedules FOR SELECT TO authenticated
      USING (COALESCE(store_id = ANY ((SELECT rls.member_store_ids())::uuid[]), false));
    CREATE POLICY toss_orders_member_select ON toss_orders FOR SELECT TO authenticated
      USING (COALESCE(store_id = ANY ((SELECT rls.access_store_ids())::uuid[]), false));
    GRANT SELECT ON employee_schedules, toss_orders TO authenticated;`);
  await db.query(`INSERT INTO stores VALUES ($1,$2,'QA-RESIGNED-본점',NULL), ($3,$2,'QA-RESIGNED-삭제대기',now())`, [s.main, u.owner, s.deleted]);
  const members = [['staff','member','approved'],['resigned','member','approved'],['rehired','member','approved'],['admin','admin','approved'],
    ['unlinked','member','approved'],['pending','member','pending'],['manager','member','approved']];
  for (const [key, role, status] of members) {
    await db.query('INSERT INTO store_members(store_id,user_id,role,status) VALUES($1,$2,$3,$4)', [s.main, u[key], role, status]);
  }
  await db.query('INSERT INTO store_members(store_id,user_id,role,status) VALUES($1,$2,$3,$4)', [s.deleted, u.staff, 'member', 'approved']);
  await db.query(`INSERT INTO employees(store_id,user_id,is_active,employment_type) VALUES
    ($1,$2,true,'regular'), ($1,$3,false,'part_time'), ($1,$4,false,'part_time'),
    ($1,$5,true,'regular'), ($1,$6,true,'regular'), ($7,$2,true,'regular')`,
    [s.main, u.staff, u.resigned, u.rehired, u.pending, u.manager, s.deleted]);
  await db.query("INSERT INTO employee_schedules(store_id, memo) VALUES ($1,'QA-RESIGNED 근무표')", [s.main]);
  await db.query('INSERT INTO toss_orders(store_id, amount) VALUES ($1, 1000)', [s.main]);
  await db.query(`INSERT INTO private.store_managers SELECT $1, m.id, e.id, $2, 3 FROM store_members m JOIN employees e ON e.user_id=m.user_id AND e.store_id=m.store_id
    WHERE m.store_id=$1 AND m.user_id=$2`, [s.main, u.manager]);

  // 적용 전: 퇴사자도 매장에 들어온다(고치려는 경로).
  check('before: resigned still member', await member(u.resigned), { m: true, a: true });
  check('before: resigned sees store', await visibleStores(u.resigned), [s.main]);
  const tableRows = user => as(user, `SELECT (SELECT count(*) FROM employee_schedules)::int AS schedules, (SELECT count(*) FROM toss_orders)::int AS orders`).then(r => r.rows[0]);
  check('before: resigned reads schedules and sales', await tableRows(u.resigned), { schedules: 1, orders: 1 });

  await db.exec(migration);
  await db.exec(migration); // 재실행 안전
  // 재입사: 같은 직원 행을 다시 활성화한다.
  await db.query('UPDATE employees SET is_active=true WHERE user_id=$1', [u.rehired]);

  const expected = { owner: true, staff: true, resigned: false, rehired: true, admin: true, unlinked: false, pending: false, outside: false, manager: true };
  for (const [key, ok] of Object.entries(expected)) {
    check(`${key} member/access`, await member(u[key]), { m: ok, a: ok });
    check(`${key} store list`, await visibleStores(u[key]), ok ? [s.main] : []);
  }
  for (const [key, ok] of Object.entries(expected)) {
    check(`${key} table policies (rls.* lists)`, await tableRows(u[key]), ok ? { schedules: 1, orders: 1 } : { schedules: 0, orders: 0 });
  }
  check('deleted store stays closed', await member(u.staff, s.deleted), { m: false, a: false });
  check('anonymous', await member(null), { m: false, a: false });

  check('resigned get_my_store_access denied', String(await access(u.resigned)).includes('STORE_ACCESS_DENIED'), true);
  check('unlinked get_my_store_access denied', String(await access(u.unlinked)).includes('STORE_ACCESS_DENIED'), true);
  check('staff role', (await access(u.staff)).role, 'employee');
  check('rehired uses active row', (await access(u.rehired)).role, 'part_timer');
  check('admin row keeps access without employee', (await access(u.admin)).role, null);
  check('owner role', (await access(u.owner)).role, 'owner');
  check('manager role', (await access(u.manager)).role, 'manager');

  // 재입사(다시 활성)하면 바로 돌아오고, 다시 퇴사하면 바로 끊긴다(멤버 행은 그대로).
  await db.query('UPDATE employees SET is_active=true WHERE user_id=$1', [u.resigned]);
  check('reactivated returns', await member(u.resigned), { m: true, a: true });
  await db.query('UPDATE employees SET is_active=false WHERE user_id=$1', [u.resigned]);
  check('resigned again', await member(u.resigned), { m: false, a: false });
  check('member row untouched', (await db.query('SELECT status, role FROM store_members WHERE user_id=$1 AND store_id=$2', [u.resigned, s.main])).rows[0], { status: 'approved', role: 'member' });

  // 권한·보안 속성
  for (const role of ['anon', 'authenticated', 'service_role']) {
    check(`private helper not executable by ${role}`, (await db.query(`SELECT has_function_privilege($1,'private.is_current_store_member(uuid,uuid)','EXECUTE') AS x`, [role])).rows[0].x, false);
  }
  check('get_my_store_access grants kept', (await db.query(`SELECT has_function_privilege('anon','public.get_my_store_access(uuid)','EXECUTE') AS anon,
    has_function_privilege('authenticated','public.get_my_store_access(uuid)','EXECUTE') AS auth`)).rows[0], { anon: false, auth: true });
  const defs = (await db.query(`SELECT p.proname, p.prosecdef, p.proconfig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE (n.nspname, p.proname) IN (('public','is_store_member'),('public','user_has_store_access'),('public','get_my_store_access'),('private','is_current_store_member'))
    ORDER BY p.proname`)).rows;
  check('four functions', defs.length, 4);
  for (const d of defs) {
    check(`${d.proname} security definer`, d.prosecdef, true);
    check(`${d.proname} search_path pinned`, (d.proconfig ?? []).some(c => c.startsWith('search_path=')), true);
  }
  console.log(`Resigned member access SQL: ${checks} checks — resigned/unlinked members lose store access (stores + rls.* table policies), rehire returns, admin/owner/manager kept, replay-safe`);
} finally { await db.close(); }
