// Local PGlite only: no environment credentials, no network, no remote writes. QA-20261204-review-followup (가상 자료만).
// 세션 G(질문함 후속) SQL 두 개를 축약 스키마에 올려 확인한다.
//   20261204180000_part_timer_purchase_evidence_hidden.sql — 파트타이머는 매입 영수증(증빙 행·저장소 파일)을 읽지 못함. 다른 역할·비용 증빙은 그대로.
//   20261204181000_attendance_device_notice_followups.sql — 퇴사·연결 해제 때 휴대폰 알림 해결 처리, 남은 알림 정리,
//     본인 기기 상태 이유(superseded·replaced·declined) 조회.
// 한계: 증빙 쪽 is_store_admin·is_store_member·can_read_store_financials·can_write_store_sales·can_read_fixed_expense_schedule은
//   축약 정의다(판정 규칙만 같게). can_manage_recipes·is_store_part_timer·evidence_object_access·증빙 정책은 원본 정의를 쓴다.
//   기기 쪽 권한 함수·알림 관문·기기 RPC는 실제 마이그레이션 정의를 쓴다. 단일 연결이라 동시 트랜잭션은 검사하지 않는다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const { PGlite } = await import(process.env.RATTLE_PGLITE_MODULE ?? '@electric-sql/pglite');
const { pgcrypto } = await import('@electric-sql/pglite/contrib/pgcrypto');

const migration = name => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8');
const extract = (sql, pattern, name) => { const found = sql.match(pattern)?.[0]; assert.ok(found, `${name} definition found`); return found; };
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let checks = 0;
const check = (actual, expected, name) => { assert.deepEqual(actual, expected, name); checks++; };
async function rejects(promise, code, name) { await assert.rejects(promise, e => String(e.message).includes(code), name); checks++; }
function asOn(db) {
  return async (user, sql, params = []) => db.transaction(async tx => {
    await tx.exec(user ? 'SET LOCAL ROLE authenticated' : 'SET LOCAL ROLE anon');
    await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user ?? '']);
    return tx.query(sql, params);
  });
}

// ───────────────────────── A. 매입 영수증(20261204180000) ─────────────────────────
{
  const db = new PGlite();
  const as = asOn(db);
  const u = { owner: id(1), manager: id(2), regular: id(3), part: id(4), outsider: id(5) };
  const store = id(21);
  const purchase = id(31), expense = id(32), rule = id(33);
  const file = { purchase: id(41), expense: id(42), rule: id(43) };
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth; CREATE SCHEMA private; CREATE SCHEMA storage;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    GRANT USAGE ON SCHEMA public, auth, storage TO anon, authenticated;
    GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated;
    CREATE TABLE public.stores(id uuid PRIMARY KEY, deleted_at timestamptz);
    CREATE TABLE public.purchases(id uuid PRIMARY KEY, store_id uuid);
    CREATE TABLE public.expenses(id uuid PRIMARY KEY, store_id uuid);
    CREATE TABLE public.recurring_fixed_expenses(id uuid PRIMARY KEY, store_id uuid);
    CREATE TABLE public.employees(store_id uuid, user_id uuid, is_active boolean, employment_type text);
    CREATE TABLE public.store_members(store_id uuid, user_id uuid, status text);
    CREATE TABLE public.transaction_evidence(id uuid PRIMARY KEY, store_id uuid, purchase_id uuid, expense_id uuid, recurring_rule_id uuid,
      occurrence_month text, mime_type text NOT NULL DEFAULT 'image/jpeg', status text NOT NULL DEFAULT 'ready', created_by uuid);
    CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text, name text);
    -- 축약 판정(역할 규칙만 같게): 사장·점장 = 관리자, 네 사람 모두 손익 공유 받음.
    CREATE FUNCTION public.is_store_admin(s uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT s = '${store}' AND auth.uid() IN ('${u.owner}', '${u.manager}') $$;
    CREATE FUNCTION public.is_store_member(s uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT s = '${store}' AND auth.uid() IN ('${u.manager}', '${u.regular}', '${u.part}') $$;
    CREATE FUNCTION public.can_read_store_financials(s uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT s = '${store}' AND auth.uid() IN ('${u.owner}', '${u.manager}', '${u.regular}', '${u.part}') $$;
    CREATE FUNCTION public.can_write_store_sales(s uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT s = '${store}' AND auth.uid() IN ('${u.owner}', '${u.manager}', '${u.regular}') $$;
    CREATE FUNCTION public.can_read_fixed_expense_schedule(s uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT public.can_read_store_financials(s) $$;
    INSERT INTO public.stores VALUES ('${store}', NULL);
    INSERT INTO public.purchases VALUES ('${purchase}', '${store}'); INSERT INTO public.expenses VALUES ('${expense}', '${store}');
    INSERT INTO public.recurring_fixed_expenses VALUES ('${rule}', '${store}');
    INSERT INTO public.employees VALUES ('${store}', '${u.manager}', true, 'regular'), ('${store}', '${u.regular}', true, 'regular'), ('${store}', '${u.part}', true, 'part_time');
    INSERT INTO public.store_members VALUES ('${store}', '${u.manager}', 'approved'), ('${store}', '${u.regular}', 'approved'), ('${store}', '${u.part}', 'approved');
    INSERT INTO public.transaction_evidence(id, store_id, purchase_id, expense_id, recurring_rule_id, occurrence_month, created_by) VALUES
      ('${file.purchase}', '${store}', '${purchase}', NULL, NULL, NULL, '${u.owner}'),
      ('${file.expense}', '${store}', NULL, '${expense}', NULL, NULL, '${u.owner}'),
      ('${file.rule}', '${store}', NULL, NULL, '${rule}', '2026-12', '${u.owner}');
    INSERT INTO storage.objects(bucket_id, name) VALUES
      ('transaction-evidence', '${store}/${file.purchase}/image.jpg'), ('transaction-evidence', '${store}/${file.purchase}/thumb.jpg'),
      ('transaction-evidence', '${store}/${file.expense}/image.jpg'), ('transaction-evidence', '${store}/${file.rule}/image.jpg');
    GRANT SELECT ON public.transaction_evidence, storage.objects TO authenticated;`);
  await db.exec(extract(await migration('20260609_stock_member_access.sql'), /CREATE OR REPLACE FUNCTION is_store_part_timer[\s\S]*?\n\$\$;/, 'is_store_part_timer'));
  await db.exec(extract(await migration('20261117170000_manager_rpc_policy.sql'), /CREATE OR REPLACE FUNCTION public\.can_manage_recipes[\s\S]*?\n\$\$;/, 'can_manage_recipes'));
  // 직전 정의(20261204140000)와 원본 증빙 정책(20261114025150): 행 읽기·저장소 읽기 허용·관문.
  const ledger = await migration('20261204140000_ledger_permissions_regular_fixed_part_view.sql');
  await db.exec(extract(ledger, /CREATE OR REPLACE FUNCTION public\.evidence_target_access\([\s\S]*?\n\$\$;/, 'evidence_target_access(140000)'));
  const evidence = await migration('20261114025150_transaction_evidence.sql');
  await db.exec(extract(evidence, /CREATE FUNCTION public\.evidence_object_access\([\s\S]*?\n\$\$;/, 'evidence_object_access'));
  await db.exec(`REVOKE ALL ON FUNCTION public.evidence_target_access(uuid,uuid,uuid,uuid,text,boolean), public.evidence_object_access(text,boolean) FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION public.evidence_target_access(uuid,uuid,uuid,uuid,text,boolean), public.evidence_object_access(text,boolean) TO authenticated;
    ALTER TABLE public.transaction_evidence ENABLE ROW LEVEL SECURITY; ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    -- 다른 버킷용 넓은 허용 정책이 있어도 관문이 막는지 함께 본다.
    CREATE POLICY qa_broad_storage ON storage.objects FOR SELECT TO authenticated USING (bucket_id <> 'transaction-evidence');`);
  await db.exec(extract(evidence, /CREATE POLICY evidence_read ON public\.transaction_evidence[\s\S]*?\);\n/, 'evidence_read'));
  await db.exec(extract(evidence, /CREATE POLICY evidence_object_read ON storage\.objects[\s\S]*?;\n/, 'evidence_object_read'));
  await db.exec(extract(evidence, /CREATE POLICY evidence_read_gate ON storage\.objects[\s\S]*?;\n/, 'evidence_read_gate'));

  const rowsFor = user => as(user, 'SELECT id FROM public.transaction_evidence ORDER BY id').then(r => r.rows.map(x => x.id));
  const objectsFor = user => as(user, `SELECT name FROM storage.objects WHERE bucket_id = 'transaction-evidence' ORDER BY name`).then(r => r.rows.map(x => x.name));
  const canWritePurchase = user => as(user, 'SELECT public.evidence_target_access($1, $2, NULL, NULL, NULL, true) AS ok', [store, purchase]).then(r => r.rows[0].ok);
  const all = [file.purchase, file.expense, file.rule].sort();
  const allObjects = [`${store}/${file.expense}/image.jpg`, `${store}/${file.purchase}/image.jpg`, `${store}/${file.purchase}/thumb.jpg`, `${store}/${file.rule}/image.jpg`].sort();
  const withoutPurchase = [file.expense, file.rule].sort();

  // 직전 상태: 파트타이머도 매입 영수증을 읽었다.
  check(await rowsFor(u.part), all, 'before: part timer reads purchase evidence row');
  check(await objectsFor(u.part), allObjects, 'before: part timer reads purchase receipt file');

  const sql = await migration('20261204180000_part_timer_purchase_evidence_hidden.sql');
  await db.exec(sql);
  await db.exec(sql); // 재실행해도 같은 결과

  // 파트타이머: 매입 영수증 행·파일(원본·작은 사진) 모두 못 읽음. 비용·고정비 증빙은 그대로.
  check(await rowsFor(u.part), withoutPurchase, 'part timer cannot read purchase evidence row');
  check(await objectsFor(u.part), [`${store}/${file.expense}/image.jpg`, `${store}/${file.rule}/image.jpg`].sort(), 'part timer cannot read purchase receipt files');
  check(await canWritePurchase(u.part), false, 'part timer still cannot write purchase evidence');
  // 사장·점장·직원: 그대로(행·파일 모두, 쓰기 판정도 그대로).
  for (const [name, user] of [['owner', u.owner], ['manager', u.manager], ['regular', u.regular]]) {
    check(await rowsFor(user), all, `${name} still reads all evidence rows`);
    check(await objectsFor(user), allObjects, `${name} still reads all receipt files`);
    check(await canWritePurchase(user), true, `${name} still writes purchase evidence`);
  }
  // 손익 공유 밖·로그인 안 함은 전처럼 막힘.
  check(await rowsFor(u.outsider), [], 'outsider reads nothing');
  await rejects(as(null, 'SELECT public.evidence_target_access($1, $2, NULL, NULL, NULL, false)', [store, purchase]), 'permission denied', 'anon cannot call');
  // 서명 URL(evidence-sign)은 호출자 권한으로 'ready' 행을 읽은 뒤에만 서명한다 → 같은 행 읽기로 막힌다.
  check(await as(u.part, `SELECT id FROM public.transaction_evidence WHERE id = $1 AND status = 'ready'`, [file.purchase]).then(r => r.rows), [], 'sign proof read denied for part timer');
  check(rowsOf(await db.query(`SELECT has_function_privilege('authenticated', 'public.evidence_target_access(uuid,uuid,uuid,uuid,text,boolean)', 'EXECUTE') AS auth,
    has_function_privilege('anon', 'public.evidence_target_access(uuid,uuid,uuid,uuid,text,boolean)', 'EXECUTE') AS anon`)), [{ auth: true, anon: false }], 'grants unchanged');
  await db.close();
}
function rowsOf(r) { return r.rows; }

// ───────────────────────── B. 휴대폰 알림·상태(20261204181000) ─────────────────────────
{
  const db = new PGlite({ extensions: { pgcrypto } });
  const as = asOn(db);
  const u = { owner: id(101), manager: id(102), regular: id(103), part: id(104), leaver: id(105), unlink: id(106), keep: id(107), legacy: id(108) };
  const store = id(121), second = id(122);
  const emp = { manager: id(141), regular: id(142), part: id(143), partSecond: id(144), leaver: id(145), unlink: id(146), keep: id(147),
    legacy: id(148), owner: id(149) };
  await db.exec(`CREATE EXTENSION IF NOT EXISTS pgcrypto; CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth; CREATE SCHEMA private;
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
    GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated;
    CREATE TABLE public.stores(id uuid PRIMARY KEY, owner_id uuid, name text, deleted_at timestamptz);
    CREATE TABLE public.store_members(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid, user_id uuid, role text, status text);
    CREATE TABLE public.employees(id uuid PRIMARY KEY, store_id uuid, user_id uuid, name text, is_active boolean NOT NULL DEFAULT true);
    CREATE TABLE private.store_managers(store_id uuid PRIMARY KEY, member_id uuid, employee_id uuid, user_id uuid);
    GRANT SELECT ON public.employees, public.stores, public.store_members TO authenticated;
    CREATE TABLE public.attendance_devices(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, label text NOT NULL DEFAULT '',
      status text NOT NULL CHECK (status IN ('pending', 'active', 'revoked')), requested_at timestamptz NOT NULL DEFAULT now(),
      activated_at timestamptz, activated_by uuid, revoked_at timestamptz, revoked_by uuid, revoked_reason text, first_punch_at timestamptz,
      CHECK (status <> 'revoked' OR revoked_at IS NOT NULL));
    CREATE UNIQUE INDEX attendance_devices_one_active ON public.attendance_devices(user_id) WHERE status = 'active';
    CREATE UNIQUE INDEX attendance_devices_one_pending ON public.attendance_devices(user_id) WHERE status = 'pending';
    CREATE TABLE private.attendance_device_secrets(device_id uuid PRIMARY KEY REFERENCES public.attendance_devices(id) ON DELETE CASCADE,
      secret bytea NOT NULL CHECK (length(secret) = 32));
    CREATE TABLE public.notifications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL, category text NOT NULL, type text NOT NULL,
      title text NOT NULL, message text NOT NULL, dedupe_key text, is_read boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(),
      attendance_employee_id uuid REFERENCES public.employees(id) ON DELETE CASCADE, attendance_punch_id uuid, attendance_work_date date,
      resolved_at timestamptz, UNIQUE(store_id, dedupe_key));
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.notifications TO authenticated;`);
  const core = await migration('20261117150000_role_model_core.sql');
  for (const name of ['is_store_owner', 'is_store_manager', 'is_store_admin']) {
    await db.exec(extract(core, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`), name));
  }
  await db.exec(extract(await migration('20261114120000_store_soft_delete.sql'), /CREATE OR REPLACE FUNCTION public\.is_store_active\([\s\S]*?\n\$\$;/, 'is_store_active'));
  await db.exec(extract(await migration('20261116130000_qr_attendance_fixes.sql'), /CREATE OR REPLACE FUNCTION public\.attendance_member_approved\([\s\S]*?\n\$\$;/, 'attendance_member_approved'));
  const qr = await migration('20261116120000_qr_attendance.sql');
  await db.exec(extract(qr, /CREATE OR REPLACE FUNCTION public\.attendance_can_manage_user\([\s\S]*?\n\$\$;/, 'attendance_can_manage_user'));
  const notif = await migration('20261119131000_attendance_unprocessed_notifications.sql');
  await db.exec(extract(notif, /CREATE FUNCTION public\.guard_attendance_notification_write\(\)[\s\S]*?\nEND \$\$;/, 'guard_attendance_notification_write'));
  const ownDevice = await migration('20261203160000_manager_own_schedule_device_change.sql');
  await db.exec(extract(ownDevice, /CREATE OR REPLACE FUNCTION public\.can_read_attendance_notification\([\s\S]*?\n\$\$;/, 'can_read_attendance_notification'));
  await db.exec(`CREATE TRIGGER guard_attendance_notification_write BEFORE INSERT OR UPDATE OR DELETE ON public.notifications
      FOR EACH ROW EXECUTE FUNCTION public.guard_attendance_notification_write();
    ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
    CREATE POLICY notifications_store_member ON public.notifications FOR ALL TO authenticated
      USING (public.is_store_admin(store_id)) WITH CHECK (public.is_store_admin(store_id));`);
  await db.exec(extract(notif, /CREATE POLICY visibility_attendance_notification_gate[\s\S]*?;/, 'visibility_attendance_notification_gate'));
  // 직전 상태: 자동 해제 트리거(20261117130000)와 바꾸기 승인(20261204173000).
  const hardening = await migration('20261117130000_qr_attendance_hardening.sql');
  await db.exec(extract(hardening, /CREATE OR REPLACE FUNCTION public\.revoke_attendance_devices_on_resign\(\)[\s\S]*?FOR EACH ROW EXECUTE FUNCTION public\.revoke_attendance_devices_on_resign\(\);/, 'resign trigger'));
  await db.exec(extract(qr, /CREATE OR REPLACE FUNCTION public\.approve_attendance_device\([\s\S]*?\nEND \$\$;/, 'approve_attendance_device'));
  await db.exec(extract(qr, /CREATE OR REPLACE FUNCTION public\.revoke_attendance_device\([\s\S]*?\nEND \$\$;/, 'revoke_attendance_device'));
  await db.exec(await migration('20261204173000_attendance_device_change_approval.sql'));

  const people = [[u.manager, emp.manager, '점장'], [u.regular, emp.regular, '정규'], [u.part, emp.part, '파트'], [u.leaver, emp.leaver, '퇴사예정'],
    [u.unlink, emp.unlink, '연결해제'], [u.keep, emp.keep, '유지'], [u.legacy, emp.legacy, '예전알림']];
  await db.exec(`INSERT INTO auth.users VALUES ${Object.values(u).map(x => `('${x}')`).join(', ')};
    INSERT INTO public.stores VALUES ('${store}', '${u.owner}', '래틀', NULL), ('${second}', '${u.owner}', '래틀 2호', NULL);
    INSERT INTO public.store_members(id, store_id, user_id, role, status) VALUES
      ${people.map(([user], i) => `('${id(161 + i)}', '${store}', '${user}', 'member', 'approved')`).join(', ')},
      ('${id(170)}', '${second}', '${u.part}', 'member', 'approved');
    INSERT INTO public.employees(id, store_id, user_id, name, is_active) VALUES
      ${people.map(([user, e, name]) => `('${e}', '${store}', '${user}', '${name}', true)`).join(', ')},
      ('${emp.partSecond}', '${second}', '${u.part}', '파트', true);
    INSERT INTO private.store_managers VALUES ('${store}', '${id(161)}', '${emp.manager}', '${u.manager}');`);

  const register = (user, label = '폰') => as(user, 'SELECT public.register_attendance_device($1) AS r', [label]).then(r => r.rows[0].r);
  const approve = (user, device) => as(user, 'SELECT public.approve_attendance_device($1)', [device]);
  const revoke = (user, device) => as(user, 'SELECT public.revoke_attendance_device($1, $2)', [device, '승인하지 않음']);
  const state = (user, device) => as(user, 'SELECT public.get_my_attendance_device_state($1) AS s', [device]).then(r => r.rows[0].s);
  const oldStatus = (user, device) => as(user, 'SELECT public.get_my_attendance_device_status($1) AS s', [device]).then(r => r.rows[0].s);
  const notices = device => db.query(`SELECT store_id, resolved_at IS NOT NULL AS resolved FROM public.notifications WHERE dedupe_key = $1 ORDER BY store_id`,
    [`attendance_device_changed:${device}`]).then(rowsOf);
  const resolvedAll = device => notices(device).then(rows => rows.length > 0 && rows.every(n => n.resolved));
  const unresolvedAll = device => notices(device).then(rows => rows.length > 0 && rows.every(n => !n.resolved));
  const visible = user => as(user, `SELECT dedupe_key FROM public.notifications WHERE type = 'attendance_device_changed' ORDER BY dedupe_key`).then(r => r.rows.map(x => x.dedupe_key));

  // ── 남은 알림 정리((3))용 예전 자료: 적용 전에 만든다. ──
  // 예전(20261203160000 시절) 퇴사 직원 알림: 직원 행이 퇴사로 바뀌었지만 알림이 남아 있음.
  await register(u.legacy, 'QA-예전 첫 폰');
  const legacyChange = await register(u.legacy, 'QA-예전 새 폰');
  check(legacyChange.status, 'pending', 'legacy change pending');
  await db.exec(`ALTER TABLE public.employees DISABLE TRIGGER revoke_attendance_devices_on_resign;
    UPDATE public.employees SET is_active = false WHERE id = '${emp.legacy}';
    ALTER TABLE public.employees ENABLE TRIGGER revoke_attendance_devices_on_resign;`);
  // 예전 트리거로 자동 해제됐지만 알림이 남은 경우(직원 행은 다시 재직으로 돌아왔어도 그 기기 알림은 정리).
  await register(u.keep, 'QA-유지 첫 폰');
  const keepChange = await register(u.keep, 'QA-유지 새 폰');
  await db.query(`UPDATE public.attendance_devices SET status = 'revoked', revoked_at = now(), revoked_reason = '재직 관계 종료로 자동 해제' WHERE id = $1`, [keepChange.device_id]);
  // 계속 남아야 하는 알림: 재직 중인 직원의 승인 대기 요청.
  await register(u.regular, 'QA-정규 첫 폰');
  const regularChange = await register(u.regular, 'QA-정규 새 폰');
  check(await unresolvedAll(legacyChange.device_id), true, 'before: legacy notice still open');

  const sql = await migration('20261204181000_attendance_device_notice_followups.sql');
  await db.exec(sql);
  await db.exec(sql); // 재실행해도 같은 결과

  check(await resolvedAll(legacyChange.device_id), true, 'cleanup: resigned employee notice resolved');
  check(await resolvedAll(keepChange.device_id), true, 'cleanup: auto-revoked device notice resolved');
  check(await unresolvedAll(regularChange.device_id), true, 'cleanup: active employee pending notice kept');
  check((await visible(u.owner)).includes(`attendance_device_changed:${regularChange.device_id}`), true, 'owner still sees open request');

  // ── 퇴사: 재직이 모두 끝나면 기기 해제 + 알림 해결 ──
  await register(u.leaver, 'QA-퇴사 첫 폰');
  const leaverChange = await register(u.leaver, 'QA-퇴사 새 폰');
  check(await unresolvedAll(leaverChange.device_id), true, 'leaver request notice open');
  await db.query('UPDATE public.employees SET is_active = false WHERE id = $1', [emp.leaver]);
  check(await resolvedAll(leaverChange.device_id), true, 'resign resolves device notice');
  check(await state(u.leaver, leaverChange.device_id), 'declined', 'auto-revoked request shows declined');
  check((await visible(u.manager)).includes(`attendance_device_changed:${leaverChange.device_id}`), false, 'manager no longer sees resigned request');

  // ── 두 매장 중 한 곳만 퇴사: 그 매장 알림만 해결, 기기 요청은 다른 매장에서 계속 ──
  await register(u.part, 'QA-파트 첫 폰');
  const partChange = await register(u.part, 'QA-파트 새 폰');
  check(await notices(partChange.device_id), [{ store_id: store, resolved: false }, { store_id: second, resolved: false }], 'part notices in two stores');
  await db.query('UPDATE public.employees SET is_active = false WHERE id = $1', [emp.part]);
  check(await notices(partChange.device_id), [{ store_id: store, resolved: true }, { store_id: second, resolved: false }], 'only the resigned store notice resolved');
  check(await state(u.part, partChange.device_id), 'pending', 'request still pending for remaining store');

  // ── 연결 해제(user_id 비움): 그 매장 알림 해결 ──
  await register(u.unlink, 'QA-해제 첫 폰');
  const unlinkChange = await register(u.unlink, 'QA-해제 새 폰');
  await db.query('UPDATE public.employees SET user_id = NULL WHERE id = $1', [emp.unlink]);
  check(await resolvedAll(unlinkChange.device_id), true, 'unlink resolves device notice');
  check(await state(u.unlink, unlinkChange.device_id), 'declined', 'unlinked request revoked');

  // ── 본인 기기 상태 이유 ──
  check(await state(u.regular, regularChange.device_id), 'pending', 'pending state');
  const regularAgain = await register(u.regular, 'QA-정규 또 다른 폰');
  check(await state(u.regular, regularChange.device_id), 'superseded', 'replaced by own newer request → superseded');
  check(await oldStatus(u.regular, regularChange.device_id), 'revoked', 'old status function unchanged (old app)');
  const firstPhone = await db.query(`SELECT id FROM public.attendance_devices WHERE user_id = $1 AND status = 'active'`, [u.regular]).then(r => r.rows[0].id);
  await approve(u.manager, regularAgain.device_id);
  check(await state(u.regular, regularAgain.device_id), 'active', 'approved → active');
  check(await state(u.regular, firstPhone), 'replaced', 'old phone after approval → replaced');
  const declined = await register(u.regular, 'QA-정규 거절될 폰');
  await revoke(u.owner, declined.device_id);
  check(await state(u.regular, declined.device_id), 'declined', 'admin decline → declined');
  check(await state(u.manager, declined.device_id), null, 'cannot read another person device state');
  // 사장 본인(바로 바꿈): 쓰던 기기는 replaced.
  await db.query(`INSERT INTO public.employees(id, store_id, user_id, name, is_active) VALUES ($1, $2, $3, '사장', true)`, [emp.owner, store, u.owner]);
  const ownerFirst = await register(u.owner, 'QA-사장 첫 폰');
  await register(u.owner, 'QA-사장 새 폰');
  check(await state(u.owner, ownerFirst.device_id), 'replaced', 'owner immediate change → replaced');

  // ── 권한 ──
  await rejects(as(null, 'SELECT public.get_my_attendance_device_state($1)', [declined.device_id]), 'permission denied', 'anon cannot read state');
  // 관리자도 앱에서 휴대폰 알림을 직접 해결 처리하지 못한다(서버만).
  const keepAgain = await register(u.keep, 'QA-유지 다시 요청');
  check(await unresolvedAll(keepAgain.device_id), true, 'new open request');
  await rejects(as(u.manager, `UPDATE public.notifications SET resolved_at = now() WHERE dedupe_key = $1`, [`attendance_device_changed:${keepAgain.device_id}`]),
    'NOTIFICATION_SERVER_OWNED', 'client cannot resolve device notice');
  check(rowsOf(await db.query(`SELECT p.proname, has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth, p.prosecdef AS definer
    FROM pg_proc p WHERE p.proname IN ('get_my_attendance_device_state', 'revoke_attendance_devices_on_resign') ORDER BY p.proname`)),
    [{ proname: 'get_my_attendance_device_state', anon: false, auth: true, definer: true },
     { proname: 'revoke_attendance_devices_on_resign', anon: false, auth: false, definer: true }], 'grants and SECURITY DEFINER');
  await db.close();
}

console.log(`review followup SQL checks passed (${checks})`);
