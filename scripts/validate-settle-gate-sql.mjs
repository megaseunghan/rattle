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
  // ── 다시 채용하면 마지막 근무일을 비운다(비활성 상태에서 마지막 근무일만 고치는 수정은 그대로) ──
  await db.query("UPDATE employees SET resigned_on='2026-11-05' WHERE id=$1", [OLD]);
  check('inactive employee: setting resigned_on alone is kept', (await q('SELECT resigned_on::text r FROM employees WHERE id=$1', [OLD]))[0].r, '2026-11-05');
  // 다시 채용은 기존 규칙대로 급여 조건 이력이 있어야 한다(가짜 이력 한 줄).
  await db.query("INSERT INTO employee_wage_history(store_id,employee_id,effective_date,hourly_wage) VALUES($1,$2,'2026-01-01',10700)", [S, RS]);
  await kit.as(users.owner, 'UPDATE employees SET is_active=true WHERE id=$1', [RS]);
  check('rehire clears resigned_on', (await q('SELECT is_active, resigned_on FROM employees WHERE id=$1', [RS]))[0], { is_active: true, resigned_on: null });
  check('rehired employee can be recorded after the old last day', (await manual(users.owner, RS, 'clock_in', at('2026-11-04', '01:00'))).status, 'applied');

  // ── 퇴근 없는 출근도 적용 시작일 이후 날짜만 묻고 막는다(쉰 날과 같은 기준). G4: 8/4 근무, 8/5 출근만 ──
  const G4 = id(9804);
  await employee(G4, S, 'QA-sg-old-punch', 'part_time');
  await work(G4, S, '2026-08-04', 360, 10700);
  await punch(G4, S, 'clock_in', '2026-08-05T01:00:00Z', '2026-08-05');
  await applyMonth(ctx, users.owner, G4, '2026-08', 64200);
  await rejects('open clock-in after the rules start blocks', 'PAYROLL_SETTLE_OPEN_PUNCH', () => settle(ctx, users.owner, G4, '2026-08'));
  await setStart('2026-09-01');
  check('open clock-in before the rules start is not listed', (await claimed(users.owner, "SELECT private.get_payroll_close_gaps_on($1,'2026-08',$2) g", [S, TODAY]))
    .rows[0].g.open_punches.some(x => x.employee_id === G4), false);
  await settle(ctx, users.owner, G4, '2026-08');
  check('open clock-in before the rules start does not block', (await state(G4)).is_settled, true);
  await setStart('2026-06-01');

  // ── needs_reapply: 정산 전 명세 중 지금 정산하면 막히는 것(매장 F, 2026-08) ──
  const reapply = async () => (await claimed(users.owner, "SELECT private.get_payroll_close_gaps_on($1,'2026-08',$2) g", [F, TODAY])).rows[0].g.needs_reapply;
  const fpPay = async () => (await q("SELECT id, revision FROM payroll WHERE employee_id=$1 AND year_month='2026-08'", [FP]))[0];
  check('needs_reapply empty while the payslip matches', await reapply(), []);
  // 8/4 근무를 300분으로 고치면(53,500원) 저장된 명세와 달라진다 → daily. 다시 반영(256,800 − 64,200 + 53,500 = 246,100)하면 빠진다.
  await db.query("UPDATE payroll_daily_work SET worked_minutes=300, gross=53500 WHERE employee_id=$1 AND work_date='2026-08-04'", [FP]);
  const fp1 = await fpPay();
  check('changed daily work → needs_reapply daily', await reapply(), [{ employee_id: FP, payroll_id: fp1.id, kind: 'daily' }]);
  await rejects('the listed row is the one settling refuses', 'DAILY_WORK_REVIEW_REQUIRED', () => settle(ctx, users.owner, FP, '2026-08'));
  await applyMonth(ctx, users.owner, FP, '2026-08', 246100, fp1.revision);
  check('re-applied → removed from needs_reapply', await reapply(), []);
  // 유급 결근 합계 미리 계산(명세와 같은 계산): 8/25 6시간 × 10,700 = 64,200.
  check('get_paid_absence_total = statement paid absence', [Number((await kit.as(users.owner, "SELECT get_paid_absence_total($1,'2026-08') t", [FP])).rows[0].t),
    Number((await q("SELECT paid_absence_pay FROM payroll WHERE employee_id=$1 AND year_month='2026-08'", [FP]))[0].paid_absence_pay)], [64200, 64200]);
  check('store manager reads another employee\'s paid absence total (G1 8/25)', Number((await kit.as(users.manager, "SELECT get_paid_absence_total($1,'2026-08') t", [G1])).rows[0].t), 64200);
  for (const key of ['regular', 'part', 'outside']) await rejects(`${key} cannot read the paid absence total`, 'DAILY_WORK_FORBIDDEN',
    () => kit.as(users[key], "SELECT get_paid_absence_total($1,'2026-08')", [G1]));
  await rejects('anon cannot call get_paid_absence_total', 'permission denied', () => kit.as(null, "SELECT get_paid_absence_total($1,'2026-08')", [G1]));
  await rejects('bad month', 'DAILY_WORK_INVALID', () => kit.as(users.owner, "SELECT get_paid_absence_total($1,'2026-13')", [G1]));
  // 점장 본인 행은 사장만(점장 직원 행을 잠시 파트타이머로 바꿔 본다).
  const [{ mgr }] = await q("SELECT employee_id mgr FROM private.store_managers WHERE store_id=$1", [S]);
  await db.query("UPDATE employees SET employment_type='part_time', hourly_wage=10700 WHERE id=$1", [mgr]);
  await rejects('manager cannot read own paid absence total', 'DAILY_WORK_FORBIDDEN', () => kit.as(users.manager, "SELECT get_paid_absence_total($1,'2026-08')", [mgr]));
  check('owner reads the manager\'s total', Number((await kit.as(users.owner, "SELECT get_paid_absence_total($1,'2026-08') t", [mgr])).rows[0].t), 0);
  await db.query("UPDATE employees SET employment_type='regular', hourly_wage=NULL WHERE id=$1", [mgr]);
  // 시급을 모르는 날의 유급 결근은 계산하지 않고 멈춘다(NW 시급을 지우고 일별 근무 없는 날에 유급 결근 줄을 둔다).
  const NW = id(9904);
  await employee(NW, F, 'QA-sg-no-wage', 'part_time');
  await db.query("UPDATE employees SET hourly_wage=NULL WHERE id=$1", [NW]);
  await db.query("INSERT INTO schedule_day_exceptions(store_id,employee_id,work_date,kind,is_paid,start_time,end_time) VALUES($1,$2,'2026-08-12','absence_approved',true,'10:00','16:00')", [F, NW]);
  await rejects('unknown rate → DAILY_WORK_RATE_REQUIRED', 'DAILY_WORK_RATE_REQUIRED', () => kit.as(users.owner, "SELECT get_paid_absence_total($1,'2026-08')", [NW]));

  // ── 정규직: 마지막 근무일 뒤 날짜가 든 스냅샷(1판)은 정산 때도 거절, needs_reapply regular. 2판으로 다시 저장하면 정산된다 ──
  //    RF 기본급 2,600,000, 8월 31일. 8/20 퇴사 → 2판 1~20일: round(2,600,000 × 20 ÷ 31) = 1,677,419원.
  const RF = id(9903);
  await employee(RF, F, 'QA-sg-regular-left', 'regular');
  const augDays = n => Array.from({ length: n }, (_, i) => ({ date: `2026-08-${String(i + 1).padStart(2, '0')}`, base_salary: 2600000, non_taxable: 0, factor: 1 }));
  await kit.as(users.owner, "INSERT INTO payroll(store_id,employee_id,year_month,gross,regular_wage_snapshot) VALUES($1,$2,'2026-08',2600000,$3::jsonb)",
    [F, RF, JSON.stringify({ version: 1, year_month: '2026-08', days: augDays(31) })]);
  check('regular payslip matches before the resignation', await reapply(), []);
  await db.query("UPDATE employees SET is_active=false, resigned_on='2026-08-20' WHERE id=$1", [RF]);
  const rfId = (await q("SELECT id FROM payroll WHERE employee_id=$1 AND year_month='2026-08'", [RF]))[0].id;
  check('resigned after saving → needs_reapply regular', await reapply(), [{ employee_id: RF, payroll_id: rfId, kind: 'regular' }]);
  await rejects('settling a v1 snapshot past the last day', 'REGULAR_SNAPSHOT_EMPLOYMENT_END_MISMATCH', () => settle(ctx, users.owner, RF, '2026-08'));
  await kit.as(users.owner, "UPDATE payroll SET regular_wage_snapshot=$2::jsonb, gross=1677419 WHERE id=$1",
    [rfId, JSON.stringify({ version: 2, year_month: '2026-08', employment_start: '2026-01-01', employment_end: '2026-08-20', days: augDays(20) })]);
  check('v2 snapshot through the last day → not listed', await reapply(), []);
  await rejects('saving a v1 snapshot past the last day', 'REGULAR_SNAPSHOT_EMPLOYMENT_END_MISMATCH', () => kit.as(users.owner,
    "UPDATE payroll SET regular_wage_snapshot=$2::jsonb, gross=2600000 WHERE id=$1", [rfId, JSON.stringify({ version: 1, year_month: '2026-08', days: augDays(31) })]));
  await settle(ctx, users.owner, RF, '2026-08');
  check('settles at 1,677,419', (await q('SELECT is_settled, gross::int g FROM payroll WHERE id=$1', [rfId]))[0], { is_settled: true, g: 1677419 });
  check('settled rows are not listed', await reapply(), []);
  // 일별 스냅샷 없는 예전 월 합계 명세(파트타이머)도 그 달 일별 근무가 있으면 정산이 막히므로 daily로 나온다(검증 트리거와 같은 조건).
  //   apply_daily_payroll로 다시 반영하면 스냅샷이 생겨 빠진다.
  const LG = id(9905);
  await employee(LG, F, 'QA-sg-legacy-total', 'part_time');
  await work(LG, F, '2026-08-04', 360, 10700);
  const [{ id: lgId }] = (await kit.as(users.owner, "INSERT INTO payroll(store_id,employee_id,year_month,gross,worked_minutes) VALUES($1,$2,'2026-08',64200,360) RETURNING id", [F, LG])).rows;
  check('legacy monthly total with daily rows → needs_reapply daily', await reapply(), [{ employee_id: LG, payroll_id: lgId, kind: 'daily' }]);
  await rejects('legacy monthly total cannot be settled', 'DAILY_WORK_REVIEW_REQUIRED', () => settle(ctx, users.owner, LG, '2026-08'));
  await applyMonth(ctx, users.owner, LG, '2026-08', 64200, (await q('SELECT revision FROM payroll WHERE id=$1', [lgId]))[0].revision);
  check('legacy row re-applied with apply_daily_payroll → removed', await reapply(), []);

  // ── 정규직 명세 '다시 만들기' = 기존 줄 UPDATE(로그인 사용자, revision 조건, 금액·스냅샷 2판 교체, is_settled=false) ──
  const rfRow = async () => (await q('SELECT revision, is_settled, first_settled_at IS NOT NULL f, gross::int g, absence_snapshot a FROM payroll WHERE id=$1', [rfId]))[0];
  const remake = (rev, gross, days) => kit.as(users.owner, `UPDATE payroll SET gross=$3, net_pay=$3, regular_wage_snapshot=$4::jsonb, is_settled=false
    WHERE id=$1 AND revision=$2 RETURNING revision, is_settled`, [rfId, rev, gross, JSON.stringify({ version: 2, year_month: '2026-08', employment_start: '2026-01-01', employment_end: '2026-08-20', days })]);
  const rf0 = await rfRow();
  const nonTax = augDays(20).map(d => ({ ...d, non_taxable: 100000 }));
  const remade = (await remake(rf0.revision, 1677419, nonTax)).rows;
  check('remake of a settled regular row passes and unsettles, revision +1, first_settled_at kept',
    [remade.length, remade[0].revision, remade[0].is_settled, (await rfRow()).f], [1, rf0.revision + 1, false, true]);
  check('stale revision updates nothing', (await remake(rf0.revision, 1677419, augDays(20))).rows.length, 0);
  // 8/12 하루치 공제(정규직 무단결근, 2,600,000 ÷ 31 = 83,871): 공제 날짜가 없는 스냅샷은 거절, 맞는 스냅샷은 19일분 1,593,548원.
  await db.query(`INSERT INTO schedule_day_exceptions(store_id,employee_id,work_date,kind,is_paid,deduct_pay,deduct_amount)
    VALUES($1,$2,'2026-08-12','absence_unexcused',false,true,83871)`, [F, RF]);
  const rf1 = await rfRow();
  await rejects('remake without the deducted day', 'REGULAR_SNAPSHOT_DEDUCTION_MISMATCH', () => remake(rf1.revision, 1677419, augDays(20)));
  const withDeduct = augDays(20).map(d => d.date === '2026-08-12' ? { ...d, deducted: true } : d);
  await remake(rf1.revision, 1593548, withDeduct);
  const rf2 = await rfRow();
  check('remake with the deducted day: gross 1,593,548, exception copied', [rf2.g, rf2.revision, rf2.a.map(x => [x.work_date, x.deduct_pay])], [1593548, rf1.revision + 1, [['2026-08-12', true]]]);
  check('remade row is listed only while it mismatches', await reapply(), []);

  // ── first_settled_at 백필: 정산됐다가 풀린 달은 급여 변경 이력의 첫 정산으로 채운다(130000 다시 실행) ──
  //    G3 8월(정산됨)을 '마이그레이션 전 정산 해제된 줄'로 되돌리고 이력에 9/2 정산 기록을 둔다.
  const [{ g3 }] = await q("SELECT id g3 FROM payroll WHERE employee_id=$1 AND year_month='2026-08'", [G3]);
  await db.exec('ALTER TABLE payroll DISABLE TRIGGER USER');
  await db.query('UPDATE payroll SET is_settled=false, settled_at=NULL, first_settled_at=NULL WHERE id=$1', [g3]);
  await db.exec('ALTER TABLE payroll ENABLE TRIGGER USER');
  await db.query(`INSERT INTO payroll_work_history(store_id,employee_id,year_month,new_record,changed_at) VALUES
    ($1,$2,'2026-08','{"is_settled":false,"settled_at":null}','2026-09-01T00:00:00Z'),
    ($1,$2,'2026-08','{"is_settled":true,"settled_at":"2026-09-02T00:00:00+00:00"}','2026-09-02T00:00:01Z'),
    ($1,$2,'2026-08','{"is_settled":true,"settled_at":"2026-09-05T00:00:00+00:00"}','2026-09-05T00:00:01Z')`, [S, G3]);
  await db.exec(await ctx.migration('20261206130000_rest_days_weekly_rest.sql'));
  check('backfill uses the first settled history record', (await q("SELECT is_settled, first_settled_at = '2026-09-02T00:00:00Z'::timestamptz f FROM payroll WHERE id=$1", [g3]))[0],
    { is_settled: false, f: true });

  console.log(`PASS settle gate: ${kit.checks} checks (QA-20261206-ABSENCE-RULES, local PGlite, no remote).`);
  return kit.checks;
}

runChainIfMain(import.meta.url);
