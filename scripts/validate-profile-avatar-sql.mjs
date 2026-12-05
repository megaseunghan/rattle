// 로컬 PGlite 전용(원격·자격증명 없음). QA-AVATAR-20261205, 가상 계정만 사용.
// 20261205160000_profile_avatars: user_avatars 표 권한, RPC 3개, avatars 버킷 정책, 탈퇴 시 행 삭제.
// 축약 스키마 검사라 실제 Storage API 동작(upsert·서명 주소·파일 크기·형식 제한)·원격 정책 전부·다중 연결 경합은 보증하지 않는다.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
const { PGlite } = await import(process.env.RATTLE_PGLITE_MODULE ?? '@electric-sql/pglite');
const db = new PGlite();
const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
// 소문자 a~f가 들어간 uuid도 하나 둔다(경로는 소문자 uuid).
const u = { a: id(1), b: id(2), c: id(3), leaver: id(4), hex: '0000000a-000b-400c-800d-00000000000e' };
let checks = 0;
const check = (label, actual, expected) => { assert.deepEqual(actual, expected, label); checks++; };
/** user: uuid → 로그인, '' → 로그인 역할이지만 sub 없음, null → anon */
/** Storage API가 요청마다 알려 주는 작업 이름(storage.operation)을 흉내 낸다. */
let operation = 'object.upload';
async function as(user, sql, params = []) {
  await db.exec(user === null ? 'SET ROLE anon' : 'SET ROLE authenticated');
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false), set_config('qa.storage_operation',$2,false)", [user ?? '', operation]);
  try { return await db.query(sql, params); } finally { await db.exec('RESET ROLE'); }
}
/** 성공하면 결과, 실패하면 오류 문구. */
const tryAs = (user, sql, params = []) => as(user, sql, params).then(r => r, e => String(e.message));
const rpc = (user, call, params = []) => tryAs(user, `SELECT ${call} AS r`, params).then(r => (typeof r === 'string' ? r : r.rows[0].r));
const avatars = (user, list) => tryAs(user, 'SELECT user_id, version FROM get_user_avatars($1::uuid[])', [list])
  .then(r => (typeof r === 'string' ? r : r.rows.map(x => [Object.keys(u).find(k => u[k] === x.user_id) ?? x.user_id, x.version])));
const arr = list => `{${list.join(',')}}`;
const one = (sql, params = []) => db.query(sql, params).then(r => r.rows[0]);
const rlsDenied = e => typeof e === 'string' && /row-level security|permission denied/.test(e);
const path = uid => `${uid}.jpg`;
const during = async (name, run) => { const before = operation; operation = name; try { return await run(); } finally { operation = before; } };
const upload = (user, name, bucket = 'avatars') => during('object.upload', () => tryAs(user, 'INSERT INTO storage.objects(bucket_id,name) VALUES ($1,$2) RETURNING name', [bucket, name])
  .then(r => (typeof r === 'string' ? r : 'ok')));
// Storage의 upsert는 한 문장(INSERT … ON CONFLICT DO UPDATE)으로 실행된다.
const upsert = (user, name, bucket = 'avatars') => during('object.upload', () => tryAs(user,
  'INSERT INTO storage.objects(bucket_id,name) VALUES ($1,$2) ON CONFLICT (bucket_id,name) DO UPDATE SET updated_at=now() RETURNING name', [bucket, name])
  .then(r => (typeof r === 'string' ? r : 'ok')));
const overwrite = (user, name, bucket = 'avatars') => during('object.upload_update', () => tryAs(user, `UPDATE storage.objects SET updated_at=now() WHERE bucket_id=$1 AND name=$2 RETURNING name`, [bucket, name])
  .then(r => (typeof r === 'string' ? r : r.rows.length)));
const remove = (user, name, bucket = 'avatars') => during('object.delete_many', () => tryAs(user, 'DELETE FROM storage.objects WHERE bucket_id=$1 AND name=$2 RETURNING name', [bucket, name])
  .then(r => (typeof r === 'string' ? r : r.rows.length)));
/** 그 작업으로 보이는 파일 이름들. 기본은 서명 주소 여러 개 만들기. */
const visible = (user, bucket = 'avatars', name = 'object.sign_many') => during(name, () => tryAs(user, 'SELECT name FROM storage.objects WHERE bucket_id=$1 ORDER BY name', [bucket])
  .then(r => (typeof r === 'string' ? r : r.rows.map(x => x.name))));

const dir = new URL('../supabase/migrations/', import.meta.url);
const migration = name => readFile(new URL(name, dir), 'utf8');
const avatarSql = await migration('20261205160000_profile_avatars.sql');
/** 다른 버킷의 RESTRICTIVE storage 정책 문(그대로 가져와 함께 건다). */
const restrictiveStoragePolicies = sql => [...sql.replace(/--[^\n]*/g, ' ').matchAll(/CREATE POLICY\s+(\w+)\s+ON\s+storage\.objects\s+AS\s+RESTRICTIVE[\s\S]*?;/gi)];

try {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    -- Supabase처럼 public의 새 표·함수에 클라이언트 역할 권한이 기본으로 붙게 한다(회수를 빠뜨리면 검사가 잡는다).
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
    CREATE SCHEMA auth; CREATE SCHEMA storage;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    GRANT USAGE ON SCHEMA public, auth, storage TO anon, authenticated, service_role;
    CREATE TABLE auth.users(id uuid PRIMARY KEY, raw_user_meta_data jsonb NOT NULL DEFAULT '{}');
    -- Storage 축약본.
    CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text NOT NULL, name text NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(bucket_id,name));
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO anon, authenticated;
    -- Storage의 작업 판정 함수 대역('storage.' 접두어는 떼고 비교한다).
    CREATE FUNCTION storage.allow_any_operation(expected_operations text[]) RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT EXISTS (SELECT 1 FROM unnest(expected_operations) e WHERE regexp_replace(e, '^storage\\.', '') = regexp_replace(current_setting('qa.storage_operation', true), '^storage\\.', '')) $$;
    GRANT EXECUTE ON FUNCTION storage.allow_any_operation(text[]) TO anon, authenticated;
    -- 다른 버킷 정책이 부르는 판정 함수는 항상 거절하는 대역으로 둔다(그 버킷은 누구에게도 안 열린 상태).
    CREATE FUNCTION public.board_photo_object_access(object_name text, mode text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE FUNCTION public.recipe_photo_object_access(object_name text, w boolean DEFAULT false) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE FUNCTION public.recipe_photo_object_removable(object_name text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;`);
  for (const [name, uid] of Object.entries(u)) await db.query('INSERT INTO auth.users VALUES ($1,$2)', [uid, JSON.stringify({ full_name: `QA-AVATAR-${name}` })]);
  // 이미 적용된 게시판·레시피 사진 버킷의 RESTRICTIVE 정책을 실제 파일에서 그대로 가져와 건다.
  let foreignGates = 0;
  for (const file of ['20261205150000_store_board.sql', '20261202171000_stock_check_recipe_details.sql']) {
    for (const m of restrictiveStoragePolicies(await migration(file))) { await db.exec(m[0]); foreignGates++; }
  }
  check('다른 버킷 RESTRICTIVE 정책 10개를 함께 걸었음', foreignGates, 10);
  // 같은 이름의 버킷이 잘못된 설정으로 먼저 있어도 맞춘다.
  await db.exec(`INSERT INTO storage.buckets VALUES ('avatars','avatars',true,5242880,ARRAY['image/png'])`);

  // 두 번 실행해도 같은 결과(재실행 안전).
  await db.exec(avatarSql); await db.exec(avatarSql);

  // ── 정적: 다른 버킷의 RESTRICTIVE 정책이 avatars를 막지 않는 꼴인지(모든 마이그레이션) ──
  for (const file of (await readdir(dir)).filter(f => f.endsWith('.sql') && f !== '20261205160000_profile_avatars.sql').sort()) {
    for (const m of restrictiveStoragePolicies(await migration(file))) {
      const clauses = [...m[0].matchAll(/\b(?:USING|WITH\s+CHECK)\s*\(\s*([\s\S]{0,60})/gi)].map(c => c[1]);
      const ok = clauses.length > 0 && clauses.every(c => { const g = c.match(/^bucket_id\s*<>\s*'([^']+)'\s*(?:OR\b|\))/i); return !!g && g[1] !== 'avatars'; });
      check(`${file} ${m[1]}: 'bucket_id <> 다른 버킷' 꼴이라 avatars를 막지 않음`, ok, true);
    }
  }

  // ── 표·함수 속성 ──
  const t = await one(`SELECT c.relrowsecurity AS rls, (SELECT count(*)::int FROM pg_policies WHERE schemaname='public' AND tablename='user_avatars') AS policies,
      has_table_privilege('authenticated','public.user_avatars','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS auth,
      has_table_privilege('anon','public.user_avatars','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS anon
    FROM pg_class c WHERE c.oid='public.user_avatars'::regclass`);
  check('user_avatars: RLS 켜짐·정책 없음·클라이언트 권한 없음', t, { rls: true, policies: 0, auth: false, anon: false });
  check('서버 역할(service_role)은 탈퇴 정리용 읽기·지우기만 있음', await one(`SELECT has_table_privilege('service_role','public.user_avatars','SELECT') AS read,
      has_table_privilege('service_role','public.user_avatars','DELETE') AS remove,
      has_table_privilege('service_role','public.user_avatars','INSERT,UPDATE,TRUNCATE,REFERENCES,TRIGGER') AS more`), { read: true, remove: true, more: false });
  check('버전 번호(sequence)는 어느 역할도 직접 못 씀', await one(`SELECT has_sequence_privilege('anon','public.user_avatar_version_seq','USAGE,SELECT,UPDATE') AS anon,
      has_sequence_privilege('authenticated','public.user_avatar_version_seq','USAGE,SELECT,UPDATE') AS auth,
      has_sequence_privilege('service_role','public.user_avatar_version_seq','USAGE,SELECT,UPDATE') AS service`), { anon: false, auth: false, service: false });
  check('로그인 사용자도 표를 직접 못 읽음', /permission denied/.test(await tryAs(u.a, 'SELECT * FROM user_avatars')), true);
  const fns = await db.query(`SELECT p.proname, p.prosecdef, p.provolatile, p.proconfig, pg_get_function_result(p.oid) AS result,
      pg_get_function_identity_arguments(p.oid) AS args,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth, has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
      EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) x WHERE x.grantee = 0) AS public_exec
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname IN ('set_my_avatar','clear_my_avatar','get_user_avatars') ORDER BY 1`).then(r => r.rows);
  check('RPC 3개', fns.map(f => [f.proname, f.args, f.result]), [['clear_my_avatar', '', 'void'], ['get_user_avatars', 'p_user_ids uuid[]', 'TABLE(user_id uuid, version integer)'], ['set_my_avatar', '', 'integer']]);
  for (const f of fns) {
    check(`${f.proname}: SECURITY DEFINER·search_path 고정`, [f.prosecdef, (f.proconfig ?? []).includes('search_path=pg_catalog, public, pg_temp')], [true, true]);
    check(`${f.proname}: PUBLIC·anon 실행 못 함, 로그인 사용자 실행`, [f.public_exec, f.anon, f.auth], [false, false, true]);
  }
  check('get_user_avatars는 STABLE', fns.find(f => f.proname === 'get_user_avatars').provolatile, 's');

  // ── 버킷 ──
  check('avatars 버킷: 비공개·1MiB·jpeg만(먼저 있던 잘못된 설정도 맞춤)', await one(`SELECT public, file_size_limit::int AS size, allowed_mime_types AS types FROM storage.buckets WHERE id='avatars'`),
    { public: false, size: 1048576, types: ['image/jpeg'] });

  // ── set_my_avatar ──
  check('로그인 안 함(anon): 실행 권한 없음', /permission denied/.test(await rpc(null, 'set_my_avatar()')), true);
  check('로그인 정보 없음: AUTH_REQUIRED', await rpc('', 'set_my_avatar()'), 'AUTH_REQUIRED');
  check('파일 없이 부르면 AVATAR_FILE_MISSING', await rpc(u.a, 'set_my_avatar()'), 'AVATAR_FILE_MISSING');
  await db.query(`INSERT INTO storage.objects(bucket_id,name) VALUES ('board-photos',$1)`, [path(u.c)]);
  check('다른 버킷에 같은 이름 파일이 있어도 AVATAR_FILE_MISSING', await rpc(u.c, 'set_my_avatar()'), 'AVATAR_FILE_MISSING');
  check('본인 경로 올리기(다른 버킷 정책이 막지 않음)', await upload(u.a, path(u.a)), 'ok');
  const v = {};
  v.a1 = await rpc(u.a, 'set_my_avatar()');
  check('처음 버전은 양의 정수', Number.isInteger(v.a1) && v.a1 > 0, true);
  v.a = await rpc(u.a, 'set_my_avatar()');
  check('다시 부르면 더 큰 새 번호', v.a > v.a1, true);
  check('남의 파일로는 내 사진이 안 생김', await rpc(u.b, 'set_my_avatar()'), 'AVATAR_FILE_MISSING');
  check('소문자 a~f가 든 uuid도 본인 경로로 올림', [await upload(u.hex, path(u.hex)), Number.isInteger(v.hex = await rpc(u.hex, 'set_my_avatar()'))], ['ok', true]);
  await upload(u.b, path(u.b));
  v.b1 = await rpc(u.b, 'set_my_avatar()');
  check('사람이 달라도 번호가 겹치지 않음', new Set([v.a1, v.a, v.hex, v.b1]).size, 4);

  // ── get_user_avatars ──
  check('사진 있는 사람만, 남의 것도 조회됨', await avatars(u.c, arr([u.a, u.b, u.c, u.a])), [['a', v.a], ['b', v.b1]]);
  check('anon: 실행 권한 없음', /permission denied/.test(await avatars(null, arr([u.a]))), true);
  check('로그인 정보 없음: AUTH_REQUIRED', await avatars('', arr([u.a])), 'AUTH_REQUIRED');
  const many = n => arr(Array.from({ length: n }, (_, i) => (i === 0 ? u.a : id(1000 + i))));
  check('200개는 됨', await avatars(u.b, many(200)), [['a', v.a]]);
  check('201개면 AVATAR_INVALID', await avatars(u.b, many(201)), 'AVATAR_INVALID');
  check('빈 배열은 빈 결과', await avatars(u.b, '{}'), []);
  check('NULL은 빈 결과', await avatars(u.b, null), []);

  // ── clear_my_avatar ──
  check('anon: 실행 권한 없음', /permission denied/.test(await rpc(null, 'clear_my_avatar()')), true);
  check('로그인 정보 없음: AUTH_REQUIRED', await rpc('', 'clear_my_avatar()'), 'AUTH_REQUIRED');
  check('내 행만 지움', [await rpc(u.b, 'clear_my_avatar()'), await avatars(u.a, arr([u.a, u.b]))], ['', [['a', v.a]]]);
  check('두 번 불러도 성공', await rpc(u.b, 'clear_my_avatar()'), '');
  check('사진이 없던 사람도 성공', await rpc(u.c, 'clear_my_avatar()'), '');
  // 앱은 '사용자+버전'으로 사진을 기기에 저장해 둔다. 지웠다 다시 올린 사진이 예전 번호를 받으면 지운 사진이 다시 보인다.
  v.b = await rpc(u.b, 'set_my_avatar()');
  check('지운 뒤 다시 올려도 예전 번호로 돌아가지 않음', v.b > v.b1 && ![v.a1, v.a, v.hex, v.b1].includes(v.b), true);

  // ── 버킷 정책 ──
  check('로그인 사용자는 남의 사진을 읽음', await visible(u.c), [path(u.a), path(u.b), path(u.hex)].sort());
  // 허용 목록의 작업마다 실제로 읽히는지, 그리고 이름이 Storage의 작업 이름(supabase/storage operations.ts, 'storage.' 접두어 뗀 꼴)인지 본다.
  const gate = avatarSql.match(/CREATE POLICY avatar_read_gate[\s\S]*?allow_any_operation\(ARRAY\[([\s\S]*?)\]\)/)?.[1] ?? '';
  const allowed = [...gate.matchAll(/'([^']+)'/g)].map(m => m[1]);
  const storageOperations = ['object.copy', 'object.upload', 'object.delete', 'object.delete_many', 'object.get_public', 'object.get_authenticated',
    'object.info_authenticated', 'object.info_public', 'object.get_authenticated_info', 'object.head_authenticated_info', 'object.get_signed',
    'object.sign_upload_url', 'object.sign', 'object.sign_many', 'object.list', 'object.list_v2', 'object.move', 'object.upload_update', 'object.upload_signed'];
  check('읽기 허용 작업 10개가 모두 실제 작업 이름', [allowed.length, allowed.filter(name => !storageOperations.includes(name))], [10, []]);
  check('앱이 쓰는 작업(서명 주소 여러 개·올리기·덮어쓰기·여러 개 지우기)이 허용 목록에 있음',
    ['object.sign_many', 'object.upload', 'object.upload_update', 'object.delete_many'].filter(name => !allowed.includes(name)), []);
  for (const name of allowed) check(`허용 작업 ${name}: 남의 사진도 읽힘`, (await visible(u.c, 'avatars', name)).length, 3);
  for (const name of storageOperations.filter(name => !allowed.includes(name))) check(`허용하지 않은 작업 ${name}: 안 보임`, await visible(u.a, 'avatars', name), []);
  check('서명 주소 한 개 만들기·직접 받기로도 읽음', [(await visible(u.c, 'avatars', 'storage.object.sign')).length, (await visible(u.c, 'avatars', 'object.get_authenticated')).length], [3, 3]);
  check('목록 조회로는 아무것도 안 보임(내 사진도)', [await visible(u.c, 'avatars', 'object.list'), await visible(u.a, 'avatars', 'object.list_v2'), await visible(u.a, 'avatars', 's3.object.list')], [[], [], []]);
  check('복사·옮기기 작업으로는 못 읽음', [await visible(u.a, 'avatars', 'object.copy'), await visible(u.a, 'avatars', 'object.move')], [[], []]);
  check('anon은 못 읽음', await visible(null), []);
  check('anon은 못 올림', rlsDenied(await upload(null, path(u.leaver))), true);
  check('남의 경로에 올리기 거절', rlsDenied(await upload(u.c, path(u.a))), true);
  check('대문자 경로·폴더 안 경로·다른 확장자 거절', [rlsDenied(await upload(u.hex, path(u.hex.toUpperCase()))), rlsDenied(await upload(u.c, `x/${path(u.c)}`)),
    rlsDenied(await upload(u.c, `${u.c}.png`))], [true, true, true]);
  check('내 사진 덮어쓰기', await overwrite(u.a, path(u.a)), 1);
  check('upsert 한 문장: 내 경로는 됨(있어도·없어도)', [await upsert(u.a, path(u.a)), await upsert(u.c, path(u.c))], ['ok', 'ok']);
  check('upsert 한 문장: 남의 경로는 거절', rlsDenied(await upsert(u.c, path(u.a))), true);
  check('upsert로 올린 내 파일 지우기', await remove(u.c, path(u.c)), 1);
  check('남의 사진 덮어쓰기는 안 됨', await overwrite(u.c, path(u.a)), 0);
  check('내 사진을 남의 경로로 옮기기 거절', rlsDenied(await tryAs(u.a, `UPDATE storage.objects SET name=$2 WHERE bucket_id='avatars' AND name=$1`, [path(u.a), path(u.c)])), true);
  check('남의 사진 지우기는 안 됨', [await remove(u.c, path(u.a)), (await visible(u.c)).includes(path(u.a))], [0, true]);
  check('anon은 못 지움', await remove(null, path(u.a)), 0);
  check('내 사진 지우기', await remove(u.hex, path(u.hex)), 1);
  // avatars 정책이 다른 버킷을 넓히지 않는다(게시판 사진 버킷은 판정 함수가 거절하면 아무도 못 씀).
  check('board-photos: 내 uuid 이름이어도 못 올림', rlsDenied(await upload(u.a, path(u.a), 'board-photos')), true);
  check('board-photos: 남의 파일이 안 보이고 못 덮어쓰고 못 지움', [await visible(u.c, 'board-photos'), await overwrite(u.c, path(u.c), 'board-photos'), await remove(u.c, path(u.c), 'board-photos')], [[], 0, 0]);

  // 대시보드 등에서 생긴 넓은 허용 정책이 있어도 avatars는 anon·남의 경로 쓰기를 막는다.
  await db.exec(`CREATE POLICY qa_broad_open ON storage.objects FOR ALL TO anon, authenticated USING (true) WITH CHECK (true)`);
  check('넓은 정책이 있어도 anon은 못 읽음', await visible(null), []);
  check('넓은 정책이 있어도 목록 조회는 안 보임', await visible(u.c, 'avatars', 'object.list'), []);
  check('넓은 정책이 있어도 anon은 못 올림', rlsDenied(await upload(null, path(u.leaver))), true);
  check('넓은 정책이 있어도 남의 경로 올리기 거절', rlsDenied(await upload(u.c, path(u.a))), true);
  check('넓은 정책이 있어도 남의 사진 덮어쓰기·지우기 안 됨', [await overwrite(u.c, path(u.a)), await remove(u.c, path(u.a))], [0, 0]);
  check('넓은 정책이 있어도 board-photos는 그 버킷 정책대로 막힘', [await visible(u.c, 'board-photos'), rlsDenied(await upload(u.a, path(u.a), 'board-photos'))], [[], true]);
  await db.exec('DROP POLICY qa_broad_open ON storage.objects');

  // ── 탈퇴 ──
  await upload(u.leaver, path(u.leaver));
  check('탈퇴 예정자 사진', (await rpc(u.leaver, 'set_my_avatar()')) > v.b, true);
  await db.query('DELETE FROM auth.users WHERE id=$1', [u.leaver]);
  check('사용자 삭제 시 행이 같이 지워짐', (await one('SELECT count(*)::int AS n FROM user_avatars WHERE user_id=$1', [u.leaver])).n, 0);
  check('다른 사람 행은 그대로', await avatars(u.c, arr([u.a, u.b, u.leaver])), [['a', v.a], ['b', v.b]]);
  check('version은 0 이하가 될 수 없음', /check constraint/.test(await db.query('UPDATE user_avatars SET version=0 WHERE user_id=$1', [u.a]).then(() => 'ok', e => String(e.message))), true);

  console.log(`profile avatar SQL: ${checks} checks passed`);
} finally { await db.close(); }
