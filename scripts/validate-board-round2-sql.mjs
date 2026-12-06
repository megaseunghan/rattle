// 로컬 PGlite 전용(원격·자격증명·네트워크 없음). QA-BOARD2-20261206, 가상 계정·매장만 사용.
// 20261205150000_store_board + 20261205151000_push_tokens + 20261206200000_board_mentions_reports(두 번 적용):
// 댓글 @태그, 신고, 자동 처리, 운영자 조치, 쓰기 제한, 신고 파기, 운영 스크립트(supabase/operations/board-moderation.sql).
// 축약 스키마 검사라 실제 원격 정책 전부·Storage API 동작·다중 연결 경합·실제 푸시 발송·pg_cron 예약은 보증하지 않는다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const { PGlite } = await import(process.env.RATTLE_PGLITE_MODULE ?? '@electric-sql/pglite');
const db = new PGlite();
const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const u = { owner: id(1), manager: id(2), staff: id(3), part: id(4), part2: id(5), resigned: id(6), pending: id(7), outside: id(8), leaver: id(9),
  gone: id(20), gone2: id(21), blocked: id(22) };
for (let i = 1; i <= 11; i++) u[`x${i}`] = id(30 + i);
const s = { main: id(11), second: id(12), deleted: id(13) };
const names = { owner: 'QA-owner', outside: 'QA-outside', gone: '갑', gone2: '아주아주긴이름의직원', blocked: '을' };
const name = k => names[k] ?? `직원-${k}`;
let checks = 0;
const check = (label, actual, expected) => { assert.deepEqual(actual, expected, label); checks++; };
async function as(user, sql, params = []) {
  await db.exec(user ? 'SET ROLE authenticated' : 'SET ROLE anon');
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [user ?? '']);
  try { return await db.query(sql, params); } finally { await db.exec('RESET ROLE'); }
}
/** RPC 한 번. 성공하면 값, 실패하면 오류 문구(고정 코드)를 돌려준다. */
const rpc = (user, call, params = []) => as(user, `SELECT ${call} AS r`, params).then(r => r.rows[0].r, e => String(e.message));
/** 운영자(SQL 편집기 = 소유자 역할)로 한 번. */
const su = (call, params = []) => db.query(`SELECT ${call} AS r`, params).then(r => r.rows[0].r, e => String(e.message));
const one = (sql, params = []) => db.query(sql, params).then(r => r.rows[0]);
const rows = (sql, params = []) => db.query(sql, params).then(r => r.rows);
const count = (sql, params = []) => one(`SELECT count(*)::int AS n FROM ${sql}`, params).then(r => r.n);
let seq = 1000;
const newId = () => id(++seq);
const arr = list => `{${list.join(',')}}`;
const who = uid => (uid === null ? null : Object.keys(u).find(k => u[k] === uid) ?? uid);
async function post(user, opts = {}) {
  const result = await rpc(user, 'create_board_posts($1,$2::uuid[],$3,$4,$5,$6,$7,$8,$9,$10,$11)', [opts.request ?? newId(), arr(opts.stores ?? [s.main]),
    opts.kind ?? 'free', opts.title ?? '제목', opts.body ?? '본문', opts.audience ?? 'all', opts.pinned ?? false, opts.must ?? false,
    opts.adminOnly ?? false, opts.allowComments ?? true, opts.photoSet ?? null]);
  return typeof result === 'string' ? result : result.post_ids;
}
const list = (user, store = s.main) => rpc(user, 'list_board_posts($1,NULL,NULL,50)', [store]);
const titles = async user => { const r = await list(user); return typeof r === 'string' ? r : [...r.pinned, ...r.posts].map(p => p.title); };
const get = (user, postId, mark = false) => rpc(user, 'get_board_post($1,$2)', [postId, mark]);
/** body 안 '@이름'의 첫 자리(코드 포인트). */
const at = (body, k) => { const i = body.indexOf(`@${name(k)}`); assert.ok(i >= 0, `${k} in ${body}`); return Array.from(body.slice(0, i)).length; };
const tag = (body, ...keys) => keys.map(k => ({ user_id: u[k], start: at(body, k) }));
/** mentions를 주지 않으면 예전 앱처럼 4칸 이름 붙은 호출. */
async function comment(user, postId, body, { replyTo = null, mentions, commentId = newId() } = {}) {
  const r = mentions === undefined
    ? await rpc(user, 'create_board_comment(p_id => $1, p_post_id => $2, p_body => $3, p_reply_to => $4)', [commentId, postId, body, replyTo])
    : await rpc(user, 'create_board_comment($1,$2,$3,$4,$5::jsonb)', [commentId, postId, body, replyTo, JSON.stringify(mentions)]);
  return typeof r === 'string' ? r : r.id;
}
const edit = (user, commentId, body, mentions) => (mentions === undefined
  ? rpc(user, 'update_board_comment(p_comment_id => $1, p_body => $2)', [commentId, body])
  : rpc(user, 'update_board_comment($1,$2,$3::jsonb)', [commentId, body, JSON.stringify(mentions)]));
const notified = commentId => rows('SELECT recipient_user_id AS u, type FROM notifications WHERE board_comment_id=$1', [commentId])
  .then(r => r.map(x => `${who(x.u)}:${x.type}`).sort());
const findComment = (tree, cid) => { for (const c of tree) { if (c.id === cid) return c; for (const r of c.replies ?? []) if (r.id === cid) return r; } return null; };
const mentionsOf = async (user, postId, cid) => findComment((await get(user, postId)).comments, cid)?.mentions?.map(m => [who(m.user_id), m.name, m.start]);
const bodyOf = cid => one('SELECT body FROM board_comments WHERE id=$1', [cid]).then(r => r.body);
const report = (user, postId, commentId, reason, detail = null) => rpc(user, 'report_board_content($1,$2,$3,$4)', [postId, commentId, reason, detail]);
const reportRows = postId => rows(`SELECT reporter_id, comment_id, status, resolution FROM board_reports WHERE post_id=$1 ORDER BY created_at, reporter_id`, [postId])
  .then(r => r.map(x => [who(x.reporter_id), x.comment_id === null ? 'post' : 'comment', x.status, x.resolution]));
const reportId = (user, postId, commentId = null) => one(`SELECT id FROM board_reports WHERE reporter_id=$1 AND post_id=$2 AND comment_id IS NOT DISTINCT FROM $3::uuid`,
  [u[user], postId, commentId]).then(r => r.id);
const reportNotified = (postId, commentId = null) => rows(`SELECT recipient_user_id AS u FROM notifications WHERE type='board_report' AND board_post_id=$1
  AND board_comment_id IS NOT DISTINCT FROM $2::uuid`, [postId, commentId]).then(r => r.map(x => who(x.u)).sort());

const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const board = await read('../supabase/migrations/20261205150000_store_board.sql');
const push = await read('../supabase/migrations/20261205151000_push_tokens.sql');
const round2 = await read('../supabase/migrations/20261206200000_board_mentions_reports.sql');
const ops = await read('../supabase/operations/board-moderation.sql');
try {
  // 선행 마이그레이션의 축약본(validate-store-board-sql.mjs와 같은 스텁).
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
    GRANT SELECT, INSERT, UPDATE, DELETE ON notifications TO authenticated;
    CREATE TABLE notification_user_settings(store_id uuid NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
      setting_key text NOT NULL CHECK (setting_key IN ('stock_low','attendance','member_requests')), enabled boolean NOT NULL,
      PRIMARY KEY(store_id,user_id,setting_key));
    CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text NOT NULL, name text NOT NULL, UNIQUE(bucket_id,name));
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO anon, authenticated;`);
  for (const [k, uid] of Object.entries(u)) await db.query(`INSERT INTO auth.users VALUES ($1,$2)`, [uid, JSON.stringify({ full_name: `QA-${k}` })]);
  await db.query(`INSERT INTO stores VALUES ($1,$2,'QA-BOARD2-본점',NULL),($3,$2,'QA-BOARD2-2호점',NULL),($4,$2,'QA-BOARD2-삭제대기',now())`, [s.main, u.owner, s.second, s.deleted]);
  const people = [['manager', 'regular', true, 'approved'], ['staff', 'regular', true, 'approved'], ['part', 'part_time', true, 'approved'],
    ['part2', 'part_time', true, 'approved'], ['resigned', 'regular', false, 'approved'], ['pending', 'regular', true, 'pending'],
    ['leaver', 'part_time', true, 'approved'], ['gone', 'regular', true, 'approved'], ['gone2', 'regular', true, 'approved'],
    ['blocked', 'regular', true, 'approved'], ...Array.from({ length: 11 }, (_, i) => [`x${i + 1}`, 'regular', true, 'approved'])];
  for (const [k, type, active, status] of people) {
    await db.query(`INSERT INTO store_members(store_id,user_id,status,applicant_name) VALUES ($1,$2,$3,$4)`, [s.main, u[k], status, `신청-${k}`]);
    await db.query(`INSERT INTO employees(store_id,name,user_id,is_active,employment_type) VALUES ($1,$2,$3,$4,$5)`, [s.main, name(k), u[k], active, type]);
  }
  await db.query(`INSERT INTO private.store_managers SELECT $1, m.id, e.id, $2 FROM store_members m JOIN employees e ON e.store_id=m.store_id AND e.user_id=m.user_id
    WHERE m.store_id=$1 AND m.user_id=$2`, [s.main, u.manager]);
  // 2호점: 파트(여러 매장 공지 신고용).
  await db.query(`INSERT INTO store_members(store_id,user_id,status,applicant_name) VALUES ($1,$2,'approved','신청-part')`, [s.second, u.part]);
  await db.query(`INSERT INTO employees(store_id,name,user_id,is_active,employment_type) VALUES ($1,'직원-part',$2,true,'part_time')`, [s.second, u.part]);

  await db.exec(board); await db.exec(push);
  // 새 파일은 두 번(재실행 안전). 사이에 자료가 있어도 된다.
  await db.exec(round2);
  const [seedPost] = await post(u.staff, { title: '재실행 전 글' });
  await comment(u.part, seedPost, '재실행 전 댓글', { mentions: [] });
  await db.exec(round2);
  check('재실행: 자료가 남음', await count('board_comments WHERE post_id=$1', [seedPost]), 1);

  // ── 권한·함수 속성 ──
  const fns = await rows(`SELECT p.oid::regprocedure::text AS sig, n.nspname, p.proname, p.prosecdef, p.proconfig,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth, has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
      has_function_privilege('service_role', p.oid, 'EXECUTE') AS service
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE (n.nspname='public' AND (p.proname ~ 'board' OR p.proname ~ 'push_token')) OR (n.nspname='private' AND p.proname ~ 'board') ORDER BY 1`);
  const clientRpcs = ['list_board_posts', 'get_board_summary', 'get_board_post', 'get_board_post_readers', 'confirm_board_post', 'reserve_board_photos',
    'create_board_posts', 'update_board_post', 'delete_board_post', 'set_board_post_hidden', 'create_board_comment', 'update_board_comment',
    'delete_board_comment', 'set_board_comment_hidden', 'register_push_token', 'unregister_push_token', 'board_photo_object_access',
    'list_board_mention_candidates', 'report_board_content', 'get_board_write_block'];
  const serviceRpcs = ['claim_board_push', 'prune_push_tokens'];
  const round2Private = ['board_write_blocked', 'board_apply_mentions', 'board_moderate', 'board_moderation_restore', 'board_set_write_block',
    'board_clear_write_block', 'purge_board_reports', 'guard_board_write_block', 'board_reports_auto_resolve'];
  for (const f of fns) {
    check(`${f.sig}: anon은 실행 못 함`, f.anon, false);
    if (f.nspname === 'public' && clientRpcs.includes(f.proname)) check(`${f.sig}: 로그인 사용자만 실행`, [f.auth, f.service], [true, false]);
    else if (serviceRpcs.includes(f.proname)) check(`${f.sig}: 서버만 실행`, [f.auth, f.service], [false, true]);
    else check(`${f.sig}: 클라이언트·서버 역할 모두 직접 실행 못 함`, [f.auth, f.service], [false, false]);
    check(`${f.sig}: search_path 고정`, (f.proconfig ?? []).some(c => c.startsWith('search_path=pg_catalog')), true);
  }
  check('2차 안쪽 함수가 모두 있음', round2Private.every(n => fns.some(f => f.proname === n)), true);
  check('RPC 개수', fns.filter(f => f.nspname === 'public' && [...clientRpcs, ...serviceRpcs].includes(f.proname)).length, clientRpcs.length + serviceRpcs.length);
  check('예전 시그니처가 남지 않음(오버로드 없음)', (await rows(`SELECT p.oid::regprocedure::text AS sig FROM pg_proc p
    WHERE p.proname IN ('create_board_comment','update_board_comment') ORDER BY 1`)).map(r => r.sig),
  ['create_board_comment(uuid,uuid,text,uuid,jsonb)', 'update_board_comment(uuid,text,jsonb)']);
  check('운영자 board_moderate도 새 시그니처 하나', (await rows(`SELECT p.oid::regprocedure::text AS sig FROM pg_proc p WHERE p.proname='board_moderate'`)).map(r => r.sig),
    ['private.board_moderate(uuid,text,text,boolean)']);
  check('update_board_comment는 create_board_comment와 같은 글 단위 공유 잠금을 먼저 잡음',
    /pg_advisory_xact_lock_shared\(hashtextextended\('board_post_row:'/.test((await one(`SELECT pg_get_functiondef('public.update_board_comment(uuid,text,jsonb)'::regprocedure) AS d`)).d), true);
  for (const table of ['board_comment_mentions', 'board_reports', 'board_write_blocks']) {
    check(`${table}: RLS 켜짐·정책 없음·클라이언트 권한 없음`, await one(`SELECT c.relrowsecurity AS rls,
        (SELECT count(*)::int FROM pg_policies WHERE schemaname='public' AND tablename=$2) AS policies,
        has_table_privilege('authenticated',$1::regclass,'SELECT,INSERT,UPDATE,DELETE') AS auth,
        has_table_privilege('anon',$1::regclass,'SELECT,INSERT,UPDATE,DELETE') AS anon FROM pg_class c WHERE c.oid=$1::regclass`, [`public.${table}`, table]),
    { rls: true, policies: 0, auth: false, anon: false });
  }
  check('신고 목록 뷰: 어느 역할도 못 읽음', await one(`SELECT has_table_privilege('anon','private.board_report_queue','SELECT') AS anon,
    has_table_privilege('authenticated','private.board_report_queue','SELECT') AS auth, has_table_privilege('service_role','private.board_report_queue','SELECT') AS service`),
  { anon: false, auth: false, service: false });
  check('댓글 본문 제약은 1100자 하나', (await rows(`SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conrelid='public.board_comments'::regclass
    AND contype='c' AND pg_get_constraintdef(oid) ~ 'char_length\\(body\\)'`)).map(r => /1100/.test(r.d)), [true]);
  check('로그인 안 함: 새 RPC 실행 권한 없음', /permission denied/.test(await rpc(null, 'get_board_write_block()')), true);
  check('로그인 사용자도 운영자 함수는 못 부름', /permission denied/.test(await rpc(u.owner, "private.board_moderate($1,'hide')", [id(999)])), true);
  check('로그인 사용자는 태그·신고 표를 직접 못 읽음', /permission denied/.test(await as(u.owner, 'SELECT * FROM board_reports').then(() => 'ok', e => String(e.message))), true);

  // ── 예전 앱 호출 호환 ──
  const [freePost] = await post(u.staff, { title: '자유 글', body: '본문' });
  const oldTop = newId();
  check('예전 앱: 4칸 이름 붙은 호출', await rpc(u.part, 'create_board_comment(p_id => $1, p_post_id => $2, p_body => $3, p_reply_to => $4)',
    [oldTop, freePost, '예전 앱 댓글', null]), { id: oldTop, reused: false });
  check('예전 앱: 위치 인자 4칸 호출(재시도)', await rpc(u.part, 'create_board_comment($1,$2,$3,$4)', [oldTop, freePost, '예전 앱 댓글', null]), { id: oldTop, reused: true });
  check('예전 앱: 2칸 고치기', [await edit(u.part, oldTop, '예전 앱 댓글(고침)'), await bodyOf(oldTop)], ['', '예전 앱 댓글(고침)']);
  check('예전 앱 댓글: mentions 빈 배열', await mentionsOf(u.part, freePost, oldTop), []);
  check('예전 앱 댓글: 기존 알림 그대로', await notified(oldTop), ['staff:board_comment']);

  // ── 태그 후보 ──
  const cands = (user, postId) => rpc(user, 'list_board_mention_candidates($1)', [postId]);
  const candKeys = async (user, postId) => { const r = await cands(user, postId); return typeof r === 'string' ? r : r.map(c => who(c.user_id)); };
  const mainPeople = ['owner', 'manager', 'staff', 'part', 'part2', 'leaver', 'gone', 'gone2', 'blocked', ...Array.from({ length: 11 }, (_, i) => `x${i + 1}`)];
  const byName = keys => [...keys].sort((a, b) => (name(a) < name(b) ? -1 : name(a) > name(b) ? 1 : 0));
  check('후보: 본인·퇴사·대기·외부인 빼고 이름순', await candKeys(u.part, freePost), byName(mainPeople.filter(k => k !== 'part')));
  const partCands = await cands(u.part, freePost);
  check('후보: 이름·역할', ['owner', 'manager', 'staff', 'part2'].map(k => partCands.find(c => c.user_id === u[k])).map(c => [c.name, c.role]),
    [['QA-owner', 'owner'], ['직원-manager', 'manager'], ['직원-staff', 'employee'], ['직원-part2', 'part_timer']]);
  const [privateSuggest] = await post(u.part, { kind: 'suggest', title: '사장·점장만 건의', adminOnly: true });
  check("후보: '사장·점장만 보기' 건의는 사장·점장(+글쓴이)", [await candKeys(u.part, privateSuggest), await candKeys(u.manager, privateSuggest)],
    [['owner', 'manager'], ['owner', 'part']]);
  const [partNotice] = await post(u.manager, { kind: 'notice', title: '파트 공지', audience: 'part_timer' });
  check('후보: 파트타이머만 공지는 그 범위 + 글쓴이', await candKeys(u.owner, partNotice), ['leaver', 'manager', 'part', 'part2']);
  check('후보: 못 보는 사람이 부르면 없는 글', [await candKeys(u.staff, privateSuggest), await candKeys(u.staff, partNotice), await candKeys(u.outside, freePost),
    await candKeys(u.resigned, freePost), await candKeys(u.part, id(998))], Array(5).fill('BOARD_POST_NOT_FOUND'));

  // ── 태그 저장·알림 ──
  await db.query(`INSERT INTO notification_user_settings VALUES ($1,$2,'board_comment',false)`, [s.main, u.x3]);
  const body1 = `@${name('manager')} 확인 부탁해요 @${name('x1')}`;
  const c1 = await comment(u.part, freePost, body1, { mentions: tag(body1, 'manager', 'x1') });
  check('태그 알림: 태그된 사람마다 한 줄 + 기존 댓글 알림', await notified(c1), ['manager:board_mention', 'staff:board_comment', 'x1:board_mention']);
  check('태그 알림 문구·dedupe', await one(`SELECT category, title, message, dedupe_key, board_post_id FROM notifications WHERE board_comment_id=$1 AND recipient_user_id=$2`, [c1, u.manager]),
    { category: 'board', title: '직원-part님이 댓글에서 회원님을 불렀어요', message: body1, dedupe_key: `board:mention:${c1}:${u.manager}`, board_post_id: freePost });
  check('get_board_post 댓글 JSON의 mentions', await mentionsOf(u.staff, freePost, c1), [['manager', '직원-manager', 0], ['x1', '직원-x1', at(body1, 'x1')]]);
  const longBody = `@${name('x2')} ${'가'.repeat(120)}`;
  const cLong = await comment(u.part, freePost, longBody, { mentions: tag(longBody, 'x2') });
  check('태그 알림 내용은 본문 앞 80자', (await one(`SELECT message FROM notifications WHERE board_comment_id=$1 AND type='board_mention'`, [cLong])).message, longBody.slice(0, 80));

  const body2 = `@직원-resigned @직원-pending @QA-outside @직원-part @직원-x2 @직원-x2 @직원-x3 끝`;
  const dup = body2.lastIndexOf('@직원-x2');
  const c2 = await comment(u.part, freePost, body2, { mentions: [...tag(body2, 'resigned', 'pending', 'outside', 'part', 'x2'), { user_id: u.x2, start: dup },
    ...tag(body2, 'x3'), { user_id: u.x4, start: 0 }, { user_id: 'abc', start: 1 }, { user_id: u.x5, start: '3' }, 5, { user_id: id(997), start: 0 }, { start: 2 }] });
  check('퇴사·대기·외부인·본인·같은 사람 두 번·자리 불일치·형식 오류 태그는 조용히 빠짐', await mentionsOf(u.part, freePost, c2),
    [['x2', '직원-x2', at(body2, 'x2')], ['x3', '직원-x3', at(body2, 'x3')]]);
  check("'댓글' 알림을 끈 사람은 태그돼도 알림 없음", await notified(c2), ['staff:board_comment', 'x2:board_mention']);
  check('태그 줄은 받아들인 사람만', await count('board_comment_mentions WHERE comment_id=$1', [c2]), 2);
  const pfx = '@직원-part2 안녕';
  check('이름 앞부분만 맞는 태그는 빠짐(@직원-part2 자리에 직원-part)', await mentionsOf(u.owner, freePost,
    await comment(u.owner, freePost, pfx, { mentions: [{ user_id: u.part, start: 0 }] })), []);
  check('그 자리의 긴 이름 사람은 태그됨', await mentionsOf(u.owner, freePost,
    await comment(u.owner, freePost, pfx, { mentions: [{ user_id: u.part2, start: 0 }] })), [['part2', '직원-part2', 0]]);
  check("조사가 붙은 '@이름님'은 받아들임", await mentionsOf(u.owner, freePost,
    await comment(u.owner, freePost, '@직원-x4님 안녕', { mentions: [{ user_id: u.x4, start: 0 }] })), [['x4', '직원-x4', 0]]);

  const bodyS = '@직원-staff @직원-manager 보세요';
  const cS = await comment(u.part, privateSuggest, bodyS, { mentions: tag(bodyS, 'staff', 'manager') });
  check("'사장·점장만' 건의: 못 보는 직원 태그는 빠짐", [await mentionsOf(u.part, privateSuggest, cS), await notified(cS)], [[['manager', '직원-manager', at(bodyS, 'manager')]], ['manager:board_mention']]);
  const bodyN = '@직원-staff @직원-part2 확인해 주세요';
  const cN = await comment(u.owner, partNotice, bodyN, { mentions: tag(bodyN, 'staff', 'part2') });
  check('좁은 공지: 받는 범위 밖 태그는 빠짐', [await mentionsOf(u.owner, partNotice, cN), await notified(cN)],
    [[['part2', '직원-part2', at(bodyN, 'part2')]], ['manager:board_comment', 'part2:board_mention']]);

  const ten = Array.from({ length: 10 }, (_, i) => `x${i + 1}`);
  const eleven = `${[...ten, 'x11'].map(k => `@${name(k)}`).join(' ')} 모두 봐요`;
  const tooMany = newId();
  check('11명 태그는 BOARD_MENTION_LIMIT, 댓글도 안 생김', [await comment(u.part, freePost, eleven, { mentions: tag(eleven, ...ten, 'x11'), commentId: tooMany }),
    await count('board_comments WHERE id=$1', [tooMany]), await count('notifications WHERE board_comment_id=$1', [tooMany])], ['BOARD_MENTION_LIMIT', 0, 0]);
  const tenBody = `${ten.map(k => `@${name(k)}`).join(' ')} 모두 봐요`;
  const c10 = await comment(u.part, freePost, tenBody, { mentions: tag(tenBody, ...ten) });
  check('10명 태그는 됨(알림 끈 x3 빼고)', [await count('board_comment_mentions WHERE comment_id=$1', [c10]), await notified(c10)],
    [10, ['staff:board_comment', ...ten.filter(k => k !== 'x3').map(k => `${k}:board_mention`)].sort()]);
  check('태그 칸이 배열이 아니거나 30개를 넘으면 BOARD_INVALID', [await comment(u.part, freePost, '안녕', { mentions: { user_id: u.x1 } }),
    await comment(u.part, freePost, '안녕', { mentions: Array(31).fill({ user_id: u.x1, start: 0 }) })], ['BOARD_INVALID', 'BOARD_INVALID']);

  // 글쓴이·답글 대상이 태그돼도 알림은 기존 댓글·답글 알림 한 줄뿐.
  const bodyA = '@직원-staff 봐 주세요';
  const cA = await comment(u.part, freePost, bodyA, { mentions: tag(bodyA, 'staff') });
  check('글쓴이 태그: 댓글 알림 한 줄만(태그는 저장)', [await notified(cA), await mentionsOf(u.part, freePost, cA)], [['staff:board_comment'], [['staff', '직원-staff', 0]]]);
  const top = await comment(u.manager, freePost, '점장 댓글', { mentions: [] });
  const bodyR = '@직원-manager 네 알겠어요';
  const reply = await comment(u.part, freePost, bodyR, { replyTo: top, mentions: tag(bodyR, 'manager') });
  check('답한 댓글 쓴 사람 태그: 답글 알림 한 줄만', await notified(reply), ['manager:board_reply']);
  const bodyRR = '@직원-part @직원-manager 둘 다 봐요';
  const rr = await comment(u.owner, freePost, bodyRR, { replyTo: reply, mentions: tag(bodyRR, 'part', 'manager') });
  check('답글의 답글: 대상(part)은 답글 알림만, 나머지는 태그 알림', await notified(rr), ['manager:board_mention', 'part:board_reply']);
  const cTwice = await comment(u.part, freePost, '@직원-x7 안녕', { mentions: [{ user_id: u.x7, start: 0 }, { user_id: u.x7, start: 0 }] });
  check('같은 사람을 두 번 보내도 한 줄', [await notified(cTwice), await count('board_comment_mentions WHERE comment_id=$1', [cTwice])], [['staff:board_comment', 'x7:board_mention'], 1]);

  // ── 고치기 ──
  const e1 = await comment(u.part, freePost, '@직원-x4 안녕', { mentions: [{ user_id: u.x4, start: 0 }] });
  const e1b = '@직원-x4 @직원-x5 안녕';
  check('고치기: 새로 태그된 사람만 알림', [await edit(u.part, e1, e1b, tag(e1b, 'x4', 'x5')), await notified(e1)],
    ['', ['staff:board_comment', 'x4:board_mention', 'x5:board_mention']]);
  check('고치기: 빈 배열이면 태그가 모두 빠짐', [await edit(u.part, e1, '그냥 안녕', []), await mentionsOf(u.part, freePost, e1),
    await count('board_comment_mentions WHERE comment_id=$1 AND start_pos IS NULL', [e1])], ['', [], 2]);
  check('뺐다가 다시 넣어도 알림은 다시 안 감', [await edit(u.part, e1, '@직원-x5 다시 고침', [{ user_id: u.x5, start: 0 }]),
    await mentionsOf(u.part, freePost, e1), await notified(e1)], ['', [['x5', '직원-x5', 0]], ['staff:board_comment', 'x4:board_mention', 'x5:board_mention']]);
  check('p_mentions 없이 본문만 고쳐도 자리가 맞으면 남음', [await edit(u.part, e1, '@직원-x5 다시 고침2'), await mentionsOf(u.part, freePost, e1)], ['', [['x5', '직원-x5', 0]]]);
  check('p_mentions 없이 본문만 고치면 자리가 어긋난 태그는 빠짐', [await edit(u.part, e1, '앞에 글 @직원-x5'), await mentionsOf(u.part, freePost, e1)], ['', []]);
  // 숨겼다 되돌리면 그 댓글의 알림이 지워진 상태다. 그래도 예전에 태그된 사람은 다시 넣어도 알림이 다시 가지 않는다(dedupe가 아니라 태그 줄로 판정).
  await rpc(u.manager, 'set_board_comment_hidden($1,true)', [e1]); await rpc(u.manager, 'set_board_comment_hidden($1,false)', [e1]);
  check('알림이 지워진 뒤에도 예전에 태그된 사람은 다시 알림 없음', [await edit(u.part, e1, '@직원-x4 다시', [{ user_id: u.x4, start: 0 }]),
    await mentionsOf(u.part, freePost, e1), await notified(e1)], ['', [['x4', '직원-x4', 0]], []]);
  const e1c = '@직원-x6 새로';
  check('고치기: 처음 태그된 사람은 알림', [await edit(u.part, e1, e1c, tag(e1c, 'x6')), (await notified(e1)).includes('x6:board_mention')], ['', true]);
  check('고치기: 11명이면 BOARD_MENTION_LIMIT, 본문도 그대로', [await edit(u.part, e1, eleven, tag(eleven, ...ten, 'x11')), await bodyOf(e1)], ['BOARD_MENTION_LIMIT', e1c]);
  check('남의 댓글 태그는 못 고침', await edit(u.manager, e1, e1c, tag(e1c, 'x6')), 'BOARD_FORBIDDEN');
  const cLeft = await comment(u.leaver, freePost, '떠날 사람 댓글');
  await db.query('UPDATE employees SET is_active=false WHERE store_id=$1 AND user_id=$2', [s.main, u.leaver]);
  check('사장이 떠난 직원 댓글을 고치며 태그: 태그는 저장, 알림은 없음', [await edit(u.owner, cLeft, '@직원-x1 확인', [{ user_id: u.x1, start: 0 }]),
    await mentionsOf(u.owner, freePost, cLeft), await notified(cLeft)], ['', [['x1', '직원-x1', 0]], ['staff:board_comment']]);

  // ── 이모지(코드 포인트 위치) ──
  const emoji = '😀👍 @직원-x6 이모지';
  check('이모지 본문: UTF-16 위치(5)는 맞지 않아 빠짐', await mentionsOf(u.part, freePost, await comment(u.part, freePost, emoji, { mentions: [{ user_id: u.x6, start: 5 }] })), []);
  check('이모지 본문: 코드 포인트 위치(3)는 맞음', await mentionsOf(u.part, freePost, await comment(u.part, freePost, emoji, { mentions: [{ user_id: u.x6, start: 3 }] })),
    [['x6', '직원-x6', 3]]);
  const emoji2 = '😀 @직원-x1 그리고 👍👍 @직원-x2 끝';
  check('이모지 사이 여러 태그', await mentionsOf(u.part, freePost, await comment(u.part, freePost, emoji2, { mentions: tag(emoji2, 'x1', 'x2') })),
    [['x1', '직원-x1', 2], ['x2', '직원-x2', at(emoji2, 'x2')]]);

  // ── 푸시: claim_board_push가 댓글 ID로 태그 알림도 가져감 ──
  await rpc(u.x8, 'register_push_token($1,$2)', ['ExponentPushToken[QA-board2-x8]', 'ios']);
  const cPush = await comment(u.part, freePost, '@직원-x8 푸시', { mentions: [{ user_id: u.x8, start: 0 }] });
  check('푸시: 쓴 사람이 댓글 ID로 태그 알림을 가져감', (await rows('SELECT token, title, kind FROM claim_board_push($1,$2::uuid[],$3)', [u.part, '{}', cPush])),
    [{ token: 'ExponentPushToken[QA-board2-x8]', title: '직원-part님이 댓글에서 회원님을 불렀어요', kind: 'board_mention' }]);
  const claimTokens = (actor, posts, commentId) => rows('SELECT token FROM claim_board_push($1,$2::uuid[],$3)', [actor, arr(posts), commentId]).then(r => r.map(x => x.token));
  const cMod = await comment(u.part, freePost, '@직원-x8 숨길 푸시', { mentions: [{ user_id: u.x8, start: 0 }] });
  await db.query('UPDATE board_comments SET moderated_at = now() WHERE id=$1', [cMod]);
  check('푸시: 운영자가 숨긴 댓글의 알림 줄이 남아 있어도 안 가져감', [await claimTokens(u.part, [], cMod),
    await count('notifications WHERE board_comment_id=$1 AND push_claimed_at IS NOT NULL', [cMod])], [[], 0]);
  const [pModPost] = await post(u.owner, { kind: 'notice', title: '숨길 푸시 공지' });
  const pModComment = await comment(u.part, pModPost, '숨긴 글의 댓글');
  await db.query('UPDATE board_posts SET moderated_at = now() WHERE id=$1', [pModPost]);
  await db.query(`INSERT INTO notifications(store_id,category,type,title,message,dedupe_key,recipient_user_id,board_post_id,board_comment_id)
    VALUES ($1,'board','board_mention','제목','내용','QA-board2-moderated-push',$2,$3,$4)`, [s.main, u.x8, pModPost, pModComment]);
  check('푸시: 운영자가 숨긴 글의 글·댓글 알림 줄은 안 가져감', [await claimTokens(u.owner, [pModPost], null), await claimTokens(u.part, [], pModComment),
    await count('notifications WHERE board_post_id=$1 AND push_claimed_at IS NOT NULL', [pModPost])], [[], [], 0]);
  await db.query('UPDATE board_posts SET moderated_at = NULL WHERE id=$1', [pModPost]);
  check('대조: 숨김을 풀면 가져감', [await claimTokens(u.owner, [pModPost], null), await claimTokens(u.part, [], pModComment)],
    [['ExponentPushToken[QA-board2-x8]'], ['ExponentPushToken[QA-board2-x8]']]);
  await db.query('UPDATE board_comments SET moderated_at = NULL WHERE id=$1', [cMod]);

  // ── 탈퇴 ──
  const gA = '@갑 그리고 @직원-x8 끝';
  const cGA = await comment(u.part, freePost, gA, { mentions: tag(gA, 'gone', 'x8') });
  const gFull = `@갑 ${'ㅋ'.repeat(997)}`;
  const cGFull = await comment(u.part, freePost, gFull, { mentions: tag(gFull, 'gone') });
  const cGDead = await comment(u.part, freePost, '@갑 잠깐', { mentions: [{ user_id: u.gone, start: 0 }] });
  await edit(u.part, cGDead, '잠깐', []);
  const cGMis = await comment(u.part, freePost, '@갑 확인', { mentions: [{ user_id: u.gone, start: 0 }] });
  await db.query(`UPDATE board_comments SET body='x@갑 확인' WHERE id=$1`, [cGMis]);
  const gB = '@아주아주긴이름의직원 다음 @직원-x9';
  const cGB = await comment(u.part, freePost, gB, { mentions: tag(gB, 'gone2', 'x9') });
  check('1000자 꽉 찬 댓글에도 태그', [gFull.length, await count('board_comment_mentions WHERE comment_id=$1', [cGFull])], [1000, 1]);
  await db.query('DELETE FROM auth.users WHERE id=$1', [u.gone]);
  await db.query('DELETE FROM auth.users WHERE id=$1', [u.gone2]);
  const gA2 = '@탈퇴한 사용자 그리고 @직원-x8 끝';
  check('탈퇴: 본문이 @탈퇴한 사용자로 바뀌고 뒤 태그 위치가 밀림(늘어남)', [await bodyOf(cGA), await mentionsOf(u.part, freePost, cGA)],
    [gA2, [[null, '탈퇴한 사용자', 0], ['x8', '직원-x8', at(gA2, 'x8')]]]);
  const gB2 = '@탈퇴한 사용자 다음 @직원-x9';
  check('탈퇴: 긴 이름이면 뒤 태그 위치가 당겨짐', [await bodyOf(cGB), await mentionsOf(u.part, freePost, cGB)],
    [gB2, [[null, '탈퇴한 사용자', 0], ['x9', '직원-x9', at(gB2, 'x9')]]]);
  check('탈퇴: 1000자 댓글도 막히지 않음(1006자)', [(await bodyOf(cGFull)).length, await mentionsOf(u.part, freePost, cGFull)], [1006, [[null, '탈퇴한 사용자', 0]]]);
  check('탈퇴: 뺀 태그 줄·자리가 안 맞는 줄은 지움(본문 그대로)', [await count('board_comment_mentions WHERE comment_id = ANY($1::uuid[])', [arr([cGDead, cGMis])]),
    await bodyOf(cGMis)], [0, 'x@갑 확인']);

  // ── 신고 ──
  const [rp] = await post(u.staff, { title: '신고할 글', body: '나쁜 말' });
  check('본인 글은 신고 못 함', await report(u.staff, rp, null, 'abuse'), 'BOARD_FORBIDDEN');
  check('못 보는 글·없는 글은 없는 글', [await report(u.outside, rp, null, 'abuse'), await report(u.resigned, rp, null, 'abuse'),
    await report(u.staff, privateSuggest, null, 'abuse'), await report(u.part, id(996), null, 'abuse')], Array(4).fill('BOARD_POST_NOT_FOUND'));
  check('잘못된 사유·301자 설명은 BOARD_INVALID', [await report(u.part, rp, null, 'bad'), await report(u.part, rp, null, null),
    await report(u.part, rp, null, 'other', 'ㄱ'.repeat(301))], Array(3).fill('BOARD_INVALID'));
  check('신고', await report(u.part, rp, null, 'abuse', '  욕을 했어요  '), { reused: false });
  check('신고 기록과 스냅샷', await one(`SELECT store_id, reporter_id, reason, detail, target_author_id, target_snapshot, status, comment_id FROM board_reports WHERE post_id=$1`, [rp]),
    { store_id: s.main, reporter_id: u.part, reason: 'abuse', detail: '욕을 했어요', target_author_id: u.staff, target_snapshot: '신고할 글\n나쁜 말', status: 'open', comment_id: null });
  check('신고 알림: 사장·점장, 푸시 없음', await rows(`SELECT recipient_user_id AS u, category, title, message, board_comment_id, push_claimed_at IS NOT NULL AS no_push
    FROM notifications WHERE type='board_report' AND board_post_id=$1 ORDER BY 1`, [rp]).then(r => r.map(x => ({ ...x, u: who(x.u) }))),
  ['owner', 'manager'].map(k => ({ u: k, category: 'board', title: '글에 신고가 들어왔어요', message: '욕설·괴롭힘 · 신고할 글', board_comment_id: null, no_push: true })));
  check('같은 사람이 같은 글을 다시 신고하면 reused, 줄 1개', [await report(u.part, rp, null, 'spam'), await count('board_reports WHERE post_id=$1', [rp])], [{ reused: true }, 1]);
  check('다른 사람이 신고하면 줄은 늘고 알림은 사람마다 한 줄', [await report(u.part2, rp, null, 'spam', '300자'.padEnd(300, '.')), await count('board_reports WHERE post_id=$1', [rp]),
    await reportNotified(rp)], [{ reused: false }, 2, ['manager', 'owner']]);
  const cmtBody = `${'ㄱ'.repeat(70)} 광고`;
  const cmt = await comment(u.part2, rp, cmtBody);
  check('댓글 신고', [await report(u.part, rp, cmt, 'spam'), await one(`SELECT target_snapshot, target_author_id FROM board_reports WHERE comment_id=$1`, [cmt])],
    [{ reused: false }, { target_snapshot: cmtBody, target_author_id: u.part2 }]);
  check('댓글 신고 알림', await rows(`SELECT recipient_user_id AS u, title, message FROM notifications WHERE type='board_report' AND board_comment_id=$1 ORDER BY 1`, [cmt])
    .then(r => r.map(x => [who(x.u), x.title, x.message])), ['owner', 'manager'].map(k => [k, '댓글에 신고가 들어왔어요', `스팸·광고 · ${'ㄱ'.repeat(60)}`]));
  check('본인 댓글·다른 글의 댓글', [await report(u.part2, rp, cmt, 'spam'), await report(u.part, rp, c1, 'spam')], ['BOARD_FORBIDDEN', 'BOARD_COMMENT_NOT_FOUND']);
  const hc = await comment(u.x1, rp, '숨길 댓글');
  await rpc(u.manager, 'set_board_comment_hidden($1,true)', [hc]);
  check('숨긴 댓글: 직원은 신고 못 함(없는 댓글), 사장은 함', [await report(u.part, rp, hc, 'abuse'), await report(u.owner, rp, hc, 'abuse'), await reportNotified(rp, hc)],
    ['BOARD_COMMENT_NOT_FOUND', { reused: false }, ['manager']]);
  const [mp] = await post(u.manager, { title: '점장 글' });
  const [op] = await post(u.owner, { title: '사장 글' });
  check('알림 받는 사람: 신고자·신고당한 본인 제외', [await report(u.staff, mp, null, 'other', '확인'), await reportNotified(mp),
    await report(u.manager, op, null, 'other'), await reportNotified(op), await report(u.staff, op, null, 'other'), await reportNotified(op)],
  [{ reused: false }, ['owner'], { reused: false }, [], { reused: false }, ['manager']]);
  const [rl] = await post(u.staff, { title: '상한 시험' });
  const rlComments = [];
  for (let i = 0; i < 20; i++) rlComments.push(await comment(u.staff, rl, `댓글 ${i}`));
  const firstTwenty = [];
  for (const cid of rlComments) firstTwenty.push(await report(u.x10, rl, cid, 'spam'));
  check('1시간 20건까지', firstTwenty.every(r => r.reused === false), true);
  check('21건째는 BOARD_REPORT_LIMIT', await report(u.x10, rl, null, 'spam'), 'BOARD_REPORT_LIMIT');
  await db.query(`UPDATE board_reports SET created_at = now() - interval '2 hours' WHERE reporter_id=$1`, [u.x10]);
  check('1시간이 지나면 다시 됨', await report(u.x10, rl, null, 'spam'), { reused: false });
  check('글쓴이가 고쳐도 스냅샷은 그대로, 목록 뷰에 고침 표시', [await rpc(u.staff, `update_board_post($1,'신고할 글(고침)','고친 말','all',false,false,false,true)`, [rp]),
    await one(`SELECT target_kind, target_snapshot, current_content, edited_after_report, same_target_reports::int, store_name FROM private.board_report_queue WHERE report_id=$1`,
      [await reportId('part', rp)])],
  ['', { target_kind: 'post', target_snapshot: '신고할 글\n나쁜 말', current_content: '신고할 글(고침)\n고친 말', edited_after_report: true, same_target_reports: 2, store_name: 'QA-BOARD2-본점' }]);

  // ── 자동 처리 끝 ──
  await rpc(u.owner, 'set_board_post_hidden($1,true)', [rp]);
  check('사장이 글을 숨기면 글 신고는 store_hidden, 댓글 신고는 그대로', await reportRows(rp),
    [['part', 'post', 'resolved', 'store_hidden'], ['part2', 'post', 'resolved', 'store_hidden'], ['part', 'comment', 'open', null], ['owner', 'comment', 'open', null]]);
  await rpc(u.owner, 'set_board_post_hidden($1,false)', [rp]);
  check('숨김을 되돌리면 숨김으로 닫힌 글 신고가 다시 열리고 목록 뷰에 나옴', [await reportRows(rp),
    await count('private.board_report_queue WHERE post_id=$1 AND comment_id IS NULL', [rp]),
    await count('board_reports WHERE post_id=$1 AND comment_id IS NULL AND (resolved_at IS NOT NULL OR resolution_note IS NOT NULL)', [rp])],
  [[['part', 'post', 'open', null], ['part2', 'post', 'open', null], ['part', 'comment', 'open', null], ['owner', 'comment', 'open', null]], 2, 0]);
  check('글쓴이가 댓글을 지우면 그 댓글 신고는 content_deleted', [await rpc(u.part2, 'delete_board_comment($1)', [cmt]),
    (await reportRows(rp)).find(r => r[0] === 'part' && r[1] === 'comment')], ['', ['part', 'comment', 'resolved', 'content_deleted']]);
  const hc2 = await comment(u.x1, rp, '숨길 댓글 2');
  await report(u.part, rp, hc2, 'abuse');
  await rpc(u.manager, 'set_board_comment_hidden($1,true)', [hc2]);
  check('점장이 댓글을 숨기면 store_hidden', (await one('SELECT status, resolution FROM board_reports WHERE comment_id=$1', [hc2])), { status: 'resolved', resolution: 'store_hidden' });
  check('댓글 숨김을 되돌리면 다시 열리고 목록 뷰에 나옴', [await rpc(u.manager, 'set_board_comment_hidden($1,false)', [hc2]),
    await one('SELECT status, resolution, resolved_at FROM board_reports WHERE comment_id=$1', [hc2]), await count('private.board_report_queue WHERE comment_id=$1', [hc2])],
  ['', { status: 'open', resolution: null, resolved_at: null }, 1]);
  // 숨긴 동안 같은 사람(사장은 숨긴 글을 본다)이 다시 신고해 열린 줄이 있으면, 되돌리기는 오류 없이 되고 열린 줄은 하나다.
  const [rh] = await post(u.staff, { title: '다시 신고할 글' });
  await report(u.owner, rh, null, 'abuse');
  await rpc(u.manager, 'set_board_post_hidden($1,true)', [rh]);
  check('숨긴 채로는 닫힌 상태', await reportRows(rh), [['owner', 'post', 'resolved', 'store_hidden']]);
  const openCount = postId => count("board_reports WHERE post_id=$1 AND status='open'", [postId]);
  check('숨긴 글을 사장이 다시 신고하면 새 줄', await report(u.owner, rh, null, 'spam'), { reused: false });
  check('열린 줄이 있으면 되돌리기는 오류 없이, 열린 줄은 하나', [await rpc(u.manager, 'set_board_post_hidden($1,false)', [rh]), await openCount(rh),
    await count('board_reports WHERE post_id=$1', [rh])], ['', 1, 2]);
  await rpc(u.manager, 'set_board_post_hidden($1,true)', [rh]);
  check('닫힌 줄이 둘이어도 되돌리면 하나만 열림', [await count("board_reports WHERE post_id=$1 AND resolution='store_hidden'", [rh]),
    await rpc(u.manager, 'set_board_post_hidden($1,false)', [rh]), await openCount(rh)], [2, '', 1]);
  await rpc(u.manager, 'set_board_post_hidden($1,true)', [rh]);
  await db.query('UPDATE board_posts SET moderated_at = now() WHERE id=$1', [rh]);
  await db.query('UPDATE board_posts SET hidden_at = NULL, hidden_by = NULL WHERE id=$1', [rh]);
  check('운영자가 숨긴 글은 사장·점장 숨김이 풀려도 다시 안 열림', await openCount(rh), 0);
  const [dp] = await post(u.staff, { title: '지울 글' });
  const dc = await comment(u.x2, dp, '지울 글의 댓글');
  await report(u.part, dp, null, 'spam'); await report(u.x9, dp, dc, 'spam');
  await rpc(u.staff, 'delete_board_post($1)', [dp]);
  check('글을 지우면 그 글의 댓글 신고까지 content_deleted', await reportRows(dp), [['part', 'post', 'resolved', 'content_deleted'], ['x9', 'comment', 'resolved', 'content_deleted']]);

  // ── 운영자 조치 ──
  const can = (user, path, mode) => rpc(user, 'board_photo_object_access($1,$2)', [path, mode]);
  const reserved = await rpc(u.owner, 'reserve_board_photos($1,1)', [s.main]);
  const photo = reserved.photos[0].path;
  await as(u.owner, `INSERT INTO storage.objects(bucket_id,name) VALUES ('board-photos',$1)`, [photo]);
  const [opNotice] = await post(u.owner, { kind: 'notice', title: '운영자 숨길 공지', must: true, photoSet: reserved.set_id });
  await comment(u.staff, opNotice, '공지 댓글');
  const mustTitles = async user => (await rpc(user, 'get_board_summary($1)', [s.main])).must_confirm.map(m => m.title);
  check('숨기기 전: 직원에게 보이고 사진도 읽힘', [(await titles(u.staff)).includes('운영자 숨길 공지'), (await mustTitles(u.staff)).includes('운영자 숨길 공지'),
    await can(u.staff, photo, 'read')], [true, true, true]);
  await report(u.staff, opNotice, null, 'other', '부적절'); await report(u.part, opNotice, null, 'abuse');
  const rid = await reportId('staff', opNotice);
  const unreadBefore = (await rpc(u.part, 'get_board_summary($1)', [s.main])).unread_count;
  check('운영자 hide', await su("private.board_moderate($1,'hide','QA 메모')", [rid]),
    { report_id: rid, action: 'hide', resolution: 'operator_hidden', closed_reports: 2, post_id: opNotice, comment_id: null, posts_changed: 1 });
  check('같은 대상 신고가 모두 닫힘', await rows('SELECT status, resolution, resolution_note FROM board_reports WHERE post_id=$1', [opNotice]),
    Array(2).fill({ status: 'resolved', resolution: 'operator_hidden', resolution_note: 'QA 메모' }));
  check('운영자 숨김: 글쓴이·사장·점장 포함 목록에 없음', await Promise.all(['owner', 'manager', 'staff'].map(k => titles(u[k]).then(t => t.includes('운영자 숨길 공지')))), [false, false, false]);
  check('운영자 숨김: 상세는 없는 글', await Promise.all(['owner', 'manager', 'staff'].map(k => get(u[k], opNotice))), Array(3).fill('BOARD_POST_NOT_FOUND'));
  check('운영자 숨김: 요약·사진 읽기에서도 빠짐', [(await mustTitles(u.staff)).includes('운영자 숨길 공지'), (await rpc(u.part, 'get_board_summary($1)', [s.main])).unread_count,
    await can(u.owner, photo, 'read'), await can(u.staff, photo, 'read')], [false, unreadBefore - 1, false, false]);
  check('운영자 숨김: 그 글의 알림이 모두 지워짐', await count('notifications WHERE board_post_id=$1', [opNotice]), 0);
  check('운영자 숨김: 사장의 되돌리기·댓글·후보·신고 모두 없는 글', [await rpc(u.owner, 'set_board_post_hidden($1,false)', [opNotice]),
    await comment(u.staff, opNotice, '다시'), await candKeys(u.staff, opNotice), await report(u.part2, opNotice, null, 'spam'),
    (await one('SELECT moderated_at IS NOT NULL AS m, moderation_note FROM board_posts WHERE id=$1', [opNotice]))],
  [...Array(4).fill('BOARD_POST_NOT_FOUND'), { m: true, moderation_note: 'QA 메모' }]);
  check('닫힌 신고·잘못된 조치·없는 신고는 BOARD_MODERATION_INVALID', [await su("private.board_moderate($1,'hide')", [rid]),
    await su("private.board_moderate($1,'ban')", [await reportId('owner', rp, hc)]), await su("private.board_moderate($1,'hide')", [id(995)])],
  Array(3).fill('BOARD_MODERATION_INVALID'));
  check('운영자 숨김 풀기', [await su('private.board_moderation_restore($1,NULL)', [opNotice]), (await titles(u.staff)).includes('운영자 숨길 공지'),
    await su('private.board_moderation_restore($1,NULL)', [opNotice])], ['', true, 'BOARD_MODERATION_INVALID']);

  const [dp2] = await post(u.staff, { title: '운영자가 지울 글' });
  const dc2 = await comment(u.x2, dp2, '운영자가 지울 글의 댓글');
  await report(u.x9, dp2, null, 'spam'); await report(u.part, dp2, dc2, 'spam');
  check('운영자 delete', [(await su("private.board_moderate($1,'delete','QA 삭제')", [await reportId('x9', dp2)])).resolution,
    (await one('SELECT deleted_at IS NOT NULL AS d, moderated_at FROM board_posts WHERE id=$1', [dp2])), await reportRows(dp2),
    await count('notifications WHERE board_post_id=$1', [dp2]), await get(u.staff, dp2)],
  ['operator_deleted', { d: true, moderated_at: null }, [['x9', 'post', 'resolved', 'operator_deleted'], ['part', 'comment', 'resolved', 'content_deleted']], 0, 'BOARD_POST_NOT_FOUND']);
  const [ds] = await post(u.staff, { title: '문제없는 글' });
  await report(u.part, ds, null, 'other', '오해');
  check('운영자 dismiss: 신고만 닫고 글은 그대로', [(await su("private.board_moderate($1,'dismiss')", [await reportId('part', ds)])).resolution,
    (await get(u.staff, ds)).title, await reportRows(ds)], ['dismissed', '문제없는 글', [['part', 'post', 'resolved', 'dismissed']]]);
  await rpc(u.manager, 'set_board_post_hidden($1,true)', [ds]); await rpc(u.manager, 'set_board_post_hidden($1,false)', [ds]);
  check('운영자가 dismiss한 신고는 숨김을 되돌려도 다시 안 열림', await reportRows(ds), [['part', 'post', 'resolved', 'dismissed']]);

  const [q] = await post(u.staff, { title: '댓글 운영자 조치' });
  const cq = await comment(u.part2, q, '운영자가 숨길 댓글');
  const rq = await comment(u.part, q, '그 댓글의 답글', { replyTo: cq });
  const ql = await comment(u.part2, q, '답글 없는 댓글');
  await report(u.x9, q, cq, 'abuse'); await report(u.x9, q, ql, 'abuse');
  const commentCount = async () => (await list(u.staff)).posts.find(p => p.id === q).comment_count;
  check('조치 전 댓글 수', await commentCount(), 3);
  await su("private.board_moderate($1,'hide','QA 댓글')", [await reportId('x9', q, cq)]);
  const shape = async user => (await get(user, q)).comments.map(c => [c.state, c.body ?? null, c.replies.length]);
  check('운영자 숨긴 댓글: 답글이 있으면 사장·글쓴이에게도 자리 표시만', [await shape(u.owner), await shape(u.part2)],
    Array(2).fill([['hidden', null, 1], ['visible', '답글 없는 댓글', 0]]));
  check('운영자 숨긴 댓글: 댓글 수에서 빠짐', await commentCount(), 2);
  check('운영자 숨긴 댓글: 고치기·답글·숨김 풀기·신고 모두 없는 댓글', [await edit(u.part2, cq, '고침'), await comment(u.part, q, '또', { replyTo: cq }),
    await rpc(u.owner, 'set_board_comment_hidden($1,false)', [cq]), await report(u.part, q, cq, 'spam')], Array(4).fill('BOARD_COMMENT_NOT_FOUND'));
  check('운영자 숨긴 댓글의 알림 삭제', await count('notifications WHERE board_comment_id=$1', [cq]), 0);
  check('답글은 그대로', (await notified(rq)), ['part2:board_reply']);
  await su("private.board_moderate($1,'hide')", [await reportId('x9', q, ql)]);
  check('답글 없는 댓글은 아예 사라짐', [await shape(u.owner), await commentCount()], [[['hidden', null, 1]], 1]);
  check('댓글 운영자 숨김 풀기', [await su('private.board_moderation_restore($1,$2)', [q, cq]), (await shape(u.staff))[0]], ['', ['visible', '운영자가 숨길 댓글', 1]]);
  await rpc(u.manager, 'set_board_comment_hidden($1,true)', [cq]); await rpc(u.manager, 'set_board_comment_hidden($1,false)', [cq]);
  check('운영자가 hide했던 신고는 숨김을 되돌려도 다시 안 열림', await one('SELECT status, resolution FROM board_reports WHERE comment_id=$1', [cq]),
    { status: 'resolved', resolution: 'operator_hidden' });

  // ── 여러 매장 공지(같은 batch_id) ──
  const pair = async title => {
    const ids = await post(u.owner, { kind: 'notice', title, stores: [s.main, s.second] });
    const byStore = await rows('SELECT id, store_id FROM board_posts WHERE id = ANY($1::uuid[])', [arr(ids)]);
    return [s.main, s.second].map(st => byStore.find(r => r.store_id === st).id);
  };
  const [pm1, ps1] = await pair('묶음 공지 1');
  await report(u.part, pm1, null, 'spam'); await report(u.part, ps1, null, 'spam');
  check('목록 뷰: 묶음 ID와 같은 묶음 글 수', await one(`SELECT batch_id = (SELECT batch_id FROM board_posts WHERE id=$2) AS same, same_batch_posts::int AS n
    FROM private.board_report_queue WHERE report_id=$1`, [await reportId('part', pm1), ps1]), { same: true, n: 2 });
  check('p_all_stores 없이 hide: 신고된 매장 글만', [(await su("private.board_moderate($1,'hide','QA 한 곳')", [await reportId('part', pm1)])).posts_changed,
    await rows('SELECT store_id, moderated_at IS NOT NULL AS m FROM board_posts WHERE id = ANY($1::uuid[]) ORDER BY store_id', [arr([pm1, ps1])]), await reportRows(ps1)],
  [1, [{ store_id: s.main, m: true }, { store_id: s.second, m: false }], [['part', 'post', 'open', null]]]);
  const [pm2, ps2] = await pair('묶음 공지 2');
  await report(u.part, pm2, null, 'spam'); await report(u.part, ps2, null, 'abuse'); await report(u.x9, pm2, null, 'other');
  check('p_all_stores=true hide: 두 매장 글 모두·양쪽 열린 신고 닫힘·알림 삭제', [
    await su("private.board_moderate($1,'hide','QA 묶음',true)", [await reportId('part', pm2)]).then(r => [r.posts_changed, r.closed_reports]),
    await count('board_posts WHERE id = ANY($1::uuid[]) AND moderated_at IS NOT NULL', [arr([pm2, ps2])]),
    await count("board_reports WHERE post_id = ANY($1::uuid[]) AND status='resolved' AND resolution='operator_hidden' AND resolution_note='QA 묶음'", [arr([pm2, ps2])]),
    await count('notifications WHERE board_post_id = ANY($1::uuid[])', [arr([pm2, ps2])]), await get(u.part, ps2)],
  [[2, 3], 2, 3, 0, 'BOARD_POST_NOT_FOUND']);
  const [pm3, ps3] = await pair('묶음 공지 3');
  await report(u.part, ps3, null, 'spam');
  check('p_all_stores=true delete: 두 매장 글 모두 지움', [(await su("private.board_moderate($1,'delete','QA 묶음 삭제',true)", [await reportId('part', ps3)])).posts_changed,
    await count('board_posts WHERE id = ANY($1::uuid[]) AND deleted_at IS NOT NULL', [arr([pm3, ps3])]), await reportRows(ps3)],
  [2, 2, [['part', 'post', 'resolved', 'operator_deleted']]]);
  const pc = await comment(u.owner, ps1, '묶음 공지 댓글');
  await report(u.part, ps1, pc, 'spam');
  check('댓글 신고·dismiss에 p_all_stores=true는 BOARD_MODERATION_INVALID', [await su("private.board_moderate($1,'hide',NULL,true)", [await reportId('part', ps1, pc)]),
    await su("private.board_moderate($1,'dismiss',NULL,true)", [await reportId('part', ps1)]), await reportRows(ps1)],
  ['BOARD_MODERATION_INVALID', 'BOARD_MODERATION_INVALID', [['part', 'post', 'open', null], ['part', 'comment', 'open', null]]]);

  // ── 쓰기 제한 ──
  const [bp0] = await post(u.blocked, { title: '막히기 전 글' });
  const [bp1] = await post(u.blocked, { kind: 'suggest', title: '막히기 전 건의', body: '그대로' });
  const bc0 = await comment(u.blocked, freePost, '막히기 전 댓글');
  const writeBlock = user => rpc(user, 'get_board_write_block()');
  check('제한 걸기 전', await writeBlock(u.blocked), { blocked: false, until: null });
  check('지난 기한·없는 계정으로는 못 검', [await su("private.board_set_write_block($1, now() - interval '1 day', 'x')", [u.blocked]),
    await su("private.board_set_write_block($1, NULL, 'x')", [id(994)])], ['BOARD_MODERATION_INVALID', 'BOARD_MODERATION_INVALID']);
  await su("private.board_set_write_block($1, NULL, 'QA 반복 위반')", [u.blocked]);
  check('get_board_write_block: 본인만 막힘', [await writeBlock(u.blocked), await writeBlock(u.staff)], [{ blocked: true, until: null }, { blocked: false, until: null }]);
  check('막힌 계정: 글·댓글 쓰기, 글·댓글 고치기 BOARD_WRITE_BLOCKED', [await post(u.blocked, { title: '막힌 글' }), await comment(u.blocked, freePost, '막힌 댓글'),
    await rpc(u.blocked, `update_board_post($1,'바꾼 제목','','all',false,false,false,true)`, [bp0]), await edit(u.blocked, bc0, '바꾼 댓글'),
    await edit(u.blocked, bc0, '막히기 전 댓글', [{ user_id: u.x1, start: 0 }])], Array(5).fill('BOARD_WRITE_BLOCKED'));
  check('막힌 계정: 제목·본문이 같으면 옵션 고치기는 됨', await rpc(u.blocked, `update_board_post($1,'막히기 전 건의','그대로','all',false,false,true,true)`, [bp1]), '');
  check('막힌 계정: 지우기는 됨', [await rpc(u.blocked, 'delete_board_comment($1)', [bc0]), await rpc(u.blocked, 'delete_board_post($1)', [bp0])], ['', { photo_paths: [] }]);
  check('다른 사람은 영향 없음', typeof (await comment(u.staff, freePost, '저는 써요')), 'string');
  await su("private.board_set_write_block($1, now() + interval '1 day', 'QA 하루')", [u.blocked]);
  check('기한 있는 제한', (await writeBlock(u.blocked)).blocked, true);
  await db.query(`UPDATE board_write_blocks SET blocked_until = now() - interval '1 minute' WHERE user_id=$1`, [u.blocked]);
  check('기한이 지나면 풀림', [await writeBlock(u.blocked), (await post(u.blocked, { title: '풀린 뒤 글' })).length], [{ blocked: false, until: null }, 1]);
  await su("private.board_set_write_block($1, NULL, 'QA 다시')", [u.blocked]);
  const bodyB = '@을 확인해 주세요';
  const cB = await comment(u.part, freePost, bodyB, { mentions: tag(bodyB, 'blocked') });
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [u.blocked]);
  check('대조: 막힌 계정으로 직접 본문을 바꾸면 트리거가 막음', await db.query(`UPDATE board_comments SET body = body || '!' WHERE id=$1`, [cB]).then(() => 'ok', e => String(e.message)), 'BOARD_WRITE_BLOCKED');
  check('막힌 사람이 탈퇴해도 막히지 않음', await db.query('DELETE FROM auth.users WHERE id=$1', [u.blocked]).then(() => 'ok', e => String(e.message)), 'ok');
  check('탈퇴: 막힌 사람 태그도 바뀌고 제한 줄은 사라짐', [await bodyOf(cB), await count('board_write_blocks WHERE user_id=$1', [u.blocked])], ['@탈퇴한 사용자 확인해 주세요', 0]);
  await db.query("SELECT set_config('request.jwt.claim.sub','',false)");

  // ── 파기 ──
  const old = await reportId('part', ds); // dismissed
  const recent = await reportId('x9', dp2); // operator_deleted
  const stillOpen = await reportId('owner', rp, hc); // open
  await db.query(`UPDATE board_reports SET resolved_at = now() - interval '400 days' WHERE id=$1`, [old]);
  await db.query(`UPDATE board_reports SET resolved_at = now() - interval '200 days' WHERE id=$1`, [recent]);
  await db.query(`UPDATE board_reports SET created_at = now() - interval '400 days' WHERE id=$1`, [stillOpen]);
  const deletedBoard = (await one(`INSERT INTO boards(scope, store_id) VALUES ('store',$1) RETURNING id`, [s.deleted])).id;
  const deletedPost = (await one(`INSERT INTO board_posts(board_id, store_id, kind, title, author_id, author_name, author_role, batch_id)
    VALUES ($1,$2,'free','삭제 대기 매장 글',$3,'직원-staff','employee',gen_random_uuid()) RETURNING id`, [deletedBoard, s.deleted, u.staff])).id;
  const deletedReport = (await one(`INSERT INTO board_reports(store_id, post_id, reporter_id, reason, target_snapshot, status, resolution, resolved_at)
    VALUES ($1,$2,$3,'spam','x','resolved','dismissed', now() - interval '400 days') RETURNING id`, [s.deleted, deletedPost, u.part])).id;
  await db.query(`INSERT INTO board_write_blocks(user_id, blocked_until) VALUES ($1, now() - interval '400 days'), ($2, NULL), ($3, now() - interval '10 days')`, [u.x11, u.x10, u.x9]);
  check('파기: 1년 넘은 처리 끝 신고 1건 + 끝난 지 1년 넘은 제한 1줄', await su('private.purge_board_reports()'), 2);
  check('파기: open·1년 안 된 것·삭제 대기 매장 것은 남음', await rows(`SELECT id FROM board_reports WHERE id = ANY($1::uuid[]) ORDER BY id`, [arr([old, recent, stillOpen, deletedReport])])
    .then(r => r.map(x => x.id).sort()), [recent, stillOpen, deletedReport].sort());
  check('파기: 쓰기 제한은 기한 없는 것·1년 안 된 것만 남음', await rows('SELECT user_id FROM board_write_blocks ORDER BY user_id').then(r => r.map(x => who(x.user_id))), ['x9', 'x10']);

  // ── 운영 스크립트 ──
  const snapshot = () => one(`SELECT (SELECT count(*)::int FROM board_reports WHERE status='open') AS open, (SELECT count(*)::int FROM board_write_blocks) AS blocks,
    (SELECT count(*)::int FROM board_posts WHERE moderated_at IS NOT NULL) AS posts, (SELECT count(*)::int FROM board_comments WHERE moderated_at IS NOT NULL) AS comments`);
  const runOps = async sql => { try { await db.exec(sql); return 'ok'; } catch (e) { await db.exec('ROLLBACK'); return String(e.message); } };
  const before = await snapshot();
  check('운영 스크립트를 고치지 않고 실행하면 멈춤', await runOps(ops), 'BOARD_MODERATION_INPUT_REQUIRED');
  check('운영 스크립트: 아무것도 안 바뀜', await snapshot(), before);
  const fill = values => Object.entries(values).reduce((sql, [k, v]) => {
    const line = new RegExp(`(${k} [a-z]+ := )(?:NULL|false);`); assert.ok(line.test(sql), `ops input ${k}`); return sql.replace(line, `$1${v};`);
  }, ops);
  check('실행 ID 형식이 틀리면 멈춤', await runOps(fill({ v_run_id: "'QA-20261206-BOARD-1'", v_task: "'unblock'", v_user_id: `'${u.x9}'` })), 'BOARD_MODERATION_INPUT_REQUIRED');
  check('메모 없이 block은 멈춤', await runOps(fill({ v_run_id: "'OPS-20261206-BOARD-1'", v_task: "'block'", v_user_id: `'${u.x7}'` })), 'BOARD_MODERATION_INPUT_REQUIRED');
  check('운영 스크립트 block', [await runOps(fill({ v_run_id: "'OPS-20261206-BOARD-1'", v_task: "'block'", v_user_id: `'${u.x7}'`, v_note: "'QA 확인'" })),
    await one('SELECT blocked_until, note FROM board_write_blocks WHERE user_id=$1', [u.x7])], ['ok', { blocked_until: null, note: 'OPS-20261206-BOARD-1 QA 확인' }]);
  check('운영 스크립트 unblock(두 번 실행해도 됨)', [await runOps(fill({ v_run_id: "'OPS-20261206-BOARD-2'", v_task: "'unblock'", v_user_id: `'${u.x7}'` })),
    await runOps(fill({ v_run_id: "'OPS-20261206-BOARD-3'", v_task: "'unblock'", v_user_id: `'${u.x7}'` })), await count('board_write_blocks WHERE user_id=$1', [u.x7])], ['ok', 'ok', 0]);
  const moderateOps = fill({ v_run_id: "'OPS-20261206-BOARD-4'", v_task: "'moderate'", v_report_id: `'${stillOpen}'`, v_action: "'dismiss'", v_note: "'QA 확인'" });
  check('운영 스크립트 moderate, 다시 실행하면 멈춤', [await runOps(moderateOps), await one('SELECT status, resolution, resolution_note FROM board_reports WHERE id=$1', [stillOpen]),
    await runOps(moderateOps)], ['ok', { status: 'resolved', resolution: 'dismissed', resolution_note: 'OPS-20261206-BOARD-4 QA 확인' }, 'BOARD_MODERATION_INVALID']);
  check('운영 스크립트 restore(숨김이 없으면 멈춤)', await runOps(fill({ v_run_id: "'OPS-20261206-BOARD-5'", v_task: "'restore'", v_post_id: `'${ds}'` })), 'BOARD_MODERATION_INVALID');
  const [pm4, ps4] = await pair('묶음 공지 4');
  await report(u.part, ps4, null, 'spam');
  check('운영 스크립트 moderate v_all_stores=true: 두 매장 글 모두 숨김', [await runOps(fill({ v_run_id: "'OPS-20261206-BOARD-7'", v_task: "'moderate'",
    v_report_id: `'${await reportId('part', ps4)}'`, v_action: "'hide'", v_all_stores: 'true', v_note: "'QA 묶음'" })),
  await count('board_posts WHERE id = ANY($1::uuid[]) AND moderated_at IS NOT NULL', [arr([pm4, ps4])])], ['ok', 2]);
  check('운영 스크립트 v_all_stores=NULL이면 멈춤', await runOps(fill({ v_run_id: "'OPS-20261206-BOARD-8'", v_task: "'moderate'",
    v_report_id: `'${await reportId('part', ps1)}'`, v_action: "'hide'", v_all_stores: 'NULL', v_note: "'QA'" })), 'BOARD_MODERATION_INPUT_REQUIRED');
  const bare = new PGlite();
  try {
    check('선행 파일이 없으면 BOARD_MODERATION_MIGRATION_MISSING', await bare.exec(fill({ v_run_id: "'OPS-20261206-BOARD-6'", v_task: "'unblock'", v_user_id: `'${u.x7}'` }))
      .then(() => 'ok', e => String(e.message)), 'BOARD_MODERATION_MIGRATION_MISSING');
  } finally { await bare.close(); }
  check('운영 스크립트에 실제 UUID가 없음', /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(ops), false);

  console.log(`board round2 SQL: ${checks} checks passed`);
} finally { await db.close(); }
