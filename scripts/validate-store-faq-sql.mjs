// 로컬 PGlite 전용(원격·자격증명 없음). QA-FAQ-20261205, 가상 계정·매장만 사용.
// 20261205180000_store_faq: FAQ 읽기·쓰기 권한, 여러 매장 올리기·가져오기의 원자성, 주제·순서, 사진 경로·버킷 정책, 탈퇴.
// 축약 스키마 검사라 실제 원격 정책 전부·Storage API 동작·다중 연결 경합은 보증하지 않는다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const { PGlite } = await import(process.env.RATTLE_PGLITE_MODULE ?? '@electric-sql/pglite');
const db = new PGlite();
const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const u = { owner: id(1), manager: id(2), staff: id(3), part: id(4), part2: id(5), resigned: id(6), pending: id(7), outside: id(8), leaver: id(9) };
const s = { main: id(11), second: id(12), deleted: id(13) };
let checks = 0;
const check = (label, actual, expected) => { assert.deepEqual(actual, expected, label); checks++; };
async function as(user, sql, params = []) {
  await db.exec(user ? 'SET ROLE authenticated' : 'SET ROLE anon');
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [user ?? '']);
  try { return await db.query(sql, params); } finally { await db.exec('RESET ROLE'); }
}
/** RPC 한 번. 성공하면 값, 실패하면 오류 문구(고정 코드)를 돌려준다. */
const rpc = (user, call, params = []) => as(user, `SELECT ${call} AS r`, params).then(r => r.rows[0].r, e => String(e.message));
const one = (sql, params = []) => db.query(sql, params).then(r => r.rows[0]);
const rows = (sql, params = []) => db.query(sql, params).then(r => r.rows);
const arr = list => `{${list.join(',')}}`;
let seq = 100;
const newId = () => id(++seq);

const board = await readFile(new URL('../supabase/migrations/20261205150000_store_board.sql', import.meta.url), 'utf8');
const faq = await readFile(new URL('../supabase/migrations/20261205180000_store_faq.sql', import.meta.url), 'utf8');
try {
  // 선행 마이그레이션의 축약본(판정에 쓰는 열·함수·정책만).
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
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
    -- 20261204233000 판 그대로.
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
    -- 알림(20260910 + 20261021 category 제약 + 20261204130000 사람별 설정).
    CREATE TABLE notifications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      category text NOT NULL, type text NOT NULL, title text NOT NULL, message text NOT NULL, dedupe_key text,
      is_read boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(store_id, dedupe_key),
      CONSTRAINT notifications_category_check CHECK (category IN ('attendance','stock','sales','members')));
    ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
    CREATE POLICY notifications_store_member ON notifications FOR ALL USING (is_store_member(store_id)) WITH CHECK (is_store_member(store_id));
    GRANT SELECT, INSERT, UPDATE, DELETE ON notifications TO authenticated;
    CREATE TABLE notification_user_settings(store_id uuid NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
      setting_key text NOT NULL CHECK (setting_key IN ('stock_low','attendance','member_requests')), enabled boolean NOT NULL,
      PRIMARY KEY(store_id,user_id,setting_key));
    -- Storage 축약본.
    CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text NOT NULL, name text NOT NULL, UNIQUE(bucket_id,name));
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO anon, authenticated;`);
  for (const [name, uid] of Object.entries(u)) await db.query(`INSERT INTO auth.users VALUES ($1,$2)`, [uid, JSON.stringify({ full_name: `QA-${name}` })]);
  await db.query(`INSERT INTO stores VALUES ($1,$2,'QA-FAQ-본점',NULL),($3,$2,'QA-FAQ-2호점',NULL),($4,$2,'QA-FAQ-삭제대기',now())`, [s.main, u.owner, s.second, s.deleted]);
  // 본점: 점장·정규직·파트 2명·퇴사자·대기·곧 탈퇴할 사람. 2호점: 점장 계정은 그냥 정규직, 파트 한 명.
  const people = [[s.main, 'manager', 'regular', true, 'approved'], [s.main, 'staff', 'regular', true, 'approved'], [s.main, 'part', 'part_time', true, 'approved'],
    [s.main, 'part2', 'part_time', true, 'approved'], [s.main, 'resigned', 'regular', false, 'approved'], [s.main, 'pending', 'regular', true, 'pending'],
    [s.main, 'leaver', 'part_time', true, 'approved'], [s.second, 'manager', 'regular', true, 'approved'], [s.second, 'part', 'part_time', true, 'approved'],
    [s.deleted, 'staff', 'regular', true, 'approved']];
  for (const [store, name, type, active, status] of people) {
    await db.query(`INSERT INTO store_members(store_id,user_id,status,applicant_name) VALUES ($1,$2,$3,$4)`, [store, u[name], status, `신청-${name}`]);
    await db.query(`INSERT INTO employees(store_id,name,user_id,is_active,employment_type) VALUES ($1,$2,$3,$4,$5)`, [store, `직원-${name}`, u[name], active, type]);
  }
  await db.query(`INSERT INTO private.store_managers SELECT $1, m.id, e.id, $2 FROM store_members m JOIN employees e ON e.store_id=m.store_id AND e.user_id=m.user_id
    WHERE m.store_id=$1 AND m.user_id=$2`, [s.main, u.manager]);
  await db.query(`INSERT INTO notifications(store_id,category,type,title,message,dedupe_key) VALUES ($1,'stock','low_stock','재고','부족','QA-FAQ-stock')`, [s.main]);

  // 게시판(역할 판정 함수) 뒤에 FAQ. 두 번 실행해도 같은 결과(재실행 안전).
  await db.exec(board); await db.exec(faq); await db.exec(faq);

  // ── 권한·함수 속성 ──
  const fns = await rows(`SELECT p.oid::regprocedure::text AS sig, n.nspname, p.proname, p.prosecdef, p.proconfig,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth, has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
      has_function_privilege('service_role', p.oid, 'EXECUTE') AS service
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE (n.nspname='public' AND p.proname ~ 'faq') OR (n.nspname='private' AND p.proname ~ '^faq_') ORDER BY 1`);
  const clientRpcs = ['list_faq', 'list_faq_import_sources', 'reserve_faq_photos', 'create_faq_items', 'update_faq_item', 'delete_faq_item',
    'reorder_faq_topics', 'reorder_faq_items', 'rename_faq_topic', 'delete_faq_topic', 'import_faq_items', 'faq_photo_object_access'];
  for (const f of fns) {
    check(`${f.sig}: anon은 실행 못 함`, f.anon, false);
    if (f.nspname === 'public' && clientRpcs.includes(f.proname)) check(`${f.sig}: 로그인 사용자만 실행`, [f.auth, f.service], [true, false]);
    else check(`${f.sig}: 클라이언트·서버 역할 모두 직접 실행 못 함`, [f.auth, f.service], [false, false]);
    if (f.prosecdef) check(`${f.sig}: search_path 고정`, (f.proconfig ?? []).some(c => c.startsWith('search_path=pg_catalog')), true);
  }
  check('RPC 개수', fns.filter(f => f.nspname === 'public' && clientRpcs.includes(f.proname)).length, clientRpcs.length);
  for (const table of ['faq_topics', 'faq_items', 'faq_photos']) {
    const t = await one(`SELECT relrowsecurity AS rls, has_table_privilege('authenticated',$1::regclass,'SELECT') AS sel,
      has_table_privilege('authenticated',$1::regclass,'INSERT') AS ins, has_table_privilege('anon',$1::regclass,'SELECT') AS anon
      FROM pg_class WHERE oid=$1::regclass`, [`public.${table}`]);
    check(`${table}: RLS 켜짐·클라이언트 권한 없음`, t, { rls: true, sel: false, ins: false, anon: false });
  }
  check('버킷은 비공개', (await one(`SELECT public FROM storage.buckets WHERE id='faq-photos'`)).public, false);

  const list = (user, store = s.main) => rpc(user, 'list_faq($1)', [store]);
  const items = async (user, store = s.main) => {
    const r = await list(user, store);
    return typeof r === 'string' ? r : r.topics.flatMap(t => t.items.map(i => `${t.name}/${i.question}`));
  };
  /** 질문 쓰기. opts: stores, topic, q, a, photos, request */
  async function create(user, opts = {}) {
    const result = await rpc(user, 'create_faq_items($1,$2::uuid[],$3,$4,$5,$6::uuid[])', [opts.request ?? newId(), arr(opts.stores ?? [s.main]),
      opts.topic ?? '포스·결제', opts.q ?? '포스 마감 어떻게 해요?', opts.a ?? '1. 마감을 눌러요.', photoIds(opts.photos)]);
    return typeof result === 'string' ? result : result.item_ids;
  }
  const update = (user, itemId, opts = {}) => rpc(user, 'update_faq_item($1,$2,$3,$4,$5::uuid[])',
    [itemId, opts.topic ?? '포스·결제', opts.q ?? '포스 마감 어떻게 해요?', opts.a ?? '고친 답', photoIds(opts.photos)]);
  /** 사진은 경로(<id>.jpg)나 ID로 넘길 수 있다. */
  function photoIds(list) { return arr((list ?? []).map(x => x.replace(/\.jpg$/, ''))); }
  const itemCount = () => one('SELECT count(*)::int AS n FROM faq_items').then(r => r.n);

  // ── 누가 들어오나 ──
  for (const name of ['resigned', 'pending', 'outside']) check(`${name}: 목록 거절`, await list(u[name]), 'FAQ_ACCESS_DENIED');
  check('로그인 안 함: 실행 권한 없음', /permission denied/.test(await list(null)), true);
  check('삭제 대기 매장: 사장도 거절', await list(u.owner, s.deleted), 'FAQ_ACCESS_DENIED');
  check('2호점에 없는 사람 거절', await list(u.staff, s.second), 'FAQ_ACCESS_DENIED');
  check('빈 목록(파트)', await list(u.part), { role: 'part_timer', can_edit: false, topics: [] });
  check('역할·쓰기 가능', [await list(u.owner), await list(u.manager), await list(u.staff)].map(r => [r.role, r.can_edit]),
    [['owner', true], ['manager', true], ['employee', false]]);
  check('2호점에서는 점장 계정도 정규직(쓰기 없음)', (await list(u.manager, s.second)).can_edit, false);

  // ── 쓰기 권한 ──
  check('정규직은 못 씀', await create(u.staff), 'FAQ_FORBIDDEN');
  check('파트는 못 씀', await create(u.part), 'FAQ_FORBIDDEN');
  check('퇴사자는 못 씀', await create(u.resigned), 'FAQ_ACCESS_DENIED');
  check('질문이 비면 거절', await create(u.owner, { q: '   ' }), 'FAQ_INVALID');
  check('답이 비면 거절', await create(u.owner, { a: '' }), 'FAQ_INVALID');
  check('주제 이름 21자 거절', await create(u.owner, { topic: '가'.repeat(21) }), 'FAQ_INVALID');
  check('매장 없이 거절', await create(u.owner, { stores: [] }), 'FAQ_INVALID');
  // 점장은 2호점에서 점장이 아니라서 두 곳 올리기는 통째로 거절되고 본점에도 질문이 생기지 않는다.
  check('여러 매장: 한 곳이라도 권한이 없으면 전부 거절', await create(u.manager, { stores: [s.main, s.second] }), 'FAQ_FORBIDDEN');
  check('삭제 대기 매장이 섞여도 전부 거절', await create(u.owner, { stores: [s.main, s.deleted] }), 'FAQ_ACCESS_DENIED');
  check('거절된 올리기는 한 건도 없음', [await itemCount(), (await one('SELECT count(*)::int AS n FROM faq_topics')).n], [0, 0]);

  // ── 여러 매장 올리기 ──
  const request = newId();
  const both = await create(u.owner, { stores: [s.main, s.second], request });
  check('사장: 두 매장에 한 건씩', both.length, 2);
  check('같은 요청을 다시 보내면 같은 질문', await create(u.owner, { stores: [s.main, s.second], request }), both);
  check('남의 요청 ID로는 못 올림', await create(u.manager, { request }), 'FAQ_INVALID');
  check('두 매장 모두 주제가 생김', (await rows('SELECT store_id FROM faq_topics ORDER BY store_id')).map(r => r.store_id), [s.main, s.second]);
  const [mainPos] = (await rows('SELECT id FROM faq_items WHERE store_id=$1', [s.main])).map(r => r.id);
  const [secondPos] = (await rows('SELECT id FROM faq_items WHERE store_id=$1', [s.second])).map(r => r.id);
  check('직원은 읽음', await items(u.staff), ['포스·결제/포스 마감 어떻게 해요?']);
  check('2호점 파트도 읽음', await items(u.part, s.second), ['포스·결제/포스 마감 어떻게 해요?']);
  const first = (await list(u.staff)).topics[0].items[0];
  check('고친 사람 이름·사진 없음', [first.updated_by_name, first.photos], ['QA-owner', []]);

  // 같은 주제는 합치고 맨 뒤에 붙는다.
  const [card] = await create(u.manager, { q: '카드 결제 취소는 어떻게 해요?' });
  const [stock] = await create(u.manager, { topic: '재고·물품', q: '재고가 부족하면 누구한테 말해요?' });
  check('주제 합치기·순서', await items(u.part), ['포스·결제/포스 마감 어떻게 해요?', '포스·결제/카드 결제 취소는 어떻게 해요?', '재고·물품/재고가 부족하면 누구한테 말해요?']);

  // ── 고치기·지우기 ──
  check('정규직은 못 고침', await update(u.staff, mainPos), 'FAQ_FORBIDDEN');
  check('밖 사람은 못 고침', await update(u.outside, mainPos), 'FAQ_ACCESS_DENIED');
  check('없는 질문', await update(u.owner, newId()), 'FAQ_NOT_FOUND');
  check('점장이 사장 글을 고침', await update(u.manager, mainPos, { a: '점장이 고친 답' }), { photo_paths: [] });
  const fixed = (await list(u.part)).topics[0].items[0];
  check('고친 내용·고친 사람', [fixed.answer, fixed.updated_by_name], ['점장이 고친 답', '직원-manager']);
  check('다른 매장 복사본은 그대로', (await list(u.part, s.second)).topics[0].items[0].answer, '1. 마감을 눌러요.');
  check('2호점 복사본은 점장 계정(2호점 정규직)이 못 고침', await update(u.manager, secondPos), 'FAQ_FORBIDDEN');
  await update(u.owner, card, { topic: '오픈·마감', q: '카드 결제 취소는 어떻게 해요?' });
  check('주제를 옮기면 새 주제가 맨 뒤에 생김', (await list(u.part)).topics.map(t => [t.name, t.items.length]), [['포스·결제', 1], ['재고·물품', 1], ['오픈·마감', 1]]);
  check('정규직은 못 지움', await rpc(u.staff, 'delete_faq_item($1)', [stock]), 'FAQ_FORBIDDEN');

  // ── 주제·순서 ──
  const topics = (await list(u.owner)).topics.map(t => t.id);
  check('주제 순서: 빠진 주제가 있으면 거절', await rpc(u.owner, 'reorder_faq_topics($1,$2::uuid[])', [s.main, arr(topics.slice(0, 2))]), 'FAQ_STALE');
  check('주제 순서: 겹치면 거절', await rpc(u.owner, 'reorder_faq_topics($1,$2::uuid[])', [s.main, arr([topics[0], topics[0], topics[1]])]), 'FAQ_STALE');
  check('주제 순서: 다른 매장 주제 거절', await rpc(u.owner, 'reorder_faq_topics($1,$2::uuid[])', [s.second, arr(topics)]), 'FAQ_STALE');
  check('주제 순서: 정규직 거절', await rpc(u.staff, 'reorder_faq_topics($1,$2::uuid[])', [s.main, arr(topics)]), 'FAQ_FORBIDDEN');
  await rpc(u.manager, 'reorder_faq_topics($1,$2::uuid[])', [s.main, arr([topics[2], topics[0], topics[1]])]);
  check('주제 순서 바뀜', (await list(u.part)).topics.map(t => t.name), ['오픈·마감', '포스·결제', '재고·물품']);
  const [gas] = await create(u.owner, { topic: '오픈·마감', q: '마감 때 가스 밸브는 어디서 잠가요?' });
  check('질문 순서: 다른 주제 질문 거절', await rpc(u.owner, 'reorder_faq_items($1,$2::uuid[])', [topics[2], arr([gas, mainPos])]), 'FAQ_STALE');
  check('질문 순서: 파트 거절', await rpc(u.part, 'reorder_faq_items($1,$2::uuid[])', [topics[2], arr([gas, card])]), 'FAQ_FORBIDDEN');
  await rpc(u.owner, 'reorder_faq_items($1,$2::uuid[])', [topics[2], arr([gas, card])]);
  check('질문 순서 바뀜', (await list(u.part)).topics[0].items.map(i => i.question), ['마감 때 가스 밸브는 어디서 잠가요?', '카드 결제 취소는 어떻게 해요?']);
  check('이름 바꾸기: 같은 이름 거절', await rpc(u.owner, 'rename_faq_topic($1,$2)', [topics[2], '포스·결제']), 'FAQ_TOPIC_DUPLICATE');
  check('이름 바꾸기: 정규직 거절', await rpc(u.staff, 'rename_faq_topic($1,$2)', [topics[2], '마감']), 'FAQ_FORBIDDEN');
  await rpc(u.owner, 'rename_faq_topic($1,$2)', [topics[2], ' 오픈·마감 준비 ']);
  check('이름 바꾸기(앞뒤 공백 정리)', (await list(u.part)).topics[0].name, '오픈·마감 준비');
  check('질문이 남은 주제는 못 지움', await rpc(u.owner, 'delete_faq_topic($1)', [topics[1]]), 'FAQ_TOPIC_NOT_EMPTY');
  check('질문 지우기', await rpc(u.owner, 'delete_faq_item($1)', [stock]), { photo_paths: [] });
  check('빈 주제는 목록에 남음(앱이 숨김)', (await list(u.part)).topics.map(t => [t.name, t.items.length]).at(-1), ['재고·물품', 0]);
  check('정규직은 주제를 못 지움', await rpc(u.staff, 'delete_faq_topic($1)', [topics[1]]), 'FAQ_FORBIDDEN');
  check('빈 주제 지우기', [await rpc(u.owner, 'delete_faq_topic($1)', [topics[1]]), (await list(u.part)).topics.length], ['', 2]);

  // ── 사진 ──
  const can = (user, path, mode) => rpc(user, 'faq_photo_object_access($1,$2)', [path, mode]);
  const upload = (user, path) => as(user, `INSERT INTO storage.objects(bucket_id,name) VALUES ('faq-photos',$1)`, [path]).then(() => 'ok', e => String(e.message));
  check('정규직은 사진 자리를 못 잡음', await rpc(u.staff, 'reserve_faq_photos($1,2)', [s.main]), 'FAQ_FORBIDDEN');
  check('6장은 못 잡음', await rpc(u.owner, 'reserve_faq_photos($1,6)', [s.main]), 'FAQ_PHOTO_LIMIT');
  const reserved = (await rpc(u.owner, 'reserve_faq_photos($1,3)', [s.main])).photos;
  const [p0, p1, p2] = reserved.map(p => p.path);
  check('경로는 서버가 정한 <사진>.jpg', reserved.every(p => p.path === `${p.id}.jpg`), true);
  check('자리 잡은 본인만 올릴 수 있음', [await can(u.owner, p0, 'write'), await can(u.manager, p0, 'write')], [true, false]);
  check('붙이기 전에는 남이 못 봄', [await can(u.owner, p0, 'read'), await can(u.staff, p0, 'read')], [true, false]);
  check('이상한 경로는 거절', [await can(u.owner, `../${p0}`, 'read'), await can(u.owner, 'x', 'write'), await can(u.owner, p0, 'everything')], [false, false, false]);
  check('버킷 정책: 본인은 올림, 남과 로그인 안 한 사람은 거절',
    [await upload(u.owner, p0), await upload(u.owner, p1), /row-level security/.test(await upload(u.manager, p2)), /row-level security/.test(await upload(null, p2))],
    ['ok', 'ok', true, true]);
  check('남이 잡은 사진으로는 못 씀', await create(u.manager, { q: '가로채기', photos: [p0] }), 'FAQ_INVALID');
  check('사진 6장은 거절', await create(u.owner, { photos: [newId(), newId(), newId(), newId(), newId(), newId()] }), 'FAQ_PHOTO_LIMIT');
  const photoReq = newId();
  const [mainPhoto, secondPhoto] = (await create(u.owner, { stores: [s.main, s.second], topic: '재고·물품', q: '영수증 용지는 어디 있어요?', photos: [p1, p0, p2], request: photoReq }));
  check('같은 사진 요청을 다시 보내도 그대로', await create(u.owner, { stores: [s.main, s.second], request: photoReq }), [mainPhoto, secondPhoto]);
  const photoItem = (await list(u.staff)).topics.find(t => t.name === '재고·물품').items[0];
  check('올라온 파일만 순서대로 붙음(2장)', photoItem.photos.map(p => p.path), [p1, p0]);
  check('올라오지 않은 자리는 지워짐', (await one('SELECT count(*)::int AS n FROM faq_photos WHERE id=$1', [reserved[2].id])).n, 0);
  check('사진 읽기: 그 사진을 쓰는 질문의 매장 사람만',
    [await can(u.staff, p0, 'read'), await can(u.part, p0, 'read'), await can(u.resigned, p0, 'read'), await can(u.outside, p0, 'read')], [true, true, false, false]);
  const visibleObjects = user => as(user, `SELECT count(*)::int AS n FROM storage.objects WHERE bucket_id='faq-photos'`).then(r => r.rows[0].n);
  check('버킷 정책: 볼 수 있는 사람에게만 파일이 보임', [await visibleObjects(u.staff), await visibleObjects(u.outside), await visibleObjects(null)], [2, 0, 0]);
  check('붙은 뒤에는 덮어쓰거나 지울 수 없음', [await can(u.owner, p0, 'write'), await can(u.owner, p0, 'remove')], [false, false]);
  check('이미 붙은 사진을 새 사진처럼 쓰면 거절', await create(u.owner, { q: '재사용', photos: [p0] }), 'FAQ_INVALID');
  // 본점 복사본에서 한 장을 빼도 2호점 복사본이 쓰고 있어 파일은 남는다.
  check('한 곳에서 빼면 경로를 돌려주지 않음', await update(u.owner, mainPhoto, { topic: '재고·물품', q: '영수증 용지는 어디 있어요?', photos: [p0] }), { photo_paths: [] });
  check('본점 직원은 계속 봄(남은 사진), 뺀 사진은 2호점 사람만',
    [await can(u.staff, p0, 'read'), await can(u.staff, p1, 'read'), await can(u.part, p1, 'read')], [true, false, true]);
  // 새 사진 더하기: 남길 사진 + 새 사진.
  const [p3] = (await rpc(u.manager, 'reserve_faq_photos($1,1)', [s.main])).photos.map(p => p.path);
  await upload(u.manager, p3);
  await update(u.manager, mainPhoto, { topic: '재고·물품', q: '영수증 용지는 어디 있어요?', photos: [p3, p0] });
  check('고칠 때 새 사진 더하기·순서', (await list(u.staff)).topics.find(t => t.name === '재고·물품').items[0].photos.map(p => p.path), [p3, p0]);
  check('2호점 복사본을 지우면 아무도 안 쓰는 사진만 치울 차례', (await rpc(u.owner, 'delete_faq_item($1)', [secondPhoto])).photo_paths, [p1]);
  check('치운 사람만 파일을 지울 수 있고, 아무도 더 못 봄', [await can(u.owner, p1, 'remove'), await can(u.manager, p1, 'remove'), await can(u.part, p1, 'read')], [true, false, false]);
  check('버킷 정책: 치운 사람이 파일 삭제', (await as(u.owner, `DELETE FROM storage.objects WHERE bucket_id='faq-photos' RETURNING name`)).rows.map(r => r.name), [p1]);
  check('붙은 사진 파일은 못 지움', (await as(u.manager, `DELETE FROM storage.objects WHERE bucket_id='faq-photos' RETURNING name`)).rows.length, 0);

  // ── 다른 매장에서 가져오기 ──
  check('가져올 곳: 정규직 거절', await rpc(u.staff, 'list_faq_import_sources($1)', [s.main]), 'FAQ_FORBIDDEN');
  check('가져올 곳: 사장은 2호점(질문 1개)', await rpc(u.owner, 'list_faq_import_sources($1)', [s.main]), [{ store_id: s.second, name: 'QA-FAQ-2호점', count: 1 }]);
  check('가져올 곳: 점장은 2호점 사장·점장이 아니라 없음', await rpc(u.manager, 'list_faq_import_sources($1)', [s.main]), []);
  await db.query(`INSERT INTO private.store_managers SELECT $1, m.id, e.id, $2 FROM store_members m JOIN employees e ON e.store_id=m.store_id AND e.user_id=m.user_id
    WHERE m.store_id=$1 AND m.user_id=$2`, [s.second, u.manager]);
  check('가져올 곳: 2호점 점장이 되면 2호점이 보임', await rpc(u.manager, 'list_faq_import_sources($1)', [s.main]), [{ store_id: s.second, name: 'QA-FAQ-2호점', count: 1 }]);
  await db.query('DELETE FROM private.store_managers WHERE store_id=$1', [s.second]);
  check('가져올 곳: 점장에서 빠지면 다시 없음', await rpc(u.manager, 'list_faq_import_sources($1)', [s.main]), []);
  const mainIds = (await list(u.owner)).topics.flatMap(t => t.items.map(i => i.id));
  const importIt = (user, from, to, ids, request = newId()) => rpc(user, 'import_faq_items($1,$2,$3,$4::uuid[])', [request, from, to, arr(ids)]);
  check('점장은 2호점으로 못 가져옴', await importIt(u.manager, s.main, s.second, mainIds), 'FAQ_FORBIDDEN');
  check('2호점 파트는 못 가져옴', await importIt(u.part, s.main, s.second, mainIds), 'FAQ_FORBIDDEN');
  check('다른 매장 질문이 섞이면 거절', await importIt(u.owner, s.main, s.second, [...mainIds, secondPos]), 'FAQ_STALE');
  check('같은 매장끼리는 거절', await importIt(u.owner, s.main, s.main, mainIds), 'FAQ_INVALID');
  check('거절된 가져오기는 한 건도 없음', (await items(u.part, s.second)).length, 1);
  const importReq = newId();
  const imported = await importIt(u.owner, s.main, s.second, mainIds, importReq);
  check('가져오기: 같은 주제·같은 질문은 건너뜀', [imported.item_ids.length, imported.skipped, imported.reused], [mainIds.length - 1, 1, false]);
  check('같은 요청을 다시 보내면 그대로', (await importIt(u.owner, s.main, s.second, mainIds, importReq)).item_ids.sort(), [...imported.item_ids].sort());
  // 2호점에 이미 있던 주제(포스·결제, 재고·물품)는 합치고, 없던 주제는 맨 뒤에 원래 매장 순서대로 붙는다.
  check('가져온 뒤 2호점', await items(u.part, s.second), [
    '포스·결제/포스 마감 어떻게 해요?', '재고·물품/영수증 용지는 어디 있어요?', '오픈·마감 준비/마감 때 가스 밸브는 어디서 잠가요?', '오픈·마감 준비/카드 결제 취소는 어떻게 해요?']);
  check('가져온 질문의 사진을 2호점 사람이 봄', await can(u.part, p3, 'read'), true);
  check('두 번 가져와도 겹치지 않음', (await importIt(u.owner, s.main, s.second, mainIds)).skipped, mainIds.length);

  // ── 한도·사진 정리 줄 세우기 ──
  const limitStore = id(15);
  await db.query(`INSERT INTO stores VALUES ($1,$2,'QA-FAQ-한도',NULL)`, [limitStore, u.owner]);
  for (let n = 1; n <= 30; n += 1) await create(u.owner, { stores: [limitStore], topic: `주제${n}`, q: `질문${n}` });
  check('주제는 30개까지', await create(u.owner, { stores: [limitStore], topic: '주제31', q: '넘침' }), 'FAQ_LIMIT');
  check('있는 주제에는 계속 쓸 수 있음', Array.isArray(await create(u.owner, { stores: [limitStore], topic: '주제1', q: '더' })), true);
  check('사진 정리는 사진 줄을 먼저 잠가 동시에 지울 때 줄을 세움',
    /FOR UPDATE/.test((await one(`SELECT pg_get_functiondef('private.faq_release_photos(uuid[])'::regprocedure) AS d`)).d), true);
  await db.query('DELETE FROM stores WHERE id=$1', [limitStore]);

  // ── 탈퇴·매장 파기 ──
  await db.query('DELETE FROM auth.users WHERE id=$1', [u.manager]);
  check('탈퇴하면 고친 사람 이름만 바뀌고 질문은 남음', (await rows(`SELECT DISTINCT updated_by_name AS n FROM faq_items WHERE store_id=$1 AND updated_by IS NULL`, [s.main])).map(r => r.n), ['탈퇴한 사용자']);
  check('질문 수 그대로', (await items(u.part)).length, 4);
  const gone = id(14);
  await db.query(`INSERT INTO stores VALUES ($1,$2,'QA-FAQ-파기',NULL)`, [gone, u.owner]);
  await create(u.owner, { stores: [gone], q: '곧 사라질 질문' });
  await db.query('DELETE FROM stores WHERE id=$1', [gone]);
  check('매장을 지우면 주제·질문도 함께 사라짐', (await one('SELECT count(*)::int AS n FROM faq_topics WHERE store_id=$1', [gone])).n, 0);

  console.log(`store FAQ SQL: ${checks} checks passed`);
} finally { await db.close(); }
