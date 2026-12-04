// 로컬 PGlite 전용. 네트워크·실제 계정·자료 없음. QA-20261202-RLS-STOREIDS.
// 축약 스키마 + 개발 DB(2026-12-02)와 같은 권한 함수 정의로 20261202235000_rls_store_ids_initplan.sql을 검사한다.
// 1) 사용자·매장·명령(SELECT/UPDATE/DELETE/INSERT)마다 적용 전후 결과가 같다.
// 2) 대상 호출만 바뀌고 다른 함수·정책 모양은 그대로다. 다시 실행해도 바뀌지 않는다.
// 3) 실행 계획에서 목록 함수는 문장당 한 번(InitPlan)만 계산된다.
// 4) 되돌림 스크립트(supabase/operations/rollback-rls-store-ids-initplan.sql)로 원래 정책 식·결과로 돌아간다.
// 5) 어느 마이그레이션이든 권한 함수를 새로 정의·변경하면 실패한다(후보 집합 감시, 정의 위치 고정 목록).
//    이 마이그레이션보다 뒤 파일의 새 정책이 원래 함수를 행마다 부르면 실패한다(동적 EXECUTE 문자열 포함).
// 단일 연결이며 실제 동시 트랜잭션·원격 배포 상태는 검사하지 않는다.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
const { PGlite } = await import(process.env.RATTLE_PGLITE_MODULE ?? '@electric-sql/pglite');
const db = new PGlite();
const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const U = { owner: id(1), owner2: id(2), manager: id(3), regular: id(4), part: id(5), pending: id(6), outsider: id(7), inactive: id(8), formerMgr: id(9) };
const S = { a: id(21), c: id(22), deleted: id(23), noshare: id(24) };
const users = [...Object.values(U), null];
let checks = 0;

// 실패한 쿼리 뒤 트랜잭션이 중단된 상태에서 RESET ROLE을 부르면 원래 오류가 'transaction is aborted'로 덮인다.
// 원래 오류를 그대로 던지고, 역할은 바깥 ROLLBACK(또는 다음 RESET)이 되돌린다.
async function as(user, fn) {
  await db.exec(user ? 'SET ROLE authenticated' : 'SET ROLE anon');
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [user ?? '']);
  let result;
  try { result = await fn(); } catch (e) { await db.exec('RESET ROLE').catch(() => {}); throw e; }
  await db.exec('RESET ROLE');
  return result;
}
async function attempt(user, sql, params = []) {
  await db.exec('BEGIN');
  try {
    const r = await as(user, () => db.query(sql, params));
    return r.rows.map(x => Object.values(x).join('|')).sort();
  } catch (e) {
    return `ERR:${/permission denied for function/.test(e.message) ? 'fn-acl' : /row-level security/.test(e.message) ? 'rls' : e.message}`;
  } finally { await db.exec('ROLLBACK'); }
}

const tables = {
  stores: { key: 'id', upd: 'name=name' },
  employees: { key: 'id', upd: 'name=name' },
  t_fin: { key: 'id', upd: 'v=v' },
  t_emp: { key: 'id', upd: 'v=v' },
  t_child: { key: 'id', upd: 'v=v' },
  t_not: { key: 'id', upd: 'v=v' },
  t_decoy: { key: 'id', upd: 'v=v' },
};
async function snapshot() {
  const out = {};
  for (const user of users) {
    for (const [t, { key, upd }] of Object.entries(tables)) {
      const k = `${user ?? 'anon'}:${t}`;
      out[`${k}:select`] = await attempt(user, `SELECT ${key} FROM ${t}`);
      out[`${k}:update`] = await attempt(user, `UPDATE ${t} SET ${upd} RETURNING ${key}`);
      out[`${k}:delete`] = await attempt(user, `DELETE FROM ${t} RETURNING ${key}`);
    }
    for (const store of [...Object.values(S), null]) {
      const k = `${user ?? 'anon'}:${store}`;
      // 다른 매장으로 옮기기: USING(지금 행)과 WITH CHECK(옮긴 뒤 행)가 갈리는 경우
      out[`${k}:move_fin`] = await attempt(user, 'UPDATE t_fin SET store_id=$1 RETURNING id', [store]);
      out[`${k}:move_emp`] = await attempt(user, 'UPDATE t_emp SET store_id=$1 RETURNING id', [store]);
      out[`${k}:ins_employee`] = await attempt(user, "INSERT INTO employees(store_id,name) VALUES($1,'새 직원') RETURNING store_id", [store]);
      out[`${k}:ins_fin`] = await attempt(user, 'INSERT INTO t_fin(store_id,v) VALUES($1,1) RETURNING store_id', [store]);
      out[`${k}:ins_emp_own`] = await attempt(user, `INSERT INTO t_emp(store_id,employee_id,v)
        SELECT $1, e.id, 1 FROM employees e WHERE e.user_id = $2 LIMIT 1 RETURNING store_id`, [store, user]);
      out[`${k}:ins_child`] = await attempt(user, `INSERT INTO t_child(parent_id,v)
        SELECT p.id, 1 FROM t_fin p WHERE p.store_id IS NOT DISTINCT FROM $1 LIMIT 1 RETURNING parent_id`, [store]);
    }
  }
  return out;
}
const policies = async () => (await db.query(`SELECT tablename, policyname, cmd, roles::text roles, permissive, qual, with_check
  FROM pg_policies WHERE schemaname='public' ORDER BY tablename, policyname`)).rows;
const target = /(?<![A-Za-z0-9_."])(public\.)?(is_store_member|user_has_store_access|is_store_admin|can_read_store_financials|can_read_employee)\(/i;

try {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth; CREATE SCHEMA private;
  CREATE TABLE auth.users(id uuid PRIMARY KEY);
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
  GRANT USAGE ON SCHEMA auth TO anon, authenticated; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA auth TO anon, authenticated;
  CREATE TABLE stores(id uuid PRIMARY KEY, owner_id uuid, name text, deleted_at timestamptz,
    financial_share_scope text DEFAULT 'none', attendance_share_scope text DEFAULT 'none', payroll_share_scope text DEFAULT 'none');
  CREATE TABLE store_members(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid REFERENCES stores(id), user_id uuid, status text, UNIQUE(id, store_id));
  CREATE TABLE employees(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid REFERENCES stores(id), user_id uuid, name text,
    is_active boolean, employment_type text, UNIQUE(id, store_id));
  CREATE TABLE private.store_managers(store_id uuid PRIMARY KEY, member_id uuid, employee_id uuid, user_id uuid);
  CREATE TABLE t_fin(id serial PRIMARY KEY, store_id uuid, v int);
  CREATE TABLE t_emp(id serial PRIMARY KEY, store_id uuid, employee_id uuid, v int);
  CREATE TABLE t_child(id serial PRIMARY KEY, parent_id int, v int);
  CREATE TABLE t_not(id serial PRIMARY KEY, store_id uuid, v int);
  CREATE TABLE t_decoy(id serial PRIMARY KEY, store_id uuid, v int);
  CREATE TABLE t_perf(id serial PRIMARY KEY, store_id uuid, v int);`);

  // 개발 DB(2026-12-02 조회)와 같은 정의.
  await db.exec(`
  CREATE FUNCTION public.is_store_member(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
    SELECT EXISTS (
      SELECT 1 FROM stores WHERE id = sid AND owner_id = auth.uid() AND deleted_at IS NULL
      UNION
      SELECT 1 FROM store_members m JOIN stores s ON s.id = m.store_id AND s.deleted_at IS NULL
        WHERE m.store_id = sid AND m.user_id = auth.uid() AND m.status = 'approved') $$;
  CREATE FUNCTION public.user_has_store_access(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
    SELECT EXISTS (SELECT 1 FROM stores WHERE id = sid AND owner_id = auth.uid() AND deleted_at IS NULL)
      OR EXISTS (SELECT 1 FROM store_members m JOIN stores s ON s.id = m.store_id AND s.deleted_at IS NULL
        WHERE m.store_id = sid AND m.user_id = auth.uid() AND m.status = 'approved') $$;
  CREATE FUNCTION public.is_store_owner(p_store_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'private', 'pg_temp' AS $$
    SELECT auth.uid() IS NOT NULL AND EXISTS(SELECT 1 FROM public.stores s
      WHERE s.id=p_store_id AND s.owner_id=auth.uid() AND s.deleted_at IS NULL) $$;
  CREATE FUNCTION public.is_store_manager(p_store_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'private', 'pg_temp' AS $$
    SELECT auth.uid() IS NOT NULL AND EXISTS(
      SELECT 1 FROM private.store_managers sm JOIN public.stores s ON s.id=sm.store_id
      JOIN public.store_members m ON m.id=sm.member_id AND m.store_id=sm.store_id AND m.user_id=sm.user_id AND m.status='approved'
      JOIN public.employees e ON e.id=sm.employee_id AND e.store_id=sm.store_id AND e.user_id=sm.user_id AND e.is_active
      JOIN auth.users u ON u.id=sm.user_id
      WHERE sm.store_id=p_store_id AND sm.user_id=auth.uid() AND s.owner_id<>sm.user_id AND s.deleted_at IS NULL) $$;
  CREATE FUNCTION public.is_store_admin(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'private', 'pg_temp' AS $$
    SELECT public.is_store_owner(sid) OR public.is_store_manager(sid) $$;
  CREATE FUNCTION private.can_read_shared_domain(p_store_id uuid, p_domain text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'private', 'pg_temp' AS $$
    SELECT auth.uid() IS NOT NULL AND (public.is_store_admin(p_store_id) OR EXISTS(
      SELECT 1 FROM public.stores s
      JOIN public.store_members m ON m.store_id=s.id AND m.user_id=auth.uid() AND m.status='approved'
      JOIN public.employees e ON e.store_id=s.id AND e.user_id=auth.uid() AND e.is_active
      WHERE s.id=p_store_id AND s.deleted_at IS NULL AND (
        CASE p_domain WHEN 'financial' THEN s.financial_share_scope WHEN 'attendance' THEN s.attendance_share_scope
          WHEN 'payroll' THEN s.payroll_share_scope END='all_staff'
        OR (CASE p_domain WHEN 'financial' THEN s.financial_share_scope WHEN 'attendance' THEN s.attendance_share_scope
          WHEN 'payroll' THEN s.payroll_share_scope END='regular_only' AND e.employment_type='regular')))) $$;
  CREATE FUNCTION public.can_read_store_financials(p_store_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'private', 'pg_temp' AS $$
    SELECT private.can_read_shared_domain(p_store_id,'financial') $$;
  CREATE FUNCTION public.can_read_employee(p_store_id uuid, p_employee_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'private', 'pg_temp' AS $$
    SELECT auth.uid() IS NOT NULL AND EXISTS(SELECT 1 FROM public.stores s WHERE s.id=p_store_id AND s.deleted_at IS NULL)
      AND (public.is_store_admin(p_store_id) OR EXISTS(SELECT 1 FROM public.employees e
        WHERE e.id=p_employee_id AND e.store_id=p_store_id AND e.user_id=auth.uid())) $$;
  CREATE FUNCTION public.deleted_store_ids() RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
    SELECT coalesce(array_agg(id), '{}'::uuid[]) FROM public.stores WHERE deleted_at IS NOT NULL $$;
  -- 바꾸면 안 되는 비슷한 이름
  CREATE FUNCTION public.my_is_store_member(sid uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT sid IS NOT NULL $$;
  CREATE FUNCTION public.can_write_store_sales(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT public.is_store_admin(sid) $$;
  REVOKE ALL ON FUNCTION public.can_read_store_financials(uuid), public.is_store_admin(uuid), public.can_read_employee(uuid,uuid),
    public.deleted_store_ids(), public.is_store_owner(uuid), public.is_store_manager(uuid) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.can_read_store_financials(uuid), public.is_store_admin(uuid), public.can_read_employee(uuid,uuid),
    public.deleted_store_ids(), public.is_store_owner(uuid), public.is_store_manager(uuid) TO authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon, authenticated;
  GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;`);

  // 개발 DB에 실제로 있는 정책 모양(단일 열·별칭.열·id·두 인자·restrictive·NOT·다른 함수와 섞임).
  await db.exec(`
  ALTER TABLE stores ENABLE ROW LEVEL SECURITY; ALTER TABLE employees ENABLE ROW LEVEL SECURITY;
  ALTER TABLE t_fin ENABLE ROW LEVEL SECURITY; ALTER TABLE t_emp ENABLE ROW LEVEL SECURITY; ALTER TABLE t_child ENABLE ROW LEVEL SECURITY;
  ALTER TABLE t_not ENABLE ROW LEVEL SECURITY; ALTER TABLE t_decoy ENABLE ROW LEVEL SECURITY;
  CREATE POLICY stores_select_member ON stores FOR SELECT USING ((owner_id = (SELECT auth.uid())) OR is_store_member(id));
  CREATE POLICY stores_admin_update ON stores FOR UPDATE USING (is_store_admin(id)) WITH CHECK (public.is_store_admin(id));
  CREATE POLICY deleted_store_guard ON stores AS RESTRICTIVE FOR ALL USING (deleted_at IS NULL);
  CREATE POLICY employees_select ON employees FOR SELECT USING (can_read_employee(store_id, id));
  CREATE POLICY visibility_raw_gate ON employees AS RESTRICTIVE FOR SELECT USING (can_read_employee(store_id, id));
  CREATE POLICY employees_admin ON employees FOR ALL USING (is_store_admin(store_id)) WITH CHECK (is_store_admin(store_id));
  CREATE POLICY deleted_store_guard_store_id ON t_fin AS RESTRICTIVE FOR ALL
    USING ((store_id IS NULL) OR (NOT (store_id = ANY (COALESCE((SELECT deleted_store_ids()), '{}'::uuid[])))));
  CREATE POLICY financial_sharing_gate ON t_fin AS RESTRICTIVE FOR ALL USING (can_read_store_financials(store_id));
  CREATE POLICY t_fin_member ON t_fin FOR ALL USING (is_store_member(store_id));
  CREATE POLICY t_fin_access_select ON t_fin FOR SELECT USING (user_has_store_access(store_id));
  CREATE POLICY t_fin_admin_write ON t_fin FOR INSERT WITH CHECK (is_store_admin(store_id) AND can_write_store_sales(store_id));
  CREATE POLICY t_emp_read ON t_emp FOR SELECT USING (can_read_employee(store_id, employee_id));
  CREATE POLICY visibility_raw_gate ON t_emp AS RESTRICTIVE FOR SELECT USING (can_read_employee(store_id, employee_id));
  CREATE POLICY t_emp_write ON t_emp FOR ALL USING (is_store_admin(store_id))
    WITH CHECK (is_store_admin(store_id) OR can_read_employee(store_id, employee_id));
  CREATE POLICY t_child_member ON t_child FOR ALL USING (EXISTS (SELECT 1 FROM t_fin p WHERE p.id = t_child.parent_id AND is_store_member(p.store_id)))
    WITH CHECK (EXISTS (SELECT 1 FROM t_fin p WHERE p.id = t_child.parent_id AND is_store_admin(p.store_id)));
  CREATE POLICY t_not_open ON t_not FOR SELECT USING (NOT is_store_member(store_id));
  CREATE POLICY t_not_mixed ON t_not FOR UPDATE USING ((v > 0) AND NOT (is_store_admin(store_id) OR can_read_store_financials(store_id)));
  ALTER TABLE t_perf ENABLE ROW LEVEL SECURITY;
  CREATE POLICY financial_sharing_gate ON t_perf AS RESTRICTIVE FOR ALL USING (can_read_store_financials(store_id));
  CREATE POLICY t_perf_member ON t_perf FOR ALL USING (is_store_member(store_id));
  CREATE POLICY t_decoy_only ON t_decoy FOR ALL USING (my_is_store_member(store_id) AND can_write_store_sales(store_id));`);

  // 자료: a(정규직만 손익 공유·점장 있음), c(전 직원 공유·다른 사장), deleted(삭제됨), noshare(공유 안 함)
  await db.exec(`
  INSERT INTO auth.users SELECT unnest(ARRAY['${Object.values(U).join("','")}']::uuid[]);
  INSERT INTO stores VALUES
    ('${S.a}','${U.owner}','A',NULL,'regular_only'), ('${S.c}','${U.owner2}','C',NULL,'all_staff'),
    ('${S.deleted}','${U.owner}','D',now(),'all_staff'), ('${S.noshare}','${U.owner2}','N',NULL,'none');
  INSERT INTO store_members(id,store_id,user_id,status) VALUES
    ('${id(61)}','${S.a}','${U.manager}','approved'), ('${id(62)}','${S.a}','${U.regular}','approved'), ('${id(63)}','${S.a}','${U.part}','approved'),
    ('${id(64)}','${S.a}','${U.pending}','pending'), ('${id(65)}','${S.a}','${U.inactive}','approved'), ('${id(66)}','${S.c}','${U.regular}','approved'),
    ('${id(67)}','${S.c}','${U.part}','approved'), ('${id(68)}','${S.deleted}','${U.regular}','approved'), ('${id(69)}','${S.noshare}','${U.regular}','approved'),
    ('${id(70)}','${S.c}','${U.formerMgr}','pending'), ('${id(71)}','${S.c}','${U.owner}','approved');
  INSERT INTO employees(id,store_id,user_id,name,is_active,employment_type) VALUES
    ('${id(41)}','${S.a}','${U.manager}','점장',true,'regular'), ('${id(42)}','${S.a}','${U.regular}','정규',true,'regular'),
    ('${id(43)}','${S.a}','${U.part}','파트',true,'part_time'), ('${id(44)}','${S.a}','${U.pending}','대기',true,'regular'),
    ('${id(45)}','${S.a}','${U.inactive}','퇴사',false,'regular'), ('${id(46)}','${S.c}','${U.regular}','정규C',true,'regular'),
    ('${id(47)}','${S.c}','${U.part}','파트C',true,'part_time'), ('${id(48)}','${S.deleted}','${U.regular}','정규D',true,'regular'),
    ('${id(49)}','${S.a}',NULL,'계정없음',true,'part_time'), ('${id(50)}','${S.noshare}','${U.regular}','정규N',true,'regular'),
    ('${id(51)}','${S.c}','${U.formerMgr}','전점장',true,'regular'), ('${id(52)}','${S.c}','${U.owner}','사장도직원',true,'regular');
  INSERT INTO private.store_managers VALUES ('${S.a}','${id(61)}','${id(41)}','${U.manager}'), ('${S.c}','${id(70)}','${id(51)}','${U.formerMgr}');
  INSERT INTO t_fin(store_id,v) SELECT s, 1 FROM unnest(ARRAY['${S.a}','${S.c}','${S.deleted}','${S.noshare}',NULL]::uuid[]) s, generate_series(1,2);
  INSERT INTO t_emp(store_id,employee_id,v) SELECT e.store_id, e.id, 1 FROM employees e;
  INSERT INTO t_emp(store_id,employee_id,v) VALUES ('${S.c}','${id(42)}',1), (NULL,'${id(42)}',1), ('${S.a}',NULL,1);
  INSERT INTO t_child(parent_id,v) SELECT id, 1 FROM t_fin;
  INSERT INTO t_not(store_id,v) SELECT s, 1 FROM unnest(ARRAY['${S.a}','${S.c}','${S.deleted}','${S.noshare}',NULL]::uuid[]) s;
  INSERT INTO t_decoy(store_id,v) VALUES ('${S.a}',1), (NULL,1);`);

  // 속도 비교용(결과 비교 대상 아님): 한 매장 3,000행을 사장 권한으로 센다.
  await db.exec(`INSERT INTO t_perf(store_id,v) SELECT '${S.a}'::uuid, g FROM generate_series(1,3000) g`);
  const timed = async () => { const t = performance.now(); const r = await as(U.owner, () => db.query('SELECT count(*)::int n FROM t_perf')); assert.equal(r.rows[0].n, 3000); return performance.now() - t; };
  await timed(); const beforeMs = await timed();

  const beforePolicies = await policies();
  const before = await snapshot();
  const migration = await readFile(new URL('../supabase/migrations/20261202235000_rls_store_ids_initplan.sql', import.meta.url), 'utf8');
  await db.exec(migration);
  const once = await policies();
  await db.exec(migration);
  assert.deepEqual(await policies(), once, 'migration replay must not change policies again'); checks++;

  // 정책 모양: 이름·명령·역할·permissive 그대로, 대상 호출은 없어지고 다른 함수는 그대로.
  assert.equal(once.length, beforePolicies.length); checks++;
  for (const [i, p] of once.entries()) {
    const b = beforePolicies[i];
    for (const key of ['tablename', 'policyname', 'cmd', 'roles', 'permissive']) assert.equal(p[key], b[key], `${p.policyname} ${key}`);
    assert.equal(p.qual === null, b.qual === null); assert.equal(p.with_check === null, b.with_check === null);
    assert.equal(target.test(p.qual ?? ''), false, `${p.tablename}.${p.policyname} USING still calls a row-level helper: ${p.qual}`);
    assert.equal(target.test(p.with_check ?? ''), false, `${p.tablename}.${p.policyname} WITH CHECK still calls a row-level helper: ${p.with_check}`);
    checks += 3;
  }
  const byName = Object.fromEntries(once.map(p => [`${p.tablename}.${p.policyname}`, p]));
  const beforeByName = Object.fromEntries(beforePolicies.map(p => [`${p.tablename}.${p.policyname}`, p]));
  for (const k of ['t_decoy.t_decoy_only', 't_fin.deleted_store_guard_store_id', 'stores.deleted_store_guard'])
    assert.equal(byName[k].qual, beforeByName[k].qual, `${k} untouched`);
  assert.match(byName['t_fin.t_fin_admin_write'].with_check, /can_write_store_sales\(store_id\)/);
  assert.match(byName['t_child.t_child_member'].qual, /p\.store_id = ANY \(\( SELECT rls\.member_store_ids\(\)/);
  assert.match(byName['employees.employees_select'].qual, /rls\.my_employee_keys\(\)/);
  checks += 6;

  // 사용자·표·명령·매장별 결과가 적용 전과 같다(오류 종류 포함).
  const after = await snapshot();
  assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort());
  for (const k of Object.keys(before)) { assert.deepEqual(after[k], before[k], `${k} changed`); checks++; }
  // 의미 있는 경우가 실제로 섞여 있는지(모두 빈 결과로 같아지는 것 방지)
  const nonEmpty = Object.values(before).filter(v => Array.isArray(v) && v.length).length;
  const errors = Object.values(before).filter(v => typeof v === 'string').length;
  assert.ok(nonEmpty > 100, `too few visible results: ${nonEmpty}`); assert.ok(errors > 0, 'expected some denied cases');
  // 오류는 종류별로 비교된다(RLS 거절과 함수 실행 권한 거절이 둘 다 실제로 나온다).
  const kinds = [...new Set(Object.values(before).filter(v => typeof v === 'string'))].sort();
  assert.deepEqual(kinds, ['ERR:fn-acl', 'ERR:rls'], `unexpected error kinds: ${kinds.join(', ')}`);
  assert.deepEqual(before[`${U.regular}:t_fin:select`].length, 4, 'regular sees A(regular_only) and C(all_staff), not N/D');
  assert.deepEqual(before[`${U.part}:t_fin:select`].length, 2, 'part-timer sees only C');
  assert.deepEqual(before[`${U.manager}:t_emp:select`].length, 7, 'manager sees A rows: 6 employees + NULL-employee row');
  checks += 5;

  // 목록 함수 권한은 대신하는 원래 함수와 같다.
  const acl = (await db.query(`SELECT p.proname, has_function_privilege('anon', p.oid, 'EXECUTE') a, has_function_privilege('authenticated', p.oid, 'EXECUTE') u,
    has_function_privilege('service_role', p.oid, 'EXECUTE') s, p.prosecdef d, array_to_string(p.proconfig, ',') cfg
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rls' ORDER BY 1`)).rows;
  assert.deepEqual(acl.map(r => `${r.proname}:${r.a}:${r.u}:${r.s}`), [
    'access_store_ids:true:true:false', 'admin_store_ids:false:true:false', 'candidate_store_ids:false:false:false',
    'financial_store_ids:false:true:false', 'member_store_ids:true:true:false', 'my_employee_keys:false:true:false']);
  for (const r of acl) { assert.equal(r.d, true); assert.match(r.cfg, /search_path=pg_catalog, public, private, pg_temp/); }
  assert.equal(acl.length, 6);
  // 백업 표는 클라이언트 역할이 읽을 수 없다.
  for (const role of ['anon', 'authenticated', 'service_role']) {
    assert.equal((await db.query(`SELECT has_table_privilege('${role}', 'private.rls_store_ids_policy_backup', 'SELECT') b`)).rows[0].b, false);
    assert.equal((await db.query(`SELECT has_schema_privilege('${role}', 'rls', 'USAGE') b`)).rows[0].b, false, `${role} has no USAGE on rls`);
  }
  const backup = (await db.query('SELECT count(*)::int n FROM private.rls_store_ids_policy_backup')).rows[0].n;
  assert.equal(backup, beforePolicies.filter(p => target.test(p.qual ?? '') || target.test(p.with_check ?? '')).length, 'every rewritten policy backed up once');
  checks += 6;

  // 실행 계획: 목록 함수는 행마다가 아니라 InitPlan으로 한 번 계산된다.
  for (const [who, sql] of [[U.owner, 'SELECT id FROM t_perf'], [U.owner, 'SELECT id FROM t_child'], [U.regular, 'SELECT id FROM employees'], [U.manager, 'SELECT id FROM t_emp']]) {
    const plan = await as(who, () => db.query(`EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF) ${sql}`));
    const text = plan.rows.map(r => r['QUERY PLAN']).join('\n');
    assert.match(text, /InitPlan/, sql);
    if (/employees|t_emp/.test(sql)) assert.match(text, /hashed SubPlan/, `${sql}: my_employee_keys must be hashed once, not per row`);
    assert.doesNotMatch(text, /(?<![a-z_.])(can_read_store_financials|is_store_member|is_store_admin|user_has_store_access|can_read_employee)\(/, sql);
    checks += 2;
  }
  await timed(); const afterMs = await timed();

  // 되돌림: 다른 마이그레이션이 바꾼 정책이 있으면 아무것도 바꾸지 않고 멈춘다.
  const rollback = await readFile(new URL('../supabase/operations/rollback-rls-store-ids-initplan.sql', import.meta.url), 'utf8');
  await db.exec('ALTER POLICY t_not_open ON t_not USING (v > 100)');
  await assert.rejects(db.exec(rollback), /RLS_STORE_IDS_ROLLBACK_POLICY_CHANGED: t_not\.t_not_open/);
  await db.exec('ROLLBACK').catch(() => {});
  assert.deepEqual((await policies()).filter(p => p.policyname !== 't_not_open'), once.filter(p => p.policyname !== 't_not_open'), 'guarded rollback changes nothing');
  await db.exec(`ALTER POLICY t_not_open ON t_not USING (${byName['t_not.t_not_open'].qual})`);
  assert.deepEqual(await policies(), once);
  // 되돌리면 원래 정책 식·결과와 같다. 두 번 실행하면 멈춘다. 다시 적용하면 같은 모양이 된다.
  const comments = async () => (await db.query(`SELECT count(*)::int n FROM pg_proc p WHERE p.proname IN
    ('is_store_member','user_has_store_access','is_store_admin','can_read_store_financials','can_read_employee') AND obj_description(p.oid,'pg_proc') IS NOT NULL`)).rows[0].n;
  assert.equal(await comments(), 5);
  await db.exec(rollback);
  assert.deepEqual(await policies(), beforePolicies, 'rollback restores original policy text');
  assert.equal((await db.query('SELECT count(*)::int n FROM private.rls_store_ids_policy_backup')).rows[0].n, 0, 'restored backup rows removed');
  assert.equal(await comments(), 0, 'rollback clears helper comments');
  const rolledBack = await snapshot();
  for (const k of Object.keys(before)) { assert.deepEqual(rolledBack[k], before[k], `${k} changed after rollback`); checks++; }
  await assert.rejects(db.exec(rollback), /RLS_STORE_IDS_BACKUP_EMPTY/);
  await db.exec('ROLLBACK').catch(() => {});
  assert.deepEqual(await policies(), beforePolicies, 'second rollback changes nothing');
  await db.exec(migration);
  assert.deepEqual(await policies(), once, 're-apply after rollback gives the same policies');
  assert.equal((await db.query('SELECT count(*)::int n FROM private.rls_store_ids_policy_backup')).rows[0].n, backup);
  // 다시 적용 → 다시 되돌리기도 된다(백업 수명).
  await db.exec(rollback); assert.deepEqual(await policies(), beforePolicies, 'second cycle rollback');
  await db.exec(migration); assert.deepEqual(await policies(), once);
  // 다른 search_path 세션에서 되돌려도 같은 글로 비교·복원한다.
  await db.exec('SET search_path = pg_catalog'); await db.exec(rollback); await db.exec('RESET search_path');
  assert.deepEqual(await policies(), beforePolicies, 'rollback independent of session search_path');
  await db.exec('SET search_path = pg_catalog'); await db.exec(migration); await db.exec('RESET search_path');
  assert.deepEqual(await policies(), once, 'apply independent of session search_path');
  checks += 12;

  // 후보 집합 감시 1: 권한 함수의 정의 위치(파일:함수)를 모든 마이그레이션에서 찾아 고정 목록과 비교한다.
  // 새 정의·변경(CREATE/ALTER FUNCTION, 동적 문자열·따옴표·대소문자 포함)이 생기면 실패한다.
  // 실패하면: 새 정의가 true를 줄 수 있는 매장이 rls.candidate_store_ids() 후보에 모두 들어가는지 확인하고
  // 후보와 이 테스트의 함수 정의를 고친 뒤 목록을 갱신한다.
  const MIGRATION = '20261202235000_rls_store_ids_initplan.sql';
  const dir = new URL('../supabase/migrations/', import.meta.url);
  const files = (await readdir(dir)).filter(name => name.endsWith('.sql')).sort();
  const strip = sql => sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
  const defRe = /\b(?:create\s+(?:or\s+replace\s+)?)function\s+(?:"?(?:public|private)"?\s*\.\s*)?"?(is_store_member|user_has_store_access|is_store_admin|is_store_owner|is_store_manager|can_read_shared_domain|can_read_store_financials|can_read_employee)"?\s*\(/gi;
  // 정책 글은 ; 또는 $$(동적 EXECUTE 끝)까지 본다. 문자열 목록('a','b')에서 끊지 않는다.
  const policyStmt = /\b(?:create|alter)\s+policy\b[\s\S]*?(?:;|\$\$)/gi;
  const sourceCall = /(?<![A-Za-z0-9_."])(?:"?public"?\s*\.\s*)?"?(is_store_member|user_has_store_access|is_store_admin|can_read_store_financials|can_read_employee)"?\s*\(/i;
  const policyHits = sql => [...strip(sql).matchAll(policyStmt)].some(m => sourceCall.test(m[0]));
  for (const bad of [`CREATE POLICY p ON t USING (status IN ('approved', 'pending') AND is_store_member(store_id));`,
    'CREATE POLICY p ON t USING (public.is_store_member (store_id));', 'create policy p on t using ("public".IS_STORE_ADMIN(store_id));',
    "DO $$ BEGIN EXECUTE format('CREATE POLICY p ON %I USING (can_read_employee(store_id, id))', 't'); END $$;"])
    assert.equal(policyHits(bad), true, `watch must catch: ${bad}`);
  for (const ok of ['CREATE POLICY p ON t USING (my_is_store_member(store_id));', 'CREATE POLICY p ON t USING (private.is_store_member(store_id));',
    'CREATE POLICY p ON t USING (COALESCE(store_id = ANY ((SELECT rls.member_store_ids())::uuid[]), false));'])
    assert.equal(policyHits(ok), false, `watch must allow: ${ok}`);
  checks += 7;
  // 삭제·변경은 문장 단위로 본다(인자 목록 없는 DROP ... CASCADE, 여러 이름, ROUTINE/PROCEDURE, RENAME TO 포함).
  const dropAlterStmt = /\b(?:drop|alter)\s+(?:function|routine|procedure)\b[^;]*/gi;
  const guardedName = /(?<![A-Za-z0-9_."])(?:"?(?:public|private)"?\s*\.\s*)?"?(is_store_member|user_has_store_access|is_store_admin|is_store_owner|is_store_manager|can_read_shared_domain|can_read_store_financials|can_read_employee)"?(?![A-Za-z0-9_])/i;
  const dropAlterHits = sql => [...strip(sql).matchAll(dropAlterStmt)].filter(m => guardedName.test(m[0])).map(m => m[0].trim());
  for (const bad of ['DROP FUNCTION public.is_store_admin CASCADE;', 'DROP FUNCTION public.foo(int), public.is_store_admin(uuid);',
    'DROP ROUTINE is_store_member;', 'ALTER FUNCTION public.is_store_admin SECURITY INVOKER;', 'ALTER FUNCTION public.x(uuid) RENAME TO is_store_member;',
    'DROP FUNCTION IF EXISTS "public"."can_read_employee"(uuid, uuid);'])
    assert.equal(dropAlterHits(bad).length, 1, `watch must catch: ${bad}`);
  for (const ok of ['DROP FUNCTION public.my_is_store_member(uuid);', 'ALTER FUNCTION public.can_write_store_sales(uuid) SET search_path = public;'])
    assert.equal(dropAlterHits(ok).length, 0, `watch must allow: ${ok}`);
  checks += 8;
  const dropAlter = [];
  const sites = [];
  for (const file of files) {
    const sql = strip(await readFile(new URL(file, dir), 'utf8'));
    for (const m of sql.matchAll(defRe)) sites.push(`${file}:${m[1].toLowerCase()}`);
    for (const stmt of dropAlterHits(sql)) dropAlter.push(`${file}: ${stmt.slice(0, 120)}`);
    // 감시 2: 이 마이그레이션보다 뒤 파일의 정책(동적 EXECUTE 문자열 포함)은 원래 함수를 행마다 부르지 않는다.
    if (file > MIGRATION) {
      for (const m of sql.matchAll(policyStmt))
        assert.doesNotMatch(m[0], sourceCall, `${file} policy calls a row-level permission function; use the rls.*_store_ids() form`);
    }
  }
  assert.deepEqual([...new Set(sites)], [
    '20260414_store_members.sql:user_has_store_access',
    '20260416_fix_store_members_rls.sql:is_store_admin',
    '20260416_fix_stores_select_recursion.sql:is_store_member',
    '20260608_role_based_rls.sql:is_store_member',
    '20260608_role_based_rls.sql:is_store_admin',
    '20261020_01_access_and_purchase_integrity.sql:can_read_employee',
    '20261023123000_store_setup_financial_sharing.sql:can_read_store_financials',
    '20261114120000_store_soft_delete.sql:is_store_admin',
    '20261114120000_store_soft_delete.sql:is_store_member',
    '20261114120000_store_soft_delete.sql:user_has_store_access',
    '20261117150000_role_model_core.sql:is_store_owner',
    '20261117150000_role_model_core.sql:is_store_manager',
    '20261117150000_role_model_core.sql:is_store_admin',
    '20261117160000_store_visibility.sql:can_read_shared_domain',
    '20261117160000_store_visibility.sql:can_read_store_financials',
    '20261117160000_store_visibility.sql:can_read_employee',
    // 퇴사자 접근 닫기: 멤버 행이 필요한 판정을 좁히기만 한다(후보 목록 변경 없음, validate-resigned-member-access-sql.mjs).
    '20261204233000_resigned_member_access.sql:is_store_member',
    '20261204233000_resigned_member_access.sql:user_has_store_access',
  ], 'permission function definitions changed: update rls.candidate_store_ids() (and rls.* bodies and rls.permission_function_guard if the signature changes) and this test');
  assert.deepEqual(dropAlter, [], 'permission functions must not be dropped/altered/renamed: rls.* list functions and rls.permission_function_guard depend on them');
  checks += 2;

  // 보호용 뷰: 정책이 원래 함수를 직접 부르지 않아도 원래 함수를 지울 수 없다(고치기는 된다).
  for (const fn of ['public.is_store_member(uuid)', 'public.user_has_store_access(uuid)', 'public.is_store_admin(uuid)',
    'public.can_read_store_financials(uuid)', 'public.can_read_employee(uuid,uuid)']) {
    await db.exec('BEGIN');
    await assert.rejects(db.exec(`DROP FUNCTION ${fn}`), /depend/, `${fn} must stay protected from DROP`);
    await db.exec('ROLLBACK');
    checks++;
  }
  await db.exec('BEGIN');
  await db.exec(`CREATE OR REPLACE FUNCTION public.is_store_member(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$ SELECT false $$`);
  await db.exec('ROLLBACK');
  checks++;
  for (const role of ['anon', 'authenticated', 'service_role']) {
    assert.equal((await db.query(`SELECT has_table_privilege('${role}', 'rls.permission_function_guard', 'SELECT') b`)).rows[0].b, false);
    checks++;
  }
  console.log(`RLS store ids: ${checks} checks, ${Object.keys(before).length} user/table/command cases unchanged; 3,000-row read ${beforeMs.toFixed(0)}ms -> ${afterMs.toFixed(1)}ms (PGlite)`);
} finally { await db.close(); }
