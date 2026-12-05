// 로컬 PGlite 전용(원격·자격증명·네트워크 없음). QA-20261205-transfer-demote, 가상 계정·매장만 사용.
// PN1 — 20261205211000_transfer_owner_demote_previous.sql: 소유권을 넘기면 옛 사장의 멤버 행 role을 'member'로 낮춘다.
//   옛 사장은 재직 직원 행이 없으면 그 매장에 못 들어오고(원가 거절·소유권 다시 받기 거절), 직원 행이 있으면 그 직원 자격만큼만 본다.
// 실제 정의를 쓰는 것: is_store_owner·is_store_manager·is_store_admin·guard_store_owner_change·guard_legacy_member_role(20261117150000),
//   is_store_member·user_has_store_access·private.is_current_store_member·get_my_store_access(20261204233000 전체),
//   transfer_store_ownership 직전 정의(20261204234000 전체), can_manage_recipes(20261117170000), is_store_part_timer(20260609),
//   get_ingredient_prices(20261202190000), deleted_store_ids(20261114120000). 표는 축약 스키마다.
// 단일 연결이라 잠금 경합(이전과 퇴사 처리·멤버 행 수정이 겹침)은 보증하지 않는다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const { PGlite } = await import(process.env.RATTLE_PGLITE_MODULE ?? '@electric-sql/pglite');
const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const MIGRATION = '20261205211000_transfer_owner_demote_previous.sql';
const migration = name => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8');
const extract = (sql, pattern, name) => { const found = sql.match(pattern)?.[0]; assert.ok(found, `${name} definition found`); return found; };
let checks = 0;
const check = (label, actual, expected) => { assert.deepEqual(actual, expected, label); checks++; };
// 사장 o1~o5(매장 S1~S5), 받는 사람과 그 밖의 멤버.
const u = { o1: id(1), o2: id(2), o3: id(3), o4: id(4), o5: id(5), staff: id(11), part: id(12), legacyAdmin: id(13), resigned: id(14),
  unlinked: id(15), pending: id(16), outsider: id(17) };
const S = { s1: id(21), s2: id(22), s3: id(23), s4: id(24), s5: id(25) };
const m = {}; // 멤버 행 ID: m[`${user}@${store}`]
let seq = 100;

async function setUser(user) {
  await db.exec(user ? 'SET LOCAL ROLE authenticated' : 'SET LOCAL ROLE anon');
  await db.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user ?? '']);
}
async function as(user, sql, params = []) {
  await db.exec('BEGIN');
  try { await setUser(user); return (await db.query(sql, params)).rows; } finally { await db.exec('ROLLBACK'); }
}
const roleOf = (user, store) => db.query('SELECT role FROM store_members WHERE store_id=$1 AND user_id=$2', [store, user]).then(r => r.rows[0]?.role ?? null);
const ownerOf = store => db.query('SELECT owner_id FROM stores WHERE id=$1', [store]).then(r => r.rows[0].owner_id);
// 이전 한 번(기본은 되돌림). 성공하면 같은 거래 안에서 새 사장·옛 사장 role·(있으면) 옛 사장 시점 조회 결과를 돌려준다.
async function transfer(caller, store, member, { commit = false, probe } = {}) {
  await db.exec('BEGIN');
  try {
    await setUser(caller);
    await db.query('SELECT transfer_store_ownership($1,$2)', [store, member]);
    await db.exec('RESET ROLE');
    const result = { ok: true, owner: await ownerOf(store), previousRole: await roleOf(caller, store) };
    if (probe) { await setUser(caller); result.probe = (await db.query(probe, [store])).rows[0]; await db.exec('RESET ROLE'); }
    return result;
  } catch (e) {
    return { ok: false, code: String(e.message) };
  } finally {
    await db.exec(commit ? 'COMMIT' : 'ROLLBACK');
  }
}
// 옛 사장이 그 매장에서 무엇을 통과하는지(원가 함수는 실제 정의).
const ACCESS = `SELECT is_store_member($1) AS member, is_store_admin($1) AS admin, can_manage_recipes($1) AS cost,
  (SELECT count(*)::int FROM get_ingredient_prices($1)) AS prices`;
const accessOf = (user, store) => as(user, ACCESS, [store]).then(r => r[0]);
const myAccess = (user, store) => as(user, 'SELECT get_my_store_access($1) AS r', [store]).then(r => r[0].r, e => String(e.message));

try {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE SCHEMA auth; CREATE SCHEMA private;
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
    GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
    CREATE TABLE stores(id uuid PRIMARY KEY, owner_id uuid NOT NULL, name text NOT NULL, deleted_at timestamptz, deleted_by uuid, purge_after timestamptz);
    CREATE TABLE store_members(id uuid PRIMARY KEY, store_id uuid NOT NULL REFERENCES stores(id), user_id uuid NOT NULL REFERENCES auth.users(id),
      role text NOT NULL DEFAULT 'member', status text NOT NULL, UNIQUE(store_id,user_id));
    CREATE TABLE employees(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL REFERENCES stores(id), user_id uuid,
      is_active boolean NOT NULL DEFAULT true, employment_type text NOT NULL DEFAULT 'regular');
    CREATE UNIQUE INDEX uq_employees_store_user ON employees(store_id,user_id) WHERE user_id IS NOT NULL;
    CREATE TABLE ingredients(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL REFERENCES stores(id), last_price numeric);
    CREATE TABLE private.store_managers(store_id uuid PRIMARY KEY, member_id uuid, employee_id uuid, user_id uuid, revision bigint NOT NULL DEFAULT 0);
    CREATE TABLE private.store_owner_transfers(transaction_id bigint NOT NULL, store_id uuid NOT NULL, previous_owner_id uuid NOT NULL,
      next_owner_id uuid NOT NULL, PRIMARY KEY(transaction_id, store_id));
    -- 233000이 CREATE OR REPLACE로 바꾸는 두 함수의 이전 모양(검사 대상 아님).
    CREATE FUNCTION is_store_member(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT false $$;
    CREATE FUNCTION user_has_store_access(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT false $$;`);
  const core = await migration('20261117150000_role_model_core.sql');
  for (const name of ['is_store_owner', 'is_store_manager', 'is_store_admin']) {
    await db.exec(extract(core, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`), name));
  }
  for (const name of ['guard_store_owner_change', 'guard_legacy_member_role']) {
    await db.exec(extract(core, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\(\\)[\\s\\S]*?\\nEND \\$\\$;`), name));
  }
  await db.exec(`CREATE TRIGGER role_model_owner_guard BEFORE UPDATE ON public.stores FOR EACH ROW EXECUTE FUNCTION public.guard_store_owner_change();
    CREATE TRIGGER role_model_legacy_role_guard BEFORE INSERT OR UPDATE ON public.store_members FOR EACH ROW EXECUTE FUNCTION public.guard_legacy_member_role();
    REVOKE ALL ON FUNCTION public.guard_store_owner_change(), public.guard_legacy_member_role() FROM PUBLIC, anon, authenticated, service_role;
    REVOKE ALL ON FUNCTION public.is_store_owner(uuid), public.is_store_manager(uuid), public.is_store_admin(uuid) FROM PUBLIC, anon, authenticated, service_role;
    GRANT EXECUTE ON FUNCTION public.is_store_owner(uuid), public.is_store_manager(uuid), public.is_store_admin(uuid) TO authenticated;
    CREATE FUNCTION public.transfer_store_ownership(p_store_id uuid, p_member_id uuid) RETURNS void LANGUAGE sql AS $$ SELECT $$;`);
  await db.exec(extract(await migration('20261114120000_store_soft_delete.sql'), /CREATE OR REPLACE FUNCTION public\.deleted_store_ids\(\)[\s\S]*?\n\$\$;/, 'deleted_store_ids'));
  await db.exec(extract(await migration('20260609_stock_member_access.sql'), /CREATE OR REPLACE FUNCTION is_store_part_timer[\s\S]*?\n\$\$;/, 'is_store_part_timer'));
  await db.exec(extract(await migration('20261117170000_manager_rpc_policy.sql'), /CREATE OR REPLACE FUNCTION public\.can_manage_recipes[\s\S]*?\n\$\$;/, 'can_manage_recipes'));
  const hide = await migration('20261202190000_hide_cost_from_staff.sql');
  await db.exec(extract(hide, /CREATE OR REPLACE FUNCTION public\.get_ingredient_prices\([\s\S]*?\n\$\$;/, 'get_ingredient_prices'));
  await db.exec(`REVOKE ALL ON FUNCTION public.get_ingredient_prices(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.get_ingredient_prices(uuid, uuid[]) TO authenticated;`);
  // 직전 상태: 퇴사자 접근 닫기(233000) → 받는 사람 재직 확인(234000).
  await db.exec(await migration('20261204233000_resigned_member_access.sql'));
  await db.exec(await migration('20261204234000_transfer_owner_current_member.sql'));

  // ── 가상 자료 ──
  for (const user of Object.values(u)) await db.query('INSERT INTO auth.users VALUES($1)', [user]);
  for (const [key, owner] of [['s1', u.o1], ['s2', u.o2], ['s3', u.o3], ['s4', u.o4], ['s5', u.o5]]) {
    await db.query(`INSERT INTO stores(id, owner_id, name) VALUES ($1, $2, $3)`, [S[key], owner, `QA-DEMOTE-${key}`]);
    await db.query('INSERT INTO ingredients(store_id, last_price) VALUES ($1, 1200)', [S[key]]);
  }
  // 멤버 행: 관리자(admin) 값은 사장 본인만 만들 수 있으므로(감시 트리거) 사장으로 넣는다.
  async function addMember(user, store, role, status) {
    const mid = id(seq++);
    m[`${user}@${store}`] = mid;
    await db.exec('BEGIN');
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [await ownerOf(store)]);
    await db.query('INSERT INTO store_members VALUES ($1,$2,$3,$4,$5)', [mid, store, user, role, status]);
    await db.exec('COMMIT');
    return mid;
  }
  const hire = (user, store, type = 'regular', active = true) =>
    db.query('INSERT INTO employees(store_id, user_id, is_active, employment_type) VALUES ($1,$2,$3,$4)', [store, user, active, type]);
  // S1: 옛 사장 admin 멤버 행·직원 행 없음. S2: 옛 사장 admin 멤버 행 + 파트타이머 직원 행. S3: 옛 사장 멤버 행 없음.
  // S4: 234000 검사용(퇴사·미연결·대기·관리자 멤버). S5: 옛 사장 admin 멤버 행 + 정규직 직원 행.
  for (const [owner, store] of [[u.o1, S.s1], [u.o2, S.s2], [u.o4, S.s4], [u.o5, S.s5]]) await addMember(owner, store, 'admin', 'approved');
  await hire(u.o2, S.s2, 'part_time');
  await hire(u.o5, S.s5, 'regular');
  for (const store of Object.values(S)) { await addMember(u.staff, store, 'member', 'approved'); await hire(u.staff, store); }
  await addMember(u.part, S.s4, 'member', 'approved'); await hire(u.part, S.s4, 'part_time');
  await addMember(u.resigned, S.s4, 'member', 'approved'); await hire(u.resigned, S.s4, 'regular', false);
  await addMember(u.unlinked, S.s4, 'member', 'approved');
  await addMember(u.pending, S.s4, 'member', 'pending'); await hire(u.pending, S.s4);

  // ── 직전 상태: 넘긴 뒤에도 옛 사장(직원 행 없음)이 원가를 본다(고치려는 경로) ──
  check('before: old owner keeps admin row and cost access', await transfer(u.o1, S.s1, m[`${u.staff}@${S.s1}`], { probe: ACCESS }),
    { ok: true, owner: u.staff, previousRole: 'admin', probe: { member: true, admin: false, cost: true, prices: 1 } });

  // 적용: 지금 사장이 아닌 admin 멤버 행이 없으므로 확인 블록은 조용하다. 두 번 적용해도 같다.
  const notices = [];
  const sql = await migration(MIGRATION);
  await db.exec(sql, { onNotice: n => notices.push(n.message) });
  await db.exec(sql, { onNotice: n => notices.push(n.message) });
  check('7: check block quiet when no leftover admin rows', notices, []);

  // ── 1·2·3. 직원 행 없는 옛 사장 ──
  check('1: transfer demotes previous owner row', await transfer(u.o1, S.s1, m[`${u.staff}@${S.s1}`], { commit: true }),
    { ok: true, owner: u.staff, previousRole: 'member' });
  check('1: receiver role unchanged', await roleOf(u.staff, S.s1), 'member');
  check('1: member row kept (status approved)', (await db.query('SELECT status FROM store_members WHERE id=$1', [m[`${u.o1}@${S.s1}`]])).rows[0].status, 'approved');
  check('2: old owner loses store access and cost', await accessOf(u.o1, S.s1), { member: false, admin: false, cost: false, prices: 0 });
  check('2: old owner get_my_store_access denied', String(await myAccess(u.o1, S.s1)).includes('STORE_ACCESS_DENIED'), true);
  check('2: new owner has cost access', await accessOf(u.staff, S.s1), { member: true, admin: true, cost: true, prices: 1 });
  check('3: old owner cannot receive ownership back', await transfer(u.staff, S.s1, m[`${u.o1}@${S.s1}`]),
    { ok: false, code: 'OWNERSHIP_CURRENT_MEMBER_REQUIRED' });
  check('3: old owner cannot transfer any more', await transfer(u.o1, S.s1, m[`${u.staff}@${S.s1}`]), { ok: false, code: 'OWNERSHIP_OWNER_REQUIRED' });

  // ── 4. 재직 직원 행이 있는 옛 사장: 그 직원 자격만큼만 ──
  check('4: part-timer old owner demoted', await transfer(u.o2, S.s2, m[`${u.staff}@${S.s2}`], { commit: true }),
    { ok: true, owner: u.staff, previousRole: 'member' });
  check('4: part-timer old owner is member without admin or cost', await accessOf(u.o2, S.s2), { member: true, admin: false, cost: false, prices: 0 });
  check('4: part-timer old owner role', (await myAccess(u.o2, S.s2)).role, 'part_timer');
  check('4: regular old owner demoted', await transfer(u.o5, S.s5, m[`${u.staff}@${S.s5}`], { commit: true }),
    { ok: true, owner: u.staff, previousRole: 'member' });
  check('4: regular old owner keeps staff view only', await accessOf(u.o5, S.s5), { member: true, admin: false, cost: true, prices: 1 });
  const regularAccess = await myAccess(u.o5, S.s5);
  check('4: regular old owner has no management flags', [regularAccess.role, regularAccess.can_manage_store, regularAccess.can_transfer_ownership], ['employee', false, false]);
  // 직원 행이 있는 옛 사장은 다시 받을 수 있다(지금 일하는 사람).
  check('4: working old owner can receive ownership back', await transfer(u.staff, S.s5, m[`${u.o5}@${S.s5}`]),
    { ok: true, owner: u.o5, previousRole: 'member' });

  // ── 5. 멤버 행 없는 사장의 이전, 실패하면 role 그대로 ──
  check('5: owner without member row transfers', await transfer(u.o3, S.s3, m[`${u.staff}@${S.s3}`], { commit: true }),
    { ok: true, owner: u.staff, previousRole: null });
  check('5: no member row created', (await db.query('SELECT count(*)::int n FROM store_members WHERE user_id=$1', [u.o3])).rows[0].n, 0);
  // 낮춘 뒤 이전 단계(stores 갱신)가 실패하면 거래 전체가 되돌려진다.
  await db.exec(`CREATE FUNCTION qa_fail_owner_change() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.owner_id IS DISTINCT FROM OLD.owner_id AND NEW.name LIKE 'QA-DEMOTE-s4' THEN RAISE EXCEPTION 'QA_FAIL_AFTER_DEMOTE'; END IF; RETURN NEW; END $$;
    CREATE TRIGGER qa_fail_owner_change BEFORE UPDATE ON stores FOR EACH ROW EXECUTE FUNCTION qa_fail_owner_change();`);
  check('5: failure after demotion', (await transfer(u.o4, S.s4, m[`${u.staff}@${S.s4}`], { commit: true })).code, 'QA_FAIL_AFTER_DEMOTE');
  check('5: failed transfer keeps role and owner', [await roleOf(u.o4, S.s4), await ownerOf(S.s4)], ['admin', u.o4]);
  await db.exec('DROP TRIGGER qa_fail_owner_change ON stores; DROP FUNCTION qa_fail_owner_change();');
  check('5: rejected target keeps role', [(await transfer(u.o4, S.s4, m[`${u.resigned}@${S.s4}`], { commit: true })).code, await roleOf(u.o4, S.s4)],
    ['OWNERSHIP_CURRENT_MEMBER_REQUIRED', 'admin']);

  // ── 6. 234000 검사 그대로(모두 되돌림) ──
  const denied = code => ({ ok: false, code });
  check('6: resigned target rejected', await transfer(u.o4, S.s4, m[`${u.resigned}@${S.s4}`]), denied('OWNERSHIP_CURRENT_MEMBER_REQUIRED'));
  check('6: unlinked target rejected', await transfer(u.o4, S.s4, m[`${u.unlinked}@${S.s4}`]), denied('OWNERSHIP_CURRENT_MEMBER_REQUIRED'));
  check('6: pending target rejected', await transfer(u.o4, S.s4, m[`${u.pending}@${S.s4}`]), denied('OWNERSHIP_APPROVED_MEMBER_REQUIRED'));
  check('6: unknown member rejected', await transfer(u.o4, S.s4, id(999)), denied('OWNERSHIP_APPROVED_MEMBER_REQUIRED'));
  check('6: non-owner caller rejected', await transfer(u.staff, S.s4, m[`${u.part}@${S.s4}`]), denied('OWNERSHIP_OWNER_REQUIRED'));
  check('6: anon rejected', (await transfer(null, S.s4, m[`${u.staff}@${S.s4}`])).code.includes('permission denied'), true);
  check('6: active staff accepted', await transfer(u.o4, S.s4, m[`${u.staff}@${S.s4}`]), { ok: true, owner: u.staff, previousRole: 'member' });
  check('6: active part-timer accepted', await transfer(u.o4, S.s4, m[`${u.part}@${S.s4}`]), { ok: true, owner: u.part, previousRole: 'member' });
  await addMember(u.legacyAdmin, S.s4, 'admin', 'approved');
  check('6: admin member row without employee accepted', await transfer(u.o4, S.s4, m[`${u.legacyAdmin}@${S.s4}`]),
    { ok: true, owner: u.legacyAdmin, previousRole: 'member' });
  check('6: rolled-back attempts left S4 unchanged', [await ownerOf(S.s4), await roleOf(u.o4, S.s4)], [u.o4, 'admin']);

  // ── 7. 확인 블록: 지금 사장이 아닌 admin 행이 있으면 건수만 알리고 자료는 바꾸지 않는다 ──
  const membersSnapshot = async () => (await db.query('SELECT id, role, status FROM store_members ORDER BY id')).rows;
  const beforeRows = await membersSnapshot();
  const loud = [];
  await db.exec(sql, { onNotice: n => loud.push(n.message) });
  check('7: notice counts leftover admin rows', loud.filter(x => x.startsWith('PN1:')).length === 1 && loud.some(x => x.includes(' 1 건')), true);
  check('7: check block changes no data', await membersSnapshot(), beforeRows);

  // ── 권한·보안 속성·재실행 ──
  check('grants', (await db.query(`SELECT has_function_privilege('anon','public.transfer_store_ownership(uuid,uuid)','EXECUTE') AS anon,
    has_function_privilege('authenticated','public.transfer_store_ownership(uuid,uuid)','EXECUTE') AS auth,
    has_function_privilege('service_role','public.transfer_store_ownership(uuid,uuid)','EXECUTE') AS service`)).rows[0], { anon: false, auth: true, service: false });
  const def = (await db.query(`SELECT prosecdef, proconfig, prosrc, md5(pg_get_functiondef(oid)) AS h FROM pg_proc
    WHERE oid='public.transfer_store_ownership(uuid,uuid)'::regprocedure`)).rows[0];
  check('security definer', def.prosecdef, true);
  check('search_path pinned', def.proconfig, ['search_path=pg_catalog, public, private, pg_temp']);
  check('lock order: store row → demote → transfer marker → owner change',
    /stores WHERE[^;]*FOR UPDATE;[\s\S]*UPDATE public\.store_members SET role='member'[\s\S]*store_owner_transfers[\s\S]*UPDATE public\.stores SET owner_id/.test(def.prosrc), true);
  check('234000 target check kept', /OWNERSHIP_CURRENT_MEMBER_REQUIRED/.test(def.prosrc), true);
  await db.exec(sql);
  check('re-apply gives the same definition', (await db.query(`SELECT md5(pg_get_functiondef('public.transfer_store_ownership(uuid,uuid)'::regprocedure)) AS h`)).rows[0].h, def.h);
  check('no transfer marker left behind', (await db.query('SELECT count(*)::int n FROM private.store_owner_transfers')).rows[0].n, 0);

  console.log(`Transfer owner demote SQL: ${checks} checks — previous owner demoted to member, loses access/cost without employee row, rollback keeps role, 234000 rules kept, replay-safe`);
} finally { await db.close(); }
