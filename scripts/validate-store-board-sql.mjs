// 로컬 PGlite 전용(원격·자격증명 없음). QA-BOARD-20261205, 가상 계정·매장만 사용.
// 20261205150000_store_board + 20261205151000_push_tokens: 게시판 읽기·쓰기 권한, 댓글, 알림 받는 사람, 사진 경로, 푸시 토큰.
// 축약 스키마 검사라 실제 원격 정책 전부·Storage API 동작·다중 연결 경합·실제 푸시 발송은 보증하지 않는다.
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
let seq = 100;
const newId = () => id(++seq);
const arr = list => `{${list.join(',')}}`;
/** 글 올리기. opts: stores, kind, title, audience, pinned, must, adminOnly, allowComments, photoSet, request */
async function post(user, opts = {}) {
  const request = opts.request ?? newId();
  const result = await rpc(user, 'create_board_posts($1,$2::uuid[],$3,$4,$5,$6,$7,$8,$9,$10,$11)', [request, arr(opts.stores ?? [s.main]),
    opts.kind ?? 'free', opts.title ?? '제목', opts.body ?? '본문', opts.audience ?? 'all', opts.pinned ?? false, opts.must ?? false,
    opts.adminOnly ?? false, opts.allowComments ?? true, opts.photoSet ?? null]);
  return typeof result === 'string' ? result : result.post_ids;
}
const list = (user, store = s.main, kind = null) => rpc(user, 'list_board_posts($1,$2,NULL,50)', [store, kind]);
const titles = async (user, store = s.main) => { const r = await list(user, store); return typeof r === 'string' ? r : [...r.pinned, ...r.posts].map(p => p.title).sort(); };
const get = (user, postId, mark = true) => rpc(user, 'get_board_post($1,$2)', [postId, mark]);
const comment = (user, postId, body, replyTo = null, commentId = newId()) =>
  rpc(user, 'create_board_comment($1,$2,$3,$4)', [commentId, postId, body, replyTo]).then(r => (typeof r === 'string' ? r : r.id));
const notified = postId => rows(`SELECT recipient_user_id AS u, type FROM notifications WHERE board_post_id=$1 AND board_comment_id IS NULL ORDER BY 1`, [postId])
  .then(r => r.map(x => Object.keys(u).find(k => u[k] === x.u)));
const commentNotified = commentId => rows(`SELECT recipient_user_id AS u, type FROM notifications WHERE board_comment_id=$1 ORDER BY 1`, [commentId])
  .then(r => r.map(x => `${Object.keys(u).find(k => u[k] === x.u)}:${x.type}`));

const board = await readFile(new URL('../supabase/migrations/20261205150000_store_board.sql', import.meta.url), 'utf8');
const push = await readFile(new URL('../supabase/migrations/20261205151000_push_tokens.sql', import.meta.url), 'utf8');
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
  await db.query(`INSERT INTO stores VALUES ($1,$2,'QA-BOARD-본점',NULL),($3,$2,'QA-BOARD-2호점',NULL),($4,$2,'QA-BOARD-삭제대기',now())`, [s.main, u.owner, s.second, s.deleted]);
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
  await db.query(`INSERT INTO notifications(store_id,category,type,title,message,dedupe_key) VALUES ($1,'stock','low_stock','재고','부족','QA-BOARD-stock')`, [s.main]);

  // 두 번 실행해도 같은 결과(재실행 안전).
  await db.exec(board); await db.exec(push); await db.exec(board); await db.exec(push);

  // ── 권한·함수 속성 ──
  const fns = await rows(`SELECT p.oid::regprocedure::text AS sig, n.nspname, p.proname, p.prosecdef, p.proconfig,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth, has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
      has_function_privilege('service_role', p.oid, 'EXECUTE') AS service
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE (n.nspname='public' AND (p.proname ~ 'board' OR p.proname ~ 'push_token' OR p.proname='claim_board_push'))
       OR (n.nspname='private' AND p.proname ~ '^board_') ORDER BY 1`);
  const clientRpcs = ['list_board_posts', 'get_board_summary', 'get_board_post', 'get_board_post_readers', 'confirm_board_post', 'reserve_board_photos',
    'create_board_posts', 'update_board_post', 'delete_board_post', 'set_board_post_hidden', 'create_board_comment', 'update_board_comment',
    'delete_board_comment', 'set_board_comment_hidden', 'register_push_token', 'unregister_push_token', 'board_photo_object_access'];
  const serviceRpcs = ['claim_board_push', 'prune_push_tokens'];
  for (const f of fns) {
    check(`${f.sig}: anon은 실행 못 함`, f.anon, false);
    if (f.nspname === 'public' && clientRpcs.includes(f.proname)) check(`${f.sig}: 로그인 사용자 실행`, [f.auth, f.service], [true, false]);
    else if (serviceRpcs.includes(f.proname)) check(`${f.sig}: 서버만 실행`, [f.auth, f.service], [false, true]);
    else check(`${f.sig}: 클라이언트·서버 역할 모두 직접 실행 못 함`, [f.auth, f.service], [false, false]);
    if (f.prosecdef) check(`${f.sig}: search_path 고정`, (f.proconfig ?? []).some(c => c.startsWith('search_path=pg_catalog')), true);
  }
  check('RPC 개수', fns.filter(f => f.nspname === 'public' && [...clientRpcs, ...serviceRpcs].includes(f.proname)).length, clientRpcs.length + serviceRpcs.length);
  for (const table of ['boards', 'board_posts', 'board_photos', 'board_post_reads', 'board_comments', 'push_tokens']) {
    const t = await one(`SELECT relrowsecurity AS rls, has_table_privilege('authenticated',$1::regclass,'SELECT') AS sel,
      has_table_privilege('authenticated',$1::regclass,'INSERT') AS ins, has_table_privilege('anon',$1::regclass,'SELECT') AS anon
      FROM pg_class WHERE oid=$1::regclass`, [`public.${table}`]);
    check(`${table}: RLS 켜짐·클라이언트 권한 없음`, t, { rls: true, sel: false, ins: false, anon: false });
  }

  // ── 누가 들어오나 ──
  for (const name of ['resigned', 'pending', 'outside']) check(`${name}: 목록 거절`, await list(u[name]), 'BOARD_ACCESS_DENIED');
  check('로그인 안 함: 실행 권한 없음', /permission denied/.test(await list(null)), true);
  check('삭제 대기 매장: 사장도 거절', await list(u.owner, s.deleted), 'BOARD_ACCESS_DENIED');
  check('삭제 대기 매장: 직원도 거절', await list(u.staff, s.deleted), 'BOARD_ACCESS_DENIED');
  check('2호점에 없는 사람 거절', await list(u.staff, s.second), 'BOARD_ACCESS_DENIED');
  check('빈 목록', await list(u.part), { pinned: [], posts: [], has_more: false, role: 'part_timer' });
  check('역할: 사장·점장·정규직', [(await list(u.owner)).role, (await list(u.manager)).role, (await list(u.staff)).role], ['owner', 'manager', 'employee']);
  check('2호점에서는 점장 계정도 정규직', (await list(u.manager, s.second)).role, 'employee');

  // ── 공지 ──
  check('정규직은 공지를 못 씀', await post(u.staff, { kind: 'notice' }), 'BOARD_FORBIDDEN');
  check('퇴사자는 글을 못 씀', await post(u.resigned), 'BOARD_ACCESS_DENIED');
  check('공지가 아니면 매장 한 곳만', await post(u.owner, { kind: 'free', stores: [s.main, s.second] }), 'BOARD_INVALID');
  check('제목 없음', await post(u.staff, { title: '   ' }), 'BOARD_INVALID');
  check('없는 종류', await post(u.staff, { kind: 'poll' }), 'BOARD_INVALID');
  // 점장은 2호점에서 점장이 아니라서 두 곳 공지는 통째로 거절되고 본점에도 글이 생기지 않는다.
  check('여러 매장 공지: 한 곳이라도 권한이 없으면 전부 거절', await post(u.manager, { kind: 'notice', stores: [s.main, s.second] }), 'BOARD_FORBIDDEN');
  check('거절된 공지는 한 건도 없음', (await one('SELECT count(*)::int AS n FROM board_posts')).n, 0);

  await db.query(`INSERT INTO notification_user_settings VALUES ($1,$2,'board_notice',false)`, [s.main, u.part2]);
  const request = newId();
  const multi = await post(u.owner, { kind: 'notice', stores: [s.main, s.second], title: '영업시간 변경', must: true, pinned: true, request });
  check('사장: 두 매장 공지 2건', multi.length, 2);
  check('같은 요청을 다시 보내면 같은 글', await post(u.owner, { kind: 'notice', stores: [s.main, s.second], title: '영업시간 변경', request }), multi);
  check('남의 요청 ID로는 못 올림', await post(u.manager, { kind: 'notice', request }), 'BOARD_INVALID');
  const [mainNotice] = (await rows('SELECT id FROM board_posts WHERE batch_id=$1 AND store_id=$2', [request, s.main])).map(r => r.id);
  const [secondNotice] = (await rows('SELECT id FROM board_posts WHERE batch_id=$1 AND store_id=$2', [request, s.second])).map(r => r.id);
  check('공지 알림: 글쓴이·꺼 둔 사람·퇴사자·대기 계정 빼고 한 줄씩', await notified(mainNotice), ['manager', 'staff', 'part', 'leaver']);
  check('2호점 공지 알림', await notified(secondNotice), ['manager', 'part']);
  check('공지는 맨 위 고정', (await list(u.part)).pinned.map(p => [p.title, p.needs_confirm, p.is_read]), [['영업시간 변경', true, false]]);
  check('글쓴이는 확인 대상이 아님', (await list(u.owner)).pinned[0].needs_confirm, false);
  check('종류로 거르기: 자유에는 고정 공지가 안 나옴', (await list(u.part, s.main, 'free')).pinned, []);

  // 받는 사람이 파트타이머만인 공지
  const [partNotice] = await post(u.manager, { kind: 'notice', title: '파트 공지', audience: 'part_timer', must: true });
  check('파트 공지 알림(꺼 둔 part2 제외)', await notified(partNotice), ['part', 'leaver']);
  check('정규직은 파트 공지를 못 봄(목록)', await titles(u.staff), ['영업시간 변경']);
  check('정규직은 파트 공지를 못 봄(상세)', await get(u.staff, partNotice), 'BOARD_POST_NOT_FOUND');
  check('파트타이머는 봄', await titles(u.part), ['영업시간 변경', '파트 공지']);
  check('사장은 받는 사람이 아니어도 봄', await titles(u.owner), ['영업시간 변경', '파트 공지']);
  const [staffNotice] = await post(u.owner, { kind: 'notice', title: '직원 공지', audience: 'staff' });
  check('직원만 공지: 파트는 못 봄', await get(u.part, staffNotice), 'BOARD_POST_NOT_FOUND');
  check('직원만 공지 알림', await notified(staffNotice), ['staff']);

  // 읽음·확인
  check('요약: 안 읽은 글 2, 꼭 확인 2', await rpc(u.part, 'get_board_summary($1)', [s.main]).then(r => [r.unread_count, r.must_confirm.map(m => m.title).sort()]),
    [2, ['영업시간 변경', '파트 공지']]);
  check('표시 없이 열면 읽음이 안 남음', (await get(u.part, partNotice, false)).is_read, false);
  const opened = await get(u.part, partNotice);
  check('파트: 상세(권한 표시)', [opened.is_read, opened.needs_confirm, opened.can_edit, opened.can_delete, opened.can_hide, opened.readers], [true, true, false, false, false, null]);
  check('열면 내 알림도 읽음', (await one('SELECT is_read FROM notifications WHERE board_post_id=$1 AND recipient_user_id=$2', [partNotice, u.part])).is_read, true);
  check('남의 알림은 그대로', (await one('SELECT is_read FROM notifications WHERE board_post_id=$1 AND recipient_user_id=$2', [partNotice, u.leaver])).is_read, false);
  check('정규직은 파트 공지를 확인할 수 없음', await rpc(u.staff, 'confirm_board_post($1)', [partNotice]), 'BOARD_POST_NOT_FOUND');
  check('글쓴이는 확인 대상이 아님(거절)', await rpc(u.manager, 'confirm_board_post($1)', [partNotice]), 'BOARD_FORBIDDEN');
  check('꼭 확인이 아닌 공지는 확인 없음', await rpc(u.staff, 'confirm_board_post($1)', [staffNotice]), 'BOARD_FORBIDDEN');
  const confirmedAt = await rpc(u.part, 'confirm_board_post($1)', [partNotice]);
  check('다시 눌러도 처음 시각', await rpc(u.part, 'confirm_board_post($1)', [partNotice]), confirmedAt);
  check('확인 뒤 요약', await rpc(u.part, 'get_board_summary($1)', [s.main]).then(r => [r.unread_count, r.must_confirm.map(m => m.title)]), [1, ['영업시간 변경']]);
  check('파트는 읽은 사람 현황을 못 봄', await rpc(u.part, 'get_board_post_readers($1)', [partNotice]), 'BOARD_FORBIDDEN');
  check('사장: 읽은 사람 현황', (await rpc(u.owner, 'get_board_post_readers($1)', [partNotice])).map(r => [r.name, r.role, !!r.read_at, !!r.confirmed_at]),
    [['직원-leaver', 'part_timer', false, false], ['직원-part', 'part_timer', true, true], ['직원-part2', 'part_timer', false, false]]);
  check('사장: 상세의 현황 요약', (await get(u.owner, partNotice)).readers, { total: 3, read: 1, confirmed: 1 });
  check('공지가 아니면 현황 없음', await rpc(u.owner, 'get_board_post_readers($1)', [(await post(u.staff, { title: '자유 글' }))[0]]), 'BOARD_FORBIDDEN');

  // ── 건의·매장 변경·자유 알림 ──
  const [freePost] = (await rows(`SELECT id FROM board_posts WHERE title='자유 글'`)).map(r => r.id);
  check('자유 글은 알림 없음', await notified(freePost), []);
  const [changePost] = await post(u.staff, { kind: 'change', title: '제빙기 필터 교체' });
  check('매장 변경 알림: 글쓴이 빼고 전원', await notified(changePost), ['owner', 'manager', 'part', 'part2', 'leaver']);
  const [openSuggest] = await post(u.part, { kind: 'suggest', title: '공개 건의' });
  check('건의 알림: 사장·점장', await notified(openSuggest), ['owner', 'manager']);
  const [privateSuggest] = await post(u.part, { kind: 'suggest', title: '사장·점장만 건의', adminOnly: true });
  check('사장·점장만 건의: 다른 직원 목록에 없음', (await titles(u.part2)).includes('사장·점장만 건의'), false);
  check('사장·점장만 건의: 다른 직원 상세 거절', await get(u.staff, privateSuggest), 'BOARD_POST_NOT_FOUND');
  check('사장·점장만 건의: 글쓴이·점장·사장은 봄', [await get(u.part, privateSuggest), await get(u.manager, privateSuggest), await get(u.owner, privateSuggest)].map(p => p.title),
    ['사장·점장만 건의', '사장·점장만 건의', '사장·점장만 건의']);
  await post(u.staff, { kind: 'free', title: '옵션 무시', adminOnly: true, pinned: true, must: true, audience: 'staff', allowComments: false });
  const ignored = await one(`SELECT audience, is_pinned, must_confirm, admin_only, allow_comments FROM board_posts WHERE title='옵션 무시'`);
  check('공지·건의가 아닌 글은 공지·건의 옵션을 무시', ignored, { audience: 'all', is_pinned: false, must_confirm: false, admin_only: false, allow_comments: true });

  // ── 숨기기·되돌리기 ──
  const [chatter] = await post(u.part, { title: '자전거 팔아요' });
  check('정규직은 못 숨김', await rpc(u.staff, 'set_board_post_hidden($1,true)', [chatter]), 'BOARD_FORBIDDEN');
  check('글쓴이도 못 숨김', await rpc(u.part, 'set_board_post_hidden($1,true)', [chatter]), 'BOARD_FORBIDDEN');
  check('점장이 숨김', await rpc(u.manager, 'set_board_post_hidden($1,true)', [chatter]), '');
  check('숨긴 글: 다른 직원에게 안 보임', [(await titles(u.part2)).includes('자전거 팔아요'), await get(u.staff, chatter)], [false, 'BOARD_POST_NOT_FOUND']);
  check('숨긴 글: 글쓴이·사장에게는 표시와 함께 보임', [(await get(u.part, chatter)).hidden, (await get(u.owner, chatter)).hidden], [true, true]);
  check('숨긴 글에는 댓글을 못 닮', await comment(u.part, chatter, '왜요?'), 'BOARD_COMMENTS_CLOSED');
  check('되돌리기', [await rpc(u.owner, 'set_board_post_hidden($1,false)', [chatter]), (await get(u.staff, chatter)).hidden], ['', false]);
  // 매장 변경 글을 숨기면 못 보게 된 사람의 알림이 사라진다(글쓴이·사장·점장 것은 남는다).
  await rpc(u.manager, 'set_board_post_hidden($1,true)', [changePost]);
  check('숨긴 글의 알림: 사장·점장만 남음', await notified(changePost), ['owner', 'manager']);
  await rpc(u.manager, 'set_board_post_hidden($1,false)', [changePost]);

  // ── 고치기 ──
  check('남의 글은 못 고침(사장도)', await rpc(u.owner, `update_board_post($1,'바꿈','본문','all',false,false,false,true)`, [chatter]), 'BOARD_FORBIDDEN');
  check('글쓴이가 고침', await rpc(u.part, `update_board_post($1,'자전거 팔았어요','끝','staff',true,true,true,false)`, [chatter]), '');
  check('고친 글: 제목만 바뀌고 옵션은 무시', await one('SELECT title, body, audience, is_pinned, admin_only, allow_comments, edited_at IS NOT NULL AS edited FROM board_posts WHERE id=$1', [chatter]),
    { title: '자전거 팔았어요', body: '끝', audience: 'all', is_pinned: false, admin_only: false, allow_comments: true, edited: true });
  check('빈 제목으로 못 고침', await rpc(u.part, `update_board_post($1,' ','끝','all',false,false,false,true)`, [chatter]), 'BOARD_INVALID');
  // 공개 건의를 '사장·점장만'으로 바꾸면 다른 사람은 더 못 본다.
  check('건의 범위 좁히기', await rpc(u.part, `update_board_post($1,'공개 건의','', 'all',false,false,true,true)`, [openSuggest]), '');
  check('좁힌 건의: 다른 직원 거절', await get(u.staff, openSuggest), 'BOARD_POST_NOT_FOUND');
  // 공지 받는 사람을 '직원만'으로 좁히면 파트타이머의 알림이 사라진다.
  check('공지 받는 사람 좁히기', await rpc(u.owner, `update_board_post($1,'영업시간 변경','', 'staff',true,true,false,true)`, [mainNotice]), '');
  check('좁힌 공지의 알림', await notified(mainNotice), ['manager', 'staff']);

  // ── 지우기·퇴사·탈퇴 ──
  check('남의 글은 못 지움(점장)', await rpc(u.manager, 'delete_board_post($1)', [chatter]), 'BOARD_FORBIDDEN');
  check('글쓴이가 있으면 사장도 못 지움', await rpc(u.owner, 'delete_board_post($1)', [chatter]), 'BOARD_FORBIDDEN');
  check('글쓴이가 지움', await rpc(u.part, 'delete_board_post($1)', [chatter]), { photo_paths: [] });
  check('지운 글은 글쓴이에게도 안 보임', [await get(u.part, chatter), (await titles(u.part)).includes('자전거 팔았어요')], ['BOARD_POST_NOT_FOUND', false]);
  check('지운 글은 줄이 남음', (await one('SELECT deleted_at IS NOT NULL AS d FROM board_posts WHERE id=$1', [chatter])).d, true);
  check('지운 글을 다시 지우면 없음', await rpc(u.part, 'delete_board_post($1)', [chatter]), 'BOARD_POST_NOT_FOUND');
  const [leaverPost] = await post(u.leaver, { kind: 'change', title: '떠날 사람의 글' });
  const leaverComment = await comment(u.leaver, changePost, '떠날 사람의 댓글');
  const [leaverSecret] = await post(u.leaver, { kind: 'suggest', title: '떠날 사람의 비공개 건의', adminOnly: true });
  await db.query('UPDATE employees SET is_active=false WHERE store_id=$1 AND user_id=$2', [s.main, u.leaver]);
  check('퇴사하면 못 들어옴', await list(u.leaver), 'BOARD_ACCESS_DENIED');
  check('퇴사자 글: 이름 그대로', (await get(u.staff, leaverPost)).author_name, '직원-leaver');
  check('퇴사자 글: 점장은 못 지움, 사장은 지울 수 있음(표시)', [(await get(u.manager, leaverPost)).can_delete, (await get(u.owner, leaverPost)).can_delete], [false, true]);
  check('퇴사자 글: 점장 거절', await rpc(u.manager, 'delete_board_post($1)', [leaverPost]), 'BOARD_FORBIDDEN');
  // 떠난 사람의 글·댓글은 사장이 고칠 수도 있다(의도 문서: 고치기·지우기 권한은 사장에게 넘어간다).
  check('퇴사자 글: 고치기 표시는 사장만', [(await get(u.manager, leaverPost)).can_edit, (await get(u.staff, leaverPost)).can_edit, (await get(u.owner, leaverPost)).can_edit], [false, false, true]);
  check('퇴사자 글: 점장·직원은 못 고침', [await rpc(u.manager, `update_board_post($1,'바꿈','','all',false,false,false,true)`, [leaverPost]), await rpc(u.staff, `update_board_post($1,'바꿈','','all',false,false,false,true)`, [leaverPost])], ['BOARD_FORBIDDEN', 'BOARD_FORBIDDEN']);
  check('퇴사자 글: 사장이 고침(이름은 그대로)', [await rpc(u.owner, `update_board_post($1,'떠난 사람의 글(고침)','','all',false,false,false,true)`, [leaverPost]), await one('SELECT title, author_name FROM board_posts WHERE id=$1', [leaverPost])],
    ['', { title: '떠난 사람의 글(고침)', author_name: '직원-leaver' }]);
  check('퇴사자의 비공개 건의: 사장이 고쳐도 공개로 바뀌지 않음', [await rpc(u.owner, `update_board_post($1,'떠날 사람의 비공개 건의(고침)','','all',false,false,false,true)`, [leaverSecret]),
    await one('SELECT title, admin_only FROM board_posts WHERE id=$1', [leaverSecret]), await get(u.staff, leaverSecret)],
    ['', { title: '떠날 사람의 비공개 건의(고침)', admin_only: true }, 'BOARD_POST_NOT_FOUND']);
  check('퇴사자 댓글: 점장은 못 고치고 사장은 고침', [await rpc(u.manager, `update_board_comment($1,'바꿈')`, [leaverComment]), await rpc(u.owner, `update_board_comment($1,'떠난 사람의 댓글(고침)')`, [leaverComment])], ['BOARD_FORBIDDEN', '']);
  check('퇴사자는 공지 받는 사람에서 빠짐', (await rpc(u.owner, 'get_board_post_readers($1)', [partNotice])).map(r => r.name), ['직원-part', '직원-part2']);
  await db.query('DELETE FROM auth.users WHERE id=$1', [u.leaver]);
  check('탈퇴: 글은 남고 이름이 바뀜', await one('SELECT author_id, author_name FROM board_posts WHERE id=$1', [leaverPost]), { author_id: null, author_name: '탈퇴한 사용자' });
  check('탈퇴: 댓글도 남고 이름이 바뀜', await one('SELECT author_id, author_name FROM board_comments WHERE id=$1', [leaverComment]), { author_id: null, author_name: '탈퇴한 사용자' });
  check('탈퇴자의 알림·읽음은 사라짐', (await one('SELECT (SELECT count(*) FROM notifications WHERE recipient_user_id=$1)::int + (SELECT count(*) FROM board_post_reads WHERE user_id=$1)::int AS n', [u.leaver])).n, 0);
  check('탈퇴자 댓글: 사장만 지울 수 있음', [await rpc(u.manager, 'delete_board_comment($1)', [leaverComment]), await rpc(u.owner, 'delete_board_comment($1)', [leaverComment])], ['BOARD_FORBIDDEN', '']);
  check('탈퇴자 글: 사장이 지움', await rpc(u.owner, 'delete_board_post($1)', [leaverPost]), { photo_paths: [] });

  // ── 댓글 ──
  check('못 보는 글에는 댓글도 못 닮', await comment(u.staff, privateSuggest, '저도요'), 'BOARD_POST_NOT_FOUND');
  check('빈 댓글', await comment(u.owner, privateSuggest, '  '), 'BOARD_INVALID');
  const top = await comment(u.manager, privateSuggest, '금요일부터 한 명 더 넣을게요');
  check('댓글 알림: 글쓴이에게', await commentNotified(top), ['part:board_comment']);
  const retryId = newId();
  const reply1 = await comment(u.part, privateSuggest, '고마워요', top, retryId);
  check('같은 댓글 ID로 다시 보내면 한 번만', [await comment(u.part, privateSuggest, '고마워요', top, retryId), (await one('SELECT count(*)::int AS n FROM board_comments WHERE id=$1', [retryId])).n], [reply1, 1]);
  check('남의 댓글 ID는 못 씀', await comment(u.owner, privateSuggest, '가로채기', null, retryId), 'BOARD_INVALID');
  check('답글 알림: 그 댓글 쓴 사람에게만', await commentNotified(reply1), ['manager:board_reply']);
  const reply2 = await comment(u.owner, privateSuggest, '저도 봤어요', reply1);
  check('답글의 답글: 같은 줄, @이름', await one('SELECT parent_id, mention_name FROM board_comments WHERE id=$1', [reply2]), { parent_id: top, mention_name: '직원-part' });
  check('답글의 답글 알림: 답한 그 사람에게만', await commentNotified(reply2), ['part:board_reply']);
  const self = await comment(u.part, privateSuggest, '제 글에 제가');
  check('내 글에 내가 단 댓글은 알림 없음', await commentNotified(self), []);
  await db.query(`INSERT INTO notification_user_settings VALUES ($1,$2,'board_comment',false)`, [s.main, u.staff]);
  const muted = await comment(u.part, changePost, '필터 어디 있어요?');
  check('댓글 알림을 꺼 둔 글쓴이에게는 안 감', await commentNotified(muted), []);
  check('없는 댓글에 답글', await comment(u.part, changePost, '어?', newId()), 'BOARD_COMMENT_NOT_FOUND');
  check('다른 글의 댓글에 답글', await comment(u.part, changePost, '어?', top), 'BOARD_COMMENT_NOT_FOUND');
  const tree = (await get(u.part, privateSuggest)).comments;
  check('댓글 묶음 모양', tree.map(c => [c.body, c.replies.map(r => [r.body, r.mention_name])]),
    [['금요일부터 한 명 더 넣을게요', [['고마워요', null], ['저도 봤어요', '직원-part']]], ['제 글에 제가', []]]);
  check('댓글 수(목록)', (await list(u.part)).posts.find(p => p.id === privateSuggest).comment_count, 4);
  // 고치기·지우기·숨기기
  check('남의 댓글은 못 고침', await rpc(u.owner, `update_board_comment($1,'바꿈')`, [reply1]), 'BOARD_FORBIDDEN');
  check('내 댓글 고침', [await rpc(u.part, `update_board_comment($1,'정말 고마워요')`, [reply1]), (await one('SELECT body FROM board_comments WHERE id=$1', [reply1])).body], ['', '정말 고마워요']);
  check('남의 댓글은 못 지움(점장)', await rpc(u.manager, 'delete_board_comment($1)', [reply1]), 'BOARD_FORBIDDEN');
  check('파트는 댓글을 못 숨김', await rpc(u.part, 'set_board_comment_hidden($1,true)', [top]), 'BOARD_FORBIDDEN');
  check('답글 달린 댓글을 지우면 자리만 남고 본문은 안 나감', [await rpc(u.manager, 'delete_board_comment($1)', [top]),
    (await get(u.part, privateSuggest)).comments[0]].map(x => (x && x.state ? [x.state, x.body ?? null, x.replies.length] : x)), ['', ['deleted', null, 2]]);
  check('지운 댓글의 알림은 사라짐', await commentNotified(top), []);
  check('지운 댓글에는 답글을 못 닮', await comment(u.part, privateSuggest, '어?', top), 'BOARD_COMMENT_NOT_FOUND');
  check('답글 없는 댓글을 지우면 사라짐', [await rpc(u.part, 'delete_board_comment($1)', [self]), (await get(u.part, privateSuggest)).comments.length], ['', 1]);
  // 숨긴 댓글: 답글이 없으면 남에게 안 보이고, 글쓴이·사장·점장에게는 표시와 함께 보인다.
  const lone = await comment(u.part2, changePost, '필터 얼마예요?');
  check('사장이 댓글 숨김', await rpc(u.owner, 'set_board_comment_hidden($1,true)', [lone]), '');
  const bodies = async user => (await get(user, changePost)).comments.map(c => c.state === 'visible' ? `${c.body}${c.hidden ? '(숨김)' : ''}` : c.state);
  check('숨긴 댓글: 다른 직원에게 안 보임', (await bodies(u.part)).includes('필터 얼마예요?'), false);
  check('숨긴 댓글: 글쓴이·점장에게 보임', [(await bodies(u.part2)).includes('필터 얼마예요?(숨김)'), (await bodies(u.manager)).includes('필터 얼마예요?(숨김)')], [true, true]);
  check('남이 숨긴 댓글에는 답글을 못 닮', await comment(u.part, changePost, '어?', lone), 'BOARD_COMMENT_NOT_FOUND');
  await comment(u.manager, changePost, '개인 거래는 여기서 하지 말아 주세요', lone);
  check('숨긴 댓글에 답글이 있으면 남에게는 자리만', (await get(u.part, changePost)).comments.filter(c => c.state === 'hidden').map(c => [c.body ?? null, c.replies.length]), [[null, 1]]);
  check('댓글 되돌리기', [await rpc(u.manager, 'set_board_comment_hidden($1,false)', [lone]), (await bodies(u.part)).includes('필터 얼마예요?')], ['', true]);
  // 댓글 허용을 끈 공지
  const [quiet] = await post(u.owner, { kind: 'notice', title: '댓글 없는 공지', allowComments: false });
  check('댓글 허용을 끈 공지', [(await get(u.staff, quiet)).can_comment, await comment(u.staff, quiet, '네')], [false, 'BOARD_COMMENTS_CLOSED']);

  // ── 알림 줄 보호(RLS·트리거) ──
  const mine = user => as(user, `SELECT category FROM notifications WHERE store_id=$1 ORDER BY category`, [s.main]).then(r => r.rows.map(x => x.category));
  const boardRows = async user => (await mine(user)).filter(c => c === 'board').length;
  check('게시판 알림은 받는 사람 본인 것만 보임', [await boardRows(u.part), (await one(`SELECT count(*)::int AS n FROM notifications WHERE category='board' AND recipient_user_id=$1 AND store_id=$2`, [u.part, s.main])).n].every((n, _, all) => n === all[0] && n > 0), true);
  check('다른 종류 알림은 지금처럼 매장 사람에게 보임', (await mine(u.part2)).includes('stock'), true);
  check('퇴사자에게는 아무 알림도 안 보임', await mine(u.resigned), []);
  const target = (await one(`SELECT id FROM notifications WHERE category='board' AND recipient_user_id=$1 AND store_id=$2 LIMIT 1`, [u.part, s.main])).id;
  check('남의 게시판 알림은 읽음으로 못 바꿈', (await as(u.part2, 'UPDATE notifications SET is_read=true WHERE id=$1 RETURNING id', [target])).rows, []);
  check('내 알림 읽음 처리', (await as(u.part, 'UPDATE notifications SET is_read=true WHERE id=$1 RETURNING id', [target])).rows.length, 1);
  const denied = (user, sql, params) => as(user, sql, params).then(() => 'ok', e => String(e.message));
  check('클라이언트는 게시판 알림 내용을 못 고침', await denied(u.part, `UPDATE notifications SET title='가짜' WHERE id=$1`, [target]), 'NOTIFICATION_SERVER_OWNED');
  check('클라이언트는 게시판 알림을 못 지움', await denied(u.part, 'DELETE FROM notifications WHERE id=$1', [target]), 'NOTIFICATION_SERVER_OWNED');
  check('클라이언트는 게시판 알림을 못 만듦', await denied(u.part, `INSERT INTO notifications(store_id,category,type,title,message,dedupe_key,recipient_user_id,board_post_id)
    VALUES ($1,'board','board_notice','가짜','가짜','QA-fake',$2,$3)`, [s.main, u.part, partNotice]), 'NOTIFICATION_SERVER_OWNED');
  check('다른 알림을 게시판 알림으로 못 바꿈', await denied(u.part, `UPDATE notifications SET category='board', recipient_user_id=$1, board_post_id=$2 WHERE dedupe_key='QA-BOARD-stock'`, [u.part, partNotice]), 'NOTIFICATION_SERVER_OWNED');
  check('다른 종류 알림 쓰기는 지금처럼 됨', await denied(u.part, `INSERT INTO notifications(store_id,category,type,title,message,dedupe_key) VALUES ($1,'stock','low_stock','재고','부족','QA-BOARD-stock-2')`, [s.main]), 'ok');
  check('알림 설정에 게시판 종류를 저장할 수 있음', await db.query(`INSERT INTO notification_user_settings VALUES ($1,$2,'board_change',false),($1,$2,'board_suggest',true)`, [s.main, u.owner]).then(() => 'ok'), 'ok');

  // ── 사진 ──
  const can = (user, path, mode) => rpc(user, 'board_photo_object_access($1,$2)', [path, mode]);
  check('퇴사자는 사진 자리를 못 잡음', await rpc(u.resigned, 'reserve_board_photos($1,2)', [s.main]), 'BOARD_ACCESS_DENIED');
  check('11장은 못 잡음', await rpc(u.part, 'reserve_board_photos($1,11)', [s.main]), 'BOARD_PHOTO_LIMIT');
  const reserved = await rpc(u.part, 'reserve_board_photos($1,3)', [s.main]);
  const paths = reserved.photos.map(p => p.path);
  check('경로는 서버가 정한 <묶음>/<사진>.jpg', paths.every(p => p.startsWith(`${reserved.set_id}/`) && /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.jpg$/.test(p)), true);
  check('자리 잡은 본인만 올릴 수 있음', [await can(u.part, paths[0], 'write'), await can(u.part2, paths[0], 'write'), await can(u.owner, paths[0], 'write')], [true, false, false]);
  check('붙이기 전에는 남이 못 봄', [await can(u.part, paths[0], 'read'), await can(u.owner, paths[0], 'read')], [true, false]);
  check('이상한 경로는 거절', [await can(u.part, `${reserved.set_id}/../x.jpg`, 'read'), await can(u.part, 'x', 'write'), await can(u.part, paths[0], 'everything')], [false, false, false]);
  const upload = (user, path) => denied(user, `INSERT INTO storage.objects(bucket_id,name) VALUES ('board-photos',$1)`, [path]);
  check('버킷 정책: 본인은 올림, 남과 로그인 안 한 사람은 거절', [await upload(u.part, paths[0]), await upload(u.part, paths[1]), /row-level security/.test(await upload(u.part2, paths[2])), /row-level security/.test(await upload(null, paths[2]))], ['ok', 'ok', true, true]);
  check('남의 사진 묶음으로는 글을 못 올림', await post(u.part2, { kind: 'suggest', title: '가로채기', photoSet: reserved.set_id }), 'BOARD_INVALID');
  const [photoPost] = await post(u.part, { kind: 'suggest', title: '사진 건의', adminOnly: true, photoSet: reserved.set_id });
  check('올라온 파일만 붙음(2장)', (await get(u.part, photoPost)).photos.map(p => p.path), paths.slice(0, 2));
  check('목록의 사진 수·첫 사진', (await list(u.part)).posts.filter(p => p.id === photoPost).map(p => [p.photo_count, p.first_photo_path]), [[2, paths[0]]]);
  check('사진 읽기: 글을 볼 수 있는 사람만', [await can(u.part, paths[0], 'read'), await can(u.owner, paths[0], 'read'), await can(u.manager, paths[0], 'read'), await can(u.staff, paths[0], 'read'), await can(u.outside, paths[0], 'read')], [true, true, true, false, false]);
  const visibleObjects = user => as(user, `SELECT count(*)::int AS n FROM storage.objects WHERE bucket_id='board-photos'`).then(r => r.rows[0].n);
  check('버킷 정책: 볼 수 있는 사람에게만 파일이 보임', [await visibleObjects(u.owner), await visibleObjects(u.staff), await visibleObjects(null)], [2, 0, 0]);
  check('붙은 뒤에는 덮어쓰거나 지울 수 없음', [await can(u.part, paths[0], 'write'), await can(u.part, paths[0], 'remove')], [false, false]);
  check('이미 붙은 묶음은 다시 못 씀', await post(u.part, { title: '재사용', photoSet: reserved.set_id }), 'BOARD_INVALID');
  check('글을 지우면 치울 경로를 돌려줌', (await rpc(u.part, 'delete_board_post($1)', [photoPost])).photo_paths.sort(), paths.slice(0, 2).sort());
  check('지운 사람만 파일을 치울 수 있고, 아무도 더 못 봄', [await can(u.part, paths[0], 'remove'), await can(u.owner, paths[0], 'remove'), await can(u.owner, paths[0], 'read')], [true, false, false]);
  check('버킷 정책: 지운 사람이 파일 삭제', (await as(u.part, `DELETE FROM storage.objects WHERE bucket_id='board-photos' RETURNING name`)).rows.length, 2);
  // 여러 매장 공지가 사진 묶음을 같이 쓰면, 한 곳의 글을 지워도 다른 곳 글의 사진은 남는다.
  const shared = await rpc(u.owner, 'reserve_board_photos($1,1)', [s.main]);
  await upload(u.owner, shared.photos[0].path);
  const pair = await post(u.owner, { kind: 'notice', title: '사진 공지', stores: [s.main, s.second], photoSet: shared.set_id });
  check('두 매장 글이 같은 사진을 봄', [(await get(u.staff, pair[0])).photos.length, (await get(u.manager, pair[1])).photos.length], [1, 1]);
  const mainOfPair = (await one('SELECT id FROM board_posts WHERE id = ANY($1::uuid[]) AND store_id=$2', [arr(pair), s.main])).id;
  check('한 곳만 지우면 사진은 그대로', (await rpc(u.owner, 'delete_board_post($1)', [mainOfPair])).photo_paths, []);
  check('2호점 파트는 계속 봄, 본점만 있는 정규직은 못 봄', [await can(u.part, shared.photos[0].path, 'read'), await can(u.staff, shared.photos[0].path, 'read')], [true, false]);

  // ── 푸시 토큰 ──
  const tokenA = 'ExponentPushToken[QA-board-AAAAAAAAAAAAAAAAAAAA]';
  const tokenB = 'ExponentPushToken[QA-board-BBBBBBBBBBBBBBBBBBBB]';
  check('로그인 안 하면 토큰 등록 못 함', /permission denied/.test(await rpc(null, 'register_push_token($1,$2)', [tokenA, 'ios'])), true);
  check('이상한 토큰 거절', [await rpc(u.part, 'register_push_token($1,$2)', ['abc', 'ios']), await rpc(u.part, 'register_push_token($1,$2)', [tokenA, 'web'])], ['PUSH_TOKEN_INVALID', 'PUSH_TOKEN_INVALID']);
  await rpc(u.staff, 'register_push_token($1,$2)', [tokenA, 'ios']);
  await rpc(u.part, 'register_push_token($1,$2)', [tokenA, 'ios']);
  await rpc(u.manager, 'register_push_token($1,$2)', [tokenB, 'android']);
  check('같은 기기에서 다른 계정으로 로그인하면 주인이 바뀜', await rows('SELECT user_id, platform FROM push_tokens ORDER BY token'), [{ user_id: u.part, platform: 'ios' }, { user_id: u.manager, platform: 'android' }]);
  check('남의 토큰은 해제 못 함', [await rpc(u.staff, 'unregister_push_token($1)', [tokenA]), (await one('SELECT count(*)::int AS n FROM push_tokens')).n], ['', 2]);
  check('클라이언트는 발송용 함수를 못 부름', /permission denied/.test(await rpc(u.owner, 'claim_board_push($1,$2::uuid[],NULL)', [u.owner, arr([partNotice])])), true);
  const claim = (actor, posts, commentId = null) => rows('SELECT token, title, body, store_name, kind FROM claim_board_push($1,$2::uuid[],$3) ORDER BY token', [actor, arr(posts), commentId]);
  const [pushNotice] = await post(u.owner, { kind: 'notice', title: '푸시 공지' });
  check('글쓴이가 아니면 가져갈 줄이 없음', await claim(u.staff, [pushNotice]), []);
  check('글쓴이: 받는 사람 기기마다 한 줄', await claim(u.owner, [pushNotice]),
    [{ token: tokenA, title: '새 공지가 올라왔어요', body: '푸시 공지', store_name: 'QA-BOARD-본점', kind: 'board_notice' },
      { token: tokenB, title: '새 공지가 올라왔어요', body: '푸시 공지', store_name: 'QA-BOARD-본점', kind: 'board_notice' }]);
  check('두 번째는 빈손(같은 알림이 두 번 안 감)', await claim(u.owner, [pushNotice]), []);
  check('토큰이 없는 사람의 줄도 한 번에 가져감', (await one('SELECT count(*)::int AS n FROM notifications WHERE board_post_id=$1 AND push_claimed_at IS NULL', [pushNotice])).n, 0);
  const pushComment = await comment(u.part2, pushNotice, '확인했어요');
  check('댓글 푸시: 글쓴이는 토큰이 없어 줄이 없음', await claim(u.part2, [], pushComment), []);
  const pushReply = await comment(u.part, pushNotice, '저도요', pushComment);
  await rpc(u.part2, 'register_push_token($1,$2)', ['ExponentPushToken[QA-board-CCCC]', 'ios']);
  check('답글 푸시: 남이 부르면 빈손, 쓴 사람이 부르면 한 줄', [await claim(u.owner, [], pushReply), (await claim(u.part, [], pushReply)).map(r => [r.token, r.title, r.kind])],
    [[], [['ExponentPushToken[QA-board-CCCC]', '직원-part님이 답글을 남겼어요', 'board_reply']]]);
  // 댓글을 단 글이 지워지거나 숨겨지면 그 댓글의 푸시도 나가지 않는다.
  const [goneTalk] = await post(u.part, { kind: 'free', title: '곧 지울 글' });
  const goneComment = await comment(u.staff, goneTalk, '댓글');
  await rpc(u.part, 'register_push_token($1,$2)', ['ExponentPushToken[QA-board-DDDD]', 'ios']);
  await rpc(u.owner, 'set_board_post_hidden($1,true)', [goneTalk]);
  check('숨긴 글의 댓글 푸시는 빈손', await claim(u.staff, [], goneComment), []);
  await rpc(u.part, 'unregister_push_token($1)', ['ExponentPushToken[QA-board-DDDD]']);
  check('오래된 알림은 푸시로 안 보냄', await db.query(`UPDATE notifications SET push_claimed_at=NULL, created_at=now()-interval '1 hour' WHERE board_post_id=$1`, [pushNotice]).then(() => claim(u.owner, [pushNotice])), []);
  check('받지 못하는 토큰 치우기', [(await one('SELECT prune_push_tokens($1::text[]) AS n', [arr([`"${tokenA}"`, '"none"'])])).n, (await one('SELECT count(*)::int AS n FROM push_tokens')).n], [1, 2]);
  check('본인 토큰 해제', [await rpc(u.manager, 'unregister_push_token($1)', [tokenB]), (await one('SELECT count(*)::int AS n FROM push_tokens')).n], ['', 1]);
  await db.query('DELETE FROM auth.users WHERE id=$1', [u.part2]);
  check('탈퇴하면 토큰도 사라짐', (await one('SELECT count(*)::int AS n FROM push_tokens')).n, 0);

  console.log(`store board SQL: ${checks} checks passed`);
} finally { await db.close(); }
