// 로컬 PGlite 전용(원격·자격증명 없음). QA-TRANSFER-20261204, 가상 계정·매장만 사용.
// 20261204234000_transfer_owner_current_member: 소유권은 지금 일하는 사람(재직 직원 행 또는 관리자 멤버 행)에게만 넘긴다.
// 20261204233000(같은 판정의 공용 함수)을 먼저 적용한 뒤 검사한다. 단일 연결이라 잠금 경합(퇴사 처리와 동시 이전)은 보증하지 않는다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const { PGlite } = await import(process.env.RATTLE_PGLITE_MODULE ?? '@electric-sql/pglite');
const db = new PGlite();
const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const u = { owner: id(1), staff: id(2), resigned: id(3), rehired: id(4), admin: id(5), unlinked: id(6), pending: id(7), outsider: id(8), part: id(9) };
const store = id(11);
const m = Object.fromEntries(Object.keys(u).map((key, i) => [key, id(31 + i)]));
let checks = 0;
const check = (label, actual, expected) => { assert.deepEqual(actual, expected, label); checks++; };
const migration = name => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8');
// 매 시도는 거래 안에서 하고 되돌린다(성공한 이전도 다음 검사에 남기지 않는다).
async function transfer(caller, member) {
  await db.exec('BEGIN');
  try {
    await db.exec('SET LOCAL ROLE authenticated');
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [caller]);
    await db.query('SELECT transfer_store_ownership($1,$2)', [store, member]);
    await db.exec('RESET ROLE');
    const owner = (await db.query('SELECT owner_id FROM stores WHERE id=$1', [store])).rows[0].owner_id;
    return { ok: true, owner };
  } catch (e) {
    return { ok: false, code: String(e.message) };
  } finally {
    await db.exec('ROLLBACK');
  }
}
try {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE SCHEMA auth; CREATE SCHEMA private;
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
    CREATE TABLE stores(id uuid PRIMARY KEY, owner_id uuid NOT NULL, name text NOT NULL, deleted_at timestamptz);
    CREATE TABLE store_members(id uuid PRIMARY KEY, store_id uuid NOT NULL REFERENCES stores(id), user_id uuid NOT NULL REFERENCES auth.users(id),
      role text NOT NULL DEFAULT 'member', status text NOT NULL, UNIQUE(store_id,user_id));
    CREATE TABLE employees(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL REFERENCES stores(id), user_id uuid,
      is_active boolean NOT NULL DEFAULT true, employment_type text NOT NULL DEFAULT 'regular');
    CREATE UNIQUE INDEX uq_employees_store_user ON employees(store_id,user_id) WHERE user_id IS NOT NULL; -- 실제 색인: 재입사는 같은 행을 다시 활성화
    CREATE TABLE private.store_managers(store_id uuid PRIMARY KEY, member_id uuid, employee_id uuid, user_id uuid, revision bigint NOT NULL DEFAULT 0);
    CREATE TABLE private.store_owner_transfers(transaction_id bigint, store_id uuid, previous_owner_id uuid, next_owner_id uuid);
    CREATE FUNCTION is_store_member(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT false $$;
    CREATE FUNCTION user_has_store_access(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT false $$;
    CREATE FUNCTION public.is_store_owner(p uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
      SELECT auth.uid() IS NOT NULL AND EXISTS(SELECT 1 FROM stores WHERE id=p AND owner_id=auth.uid() AND deleted_at IS NULL) $$;
    CREATE FUNCTION public.is_store_manager(p uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$ SELECT false $$;
    CREATE FUNCTION public.get_my_store_access(p_store_id uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT NULL::jsonb $$;
    -- 20261117150000 판(대상 재직 확인 없음)
    CREATE FUNCTION public.transfer_store_ownership(p_store_id uuid,p_member_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,private,pg_temp AS $$
    DECLARE candidate public.store_members; candidate_user uuid;
    BEGIN
      IF NOT public.is_store_owner(p_store_id) THEN RAISE EXCEPTION 'OWNERSHIP_OWNER_REQUIRED'; END IF;
      SELECT user_id INTO candidate_user FROM public.store_members WHERE id=p_member_id AND store_id=p_store_id;
      PERFORM 1 FROM auth.users WHERE id=candidate_user FOR KEY SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'OWNERSHIP_APPROVED_MEMBER_REQUIRED'; END IF;
      SELECT * INTO candidate FROM public.store_members WHERE id=p_member_id AND store_id=p_store_id
        AND user_id=candidate_user AND status='approved' AND user_id<>auth.uid() FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'OWNERSHIP_APPROVED_MEMBER_REQUIRED'; END IF;
      PERFORM 1 FROM public.stores WHERE id=p_store_id AND owner_id=auth.uid() AND deleted_at IS NULL FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'OWNERSHIP_OWNER_REQUIRED'; END IF;
      INSERT INTO private.store_owner_transfers(transaction_id,store_id,previous_owner_id,next_owner_id)
        VALUES(txid_current(),p_store_id,auth.uid(),candidate.user_id);
      UPDATE public.stores SET owner_id=candidate.user_id WHERE id=p_store_id;
    END $$;
    REVOKE ALL ON FUNCTION public.transfer_store_ownership(uuid,uuid) FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION public.transfer_store_ownership(uuid,uuid) TO authenticated;`);
  for (const user of Object.values(u)) await db.query('INSERT INTO auth.users VALUES($1)', [user]);
  await db.query(`INSERT INTO stores VALUES ($1,$2,'QA-TRANSFER-본점',NULL)`, [store, u.owner]);
  for (const [key, role, status] of [['staff','member','approved'],['resigned','member','approved'],['rehired','member','approved'],
    ['admin','admin','approved'],['unlinked','member','approved'],['pending','member','pending'],['part','member','approved']]) {
    await db.query('INSERT INTO store_members VALUES($1,$2,$3,$4,$5)', [m[key], store, u[key], role, status]);
  }
  await db.query(`INSERT INTO employees(store_id,user_id,is_active,employment_type) VALUES
    ($1,$2,true,'regular'), ($1,$3,false,'regular'), ($1,$4,false,'regular'), ($1,$5,true,'part_time')`,
    [store, u.staff, u.resigned, u.rehired, u.part]);

  // 적용 전: 퇴사자에게도 넘어간다(고치려는 경로).
  check('before: resigned receives ownership', await transfer(u.owner, m.resigned), { ok: true, owner: u.resigned });

  await db.exec(await migration('20261204233000_resigned_member_access.sql'));
  const sql = await migration('20261204234000_transfer_owner_current_member.sql');
  await db.exec(sql); await db.exec(sql); // 재실행 안전
  check('rehired before reactivation rejected', await transfer(u.owner, m.rehired), { ok: false, code: 'OWNERSHIP_CURRENT_MEMBER_REQUIRED' });
  // 재입사: 같은 직원 행을 다시 활성화한다.
  await db.query('UPDATE employees SET is_active=true WHERE user_id=$1', [u.rehired]);

  const denied = code => ({ ok: false, code });
  check('resigned target rejected', await transfer(u.owner, m.resigned), denied('OWNERSHIP_CURRENT_MEMBER_REQUIRED'));
  check('unlinked target rejected', await transfer(u.owner, m.unlinked), denied('OWNERSHIP_CURRENT_MEMBER_REQUIRED'));
  check('pending target rejected', await transfer(u.owner, m.pending), denied('OWNERSHIP_APPROVED_MEMBER_REQUIRED'));
  check('unknown member rejected', await transfer(u.owner, id(99)), denied('OWNERSHIP_APPROVED_MEMBER_REQUIRED'));
  check('non-owner caller rejected', await transfer(u.staff, m.part), denied('OWNERSHIP_OWNER_REQUIRED'));
  check('active staff accepted', await transfer(u.owner, m.staff), { ok: true, owner: u.staff });
  check('active part-timer accepted', await transfer(u.owner, m.part), { ok: true, owner: u.part });
  check('rehired (same row reactivated) accepted', await transfer(u.owner, m.rehired), { ok: true, owner: u.rehired });
  check('admin member row without employee accepted', await transfer(u.owner, m.admin), { ok: true, owner: u.admin });

  // 퇴사 처리 뒤 바로 막히고, 다시 활성이면 다시 된다.
  await db.query('UPDATE employees SET is_active=false WHERE user_id=$1', [u.staff]);
  check('staff after resignation rejected', await transfer(u.owner, m.staff), denied('OWNERSHIP_CURRENT_MEMBER_REQUIRED'));
  await db.query('UPDATE employees SET is_active=true WHERE user_id=$1', [u.staff]);
  check('staff after rehire accepted', await transfer(u.owner, m.staff), { ok: true, owner: u.staff });

  // 권한·보안 속성
  check('grants', (await db.query(`SELECT has_function_privilege('anon','public.transfer_store_ownership(uuid,uuid)','EXECUTE') AS anon,
    has_function_privilege('authenticated','public.transfer_store_ownership(uuid,uuid)','EXECUTE') AS auth,
    has_function_privilege('service_role','public.transfer_store_ownership(uuid,uuid)','EXECUTE') AS service`)).rows[0], { anon: false, auth: true, service: false });
  const def = (await db.query(`SELECT prosecdef, proconfig FROM pg_proc WHERE oid='public.transfer_store_ownership(uuid,uuid)'::regprocedure`)).rows[0];
  check('security definer', def.prosecdef, true);
  check('search_path pinned', def.proconfig, ['search_path=pg_catalog, public, private, pg_temp']);
  check('employee row locked before store row', /FOR SHARE;[\s\S]*IF NOT FOUND THEN RAISE EXCEPTION 'OWNERSHIP_CURRENT_MEMBER_REQUIRED'[\s\S]*stores WHERE[\s\S]*FOR UPDATE/.test(sql), true);
  console.log(`Transfer owner current member SQL: ${checks} checks — resigned/unlinked/pending targets rejected, staff/part/rehired/admin accepted, grants pinned, replay-safe`);
} finally { await db.close(); }
