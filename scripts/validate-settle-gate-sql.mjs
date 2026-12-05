// 로컬 PGlite 전용 / QA-20261206-ABSENCE-RULES. 가상 매장·직원(QA-sg-*), 2026-08 명세. 자격증명·네트워크·원격 쓰기 없음.
// 20261206140000의 정산 막기(y_payroll_settle_gate): 정산 완료로 바뀔 때 그 직원·그 달에 퇴근 없는 출근(파트타이머)
// 또는 답하지 않은 쉰 날이 있으면 막는다. 서버가 정산을 푸는 쪽(true→false)은 막지 않는다. 주휴 미확인은 막지 않는다.
// 손익(get_financial_summaries_v2)의 인건비가 명세 세전(유급 결근 포함)을 따라가는지도 본다.
// 정책: docs/intent/결원-대타-주휴-인건비.md 「급여 마감 전 확인」.
// 실행: validate-rest-days-sql.mjs의 묶음이 부른다. 이 파일을 단독으로 실행하면 QR 체인 묶음을 자식 프로세스로 돌린다.
import { applyMonth, makeKit, runChainIfMain, settle } from './validate-rest-days-sql.mjs';

const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const TODAY = '2026-09-10';

export async function validateSettleGate(ctx) {
  const { db, users, S } = ctx;
  const kit = makeKit(ctx);
  const { q, check, rejects, claimed, setStart, schedule, work, employee, punch } = kit;
  const answer = (eid, date, kind, paid = null) =>
    claimed(users.owner, 'SELECT private.answer_rest_day_on($1,$2,$3,$4,false,$5) r', [eid, date, kind, paid, TODAY]).then(r => r.rows[0].r);
  const state = async eid => (await q("SELECT is_settled, revision, gross::int g, paid_absence_pay::int p FROM payroll WHERE employee_id=$1 AND year_month='2026-08'", [eid]))[0];
  const monthTotal = async eid => Number((await q("SELECT coalesce(sum((x->>'gross')::numeric),0) t FROM jsonb_array_elements(daily_work_month_snapshot($1,'2026-08')) x", [eid]))[0].t);
  const labor = async store => (await kit.as(users.owner, "SELECT labor_cost FROM get_financial_summaries_v2(ARRAY[$1::uuid],ARRAY['2026-08'],true)", [store])).rows[0].labor_cost;
  await setStart('2026-06-01');

  // ── G1 파트타이머: 화·목 10~16시. 8월 근무표 날짜 4·6·11·13·18·20·25·27.
  //    일별 근무 4·6·11·13·18·20(6일 × 360분 × 10,700 ÷ 60 = 64,200 → 385,200원), 8/25 기록 없음(쉰 날), 8/27 출근만 찍음 ──
  const G1 = id(9801);
  await employee(G1, S, 'QA-sg-part', 'part_time');
  await schedule(G1, S, { 2: ['10:00', '16:00'], 4: ['10:00', '16:00'] });
  for (const d of ['04', '06', '11', '13', '18', '20']) await work(G1, S, `2026-08-${d}`, 360, 10700);
  await punch(G1, S, 'clock_in', '2026-08-27T01:00:00Z', '2026-08-27');
  check('gaps show the open clock-in and the rest day', await claimed(users.owner, "SELECT private.get_payroll_close_gaps_on($1,'2026-08',$2) g", [S, TODAY])
    .then(r => { const g = r.rows[0].g; return [g.open_punches.filter(x => x.employee_id === G1).map(x => x.work_date), g.rest_days.filter(x => x.employee_id === G1).map(x => x.work_date)]; }),
  [['2026-08-27'], ['2026-08-25']]);
  const first = await applyMonth(ctx, users.owner, G1, '2026-08', await monthTotal(G1));
  check('payslip before answering (weekly rest unconfirmed = NULL)', [Number(first.gross), first.weekly_rest_pay], [385200, null]);
  await rejects('open clock-in blocks settling', 'PAYROLL_SETTLE_OPEN_PUNCH', () => settle(ctx, users.owner, G1, '2026-08'));
  check('blocked settle leaves the row unsettled', (await state(G1)).is_settled, false);
  // 퇴근을 찍으면 그날은 근무가 되고(일별 근무가 바뀌면 다시 반영), 남은 것은 8/25 쉰 날이다.
  await punch(G1, S, 'clock_out', '2026-08-27T07:00:00Z', '2026-08-27');
  const reapplied = await applyMonth(ctx, users.owner, G1, '2026-08', await monthTotal(G1), (await state(G1)).revision).catch(e => e);
  if (reapplied instanceof Error) {
    // 퇴근으로 생긴 일별 근무가 아직 승인 전이면 관리자가 승인하는 흐름이다. 여기서는 승인 처리로 맞춘다.
    await db.query("UPDATE payroll_daily_work SET status='approved' WHERE employee_id=$1 AND work_date='2026-08-27'", [G1]);
    await applyMonth(ctx, users.owner, G1, '2026-08', await monthTotal(G1), (await state(G1)).revision);
  }
  await rejects('unanswered rest day blocks settling', 'PAYROLL_SETTLE_REST_DAY_PENDING', () => settle(ctx, users.owner, G1, '2026-08'));
  // 8/25를 유급 승인 결근으로 답하면 예외 복사가 바뀌어 다시 반영해야 하고(세전 + 360분 × 10,700 ÷ 60 = 64,200), 그 뒤 정산된다.
  const ans = await answer(G1, '2026-08-25', 'absence_approved', true);
  check('paid approved absence amount', Number(ans.paid_amount), 64200);
  await rejects('answer changed → re-apply needed before settling', 'DAILY_WORK_REVIEW_REQUIRED', () => settle(ctx, users.owner, G1, '2026-08'));
  const daily = await monthTotal(G1);
  const rev = (await state(G1)).revision;
  await rejects('gross without the paid absence', 'DAILY_PAYROLL_TOTAL_MISMATCH', () => applyMonth(ctx, users.owner, G1, '2026-08', daily, rev));
  await applyMonth(ctx, users.owner, G1, '2026-08', daily + 64200, rev);
  check('statement gross = daily + paid absence', [(await state(G1)).g, (await state(G1)).p], [daily + 64200, 64200]);
  await settle(ctx, users.owner, G1, '2026-08');
  check('settles with weekly rest unconfirmed', [(await state(G1)).is_settled, (await q("SELECT weekly_rest_pay FROM payroll WHERE employee_id=$1 AND year_month='2026-08'", [G1]))[0].weekly_rest_pay], [true, null]);
  // 서버가 푸는 쪽은 막지 않는다: 8/20 일별 근무를 지워(검사용 직접 조작, 정산은 그대로) 그날을 다시 쉰 날로 만든 뒤
  // 그 달 날짜에 예외 한 줄이 생기면(z_absence_change_unsettle) 답 안 한 쉰 날이 있어도 정산 해제는 된다.
  await db.query("DELETE FROM payroll_daily_work WHERE employee_id=$1 AND work_date='2026-08-20'", [G1]);
  check('direct delete alone keeps the settlement', (await state(G1)).is_settled, true);
  await db.query("INSERT INTO schedule_day_exceptions(store_id,employee_id,work_date,kind,is_paid,start_time,end_time) VALUES($1,$2,'2026-08-06','cover_in',NULL,'10:00','16:00')", [S, G1]);
  check('server-side unsettle is not blocked by the gate', (await state(G1)).is_settled, false);
  check('the removed day is asked again', (await q("SELECT count(*)::int n FROM private.rest_day_candidates($1,'2026-08-01','2026-08-31',$2) WHERE employee_id=$3 AND work_date='2026-08-20'", [S, TODAY, G1]))[0].n, 1);

  // ── G2 정규직: 퇴근 없는 출근은 막지 않는다(파트타이머만). 화요일 근무표, 8/4 출근만, 나머지 화요일은 승인 결근(유급) ──
  const G2 = id(9802);
  await employee(G2, S, 'QA-sg-regular', 'regular');
  await schedule(G2, S, { 2: ['09:00', '18:00'] });
  await punch(G2, S, 'clock_in', '2026-08-04T00:00:00Z', '2026-08-04');
  for (const d of ['11', '18', '25']) await answer(G2, `2026-08-${d}`, 'absence_approved');
  const days = Array.from({ length: 31 }, (_, i) => ({ date: `2026-08-${String(i + 1).padStart(2, '0')}`, base_salary: 2600000, non_taxable: 0, factor: 1 }));
  await kit.as(users.owner, "INSERT INTO payroll(store_id,employee_id,year_month,gross,regular_wage_snapshot) VALUES($1,$2,'2026-08',2600000,$3::jsonb)",
    [S, G2, JSON.stringify({ version: 1, year_month: '2026-08', employment_start: '2026-01-01', days })]);
  await settle(ctx, users.owner, G2, '2026-08');
  check('regular: open clock-in does not block', (await state(G2)).is_settled, true);

  // ── G3 파트타이머: 적용 시작일(9/1) 전 달은 쉰 날을 묻지 않아 막지 않는다 ──
  const G3 = id(9803);
  await employee(G3, S, 'QA-sg-before-start', 'part_time');
  await schedule(G3, S, { 2: ['10:00', '16:00'] });
  await work(G3, S, '2026-08-04', 360, 10700);
  await applyMonth(ctx, users.owner, G3, '2026-08', 64200);
  await rejects('pending Tuesdays block while the rules apply', 'PAYROLL_SETTLE_REST_DAY_PENDING', () => settle(ctx, users.owner, G3, '2026-08'));
  await setStart('2026-09-01');
  await settle(ctx, users.owner, G3, '2026-08');
  check('month before the rules start settles', (await state(G3)).is_settled, true);
  await setStart('2026-06-01');
  // ── 손익: get_financial_summaries_v2는 고치지 않았다. 인건비는 명세 세전을 쓰므로 유급 결근·주휴가 그대로 따라간다.
  //    직원 한 명뿐인 매장 F: 화 10~16시, 8/4·11·18 근무(3 × 64,200 = 192,600), 8/25 유급 승인 결근 64,200 → 세전 256,800 ──
  const F = id(9900), FP = id(9901);
  await db.query("INSERT INTO stores(id,owner_id,name) VALUES($1,$2,'QA-sg-finance')", [F, users.owner]);
  await employee(FP, F, 'QA-sg-finance-part', 'part_time');
  await schedule(FP, F, { 2: ['10:00', '16:00'] });
  for (const d of ['04', '11', '18']) await work(FP, F, `2026-08-${d}`, 360, 10700);
  const p0 = await applyMonth(ctx, users.owner, FP, '2026-08', 192600);
  check('labor = statement gross before the answer', Number(await labor(F)), 192600);
  await answer(FP, '2026-08-25', 'absence_approved', true);
  await applyMonth(ctx, users.owner, FP, '2026-08', 256800, p0.revision);
  check('labor follows the statement gross with paid absence (192,600 + 64,200)', Number(await labor(F)), 256800);
  // ── 퇴사한 직원의 퇴사한 달 마감(20261206140000 7번): 마지막 근무일(resigned_on)까지는 관리자가 퇴근을 넣어 정산을 풀 수 있다 ──
  //    RS 파트타이머: 11/2 10~16시(64,200원), 11/3 출근만 찍고 퇴사 처리(is_active=false, resigned_on=11/3). 근무표 없음(쉰 날 없음).
  const RS = id(9811), OLD = id(9812);
  const at = (date, hhmm) => `${date}T${hhmm}:00Z`;
  const manual = (user, eid, kind, when) => kit.as(user, "SELECT record_manual_attendance_v2($1,$2,$3,$4::timestamptz,'QA-sg 수기',false) r", [S, eid, kind, when]).then(r => r.rows[0].r);
  const novState = async eid => (await q("SELECT is_settled, revision FROM payroll WHERE employee_id=$1 AND year_month='2026-11'", [eid]))[0];
  const novTotal = async eid => Number((await q("SELECT coalesce(sum((x->>'gross')::numeric),0) t FROM jsonb_array_elements(daily_work_month_snapshot($1,'2026-11')) x", [eid]))[0].t);
  await employee(RS, S, 'QA-sg-resigned', 'part_time');
  await manual(users.owner, RS, 'clock_in', at('2026-11-02', '01:00'));
  await manual(users.owner, RS, 'clock_out', at('2026-11-02', '07:00'));
  await manual(users.owner, RS, 'clock_in', at('2026-11-03', '01:00'));
  await db.query("UPDATE employees SET is_active=false, resigned_on='2026-11-03' WHERE id=$1", [RS]);
  await applyMonth(ctx, users.owner, RS, '2026-11', 64200);
  await rejects('resigned part-timer: open clock-in on the last day still blocks', 'PAYROLL_SETTLE_OPEN_PUNCH', () => settle(ctx, users.owner, RS, '2026-11'));
  check('gaps list the resigned employee\'s open clock-in', (await claimed(users.owner, "SELECT private.get_payroll_close_gaps_on($1,'2026-11',$2) g", [S, '2026-12-01']))
    .rows[0].g.open_punches.filter(x => x.employee_id === RS).map(x => x.work_date), ['2026-11-03']);
  const closed = await manual(users.owner, RS, 'clock_out', at('2026-11-03', '07:00'));
  check('owner can add the missing clock-out up to the last day (0 → 360분)', [closed.status, closed.after_minutes], ['applied', 360]);
  await applyMonth(ctx, users.owner, RS, '2026-11', await novTotal(RS), (await novState(RS)).revision); // 64,200 × 2 = 128,400
  await settle(ctx, users.owner, RS, '2026-11');
  check('resigned month settles after the fix (128,400)', [(await novState(RS)).is_settled, await novTotal(RS)], [true, 128400]);
  await rejects('date after the last day is refused', 'ATTENDANCE_AFTER_LAST_DAY', () => manual(users.owner, RS, 'clock_in', at('2026-11-04', '01:00')));
  await rejects('old manual function refuses it too', 'ATTENDANCE_AFTER_LAST_DAY',
    () => kit.as(users.owner, "SELECT record_manual_attendance($1,$2,'clock_in',$3::timestamptz,'QA-sg 수기')", [S, RS, at('2026-11-04', '01:00')]));
  for (const key of ['regular', 'part', 'outside']) await rejects(`${key} cannot record for a resigned employee`, 'ATTENDANCE_ADMIN_REQUIRED',
    () => manual(users[key], RS, 'clock_out', at('2026-11-03', '06:00')));
  // 정정 승인도 퇴사 직원을 받는다: 정산한 달 11/2 퇴근 16시 → 15시(관리자 요청)는 줄어드는 변경이라 confirm_required.
  const rsOut = (await q("SELECT id FROM attendance_effective_punches WHERE employee_id=$1 AND work_date='2026-11-02' AND kind='clock_out'", [RS]))[0].id;
  const [{ id: rsReq }] = await q(`INSERT INTO attendance_correction_requests(store_id,employee_id,action,target_punch_id,kind,requested_time,reason,original_snapshot,requested_by)
    VALUES($1,$2,'change',$3,'clock_out',$4::timestamptz,'QA-sg 정정','{"note":"QA-sg"}',$5) RETURNING id`, [S, RS, rsOut, at('2026-11-02', '06:00'), users.owner]);
  check('correction review reaches a resigned employee', (await kit.as(users.owner, 'SELECT review_attendance_correction_v2($1,true,NULL,false) r', [rsReq])).rows[0].r.status, 'confirm_required');

  // ── resigned_on 없는 비활성 직원(예전에 뺀 사람): 옛 열린 출근은 정산을 막지 않고, 기록은 예전처럼 거절, 정정 요청 반려는 된다 ──
  await employee(OLD, S, 'QA-sg-removed', 'part_time');
  await work(OLD, S, '2026-11-04', 360, 10700);
  await manual(users.owner, OLD, 'clock_in', at('2026-11-05', '01:00'));
  const oldIn = (await q("SELECT id FROM attendance_effective_punches WHERE employee_id=$1 AND work_date='2026-11-05'", [OLD]))[0].id;
  const [{ id: oldReq }] = await q(`INSERT INTO attendance_correction_requests(store_id,employee_id,action,target_punch_id,kind,requested_time,reason,original_snapshot,requested_by)
    VALUES($1,$2,'change',$3,'clock_in',$4::timestamptz,'QA-sg 정정','{"note":"QA-sg"}',$5) RETURNING id`, [S, OLD, oldIn, at('2026-11-05', '02:00'), users.owner]);
  await db.query('UPDATE employees SET is_active=false WHERE id=$1', [OLD]);
  await applyMonth(ctx, users.owner, OLD, '2026-11', 64200);
  await settle(ctx, users.owner, OLD, '2026-11');
  check('removed employee without resigned_on: old open clock-in does not block', [(await novState(OLD)).is_settled,
    (await claimed(users.owner, "SELECT private.get_payroll_close_gaps_on($1,'2026-11',$2) g", [S, '2026-12-01'])).rows[0].g.open_punches.some(x => x.employee_id === OLD)], [true, false]);
  await rejects('manual record for a removed employee is refused as before', 'ATTENDANCE_NOT_EMPLOYEE', () => manual(users.owner, OLD, 'clock_out', at('2026-11-05', '07:00')));
  await rejects('approving a removed employee\'s correction is refused', 'ATTENDANCE_NOT_EMPLOYEE', () => kit.as(users.owner, 'SELECT review_attendance_correction_v2($1,true,NULL,false)', [oldReq]));
  check('the stale request can still be rejected', [(await kit.as(users.owner, 'SELECT review_attendance_correction_v2($1,false,NULL,false) r', [oldReq])).rows[0].r.status,
    (await q('SELECT status FROM attendance_correction_requests WHERE id=$1', [oldReq]))[0].status], ['applied', 'rejected']);
  console.log(`PASS settle gate: ${kit.checks} checks (QA-20261206-ABSENCE-RULES, local PGlite, no remote).`);
  return kit.checks;
}

runChainIfMain(import.meta.url);
