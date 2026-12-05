// 로컬 PGlite 전용(원격·자격증명 없음). QA-20261206-shift-cover, 가상 계정·매장만 사용.
// 20261206100000 + 20261206110000_shift_cover: 대타 신청 조건, 먼저 수락한 한 명만, 시간 겹침·다른 매장·다른 고용 형태·퇴사자 거절,
// 취소·만료, 예외 두 줄과 짝, 다시 내놓기·원래 사람이 가져가기, 알림 받는 사람·문구, 알림 읽기 관문, 게시판 알림 모양 유지.
// 날짜에 기대는 판단은 안쪽 함수(private.*_at)에 시각을 넘겨 고정한다(KST 새벽에도 깨지지 않게). 공개 함수는 2099년 날짜로 따로 본다.
// 단일 연결이라 실제 동시 수락(줄 잠금 경합)은 순서대로 두 번 수락하는 것으로만 본다. 개발 DB 확인은 별도 승인이 필요하다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const { PGlite } = await import(process.env.RATTLE_PGLITE_MODULE ?? '@electric-sql/pglite');

const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const names = ['owner', 'manager', 'staff', 'part', 'part2', 'part4', 'part5', 'night', 'noUser', 'resigned', 'pending', 'outside'];
const u = Object.fromEntries(names.map((n, i) => [n, id(i + 1)]));
const e = Object.fromEntries(names.map((n, i) => [n, id(i + 41)]));
const store = id(21), otherStore = id(22);
let checks = 0;
const check = (actual, expected, name) => { assert.deepEqual(actual, expected, name); checks++; };
async function rejects(promise, pattern, name) { await assert.rejects(promise, err => new RegExp(pattern).test(String(err.message)), name); checks++; }
const migration = name => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8');
const extract = (sql, pattern, name) => { const found = sql.match(pattern)?.[0]; assert.ok(found, `${name} definition found`); return found; };
const rows = (sql, params = []) => db.query(sql, params).then(r => r.rows);
const dowOf = date => new Date(`${date}T00:00:00Z`).getUTCDay();
async function as(user, sql, params = []) {
  return db.transaction(async tx => {
    await tx.exec(user ? 'SET LOCAL ROLE authenticated' : 'SET LOCAL ROLE anon');
    await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user ?? '']);
    return tx.query(sql, params);
  });
}
const who = Object.fromEntries(Object.entries(e).map(([k, v]) => [v, k]));
const whoUser = Object.fromEntries(Object.entries(u).map(([k, v]) => [v, k]));

// 고정 시각: 2027-01-15(금) 10:00 KST. 대상 날짜 D = 2027-01-16(토).
const NOW = '2027-01-15T10:00:00+09:00';
const D = '2027-01-16';
assert.equal(dowOf(D), 6);
const request = (user, date = D, now = NOW) => db.query('SELECT private.request_shift_cover_at($1, $2, $3, $4) AS r', [u[user], store, date, now]).then(r => r.rows[0].r);
const accept = (user, req, now = NOW) => db.query('SELECT private.accept_shift_cover_at($1, $2, $3) AS r', [u[user], req, now]).then(r => r.rows[0].r);
const cancel = (user, req, now = NOW) => db.query('SELECT private.cancel_shift_cover_at($1, $2, $3) AS r', [u[user], req, now]);
const state = (user, now = NOW) => db.query('SELECT private.get_my_shift_cover_state_at($1, $2, $3) AS r', [u[user], store, now]).then(r => r.rows[0].r);
const live = date => rows(`SELECT employee_id, kind, start_time, end_time, counterpart_employee_id, cover_request_id FROM public.schedule_day_exceptions
  WHERE work_date = $1 AND revoked_at IS NULL ORDER BY kind, employee_id`, [date])
  .then(list => list.map(r => `${who[r.employee_id]}:${r.kind}:${r.start_time.slice(0, 5)}-${r.end_time.slice(0, 5)}:${who[r.counterpart_employee_id]}`));
const notes = (type, reqId) => rows(`SELECT recipient_user_id, title, message FROM public.notifications WHERE category = 'schedule' AND type = $1
  AND dedupe_key LIKE $2 ORDER BY recipient_user_id NULLS FIRST`, [type, `shift_cover:${reqId}:%`]);

await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE SCHEMA auth; CREATE SCHEMA private; CREATE SCHEMA rls;
  CREATE TABLE auth.users(id uuid PRIMARY KEY);
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  GRANT USAGE ON SCHEMA public, auth, rls TO anon, authenticated, service_role;
  GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated;
  CREATE TABLE public.stores(id uuid PRIMARY KEY, owner_id uuid, name text, deleted_at timestamptz);
  CREATE TABLE public.store_members(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid, user_id uuid, role text NOT NULL DEFAULT 'member', status text);
  CREATE TABLE public.employees(id uuid PRIMARY KEY, store_id uuid REFERENCES public.stores(id) ON DELETE CASCADE, user_id uuid, name text,
    is_active boolean NOT NULL DEFAULT true, employment_type text NOT NULL DEFAULT 'regular');
  CREATE TABLE private.store_managers(store_id uuid PRIMARY KEY, member_id uuid, employee_id uuid, user_id uuid);
  CREATE TABLE public.employee_schedules(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE, employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    day_of_week smallint NOT NULL, is_working boolean NOT NULL DEFAULT false, start_time time, end_time time,
    updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(employee_id, day_of_week));
  CREATE TABLE public.schedule_requests(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL, employee_id uuid NOT NULL,
    days jsonb NOT NULL, status text NOT NULL DEFAULT 'pending', reviewed_at timestamptz, reviewed_by uuid);
  -- 알림: 20260910 + 20261021 + 20261205150000(받는 사람 칸·게시판 모양·받는 사람 관문·가드 트리거) 뒤의 모양.
  CREATE TABLE public.notifications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
    category text NOT NULL, type text NOT NULL, title text NOT NULL, message text NOT NULL, dedupe_key text,
    is_read boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(),
    recipient_user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE, board_post_id uuid, board_comment_id uuid, push_claimed_at timestamptz,
    UNIQUE(store_id, dedupe_key),
    CONSTRAINT notifications_category_check CHECK (category IN ('attendance', 'stock', 'sales', 'members', 'board')),
    CONSTRAINT notifications_board_shape CHECK (
      (category = 'board' AND recipient_user_id IS NOT NULL AND board_post_id IS NOT NULL)
      OR (category <> 'board' AND recipient_user_id IS NULL AND board_post_id IS NULL AND board_comment_id IS NULL AND push_claimed_at IS NULL)));
  ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.notifications TO authenticated;
  CREATE TABLE public.notification_user_settings(store_id uuid NOT NULL, user_id uuid NOT NULL, setting_key text NOT NULL,
    enabled boolean NOT NULL, PRIMARY KEY(store_id, user_id, setting_key),
    CONSTRAINT notification_user_settings_setting_key_check
      CHECK (setting_key IN ('stock_low', 'attendance', 'member_requests', 'board_notice', 'board_suggest', 'board_change', 'board_comment')));
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.notification_user_settings TO authenticated;`);
const core = await migration('20261117150000_role_model_core.sql');
for (const name of ['is_store_owner', 'is_store_manager', 'is_store_admin']) {
  await db.exec(extract(core, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`), name));
}
const resigned = await migration('20261204233000_resigned_member_access.sql');
await db.exec(extract(resigned, /CREATE OR REPLACE FUNCTION private\.is_current_store_member\([\s\S]*?\n\$\$;/, 'is_current_store_member'));
await db.exec(extract(resigned, /CREATE OR REPLACE FUNCTION public\.is_store_member\([\s\S]*?\n\$\$;/, 'is_store_member'));
const board = await migration('20261205150000_store_board.sql');
await db.exec(extract(board, /CREATE OR REPLACE FUNCTION public\.guard_board_notification_write\(\)[\s\S]*?\nEND \$\$;/, 'guard_board_notification_write'));
await db.exec(extract(board, /CREATE POLICY board_notification_recipient_gate[\s\S]*?;/, 'board_notification_recipient_gate'));
await db.exec(`CREATE TRIGGER guard_board_notification_write BEFORE INSERT OR UPDATE OR DELETE ON public.notifications
    FOR EACH ROW EXECUTE FUNCTION public.guard_board_notification_write();
  CREATE POLICY notifications_store_member ON public.notifications FOR ALL USING (public.is_store_member(store_id)) WITH CHECK (public.is_store_member(store_id));
  CREATE FUNCTION rls.admin_store_ids() RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
    SELECT coalesce(array_agg(s.id ORDER BY s.id), '{}'::uuid[]) FROM public.stores s WHERE public.is_store_admin(s.id) $$;
  CREATE FUNCTION rls.my_employee_keys() RETURNS TABLE(store_id uuid, employee_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
    SELECT e.store_id, e.id FROM public.employees e WHERE e.user_id = (SELECT auth.uid()) $$;
  GRANT EXECUTE ON FUNCTION rls.admin_store_ids(), rls.my_employee_keys() TO authenticated;`);

// 사람: 사장(직원 기록 없음), 점장·정규(정규직), 파트 여럿, 계정 없는 파트, 퇴사 파트, 대기 계정 파트, 옆 매장 파트.
const people = [
  ['manager', 'regular', true, 'approved'], ['staff', 'regular', true, 'approved'], ['part', 'part_time', true, 'approved'],
  ['part2', 'part_time', true, 'approved'], ['part4', 'part_time', true, 'approved'], ['part5', 'part_time', true, 'approved'],
  ['night', 'part_time', true, 'approved'], ['noUser', 'part_time', true, null], ['resigned', 'part_time', false, 'approved'],
  ['pending', 'part_time', true, 'pending']];
await db.exec(`INSERT INTO auth.users VALUES ${Object.values(u).map(x => `('${x}')`).join(', ')};
  INSERT INTO public.stores VALUES ('${store}', '${u.owner}', 'QA-본점', NULL), ('${otherStore}', '${u.outside}', 'QA-옆 매장', NULL);`);
for (const [n, type, active, status] of people) {
  if (status) await db.query('INSERT INTO public.store_members(id, store_id, user_id, status) VALUES ($1, $2, $3, $4)', [id(100 + names.indexOf(n)), store, u[n], status]);
  await db.query('INSERT INTO public.employees(id, store_id, user_id, name, is_active, employment_type) VALUES ($1, $2, $3, $4, $5, $6)',
    [e[n], store, status ? u[n] : null, `직원-${n}`, active, type]);
}
await db.query(`INSERT INTO public.store_members(store_id, user_id, status) VALUES ($1, $2, 'approved')`, [otherStore, u.outside]);
await db.query(`INSERT INTO public.employees(id, store_id, user_id, name, employment_type) VALUES ($1, $2, $3, '직원-outside', 'part_time')`, [e.outside, otherStore, u.outside]);
await db.query(`INSERT INTO private.store_managers VALUES ($1, $2, $3, $4)`, [store, id(100 + names.indexOf('manager')), e.manager, u.manager]);

for (const file of ['20261206100000_schedule_history_and_day_exceptions.sql', '20261206110000_shift_cover.sql',
  '20261206100000_schedule_history_and_day_exceptions.sql', '20261206110000_shift_cover.sql']) {
  await db.exec(await migration(file));
}

// 근무표(토=6, 금=5): 파트 토 11–17, 파트둘 토 16–20(겹침), 밤샘 금 23:00–토 11:30(앞날 겹침), 파트넷·파트다섯 토 휴무, 정규 토 09–18,
// 퇴사·대기·계정 없는 파트도 토 근무. 이력 적용일을 고정해 오늘 날짜와 상관없게 한다.
const sched = [['part', 6, '11:00', '17:00'], ['part2', 6, '16:00', '20:00'], ['night', 5, '23:00', '11:30'], ['staff', 6, '09:00', '18:00'],
  ['resigned', 6, '11:00', '17:00'], ['pending', 6, '11:00', '17:00'], ['noUser', 6, '11:00', '17:00'], ['part4', 1, '09:00', '12:00'],
  ['part5', 2, '09:00', '12:00'], ['outside', 6, '09:00', '18:00']];
for (const [n, dow, s, t] of sched) {
  await db.query(`INSERT INTO public.employee_schedules(store_id, employee_id, day_of_week, is_working, start_time, end_time) VALUES ($1, $2, $3, true, $4, $5)`,
    [n === 'outside' ? otherStore : store, e[n], dow, s, t]);
}
await db.exec(`UPDATE public.employee_schedule_history SET valid_from = '2026-01-01'`);

// ── 1. 신청 조건 ──
for (const n of ['owner', 'outside', 'resigned', 'pending']) await rejects(request(n), 'SHIFT_COVER_FORBIDDEN', `${n} cannot request in this store`);
await rejects(request('part', '2027-01-17'), 'SHIFT_COVER_NOT_SCHEDULED', 'day off cannot be requested');
await rejects(request('part', '2027-01-14'), 'SHIFT_COVER_PAST', 'past date rejected');
await rejects(request('part', D, '2027-01-16T11:00:00+09:00'), 'SHIFT_COVER_PAST', 'shift already started rejected');
// KST 날짜 판단: UTC로는 전날(01-15 15:30Z)이지만 한국은 01-16 00:30 → 01-15 근무는 지난 날.
await rejects(request('part', '2027-01-15', '2027-01-15T15:30:00Z'), 'SHIFT_COVER_PAST|SHIFT_COVER_NOT_SCHEDULED', 'KST date decides past');
const r1 = await request('part');
await rejects(request('part'), 'SHIFT_COVER_EXISTS', 'second open request on the same day rejected');
check((await rows('SELECT status, start_time, end_time, source_exception_id FROM public.shift_cover_requests WHERE id = $1', [r1]))[0],
  { status: 'open', start_time: '11:00:00', end_time: '17:00:00', source_exception_id: null }, 'request snapshots the schedule times');
const requested = await notes('cover_requested', r1);
check(requested.map(r => whoUser[r.recipient_user_id]).sort(), ['night', 'part2', 'part4', 'part5'],
  'cover_requested: same store, same type, active, linked, current member only');
check(requested[0].title, '직원-part 님이 대타를 구해요', 'requested title');
check(requested[0].message, '1월 16일(토) 11:00–17:00', 'requested message');

// ── 2. 수락 조건 ──
await rejects(accept('staff', r1), 'SHIFT_COVER_TYPE_MISMATCH', 'regular cannot cover a part-timer');
await rejects(accept('part', r1), 'SHIFT_COVER_FORBIDDEN', 'requester cannot accept own request');
await rejects(accept('outside', r1), 'SHIFT_COVER_FORBIDDEN', 'other store employee cannot accept');
await rejects(accept('resigned', r1), 'SHIFT_COVER_FORBIDDEN', 'resigned employee cannot accept');
await rejects(accept('owner', r1), 'SHIFT_COVER_FORBIDDEN', 'owner without employee record cannot accept');
await rejects(accept('part2', r1), 'SHIFT_COVER_OVERLAP', 'own schedule overlapping rejected');
await rejects(accept('night', r1), 'SHIFT_COVER_OVERLAP', 'overnight shift from the previous day overlapping rejected');
await rejects(accept('part4', r1, '2027-01-16T11:00:00+09:00'), 'SHIFT_COVER_PAST', 'accepting after the start rejected (expired)');
await rejects(accept('part4', id(999)), 'SHIFT_COVER_FORBIDDEN', 'unknown request looks forbidden');

// 카드 상태
check((await state('part')).mine.map(r => [r.id, r.status]), [[r1, 'open']], 'requester sees own open request');
check((await state('part4')).open_for_me.map(r => [r.id, r.requester_name]), [[r1, '직원-part']], 'free colleague sees the request');
check((await state('part2')).open_for_me, [], 'busy colleague does not see it');
check((await state('staff')).open_for_me, [], 'other type does not see it');
check(await state('owner'), { mine: [], open_for_me: [] }, 'owner without employee record gets empty lists');
await rejects(state('outside'), 'STORE_ACCESS_DENIED', 'outsider cannot read state');
check((await state('part', '2027-01-16T12:00:00+09:00')).mine.map(r => r.status), ['expired'], 'open request after start shows as expired');

// ── 3. 수락: 먼저 한 명만, 예외 두 줄, 알림 ──
check(await accept('part4', r1), { request_id: r1, work_date: D, start_time: '11:00:00', end_time: '17:00:00', requester_name: '직원-part' }, 'accept result');
await rejects(accept('part5', r1), 'SHIFT_COVER_CLOSED', 'second accept loses (row lock + status)');
check(await live(D), ['part4:cover_in:11:00-17:00:part', 'part:cover_out:11:00-17:00:part4'], 'two linked exceptions');
check((await rows('SELECT count(DISTINCT cover_request_id)::int AS n, min(cover_request_id::text) AS r FROM public.schedule_day_exceptions WHERE work_date = $1', [D]))[0],
  { n: 1, r: r1 }, 'both rows point to the request');
check((await rows('SELECT status, accepted_by_employee_id FROM public.shift_cover_requests WHERE id = $1', [r1]))[0],
  { status: 'accepted', accepted_by_employee_id: e.part4 }, 'request accepted');
check((await notes('cover_accepted', r1)).map(r => [whoUser[r.recipient_user_id], r.title, r.message]),
  [['part', '직원-part4 님이 대타를 맡았어요', '1월 16일(토) 11:00–17:00']], 'cover_accepted to the requester');
check((await notes('cover_filled', r1)).map(r => [r.recipient_user_id, r.title, r.message]),
  [[null, '대타가 정해졌어요', '직원-part 님 대신 직원-part4 님이 일해요 · 1월 16일(토) 11:00–17:00']], 'cover_filled store row');
await rejects(cancel('part', r1), 'SHIFT_COVER_CLOSED', 'accepted request cannot be cancelled');
check((await state('part')).mine.map(r => [r.status, r.accepted_by_name]), [['accepted', '직원-part4']], 'mine shows who accepted');
await rejects(accept('part5', r1), 'SHIFT_COVER_CLOSED', 'still closed');
// 대타 근무를 받은 사람은 같은 시간 다른 요청을 받을 수 없다(받은 대타 근무와 겹침).
await rejects(request('part', D), 'SHIFT_COVER_EXISTS', 'requester already resting by cover cannot request again');

// ── 4. 받은 대타 근무 다시 내놓기 → 원래 사람이 가져가면 원래대로 ──
const r2 = await request('part4');
check((await rows('SELECT source_exception_id IS NOT NULL AS from_cover FROM public.shift_cover_requests WHERE id = $1', [r2]))[0].from_cover, true,
  'request from a received cover shift keeps its source');
check((await state('part')).open_for_me.map(r => r.id), [r2], 'original person (own shift covered) can take it back');
await accept('part', r2);
check(await live(D), [], 'taking back revokes both exceptions: back to the original schedule');
check((await rows('SELECT count(*)::int AS n FROM public.schedule_day_exceptions WHERE work_date = $1 AND revoked_at IS NOT NULL', [D]))[0].n, 2,
  'revoked rows are kept (no deletes)');

// 다시 내놓은 것을 제3자가 받으면 원래 사람의 쉼은 그대로, 짝만 바뀐다.
const r3 = await request('part');
await accept('part4', r3);
const r4 = await request('part4');
await accept('part5', r4);
check(await live(D), ['part5:cover_in:11:00-17:00:part', 'part:cover_out:11:00-17:00:part5'], 'pass-on to a third person relinks the pair');

// ── 5. 취소·만료 ──
const r5 = await request('part2');
await rejects(cancel('part', r5), 'SHIFT_COVER_FORBIDDEN', 'only the requester cancels');
await cancel('part2', r5);
await rejects(cancel('part2', r5), 'SHIFT_COVER_CLOSED', 'cancel twice rejected');
await rejects(accept('night', r5), 'SHIFT_COVER_CLOSED|SHIFT_COVER_OVERLAP', 'cancelled request closed');
check((await state('part2')).mine, [], 'cancelled requests are not listed');
const r6 = await request('part2');
await rejects(cancel('part2', r6, '2027-01-16T16:30:00+09:00'), 'SHIFT_COVER_CLOSED', 'cancel after start rejected');
// 시작이 지난 내 열린 요청은 다음 신청 때 expired로 닫힌다.
await db.query(`INSERT INTO public.employee_schedules(store_id, employee_id, day_of_week, is_working, start_time, end_time) VALUES ($1, $2, 0, true, '10:00', '14:00')`, [store, e.part2]);
await db.exec(`UPDATE public.employee_schedule_history SET valid_from = '2026-01-01'`);
await request('part2', '2027-01-17', '2027-01-16T21:00:00+09:00');
check((await rows('SELECT status FROM public.shift_cover_requests WHERE id = $1', [r6]))[0].status, 'expired', 'stale open request stored as expired');

// 그날 다른 예외(결근 답 등)가 있으면 신청할 수 없다.
await db.query(`INSERT INTO public.schedule_day_exceptions(store_id, employee_id, work_date, kind) VALUES ($1, $2, $3, 'absence_approved')`, [store, e.staff, D]);
await rejects(request('staff'), 'SHIFT_COVER_EXISTS', 'day with an answered absence rejected');

// ── 6. 알림 읽기 관문·클라이언트 쓰기 ──
const seen = async user => (await as(u[user], `SELECT type, recipient_user_id FROM public.notifications WHERE category = 'schedule' AND dedupe_key LIKE $1 ORDER BY type, recipient_user_id`,
  [`shift_cover:${r1}:%`])).rows.map(r => `${r.type}:${r.recipient_user_id ? whoUser[r.recipient_user_id] : 'store'}`);
check(await seen('owner'), ['cover_filled:store'], 'owner sees the store row only (not colleagues\' rows)');
check(await seen('manager'), ['cover_filled:store'], 'manager sees the store row');
check(await seen('part'), ['cover_accepted:part'], 'requester sees only own row');
check(await seen('part5'), ['cover_requested:part5'], 'colleague sees only own row');
check(await seen('staff'), [], 'other staff sees nothing');
check(await seen('outside'), [], 'other store sees nothing');
const myRow = (await rows(`SELECT id FROM public.notifications WHERE dedupe_key = $1`, [`shift_cover:${r1}:accepted`]))[0].id;
check((await as(u.part, 'UPDATE public.notifications SET is_read = true WHERE id = $1', [myRow])).affectedRows, 1, 'recipient marks own row read');
check((await as(u.part5, 'UPDATE public.notifications SET is_read = false WHERE id = $1', [myRow])).affectedRows, 0, 'others cannot touch it');
await rejects(as(u.part, `UPDATE public.notifications SET title = '바꿈' WHERE id = $1`, [myRow]), 'NOTIFICATION_SERVER_OWNED', 'client cannot edit text');
await rejects(as(u.part, 'DELETE FROM public.notifications WHERE id = $1', [myRow]), 'NOTIFICATION_SERVER_OWNED', 'client cannot delete');
await rejects(as(u.owner, `INSERT INTO public.notifications(store_id, category, type, title, message) VALUES ($1, 'schedule', 'cover_filled', '가짜', '가짜')`, [store]),
  'NOTIFICATION_SERVER_OWNED', 'client cannot forge a schedule store row');
const storeRow = (await rows(`SELECT id FROM public.notifications WHERE dedupe_key = $1`, [`shift_cover:${r1}:filled`]))[0].id;
check((await as(u.owner, 'UPDATE public.notifications SET is_read = true WHERE id = $1', [storeRow])).affectedRows, 1, 'owner marks store row read');
check((await as(u.staff, 'UPDATE public.notifications SET is_read = false WHERE id = $1', [storeRow])).affectedRows, 0, 'staff cannot touch store row');

// 알림 모양: 게시판 규칙 그대로, 다른 종류는 받는 사람 없음, schedule은 게시판 칸 없음.
await rejects(db.query(`INSERT INTO public.notifications(store_id, category, type, title, message) VALUES ($1, 'board', 'board_notice', 't', 'm')`, [store]),
  'notifications_board_shape', 'board row still needs recipient and post');
await rejects(db.query(`INSERT INTO public.notifications(store_id, category, type, title, message, recipient_user_id) VALUES ($1, 'stock', 'x', 't', 'm', $2)`, [store, u.part]),
  'notifications_board_shape', 'other categories still cannot have a recipient');
await rejects(db.query(`INSERT INTO public.notifications(store_id, category, type, title, message, board_post_id) VALUES ($1, 'schedule', 'x', 't', 'm', $2)`, [store, id(900)]),
  'notifications_board_shape', 'schedule row cannot carry board columns');
await db.query(`INSERT INTO public.notifications(store_id, category, type, title, message, recipient_user_id, board_post_id, dedupe_key)
  VALUES ($1, 'board', 'board_notice', 't', 'm', $2, $3, 'QA-board')`, [store, u.part, id(901)]);
check((await as(u.part, `SELECT count(*)::int AS n FROM public.notifications WHERE category = 'board'`)).rows[0].n, 1, 'board recipient still reads own board row');
check((await as(u.owner, `SELECT count(*)::int AS n FROM public.notifications WHERE category = 'board'`)).rows[0].n, 0, 'board rows still hidden from others');
check((await as(u.part, `INSERT INTO public.notification_user_settings VALUES ($1, $2, 'shift_cover', false)`, [store, u.part])).affectedRows, 1, 'shift_cover setting key allowed');

// ── 7. 공개 함수(now 사용): 먼 미래 토요일로 ──
let future = new Date('2099-01-01T00:00:00Z');
while (future.getUTCDay() !== 6) future = new Date(future.getTime() + 86400000);
const F = future.toISOString().slice(0, 10);
const pub = await as(u.part2, 'SELECT public.request_shift_cover($1, $2) AS r', [store, F]);
const fr = pub.rows[0].r;
check((await as(u.part2, 'SELECT public.get_my_shift_cover_state($1) AS r', [store])).rows[0].r.mine.some(r => r.id === fr && r.status === 'open'), true, 'public state lists it');
await rejects(as(u.part, 'SELECT public.cancel_shift_cover($1)', [fr]), 'SHIFT_COVER_FORBIDDEN', 'public cancel checks requester');
check((await as(u.part4, 'SELECT public.accept_shift_cover($1) AS r', [fr])).rows[0].r.request_id, fr, 'public accept works');
await rejects(as(null, 'SELECT public.request_shift_cover($1, $2)', [store, F]), 'permission denied', 'anon cannot execute');
check((await as(u.part, 'SELECT count(*)::int AS n FROM public.shift_cover_requests')).rows[0].n > 0, true, 'requester can read own requests directly');
await rejects(as(u.part, `INSERT INTO public.shift_cover_requests(store_id, requester_employee_id, work_date, start_time, end_time) VALUES ($1, $2, $3, '09:00', '10:00')`,
  [store, e.part, F]), 'permission denied', 'client cannot insert requests directly');
await rejects(as(u.part, `UPDATE public.shift_cover_requests SET status = 'cancelled'`), 'permission denied', 'client cannot update requests directly');

// ── 8. 함수 속성 ──
const fns = await rows(`SELECT n.nspname, p.proname, p.prosecdef AS definer, p.proconfig IS NOT NULL AS fixed,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth,
  has_function_privilege('service_role', p.oid, 'EXECUTE') AS service
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE (n.nspname = 'public' AND p.proname IN ('request_shift_cover', 'accept_shift_cover', 'cancel_shift_cover', 'get_my_shift_cover_state'))
     OR (n.nspname = 'private' AND (p.proname LIKE 'shift_%' OR p.proname LIKE '%shift_cover%' OR p.proname = 'employee_shifts_on')) ORDER BY 1, 2`);
check(fns.length, 17, 'function count');
for (const f of fns) {
  if (f.nspname === 'public') check([f.definer, f.fixed, f.anon, f.auth, f.service], [true, true, false, true, true], `public.${f.proname}`);
  else check([f.fixed, f.anon, f.auth, f.service], [true, false, false, false], `private.${f.proname}: no client execute`);
}
check((await rows(`SELECT relrowsecurity AS rls FROM pg_class WHERE oid = 'public.shift_cover_requests'::regclass`))[0].rls, true, 'shift_cover_requests RLS on');

console.log(`shift cover SQL checks passed (${checks})`);
