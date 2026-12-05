// 로컬 PGlite 전용 / QA-20261206-ABSENCE-RULES. 가상 매장·직원(QA-pr-*), 2026-10 출퇴근·명세. 자격증명·네트워크·원격 쓰기 없음.
// 20261206140000의 마감 뒤 감액 정정: review_attendance_correction_v2·record_manual_attendance_v2(confirm_required·confirm_sent·applied),
// 예전 두 함수의 PAY_REDUCTION_CONFIRM_REQUIRED, 직원 동의(respond_pay_reduction)·거절, 계정 없는 직원의 관리자 기록
// (record_pay_reduction_consent), 요청 조회(get_pay_reduction_requests), 휴대폰 알림 집기(claim_pay_reduction_push, service_role 전용).
// 정책: docs/intent/결원-대타-주휴-인건비.md 「마감 뒤 정정」.
// 금액: 시급 10,700원, 휴게 규칙 없음. 360분 = 64,200원, 240분 = 42,800원, 300분 = 53,500원, 180분 = 32,100원.
// 실행: validate-rest-days-sql.mjs의 묶음이 부른다. 이 파일을 단독으로 실행하면 QR 체인 묶음을 자식 프로세스로 돌린다.
import { applyMonth, makeKit, runChainIfMain, settle } from './validate-rest-days-sql.mjs';

const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const at = (date, hhmm) => `${date}T${hhmm}:00Z`; // UTC(KST − 9시간)

export async function validatePayReduction(ctx) {
  const { db, users, S } = ctx;
  const kit = makeKit(ctx);
  const { q, check, rejects, claimed, setStart, employee } = kit;
  await setStart('2026-06-01');
  const PR1 = id(9851), PR2 = id(9853);
  await employee(PR1, S, 'QA-pr-part', 'part_time', { user: users.part });
  await claimed(users.owner, "INSERT INTO store_members(id,store_id,user_id,role,status) VALUES($1,$2,$3,'member','approved')", [id(9852), S, users.part]);
  await employee(PR2, S, 'QA-pr-no-account', 'part_time');
  for (const [tok, user] of [['qa-pr-tok-part', users.part], ['qa-pr-tok-owner', users.owner], ['qa-pr-tok-manager', users.manager]])
    await db.query('INSERT INTO push_tokens(token,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [tok, user]);

  const manual = (user, eid, kind, when, send = false) =>
    kit.as(user, "SELECT record_manual_attendance_v2($1,$2,$3,$4::timestamptz,'QA-pr 수기',$5) r", [S, eid, kind, when, send]).then(r => r.rows[0].r);
  const review = (user, reqId, approve = true, send = false) =>
    kit.as(user, 'SELECT review_attendance_correction_v2($1,$2,NULL,$3) r', [reqId, approve, send]).then(r => r.rows[0].r);
  const daily = async (eid, date) => (await q("SELECT worked_minutes m, gross::int g FROM payroll_daily_work WHERE employee_id=$1 AND work_date=$2 AND status='approved'", [eid, date]))[0] ?? null;
  const pay = async eid => (await q("SELECT is_settled, revision, gross::int g FROM payroll WHERE employee_id=$1 AND year_month='2026-10'", [eid]))[0];
  const clockOut = async (eid, date) => (await q("SELECT id FROM attendance_effective_punches WHERE employee_id=$1 AND work_date=$2 AND kind='clock_out'", [eid, date]))[0].id;
  const correction = async (eid, date, hhmm, requestedBy) => (await q(`INSERT INTO attendance_correction_requests(store_id,employee_id,action,target_punch_id,kind,requested_time,reason,original_snapshot,requested_by)
    VALUES($1,$2,'change',$3,'clock_out',$4::timestamptz,'QA-pr 정정','{"note":"QA-pr"}',$5) RETURNING id`, [S, eid, await clockOut(eid, date), at(date, hhmm), requestedBy]))[0].id;
  const monthGross = async eid => Number((await q("SELECT coalesce(sum((x->>'gross')::numeric),0) t FROM jsonb_array_elements(daily_work_month_snapshot($1,'2026-10')) x", [eid]))[0].t);
  const applyAndSettle = async eid => { const p = await pay(eid); await applyMonth(ctx, users.owner, eid, '2026-10', await monthGross(eid), p?.revision ?? null); await settle(ctx, users.owner, eid, '2026-10'); };
  const service = async (sql, params) => { await db.exec('SET ROLE service_role'); try { return (await db.query(sql, params)).rows; } finally { await db.exec('RESET ROLE'); } };
  const claimPush = (actor, cid) => service('SELECT notification_id, token, kind FROM claim_pay_reduction_push($1,$2) ORDER BY token', [actor, cid]);

  // ── 준비: PR1 10/5·10/6 10~16시 수기 기록(늘어나는 변경은 바로 반영) → 명세 128,400원 → 정산 ──
  const first = await manual(users.owner, PR1, 'clock_in', at('2026-10-05', '01:00'));
  check('increase (new punch) applies immediately', [first.status, first.applied_punch_id != null, first.confirmation_id], ['applied', true, null]);
  const out5 = await manual(users.owner, PR1, 'clock_out', at('2026-10-05', '07:00'));
  check('clock-out result carries before/after (0 → 360분, 0 → 64,200원)', [out5.status, out5.work_date, out5.before_minutes, out5.after_minutes, Number(out5.before_gross), Number(out5.after_gross)],
    ['applied', '2026-10-05', 0, 360, 0, 64200]);
  await manual(users.owner, PR1, 'clock_in', at('2026-10-06', '01:00'));
  await manual(users.owner, PR1, 'clock_out', at('2026-10-06', '07:00'));
  check('daily work 10/5', await daily(PR1, '2026-10-05'), { m: 360, g: 64200 });
  await applyAndSettle(PR1);
  check('PR1 October settled at 128,400', [(await pay(PR1)).is_settled, (await pay(PR1)).g], [true, 128400]);

  // ── 마감한 달 감액(관리자가 만든 정정, 10/5 퇴근 16시 → 14시: 360분 → 240분, 64,200 → 42,800) ──
  const req1 = await correction(PR1, '2026-10-05', '05:00', users.owner);
  const dry = await review(users.owner, req1);
  check('confirm_required tells before/after and changes nothing', [dry.status, dry.work_date, dry.before_minutes, dry.after_minutes, Number(dry.before_gross), Number(dry.after_gross), dry.applied_punch_id, dry.confirmation_id],
    ['confirm_required', '2026-10-05', 360, 240, 64200, 42800, null, null]);
  check('nothing applied after confirm_required', [await daily(PR1, '2026-10-05'), (await pay(PR1)).is_settled,
    (await q('SELECT status FROM attendance_correction_requests WHERE id=$1', [req1]))[0].status], [{ m: 360, g: 64200 }, true, 'pending']);
  await rejects('old review function refuses a settled-month reduction', 'PAY_REDUCTION_CONFIRM_REQUIRED', () => kit.as(users.owner, 'SELECT review_attendance_correction($1,true,NULL)', [req1]));
  const sent1 = await review(users.owner, req1, true, true);
  check('confirm_sent creates a pending request', [sent1.status, sent1.confirmation_id != null], ['confirm_sent', true]);
  const sent2 = await review(users.owner, req1, true, true);
  check('a new request for the same date cancels the earlier one',
    (await q('SELECT id, status FROM pay_reduction_confirmations WHERE employee_id=$1 ORDER BY requested_at, status', [PR1])).map(r => [r.id === sent2.confirmation_id, r.status]).sort(),
    [[false, 'cancelled'], [true, 'pending']]);
  const n1 = await q("SELECT type, recipient_user_id, category, message FROM notifications WHERE dedupe_key=$1", [`pay_reduction:${sent2.confirmation_id}:requested`]);
  check('employee is notified (schedule / pay_change_requested, no amounts in the text)', [n1.length, n1[0].type, n1[0].recipient_user_id, n1[0].category, /\d{2},\d{3}/.test(n1[0].message)],
    [1, 'pay_change_requested', users.part, 'schedule', false]);
  check('still nothing applied while pending', [await daily(PR1, '2026-10-05'), (await pay(PR1)).is_settled], [{ m: 360, g: 64200 }, true]);

  // 휴대폰 알림 집기: 요청한 관리자가 집으면 직원 토큰, 한 번만. 권한 없는 사람·클라이언트 역할은 거절.
  check('requester claims the employee push once', (await claimPush(users.owner, sent2.confirmation_id)).map(r => [r.token, r.kind]), [['qa-pr-tok-part', 'pay_change_requested']]);
  check('second claim returns nothing', (await claimPush(users.owner, sent2.confirmation_id)).length, 0);
  check('cancelled request has nothing to claim', (await claimPush(users.owner, sent1.confirmation_id)).length, 0);
  await rejects('unrelated actor', 'PAY_REDUCTION_PUSH_FORBIDDEN', () => claimPush(users.outside, sent2.confirmation_id));
  await rejects('unknown id', 'PAY_REDUCTION_PUSH_FORBIDDEN', () => claimPush(users.owner, id(9999)));
  for (const role of [users.owner, null]) await rejects(`${role ? 'authenticated' : 'anon'} cannot claim`, 'permission denied',
    () => kit.as(role, 'SELECT * FROM claim_pay_reduction_push($1,$2)', [users.owner, sent2.confirmation_id]));
  await rejects('client roles cannot read the table', 'permission denied', () => kit.as(users.owner, 'SELECT * FROM pay_reduction_confirmations'));

  // 요청 조회: 직원은 본인 것, 관리자는 매장 것, 다른 사람은 거절.
  const mine = (await kit.as(users.part, 'SELECT get_pay_reduction_requests($1) r', [S])).rows[0].r;
  check('employee sees own requests', [mine.length, mine.every(r => r.is_mine), mine[0].status, mine[0].before_minutes, mine[0].after_minutes, Number(mine[0].after_gross)],
    [2, true, 'pending', 360, 240, 42800]);
  check('owner sees them too', (await kit.as(users.owner, 'SELECT get_pay_reduction_requests($1) r', [S])).rows[0].r.filter(r => r.employee_id === PR1).length, 2);
  await rejects('outsider cannot list', 'STORE_ACCESS_DENIED', () => kit.as(users.outside, 'SELECT get_pay_reduction_requests($1)', [S]));

  // 동의: 직원 본인만. 동의하면 그때 반영되고 정산이 풀린다.
  await rejects('owner cannot answer for the employee', 'PAY_REDUCTION_FORBIDDEN', () => kit.as(users.owner, 'SELECT respond_pay_reduction($1,true)', [sent2.confirmation_id]));
  check('employee agrees', (await kit.as(users.part, 'SELECT respond_pay_reduction($1,true) r', [sent2.confirmation_id])).rows[0].r, { status: 'confirmed' });
  check('applied on agreement: 240분 42,800원, correction approved, month unsettled, punch recorded',
    [await daily(PR1, '2026-10-05'), (await q('SELECT status, reviewed_by FROM attendance_correction_requests WHERE id=$1', [req1]))[0], (await pay(PR1)).is_settled,
      (await q('SELECT applied_punch_id IS NOT NULL a, responded_by FROM pay_reduction_confirmations WHERE id=$1', [sent2.confirmation_id]))[0]],
    [{ m: 240, g: 42800 }, { status: 'approved', reviewed_by: users.owner }, false, { a: true, responded_by: users.part }]);
  await rejects('answering twice', 'PAY_REDUCTION_CLOSED', () => kit.as(users.part, 'SELECT respond_pay_reduction($1,false)', [sent2.confirmation_id]));

  // ── 거절: 10/6 퇴근 16시 → 13시(360 → 180분). 기록은 그대로, 요청한 관리자에게 알림 ──
  await applyAndSettle(PR1); // 42,800 + 64,200 = 107,000
  check('re-settled at 107,000', [(await pay(PR1)).is_settled, (await pay(PR1)).g], [true, 107000]);
  const req2 = await correction(PR1, '2026-10-06', '04:00', users.owner);
  const sent3 = await review(users.owner, req2, true, true);
  check('confirm_sent for 10/6', [sent3.status, sent3.before_minutes, sent3.after_minutes, Number(sent3.after_gross)], ['confirm_sent', 360, 180, 32100]);
  check('employee declines', (await kit.as(users.part, 'SELECT respond_pay_reduction($1,false) r', [sent3.confirmation_id])).rows[0].r, { status: 'declined' });
  const n2 = await q("SELECT type, recipient_user_id FROM notifications WHERE dedupe_key=$1", [`pay_reduction:${sent3.confirmation_id}:declined`]);
  check('decline keeps the record and the settlement, notifies the requester', [await daily(PR1, '2026-10-06'), (await pay(PR1)).is_settled, n2],
    [{ m: 360, g: 64200 }, true, [{ type: 'pay_change_declined', recipient_user_id: users.owner }]]);
  check('responder claims the decline push (to the owner)', (await claimPush(users.part, sent3.confirmation_id)).map(r => [r.token, r.kind]), [['qa-pr-tok-owner', 'pay_change_declined']]);
  check('requester has nothing left to claim after the decline', (await claimPush(users.owner, sent3.confirmation_id)).length, 0);
  // 관리자가 정정 요청을 반려하는 것은 확인 대상이 아니다(바로 반려).
  const rej = await review(users.owner, req2, false);
  check('reject path returns applied with nulls', [rej.status, rej.applied_punch_id, rej.before_minutes], ['applied', null, null]);
  check('rejected', (await q('SELECT status FROM attendance_correction_requests WHERE id=$1', [req2]))[0].status, 'rejected');

  // ── 직원 본인이 낸 정정 요청 승인은 마감한 달이라도 바로 반영(10/6 16시 → 15시: 360 → 300분, 53,500원) ──
  const req3 = await correction(PR1, '2026-10-06', '06:00', users.part);
  const self = await review(users.owner, req3, true, false);
  check('self-requested correction applies directly', [self.status, self.after_minutes, Number(self.after_gross), await daily(PR1, '2026-10-06'), (await pay(PR1)).is_settled],
    ['applied', 300, 53500, { m: 300, g: 53500 }, false]);

  // ── 늘어나는 변경은 마감한 달에도 바로(새 날 10/7 근무 추가) ──
  await applyAndSettle(PR1); // 42,800 + 53,500 = 96,300
  check('re-settled at 96,300', (await pay(PR1)).g, 96300);
  // 하루 모드(출근 → 퇴근 두 번): 출근만 넣은 순간은 일별 근무가 바뀌지 않아 정산한 달이라도 applied(confirm_required 아님).
  const lone = await manual(users.owner, PR1, 'clock_in', at('2026-10-07', '01:00'), true);
  check('lone clock-in in a settled month is applied', [lone.status, lone.confirmation_id, lone.before_minutes, await daily(PR1, '2026-10-07'), (await pay(PR1)).is_settled],
    ['applied', null, null, null, true]);
  const inc = await manual(users.owner, PR1, 'clock_out', at('2026-10-07', '07:00'), true);
  check('increase in a settled month applies even with send_confirm', [inc.status, inc.confirmation_id, Number(inc.after_gross), await daily(PR1, '2026-10-07')],
    ['applied', null, 64200, { m: 360, g: 64200 }]);
  check('old manual function keeps working for increases', (await kit.as(users.owner, "SELECT record_manual_attendance($1,$2,'clock_in',$3::timestamptz,'QA-pr 수기') r", [S, PR1, at('2026-10-08', '01:00')])).rows[0].r != null, true);

  // ── 정산한 적 없는 달의 감액은 바로(PR2 10/5 10~16시 → 퇴근 15시: 300분) ──
  await manual(users.owner, PR2, 'clock_in', at('2026-10-05', '01:00'));
  await manual(users.owner, PR2, 'clock_out', at('2026-10-05', '07:00'));
  const direct = await review(users.owner, await correction(PR2, '2026-10-05', '06:00', users.owner));
  check('reduction in a never-settled month applies directly', [direct.status, await daily(PR2, '2026-10-05')], ['applied', { m: 300, g: 53500 }]);

  // ── 계정 없는 직원: 확인 요청은 알림 없이 만들고, 관리자가 동의를 적으면 반영(PR2 퇴근 15시 → 14시: 300 → 240분) ──
  await applyAndSettle(PR2);
  const sent4 = await review(users.owner, await correction(PR2, '2026-10-05', '05:00', users.owner), true, true);
  check('no-account request: confirm_sent without a notification', [sent4.status,
    (await q('SELECT count(*)::int n FROM notifications WHERE dedupe_key LIKE $1', [`pay_reduction:${sent4.confirmation_id}:%`]))[0].n], ['confirm_sent', 0]);
  await rejects('consent needs a note', 'PAY_REDUCTION_NOTE_REQUIRED', () => kit.as(users.manager, "SELECT record_pay_reduction_consent($1,'  ')", [sent4.confirmation_id]));
  for (const key of ['part', 'outside', 'regular']) await rejects(`${key} cannot record consent`, 'PAY_REDUCTION_FORBIDDEN',
    () => kit.as(users[key], "SELECT record_pay_reduction_consent($1,'전화로 동의')", [sent4.confirmation_id]));
  check('store manager records the consent', (await kit.as(users.manager, "SELECT record_pay_reduction_consent($1,'10/5 전화로 동의 받음') r", [sent4.confirmation_id])).rows[0].r, { status: 'admin_recorded' });
  check('applied by the consent record', [await daily(PR2, '2026-10-05'), (await pay(PR2)).is_settled,
    (await q('SELECT status, consent_note, responded_by FROM pay_reduction_confirmations WHERE id=$1', [sent4.confirmation_id]))[0]],
  [{ m: 240, g: 42800 }, false, { status: 'admin_recorded', consent_note: '10/5 전화로 동의 받음', responded_by: users.manager }]);

  // ── 확인 요청 뒤 퇴사 처리로 날짜가 마지막 근무일 뒤가 되면(ATTENDANCE_AFTER_LAST_DAY, 22023) 적용하지 않고 cancelled로 닫는다 ──
  //    PR2 10/5 퇴근 14시 → 13시(240 → 180분) 확인 요청 → 퇴사 처리(마지막 근무일 10/4) → 관리자 동의 기록 → cancelled, 기록 그대로.
  await applyAndSettle(PR2);
  const sent5 = await review(users.owner, await correction(PR2, '2026-10-05', '04:00', users.owner), true, true);
  check('reduction request before the resignation', sent5.status, 'confirm_sent');
  await db.query("UPDATE employees SET is_active=false, resigned_on='2026-10-04' WHERE id=$1", [PR2]);
  check('consent after the last day closes the request as cancelled', (await kit.as(users.owner, "SELECT record_pay_reduction_consent($1,'퇴사 전 동의') r", [sent5.confirmation_id])).rows[0].r, { status: 'cancelled' });
  check('cancelled: daily work unchanged, request closed', [await daily(PR2, '2026-10-05'),
    (await q('SELECT status FROM pay_reduction_confirmations WHERE id=$1', [sent5.confirmation_id]))[0].status], [{ m: 240, g: 42800 }, 'cancelled']);

  // ── 그 밖의 22023(내장 함수 오류 등)은 취소로 삼키지 않고 올린다: 적용 함수를 잠시 22023을 내는 것으로 바꿔 본다 ──
  const sent6 = await review(users.owner, await correction(PR1, '2026-10-06', '05:00', users.owner), true, true);
  check('PR1 10/6 reduction request', sent6.status, 'confirm_sent');
  const [{ def }] = await q("SELECT pg_get_functiondef('private.apply_attendance_change(jsonb)'::regprocedure) def");
  await db.exec("CREATE OR REPLACE FUNCTION private.apply_attendance_change(p_change jsonb) RETURNS uuid LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'QA_PR_OTHER_22023' USING ERRCODE = '22023'; END $f$");
  try {
    await rejects('other 22023 is raised, not cancelled', 'QA_PR_OTHER_22023', () => kit.as(users.owner, "SELECT record_pay_reduction_consent($1,'전화로 동의')", [sent6.confirmation_id]));
  } finally { await db.exec(def); }
  check('request stays pending after the raised error', (await q('SELECT status FROM pay_reduction_confirmations WHERE id=$1', [sent6.confirmation_id]))[0].status, 'pending');

  // ── 달 넘는 주(주 단위 판정): 9/30(수)은 9월(정산 안 함)이지만 그 주(9/28~10/4) 일요일 10/4는 10월 명세에 귀속 ──
  // 10월 명세를 정산하고 그 주휴가 정산된 것처럼 settled_weekly_rest_pay를 둔다(가짜 자료, 트리거를 잠시 꺼서 넣음).
  // 휴게 규칙(4시간 이상 30분)을 켜 둔다: 10~16시 = 360분 − 30분 = 330분.
  const PR3 = id(9855);
  await employee(PR3, S, 'QA-pr-week', 'part_time');
  await db.query("INSERT INTO store_break_rules(store_id,pay_type,effective_from,enabled,min4_minutes,min8_minutes) VALUES($1,'hourly','2026-06-01',true,30,60)", [S]);
  for (const d of ['2026-09-30', '2026-10-05']) { await manual(users.owner, PR3, 'clock_in', at(d, '01:00')); await manual(users.owner, PR3, 'clock_out', at(d, '07:00')); }
  await applyAndSettle(PR3);
  await db.exec('ALTER TABLE payroll DISABLE TRIGGER USER');
  await db.query("UPDATE payroll SET settled_weekly_rest_pay=35310 WHERE employee_id=$1 AND year_month='2026-10'", [PR3]);
  await db.exec('ALTER TABLE payroll ENABLE TRIGGER USER');
  check('9/30: September never settled, but its week is locked by October',
    (await q("SELECT private.payroll_settled_once($1,'2026-09') s, private.weekly_rest_month_locked($1,'2026-09-30') l", [PR3]))[0], { s: false, l: true });
  // 휴게 다시 빼기: 9월 명세는 정산한 적 없지만 그 주 주휴가 정산된 10월 명세에 걸려 있어 막는다. 휴게 빼지 않기(늘어남)는 된다.
  const waive = (w) => kit.as(users.owner, 'SELECT set_daily_break_waived($1,$2,$3)', [PR3, '2026-09-30', w]);
  await waive(true);
  check('waiving the break (increase) applies: 330 → 360분', (await daily(PR3, '2026-09-30')).m, 360);
  await rejects('un-waiving in a week locked by the next month is refused', 'PAYROLL_SETTLED_REDUCTION', () => waive(false));
  check('refused un-waive keeps 360분', (await daily(PR3, '2026-09-30')).m, 360);
  // 근무가 줄어드는 정정(9/30 퇴근 16시 → 14시): 9월은 정산한 적 없지만 잠긴 주라 confirm_required.
  const wk = await review(users.owner, await correction(PR3, '2026-09-30', '05:00', users.owner));
  check('reduction in a week locked by the next month needs confirmation', [wk.status, wk.work_date, wk.before_minutes, wk.after_minutes, (await daily(PR3, '2026-09-30')).m],
    ['confirm_required', '2026-09-30', 360, 240, 360]);
  // 잠기지 않은 주(11/2, 일요일 11/8 — 11월 명세 없음)만 줄어드는 정정은 바로 반영(오탐 없음): 330 → 210분(14시 퇴근, 휴게 30분).
  await manual(users.owner, PR3, 'clock_in', at('2026-11-02', '01:00')); await manual(users.owner, PR3, 'clock_out', at('2026-11-02', '07:00'));
  const nov = await review(users.owner, await correction(PR3, '2026-11-02', '05:00', users.owner));
  check('reduction only in an unlocked week applies directly', [nov.status, (await daily(PR3, '2026-11-02')).m], ['applied', 210]);
  // 주 경계를 넘어 옮겨 가는 정정(같은 달, 분·세전 합계 그대로): 잠긴 주(9/28~10/4)의 10/4 근무가 10/5로 → reduced.
  const diff = async (before, after) => (await q('SELECT * FROM private.pay_reduction_diff($1,$2::jsonb,$3::jsonb)', [PR3, JSON.stringify(before), JSON.stringify(after)]))[0];
  const day360 = { m: 360, g: 64200 };
  const moved = await diff({ '2026-10-04': day360 }, { '2026-10-05': day360 });
  check('work moved out of a locked week across the week boundary is a reduction', [moved.reduced, moved.before_minutes, moved.after_minutes], [true, 360, 360]);
  // 잠긴 주는 늘고(9/30 360 → 420분) 잠기지 않은 주만 줄면(11/2 360 → 240분, 11월 정산 안 함) reduced가 아니다.
  const mixed = await diff({ '2026-09-30': day360, '2026-11-02': day360 }, { '2026-09-30': { m: 420, g: 74900 }, '2026-11-02': { m: 240, g: 42800 } });
  check('locked week grows, unlocked week shrinks: not a reduction', mixed.reduced, false);
  // 잠긴 주 안에서 분 합계는 같아도 근무가 있던 날이 0이 되면 reduced(9/30 → 10/2로 옮김, 같은 주).
  check('a worked day dropping to 0 inside a locked week is a reduction',
    (await diff({ '2026-09-30': day360 }, { '2026-10-02': day360 })).reduced, true);
  await db.query('DELETE FROM store_break_rules WHERE store_id=$1', [S]);

  // ── 권한: 관리자가 아니면 v2 함수도 예전과 같은 오류 ──
  await rejects('staff cannot record manual attendance', 'ATTENDANCE_ADMIN_REQUIRED', () => manual(users.part, PR1, 'clock_in', at('2026-10-09', '01:00')));
  console.log(`PASS pay reduction: ${kit.checks} checks (QA-20261206-ABSENCE-RULES, local PGlite, no remote).`);
  return kit.checks;
}

runChainIfMain(import.meta.url);
