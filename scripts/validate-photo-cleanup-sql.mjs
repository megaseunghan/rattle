// 로컬 PGlite 전용(원격·자격증명·네트워크 없음). QA-PHOTO-CLEANUP-20261206, 가상 계정·매장·파일 이름만 사용.
// 20261206202000_photo_cleanup: 지울 사진 파일 고르기(게시판·FAQ·대표 이미지), 파일 없는 줄 정리, 실행 기록, 발송 서명, 권한.
// 20261206203000_board_cleanup_schedule은 원격 전용이라 실행하지 않고 문자열로만 확인한다.
// 축약 스키마 검사라 실제 Storage API 삭제·pg_net 발송·pg_cron 실행·다중 연결 경합은 보증하지 않는다.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const db = new PGlite({ extensions: { pgcrypto } });
const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const u = { owner: id(1), staff: id(2), withAvatar: id(3), noRow: id(4), fresh: id(5), reupload: id(6) };
const s = { main: id(11), second: id(12) };
let checks = 0;
const check = (label, actual, expected) => { assert.deepEqual(actual, expected, label); checks++; };
const one = (sql, params = []) => db.query(sql, params).then(r => r.rows[0]);
const rows = (sql, params = []) => db.query(sql, params).then(r => r.rows);
const tryQuery = (sql, params = []) => db.query(sql, params).then(r => r, e => String(e.message));
let seq = 1000;
const newId = () => id(++seq);
const OTHER_BUCKETS = ['transaction-evidence', 'recipe-photos'];

/** 파일 하나를 올린 것처럼 둔다(ageHours 전에 만듦). updatedHours를 주면 그때 덮어 올린 것으로 둔다. */
const putFile = (bucket, name, ageHours = 0, updatedHours = ageHours) => db.query(
  `INSERT INTO storage.objects(bucket_id,name,created_at,updated_at) VALUES ($1,$2,now()-make_interval(secs=>$3::float8*3600),now()-make_interval(secs=>$4::float8*3600))`,
  [bucket, name, ageHours, updatedHours]);
const dropFile = (bucket, name) => db.query('DELETE FROM storage.objects WHERE bucket_id=$1 AND name=$2', [bucket, name]);
const boardPath = (set, photo) => `${set}/${photo}.jpg`;

/** 서버 역할로 claim. 'bucket:path' 목록을 돌려주고, 다른 버킷이 섞이면 바로 실패한다. */
async function claim(limit = 500) {
  await db.exec('SET ROLE service_role');
  try {
    const r = await db.query('SELECT bucket_id, path FROM claim_photo_cleanup($1)', [limit]);
    const list = r.rows.map(x => `${x.bucket_id}:${x.path}`);
    check('다른 버킷 파일은 절대 안 나옴', r.rows.filter(x => !['board-photos', 'faq-photos', 'avatars'].includes(x.bucket_id)), []);
    return list;
  } finally { await db.exec('RESET ROLE'); }
}
const finish = async (c = 0, r = 0, f = 0) => {
  await db.exec('SET ROLE service_role');
  try { await db.query('SELECT finish_photo_cleanup($1,$2,$3)', [c, r, f]); } finally { await db.exec('RESET ROLE'); }
};
const has = (list, bucket, path) => list.includes(`${bucket}:${path}`);

/** 게시판 사진 줄. status·ageHours(줄 만든 시각). */
async function photoRow(set, status, ageHours, position = 0, photo = newId()) {
  await db.query(`INSERT INTO board_photos(id,set_id,position,status,created_by,created_at) VALUES ($1,$2,$3,$4,$5,now()-make_interval(secs=>$6::float8*3600))`,
    [photo, set, position, status, u.owner, ageHours]);
  return photo;
}
/** 글 한 건(사진 묶음 사용). */
async function boardPost(store, set) {
  const board = (await one(`INSERT INTO boards(scope,store_id) VALUES ('store',$1) ON CONFLICT (store_id) WHERE scope='store' DO UPDATE SET scope='store' RETURNING id`, [store])).id;
  return (await one(`INSERT INTO board_posts(board_id,store_id,kind,title,body,author_id,author_name,author_role,batch_id,photo_set_id)
    VALUES ($1,$2,'notice','QA 공지','본문',$3,'QA-사장','owner',$4,$5) RETURNING id`, [board, store, u.owner, newId(), set])).id;
}

const dir = new URL('../supabase/migrations/', import.meta.url);
const migration = name => readFile(new URL(name, dir), 'utf8');
const board = await migration('20261205150000_store_board.sql');
const avatarSql = await migration('20261205160000_profile_avatars.sql');
const cleanup = await migration('20261206202000_photo_cleanup.sql');
const schedule = await migration('20261206203000_board_cleanup_schedule.sql');

try {
  // ── 선행 마이그레이션의 축약본(게시판 검사 것 + storage.objects 시각 칸 + pg_net·pgcrypto·Vault 설정 대역) ──
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    -- Supabase처럼 public의 새 표·함수에 클라이언트 역할 권한이 기본으로 붙게 한다(회수를 빠뜨리면 검사가 잡는다).
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
    CREATE SCHEMA auth; CREATE SCHEMA private; CREATE SCHEMA storage;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    GRANT USAGE ON SCHEMA public, auth, storage TO anon, authenticated, service_role;
    CREATE TABLE auth.users(id uuid PRIMARY KEY, raw_user_meta_data jsonb NOT NULL DEFAULT '{}');
    CREATE TABLE stores(id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE, name text NOT NULL, deleted_at timestamptz);
    CREATE TABLE store_members(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL REFERENCES stores(id),
      user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE, role text NOT NULL DEFAULT 'member', status text NOT NULL,
      applicant_name text, UNIQUE(store_id,user_id));
    CREATE TABLE employees(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL REFERENCES stores(id), name text NOT NULL,
      user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL, is_active boolean NOT NULL DEFAULT true,
      employment_type text NOT NULL DEFAULT 'regular', created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE private.store_managers(store_id uuid PRIMARY KEY, member_id uuid, employee_id uuid, user_id uuid);
    CREATE FUNCTION private.is_current_store_member(p_store_id uuid, p_user_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
      SELECT p_user_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.store_members m JOIN public.stores s ON s.id = m.store_id AND s.deleted_at IS NULL
        WHERE m.store_id = p_store_id AND m.user_id = p_user_id AND m.status = 'approved'
          AND (m.role = 'admin' OR EXISTS (
            SELECT 1 FROM public.employees e WHERE e.store_id = m.store_id AND e.user_id = m.user_id AND e.is_active))); $$;
    CREATE FUNCTION is_store_member(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, private AS $$
      SELECT EXISTS (SELECT 1 FROM stores WHERE id = sid AND owner_id = auth.uid() AND deleted_at IS NULL)
        OR private.is_current_store_member(sid, auth.uid()) $$;
    CREATE TABLE notifications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      category text NOT NULL, type text NOT NULL, title text NOT NULL, message text NOT NULL, dedupe_key text,
      is_read boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(store_id, dedupe_key),
      CONSTRAINT notifications_category_check CHECK (category IN ('attendance','stock','sales','members')));
    ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
    CREATE POLICY notifications_store_member ON notifications FOR ALL USING (is_store_member(store_id)) WITH CHECK (is_store_member(store_id));
    CREATE TABLE notification_user_settings(store_id uuid NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
      setting_key text NOT NULL CHECK (setting_key IN ('stock_low','attendance','member_requests')), enabled boolean NOT NULL,
      PRIMARY KEY(store_id,user_id,setting_key));
    -- Storage 축약본(Supabase 표준 칸 created_at·updated_at 포함).
    CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text NOT NULL, name text NOT NULL,
      created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), UNIQUE(bucket_id,name));
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO anon, authenticated;
    CREATE FUNCTION storage.allow_any_operation(expected_operations text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    GRANT EXECUTE ON FUNCTION storage.allow_any_operation(text[]) TO anon, authenticated;
    -- pgcrypto(extensions.hmac)·pg_net(net.http_post) 대역. 발송은 표에 적기만 한다.
    CREATE SCHEMA extensions;
    CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
    CREATE SCHEMA net;
    CREATE TABLE net.test_queue(id bigint GENERATED ALWAYS AS IDENTITY, url text, headers jsonb, body jsonb, timeout_milliseconds int);
    CREATE FUNCTION net.http_post(url text, body jsonb, params jsonb DEFAULT '{}', headers jsonb DEFAULT '{}', timeout_milliseconds int DEFAULT 1000)
    RETURNS bigint LANGUAGE sql AS $$ INSERT INTO net.test_queue(url,headers,body,timeout_milliseconds) VALUES($1,$4,$2,$5) RETURNING id $$;
    -- 20261119141000의 Vault 설정 함수 대역(가짜 주소·가짜 키).
    CREATE FUNCTION private.evidence_purge_config(OUT project_url text, OUT signing_secret text)
    LANGUAGE sql AS $$ SELECT 'https://qa.invalid'::text, 'qa-secret'::text $$;`);
  for (const [name, uid] of Object.entries(u)) await db.query('INSERT INTO auth.users VALUES ($1,$2)', [uid, JSON.stringify({ full_name: `QA-${name}` })]);
  await db.query(`INSERT INTO stores VALUES ($1,$2,'QA-CLEANUP-본점',NULL),($3,$2,'QA-CLEANUP-2호점',NULL)`, [s.main, u.owner, s.second]);

  await db.exec(board);
  await db.exec(avatarSql);
  // FAQ 표가 없는 상태에서 두 번 적용(재실행 안전 + #220 전에도 깨지지 않음).
  await db.exec(cleanup); await db.exec(cleanup);
  check('FAQ 표 없음(이 단계)', (await one(`SELECT to_regclass('public.faq_photos') IS NULL AS none`)).none, true);

  // ── 정적: 마이그레이션 꼴 ──
  check('정리 SQL: BEGIN·lock_timeout·COMMIT', [/^BEGIN;\s*SET LOCAL lock_timeout = '5s';/m.test(cleanup), /COMMIT;\s*$/.test(cleanup)], [true, true]);
  check('정리 SQL: storage.objects를 직접 지우지 않음', /DELETE\s+FROM\s+storage\.objects/i.test(cleanup), false);
  check('정리 SQL: moderated_at을 보지 않음', /moderated_at/.test(cleanup.replace(/--[^\n]*/g, '')), false);

  // ── 권한·함수 속성 ──
  const fns = await rows(`SELECT p.oid::regprocedure::text AS sig, n.nspname, p.prosecdef, p.proconfig,
      has_function_privilege('anon', p.oid, 'EXECUTE') AS anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth,
      has_function_privilege('service_role', p.oid, 'EXECUTE') AS service
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE p.proname IN ('claim_photo_cleanup','finish_photo_cleanup','photo_cleanup_sweep_rows','dispatch_photo_cleanup') ORDER BY 1`);
  check('함수 4개', fns.map(f => f.sig), ['claim_photo_cleanup(integer)', 'finish_photo_cleanup(integer,integer,integer)',
    'private.dispatch_photo_cleanup()', 'private.photo_cleanup_sweep_rows()']);
  for (const f of fns) {
    if (f.nspname === 'public') {
      check(`${f.sig}: service_role만 실행`, [f.anon, f.auth, f.service], [false, false, true]);
      check(`${f.sig}: SECURITY DEFINER·search_path 고정`, [f.prosecdef, (f.proconfig ?? []).includes('search_path=pg_catalog, public, private, pg_temp')], [true, true]);
    } else {
      check(`${f.sig}: 어느 역할도 실행 못 함`, [f.anon, f.auth, f.service], [false, false, false]);
      check(`${f.sig}: SECURITY DEFINER 아님·search_path 고정`, [f.prosecdef, (f.proconfig ?? []).some(c => c.startsWith('search_path=pg_catalog'))], [false, true]);
    }
  }
  check('PUBLIC 실행 권한 없음', (await one(`SELECT count(*)::int AS n FROM pg_proc p, aclexplode(p.proacl) a
    WHERE p.proname IN ('claim_photo_cleanup','finish_photo_cleanup','photo_cleanup_sweep_rows','dispatch_photo_cleanup') AND a.grantee = 0`)).n, 0);
  for (const rel of ['private.photo_cleanup_runs', 'private.photo_cleanup_alerts']) {
    check(`${rel}: 어느 역할도 못 읽고 못 씀`, await one(`SELECT has_table_privilege('anon',$1,'SELECT,INSERT,UPDATE,DELETE') AS anon,
      has_table_privilege('authenticated',$1,'SELECT,INSERT,UPDATE,DELETE') AS auth,
      has_table_privilege('service_role',$1,'SELECT,INSERT,UPDATE,DELETE') AS service`, [rel]), { anon: false, auth: false, service: false });
  }
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`SET ROLE ${role}`);
    try {
      check(`${role}: claim 거절`, /permission denied/.test(await tryQuery('SELECT * FROM claim_photo_cleanup(10)')), true);
      check(`${role}: finish 거절`, /permission denied/.test(await tryQuery('SELECT finish_photo_cleanup(0,0,0)')), true);
    } finally { await db.exec('RESET ROLE'); }
  }

  // ── 다른 버킷·이상한 이름(처음부터 끝까지 깔아 둔다) ──
  for (const bucket of OTHER_BUCKETS) {
    await putFile(bucket, boardPath(newId(), newId()), 100);
    await putFile(bucket, `${newId()}.jpg`, 100);
  }
  const oddNames = ['notauuid/x.jpg', 'ABC', '.emptyFolderPlaceholder', `${newId()}/.emptyFolderPlaceholder`, `${newId()}/${newId()}.png`,
    `${newId().toUpperCase().replace(/0/g, 'A')}/${newId()}.jpg`, `${newId()}.jpg`, `${newId()}/${newId()}/${newId()}.jpg`, `zzzzzzzz-zzzz-zzzz-zzzz-zzzzzzzzzzzz/${newId()}.jpg`];
  for (const name of oddNames) await putFile('board-photos', name, 100);
  for (const name of ['nope.jpg', `${newId()}/${newId()}.jpg`, `${newId()}.png`]) { await putFile('avatars', name, 100); await putFile('faq-photos', name, 100); }

  // ── 게시판 ──
  // 살아 있는 글의 사진.
  const liveSet = newId();
  const live = await photoRow(liveSet, 'ready', 48);
  await boardPost(s.main, liveSet);
  await putFile('board-photos', boardPath(liveSet, live), 48);
  // 지운 글의 사진(removed).
  const goneSet = newId();
  const gone = await photoRow(goneSet, 'removed', 48);
  await putFile('board-photos', boardPath(goneSet, gone), 0);
  // 여러 매장 공지가 같은 묶음을 쓴다.
  const sharedSet = newId();
  const shared = await photoRow(sharedSet, 'ready', 2);
  const sharedPosts = [await boardPost(s.main, sharedSet), await boardPost(s.second, sharedSet)];
  await putFile('board-photos', boardPath(sharedSet, shared), 2);
  // 올리는 중(pending).
  const pendingSet = newId();
  const pending = await photoRow(pendingSet, 'pending', 1);
  await putFile('board-photos', boardPath(pendingSet, pending), 1);
  // 방금 ready가 됐는데 글이 아직 없음(1시간 안).
  const youngSet = newId();
  const young = await photoRow(youngSet, 'ready', 0.5);
  await putFile('board-photos', boardPath(youngSet, young), 0.5);
  // 매장 파기 흉내: 글 줄이 통째로 없어짐.
  const purgedSet = newId();
  const purged = await photoRow(purgedSet, 'ready', 24 * 40);
  const purgedPost = await boardPost(s.second, purgedSet);
  await putFile('board-photos', boardPath(purgedSet, purged), 24 * 40);
  // 줄 없는 파일.
  const orphanSet = newId(); const orphan = newId();
  await putFile('board-photos', boardPath(orphanSet, orphan), 1);
  // 숨긴 글(사장·점장)의 사진은 남는다.
  const hiddenSet = newId();
  const hidden = await photoRow(hiddenSet, 'ready', 48);
  const hiddenPost = await boardPost(s.main, hiddenSet);
  await db.query('UPDATE board_posts SET hidden_at=now(), hidden_by=$2 WHERE id=$1', [hiddenPost, u.owner]);
  await putFile('board-photos', boardPath(hiddenSet, hidden), 48);

  // ── 대표 이미지 ──
  await db.query('INSERT INTO user_avatars(user_id,version) VALUES ($1,1)', [u.withAvatar]);
  await putFile('avatars', `${u.withAvatar}.jpg`, 48);
  await putFile('avatars', `${u.noRow}.jpg`, 25);
  await putFile('avatars', `${u.fresh}.jpg`, 1);
  // 예전에 남은 파일을 방금 덮어 올림(아직 set_my_avatar 전).
  await putFile('avatars', `${u.reupload}.jpg`, 72, 0.1);

  // FAQ 표가 없을 때의 faq-photos 파일(줄 없는 파일이 된다).
  const earlyFaq = newId();
  await putFile('faq-photos', `${earlyFaq}.jpg`, 30);

  let c = await claim();
  check('FAQ 표 없음: 게시판·대표 이미지만', c.filter(x => x.startsWith('faq-photos:')), []);
  check('살아 있는 글의 사진은 안 나옴', has(c, 'board-photos', boardPath(liveSet, live)), false);
  check('지운 글의 사진(removed)은 나옴', has(c, 'board-photos', boardPath(goneSet, gone)), true);
  check('공지 두 곳이 쓰는 사진은 안 나옴', has(c, 'board-photos', boardPath(sharedSet, shared)), false);
  check('24시간 안 된 pending은 안 나옴', has(c, 'board-photos', boardPath(pendingSet, pending)), false);
  check('ready가 된 지 1시간 안 된 묶음은 안 나옴', has(c, 'board-photos', boardPath(youngSet, young)), false);
  check('숨긴 글의 사진은 안 나옴', has(c, 'board-photos', boardPath(hiddenSet, hidden)), false);
  check('줄 없는 파일: 24시간 안 되면 안 나옴', has(c, 'board-photos', boardPath(orphanSet, orphan)), false);
  check('이상한 이름 파일은 안 나옴', c.filter(x => oddNames.some(n => x === `board-photos:${n}`) || /nope|\.png|:[^:]*\/[^:]*\/[^:]*$/.test(x)), []);
  check('대표 이미지: 줄 있는 파일은 안 나옴', has(c, 'avatars', `${u.withAvatar}.jpg`), false);
  check('대표 이미지: 줄 없고 24시간 넘은 파일은 나옴', has(c, 'avatars', `${u.noRow}.jpg`), true);
  check('대표 이미지: 올린 지 얼마 안 된 파일은 안 나옴', has(c, 'avatars', `${u.fresh}.jpg`), false);
  check('대표 이미지: 방금 덮어 올린 파일은 안 나옴', has(c, 'avatars', `${u.reupload}.jpg`), false);
  check('이 단계에서 나온 것 전부', c.sort(), [`avatars:${u.noRow}.jpg`, `board-photos:${boardPath(goneSet, gone)}`].sort());

  // 공지 한 곳만 지움 → 아직 안 나옴, 둘 다 지움 → 나옴.
  await db.query('UPDATE board_posts SET deleted_at=now() WHERE id=$1', [sharedPosts[0]]);
  check('공지 한 곳만 지우면 안 나옴', has(await claim(), 'board-photos', boardPath(sharedSet, shared)), false);
  await db.query('UPDATE board_posts SET deleted_at=now() WHERE id=$1', [sharedPosts[1]]);
  check('공지를 다 지우면 나옴', has(await claim(), 'board-photos', boardPath(sharedSet, shared)), true);
  // 시간이 지남.
  await db.query(`UPDATE board_photos SET created_at=now()-interval '25 hours' WHERE id=$1`, [pending]);
  await db.query(`UPDATE board_photos SET created_at=now()-interval '2 hours' WHERE id=$1`, [young]);
  await db.query(`UPDATE storage.objects SET created_at=now()-interval '25 hours', updated_at=now()-interval '25 hours' WHERE bucket_id='board-photos' AND name=$1`, [boardPath(orphanSet, orphan)]);
  await db.query('DELETE FROM board_posts WHERE id=$1', [purgedPost]);
  c = await claim();
  check('24시간 넘은 pending은 나옴', has(c, 'board-photos', boardPath(pendingSet, pending)), true);
  check('글 없이 1시간 넘은 ready는 나옴', has(c, 'board-photos', boardPath(youngSet, young)), true);
  check('글 줄이 없어진(매장 파기) ready 사진은 나옴', has(c, 'board-photos', boardPath(purgedSet, purged)), true);
  check('줄 없는 파일: 24시간 넘으면 나옴', has(c, 'board-photos', boardPath(orphanSet, orphan)), true);
  check('여전히 살아 있는 글·숨긴 글 사진은 안 나옴', [has(c, 'board-photos', boardPath(liveSet, live)), has(c, 'board-photos', boardPath(hiddenSet, hidden))], [false, false]);

  // ── 파일이 없어진 뒤 줄 정리 ──
  const rowExists = photo => one('SELECT count(*)::int AS n FROM board_photos WHERE id=$1', [photo]).then(r => r.n === 1);
  // 파일이 남아 있으면 claim·finish를 몇 번 해도 줄은 남는다.
  await claim(); await finish();
  check('파일이 남은 줄은 안 지움', await Promise.all([gone, shared, pending, young, purged].map(rowExists)), [true, true, true, true, true]);
  // Edge Function이 파일을 지운 흉내.
  for (const [set, photo] of [[goneSet, gone], [sharedSet, shared], [pendingSet, pending], [purgedSet, purged]]) await dropFile('board-photos', boardPath(set, photo));
  // 살아 있는 글의 파일이 어떤 이유로 없어져도 그 줄은 지우지 않는다.
  await dropFile('board-photos', boardPath(liveSet, live));
  await finish(5, 4, 1);
  check('파일이 없어진 줄은 finish가 지움(removed·ready·pending·파기)', await Promise.all([gone, shared, pending, purged].map(rowExists)), [false, false, false, false]);
  check('파일이 남은 줄(young)·살아 있는 글 줄은 남음', [await rowExists(young), await rowExists(live)], [true, true]);
  check('실행 기록에 정리한 줄 수', await one('SELECT claimed, removed, failed, rows_swept FROM private.photo_cleanup_runs ORDER BY id DESC LIMIT 1'),
    { claimed: 5, removed: 4, failed: 1, rows_swept: 4 });
  // claim도 먼저 정리한다.
  await dropFile('board-photos', boardPath(youngSet, young));
  c = await claim();
  check('claim이 먼저 줄을 정리', [await rowExists(young), has(c, 'board-photos', boardPath(youngSet, young))], [false, false]);
  // 아직 지우지 않은 줄 없는 파일도 계속 나온다(다음 날 재시도).
  check('지우지 못한 파일은 다음에도 나옴', has(c, 'board-photos', boardPath(orphanSet, orphan)), true);

  // ── FAQ(#220 정의 그대로 만든 뒤) ──
  await db.exec(`CREATE TABLE public.faq_topics (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
      name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 20 AND name = btrim(name)),
      position integer NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT faq_topics_store_name UNIQUE (store_id, name));
    CREATE TABLE public.faq_items (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
      topic_id uuid NOT NULL REFERENCES public.faq_topics(id),
      question text NOT NULL CHECK (char_length(question) BETWEEN 1 AND 100),
      answer text NOT NULL CHECK (char_length(answer) BETWEEN 1 AND 4000),
      position integer NOT NULL DEFAULT 0,
      photo_ids uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(photo_ids) <= 5),
      batch_id uuid NOT NULL,
      created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
      updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
      updated_by_name text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now());
    CREATE INDEX faq_items_photos ON public.faq_items USING gin (photo_ids);
    CREATE TABLE public.faq_photos (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready', 'removed')),
      created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
      removed_by uuid,
      created_at timestamptz NOT NULL DEFAULT now());`);
  const faqRow = async (status, ageHours) => {
    const photo = newId();
    await db.query(`INSERT INTO faq_photos(id,status,created_by,created_at) VALUES ($1,$2,$3,now()-make_interval(secs=>$4::float8*3600))`, [photo, status, u.owner, ageHours]);
    await putFile('faq-photos', `${photo}.jpg`, ageHours);
    return photo;
  };
  const faqRemoved = await faqRow('removed', 2);
  const faqOldPending = await faqRow('pending', 25);
  const faqNewPending = await faqRow('pending', 1);
  const faqUnused = await faqRow('ready', 2);
  const faqUsed = await faqRow('ready', 48);
  const faqYoung = await faqRow('ready', 0.5);
  const faqOrphanNew = newId();
  await putFile('faq-photos', `${faqOrphanNew}.jpg`, 1);
  const topic = (await one(`INSERT INTO faq_topics(store_id,name) VALUES ($1,'QA 주제') RETURNING id`, [s.main])).id;
  // 여러 매장 복사본이 같은 사진을 쓴다: 한 곳만 지워도 남아야 한다.
  const faqItems = [];
  for (const store of [s.main, s.second]) {
    const t = store === s.main ? topic : (await one(`INSERT INTO faq_topics(store_id,name) VALUES ($1,'QA 주제') RETURNING id`, [store])).id;
    faqItems.push((await one(`INSERT INTO faq_items(store_id,topic_id,question,answer,photo_ids,batch_id,updated_by_name)
      VALUES ($1,$2,'질문','답',$3::uuid[],$4,'QA') RETURNING id`, [store, t, `{${faqUsed}}`, newId()])).id);
  }
  c = await claim();
  check('FAQ: removed는 나옴', has(c, 'faq-photos', `${faqRemoved}.jpg`), true);
  check('FAQ: 24시간 넘은 pending은 나옴', has(c, 'faq-photos', `${faqOldPending}.jpg`), true);
  check('FAQ: 새 pending은 안 나옴', has(c, 'faq-photos', `${faqNewPending}.jpg`), false);
  check('FAQ: 아무 질문도 안 쓰는 ready는 나옴', has(c, 'faq-photos', `${faqUnused}.jpg`), true);
  check('FAQ: 쓰는 중인 사진은 안 나옴', has(c, 'faq-photos', `${faqUsed}.jpg`), false);
  check('FAQ: ready가 된 지 1시간 안 된 사진은 안 나옴', has(c, 'faq-photos', `${faqYoung}.jpg`), false);
  check('FAQ: 줄 없는 파일은 24시간 넘어야 나옴', [has(c, 'faq-photos', `${earlyFaq}.jpg`), has(c, 'faq-photos', `${faqOrphanNew}.jpg`)], [true, false]);
  check('FAQ: 이상한 이름은 안 나옴', c.filter(x => x.startsWith('faq-photos:') && !/^faq-photos:[0-9a-f-]{36}\.jpg$/.test(x)), []);
  await db.query('DELETE FROM faq_items WHERE id=$1', [faqItems[0]]);
  check('FAQ: 복사본 한 곳만 지우면 안 나옴', has(await claim(), 'faq-photos', `${faqUsed}.jpg`), false);
  await db.query('DELETE FROM faq_items WHERE id=$1', [faqItems[1]]);
  check('FAQ: 다 지우면 나옴', has(await claim(), 'faq-photos', `${faqUsed}.jpg`), true);
  const faqRowExists = photo => one('SELECT count(*)::int AS n FROM faq_photos WHERE id=$1', [photo]).then(r => r.n === 1);
  for (const photo of [faqRemoved, faqOldPending, faqUnused]) await dropFile('faq-photos', `${photo}.jpg`);
  await finish();
  check('FAQ: 파일이 없어진 줄만 정리', await Promise.all([faqRemoved, faqOldPending, faqUnused, faqUsed, faqNewPending, faqYoung].map(faqRowExists)),
    [false, false, false, true, true, true]);
  // FAQ 표가 생긴 뒤 다시 적용해도 된다.
  await db.exec(cleanup);
  check('FAQ 표가 있을 때 재적용 뒤에도 같은 판정', has(await claim(), 'faq-photos', `${faqUsed}.jpg`), true);

  // ── 고르는 방식: 버킷마다 상한까지 무작위로 모은 뒤 합친 것에서 다시 무작위로(순서에 기대지 않는 검사) ──
  const def = (await one(`SELECT pg_get_functiondef('public.claim_photo_cleanup(integer)'::regprocedure) AS d`)).d;
  check('구조: 버킷 셋 + 합치기, 네 단계 모두 ORDER BY random() LIMIT v_limit', (def.match(/ORDER BY random\(\) LIMIT v_limit/g) ?? []).length, 4);
  check('구조: 버킷마다 남은 개수가 아니라 상한(v_limit)까지 모음', [/v_left/.test(def), /ORDER BY f\.name/.test(def)], [false, false]);
  check('구조: 마지막은 모은 것을 합쳐 고름', /FROM unnest\(v_buckets, v_paths\)[^;]*ORDER BY random\(\) LIMIT v_limit/.test(def), true);
  const before = await claim();
  check('세 버킷 후보가 다 있음', ['avatars:', 'board-photos:', 'faq-photos:'].map(b => before.some(x => x.startsWith(b))), [true, true, true]);
  const extraAvatars = [newId(), newId(), newId()].map(x => `avatars:${x}.jpg`);
  for (const x of extraAvatars) await putFile('avatars', x.slice('avatars:'.length), 30);
  const all = [...before, ...extraAvatars].sort();
  check('합친 후보가 상한 이하면 버킷과 상관없이 전부 나옴', (await claim(all.length)).sort(), all);
  check('같은 개수를 여러 번 불러도 늘 전부(순서만 다름)', (await claim(all.length)).sort(), all);
  check('상한보다 하나 적으면 그만큼만, 모두 후보 안에서', await claim(all.length - 1).then(r => [r.length, new Set(r).size, r.every(x => all.includes(x))]),
    [all.length - 1, all.length - 1, true]);

  // ── 상한 ──
  const manyAvatars = Array.from({ length: 600 }, (_, i) => `avatars:${id(500000 + i)}.jpg`);
  for (const x of manyAvatars) await putFile('avatars', x.slice('avatars:'.length), 30);
  const candidates = new Set([...all, ...manyAvatars]);
  check('p_limit 3 → 3개', (await claim(3)).length, 3);
  check('p_limit 0 → 1개', (await claim(0)).length, 1);
  check('p_limit NULL → 기본 200개', (await claim(null)).length, 200);
  check('p_limit -5 → 1개', (await claim(-5)).length, 1);
  check('아주 큰 값 → 500개', (await claim(2147483647)).length, 500);
  check('대표 이미지 후보가 상한보다 많아도 500개는 겹치지 않고 모두 후보', await claim(500).then(r => [r.length, new Set(r).size, r.every(x => candidates.has(x))]),
    [500, 500, true]);
  check('기본값 → 200개', await db.exec('SET ROLE service_role').then(() => one('SELECT count(*)::int AS n FROM claim_photo_cleanup()')).finally(() => db.exec('RESET ROLE')).then(r => r.n), 200);

  // ── 실행 기록·점검 뷰 ──
  await db.exec('DELETE FROM private.photo_cleanup_runs');
  check('기록 없음 → no_recent_run', (await rows('SELECT issue FROM private.photo_cleanup_alerts')).map(r => r.issue), ['no_recent_run']);
  await finish(3, 3, 0);
  check('방금 성공 → 경고 없음', await rows('SELECT issue FROM private.photo_cleanup_alerts'), []);
  await finish(3, 1, 2);
  check('마지막 실행 실패 → last_run_failed', (await rows('SELECT issue, failed FROM private.photo_cleanup_alerts')), [{ issue: 'last_run_failed', failed: 2 }]);
  await finish(-1, null, 0);
  check('음수·NULL은 0으로 적음', await one('SELECT claimed, removed, failed FROM private.photo_cleanup_runs ORDER BY id DESC LIMIT 1'), { claimed: 0, removed: 0, failed: 0 });
  await db.exec(`UPDATE private.photo_cleanup_runs SET ran_at = now() - interval '3 days'`);
  check('48시간 실행 없음 → no_recent_run', (await rows('SELECT issue FROM private.photo_cleanup_alerts')).map(r => r.issue), ['no_recent_run']);
  await db.exec(`INSERT INTO private.photo_cleanup_runs(ran_at) VALUES (now() - interval '91 days'), (now() - interval '89 days')`);
  await finish();
  check('90일 넘은 기록은 지움', (await one(`SELECT count(*) FILTER (WHERE ran_at < now() - interval '90 days')::int AS old,
    count(*) FILTER (WHERE ran_at < now() - interval '88 days')::int AS kept FROM private.photo_cleanup_runs`)), { old: 0, kept: 1 });

  // ── 발송 ──
  await db.query('SELECT private.dispatch_photo_cleanup()');
  const sent = await one('SELECT url, headers, body, timeout_milliseconds FROM net.test_queue ORDER BY id DESC LIMIT 1');
  check('발송 주소', sent.url.endsWith('/functions/v1/photo-cleanup'), true);
  check('발송 주소는 Vault 주소에서', sent.url, 'https://qa.invalid/functions/v1/photo-cleanup');
  check('발송 본문·시간 제한', [sent.body, sent.timeout_milliseconds], [{}, 60000]);
  const token = sent.headers['x-photo-cleanup-token'];
  check('토큰 모양 <10자리>.<hex64>', /^\d{10}\.[0-9a-f]{64}$/.test(token), true);
  check('증빙 파기 헤더는 안 붙음', sent.headers['x-evidence-purge-token'], undefined);
  const [issued, signature] = token.split('.');
  check('서명 = HMAC(photo-cleanup:<초>)', signature, createHmac('sha256', 'qa-secret').update(`photo-cleanup:${issued}`).digest('hex'));
  check('증빙 파기 서명과 다름', signature === createHmac('sha256', 'qa-secret').update(`evidence-purge:${issued}`).digest('hex'), false);
  check('발송 시각이 지금', Math.abs(Number(issued) - Math.floor(Date.now() / 1000)) <= 5, true);

  // ── 예약 파일(실행하지 않고 문자열로만) ──
  const code = schedule.replace(/--[^\n]*/g, '');
  check('예약: BEGIN·COMMIT', [/^BEGIN;/m.test(code), /COMMIT;\s*$/.test(code)], [true, true]);
  check('예약: 사진 정리 작업·시각·명령', /cron\.schedule\('rattle-photo-cleanup', '47 3 \* \* \*', 'SELECT private\.dispatch_photo_cleanup\(\)'\)/.test(code), true);
  check('예약: 신고 정리 작업·시각·명령', /cron\.schedule\('rattle-board-report-purge', '52 18 \* \* \*', 'SELECT private\.purge_board_reports\(\)'\)/.test(code), true);
  check('예약: pg_cron 없으면 NOTICE 남기고 건너뜀', /IF to_regprocedure\('cron\.schedule\(text,text,text\)'\) IS NULL THEN\s*RAISE NOTICE[^;]*;\s*RETURN;/.test(code), true);
  check('예약: 전제 확인', ['net.http_post(text,jsonb,jsonb,jsonb,integer)', 'extensions.hmac(text,text,text)', 'private.evidence_purge_config()',
    'private.dispatch_photo_cleanup()', 'private.purge_board_reports(integer)'].every(p => code.includes(`to_regprocedure('${p}')`)), true);
  check('예약: 작업마다 NOTICE 건너뛰기(3곳)', (code.match(/RAISE NOTICE/g) ?? []).length, 3);
  check('예약: 예외를 내지 않음', /RAISE\s+EXCEPTION/i.test(code), false);
  check('예약: 확장을 새로 켜지 않음', /CREATE\s+EXTENSION/i.test(code), false);
  check('예약: 머리 주석에 시각(UTC·KST)', ['03:47 UTC', '12:47 KST', '18:52 UTC', '03:52 KST'].every(t => schedule.includes(t)), true);

  console.log(`photo cleanup SQL: ${checks} checks passed`);
} finally { await db.close(); }
