// 로컬 PGlite 전용 / QA-20261206-ABSENCE-RULES. 가상 매장·직원(QA-wr-*), 2026-06~2027-01 근무일. 자격증명·네트워크·원격 쓰기 없음.
// 20261206130000의 주휴 계산(private.weekly_rest_for_period)과 get_weekly_rest_estimates·confirm_weekly_rest, 일별 근무가 바뀌면
// 다시 확인(stale)·정산 해제, apply_daily_payroll의 주휴 유지/풀기를 검사한다.
// 정책: docs/intent/결원-대타-주휴-인건비.md 「주휴수당」「적용 시작」「권한」.
// 실행: validate-rest-days-sql.mjs의 묶음이 부른다. 이 파일을 단독으로 실행하면 QR 체인 묶음을 자식 프로세스로 돌린다.
// 기대 금액은 손으로 셌다: 금액 = round(min(약속 분, 2400) × 그 주 마지막 근무일 시급 ÷ 300) (= 약속 시간 ÷ 5 × 시급).
import { applyMonth, makeKit, runChainIfMain, settle, zeroCalc } from './validate-rest-days-sql.mjs';

const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const addDays = (date, n) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const TUE_THU_SAT = { 2: ['11:00', '17:00'], 4: ['11:00', '17:00'], 6: ['11:00', '17:00'] };
const WEEK = [{ s: '2026-06-29', e: '2026-07-05' }, { s: '2026-07-06', e: '2026-07-12' }, { s: '2026-07-13', e: '2026-07-19' }, { s: '2026-07-20', e: '2026-07-26' }];

export async function validateWeeklyRest(ctx) {
  const { db, users, S, MGR } = ctx;
  const kit = makeKit(ctx);
  const { q, check, rejects, claimed, setStart, schedule, work, employee } = kit;
  const wr = async (eid, from, to, today) => (await q('SELECT private.weekly_rest_for_period($1,$2,$3,$4) w', [eid, from, to, today]))[0].w;
  const july = eid => wr(eid, '2026-07-01', '2026-07-31', '2026-08-10');
  const pick = (weeks, keys = ['week_start', 'promised_minutes', 'basis', 'reason', 'amount']) => weeks.map(w => keys.map(k => w[k]));
  /** 월요일 monday부터 offsets(0=월) 날짜에 minutes분 근무, 시급 rate(날짜별 배열 가능). */
  const weekWork = async (eid, monday, offsets, minutes, rate) => {
    for (const [i, off] of offsets.entries()) await work(eid, S, addDays(monday, off), minutes, Array.isArray(rate) ? rate[i] : rate);
  };
  const exception = (eid, date, kind, extra = {}) => db.query(`INSERT INTO schedule_day_exceptions(store_id,employee_id,work_date,kind,is_paid,start_time,end_time)
    VALUES($1,$2,$3,$4,$5,'11:00','17:00')`, [S, eid, date, kind, extra.paid ?? null]);
  await setStart('2026-06-01');
  // 시급제 휴게: 4시간 이상 30분, 8시간 이상 60분(2026-06-01부터).
  await db.query("INSERT INTO store_break_rules(store_id,pay_type,effective_from,enabled,min4_minutes,min8_minutes) VALUES($1,'hourly','2026-06-01',true,30,60)", [S]);

  // ── A: 화·목·토 11~17시(하루 6시간 − 휴게 30분 = 330분) → 주 990분(16.5시간) → 16.5 ÷ 5 × 10,700 = 35,310원 ──
  const A = id(9601);
  await employee(A, S, 'QA-wr-A', 'part_time');
  await schedule(A, S, TUE_THU_SAT);
  for (const w of WEEK) await weekWork(A, w.s, [1, 3, 5], 330, 10700);
  await weekWork(A, '2026-07-27', [1, 3, 5], 330, 10700); // 7/28·7/30(7월 날짜, 쉰 날 없게)·8/1
  const aWeeks = await july(A);
  check('A: four weeks whose Sunday is in July (6/29~7/5 included, 7/27~8/2 goes to August)', pick(aWeeks),
    WEEK.map(w => [w.s, 990, 'schedule', 'ok', 35310]));
  check('A: week_end and hourly_wage keys', [aWeeks[0].week_end, aWeeks[0].hourly_wage], ['2026-07-05', 10700]);
  check('A: weeks not yet over are left out (today 7/19 → only 7/5 and 7/12)',
    (await wr(A, '2026-07-01', '2026-07-31', '2026-07-19')).map(w => w.week_end), ['2026-07-05', '2026-07-12']);
  check('A: June weeks after the start (6/1) are listed; no work → no_work 0원', pick(await wr(A, '2026-06-01', '2026-06-30', '2026-08-10'), ['week_end', 'reason', 'amount']),
    [['2026-06-07', 'no_work', 0], ['2026-06-14', 'no_work', 0], ['2026-06-21', 'no_work', 0], ['2026-06-28', 'no_work', 0]]);

  // ── B: 무단결근 주만 0원, 승인 결근·매장이 쉰 날·대타로 쉰 날은 주휴 유지 ──
  const B = id(9602);
  await employee(B, S, 'QA-wr-B', 'part_time');
  await schedule(B, S, TUE_THU_SAT);
  await weekWork(B, WEEK[0].s, [1, 3, 5], 330, 10700);
  await weekWork(B, WEEK[1].s, [1, 5], 330, 10700); await exception(B, '2026-07-09', 'absence_unexcused');
  await weekWork(B, WEEK[2].s, [3, 5], 330, 10700); await exception(B, '2026-07-14', 'absence_approved', { paid: false });
  await weekWork(B, WEEK[3].s, [5], 330, 10700); await exception(B, '2026-07-21', 'store_closed', { paid: false });
  await exception(B, '2026-07-23', 'cover_out');
  check('B: unexcused week 0, approved absence / store closed / cover-out weeks keep weekly rest', pick(await july(B), ['reason', 'amount']),
    [['ok', 35310], ['unexcused_absence', 0], ['ok', 35310], ['ok', 35310]]);

  // ── C·D: 15시간 경계. C 월~금 10~13시(180분, 4시간 미만 휴게 없음) → 900분 = 15시간 → 900 ÷ 300 × 10,700 = 32,100원.
  //        D 월~금 10:00~12:59 → 895분 → 15시간 미만, 직전 4주 기록 없음 → under_15h 0원 ──
  const C = id(9603), D = id(9604);
  await employee(C, S, 'QA-wr-C', 'part_time'); await employee(D, S, 'QA-wr-D', 'part_time');
  const weekdays = t => Object.fromEntries([1, 2, 3, 4, 5].map(d => [d, t]));
  await schedule(C, S, weekdays(['10:00', '13:00'])); await schedule(D, S, weekdays(['10:00', '12:59']));
  await weekWork(C, WEEK[0].s, [0, 1, 2, 3, 4], 180, 10700); await weekWork(D, WEEK[0].s, [0, 1, 2, 3, 4], 179, 10700);
  check('C: exactly 15 hours qualifies', pick(await july(C))[0], ['2026-06-29', 900, 'schedule', 'ok', 32100]);
  check('C: weeks without any work are no_work, 0원', pick(await july(C), ['reason', 'amount']).slice(1), [['no_work', 0], ['no_work', 0], ['no_work', 0]]);
  check('D: 895 minutes is under 15 hours', pick(await july(D))[0], ['2026-06-29', 895, 'schedule', 'under_15h', 0]);

  // ── E: 약속 895분이지만 직전 4주(6/1~6/28) 실제 평균 1,000분 → 대상, 평균으로 계산: 1,000 ÷ 300 × 10,700 = 35,666.67 → 35,667원 ──
  const E = id(9605);
  await employee(E, S, 'QA-wr-E', 'part_time');
  await schedule(E, S, weekdays(['10:00', '12:59']));
  for (const m of ['2026-06-01', '2026-06-08', '2026-06-15', '2026-06-22']) await weekWork(E, m, [0, 1, 2, 3, 4], 200, 10700);
  await weekWork(E, WEEK[0].s, [0, 1, 2, 3, 4], 179, 10700);
  check('E: prior 4-week average decides and is used as the promised time', pick(await july(E))[0], ['2026-06-29', 1000, 'actual', 'ok', 35667]);

  // ── F: 월~토 09~18시(540 − 60 = 480분) → 2,880분, 40시간(2,400분) 상한 → 2,400 ÷ 300 × 10,700 = 85,600원 ──
  const F = id(9606);
  await employee(F, S, 'QA-wr-F', 'part_time');
  await schedule(F, S, Object.fromEntries([1, 2, 3, 4, 5, 6].map(d => [d, ['09:00', '18:00']])));
  await weekWork(F, WEEK[0].s, [0, 1, 2, 3, 4, 5], 480, 10700);
  check('F: 40-hour cap', pick(await july(F))[0], ['2026-06-29', 2880, 'schedule', 'ok', 85600]);

  // ── G: 주 중 시급 변경(화 10,700 → 목·토 11,000): 그 주 마지막 근무일 시급 → 990 ÷ 300 × 11,000 = 36,300원 ──
  const G = id(9607);
  await employee(G, S, 'QA-wr-G', 'part_time');
  await schedule(G, S, TUE_THU_SAT);
  await weekWork(G, WEEK[0].s, [1, 3, 5], 330, [10700, 11000, 11000]);
  check('G: wage of the last worked day in the week', [aPick(await july(G))].flat(), ['2026-06-29', 990, 'ok', 11000, 36300]);

  // ── H: 근무표 이력 없음 → 직원 주 근무시간(1,200분) → 1,200 ÷ 300 × 10,700 = 42,800원.
  //    I: 근무표·주 근무시간 없음 → 실제(960분) → 960 ÷ 300 × 10,700 = 34,240원. J: 시급에 주휴 포함 → included_in_wage 0원 ──
  const H = id(9608), I = id(9609), J = id(9610);
  await employee(H, S, 'QA-wr-H', 'part_time', { weeklyMinutes: 1200 });
  await employee(I, S, 'QA-wr-I', 'part_time');
  await employee(J, S, 'QA-wr-J', 'part_time', { included: true });
  await schedule(J, S, TUE_THU_SAT);
  for (const eid of [H, I, J]) await weekWork(eid, WEEK[0].s, [0, 1, 2, 3], 240, 10700);
  check('H: contract hours when the schedule is unknown', pick(await july(H))[0], ['2026-06-29', 1200, 'contract', 'ok', 42800]);
  check('I: actual minutes when neither is known', pick(await july(I))[0], ['2026-06-29', 960, 'actual', 'ok', 34240]);
  check('J: included in the hourly wage', pick(await july(J), ['reason', 'amount'])[0], ['included_in_wage', 0]);

  // ── K: 7/8(수) 퇴사 → 그 주는 left_before_week_end 0원, 다음 주부터는 없음. 앞 주는 그대로 ──
  const K = id(9611);
  await employee(K, S, 'QA-wr-K', 'part_time', { active: false, resigned: '2026-07-08' });
  await schedule(K, S, TUE_THU_SAT);
  await weekWork(K, WEEK[0].s, [1, 3, 5], 330, 10700); await weekWork(K, WEEK[1].s, [1], 330, 10700);
  check('K: resigned mid-week', pick(await july(K), ['week_start', 'reason', 'amount']), [['2026-06-29', 'ok', 35310], ['2026-07-06', 'left_before_week_end', 0]]);

  // ── 정규직은 계산 대상이 아니다 ──
  check('regular employee has no weekly rest', await wr(MGR, '2026-07-01', '2026-07-31', '2026-08-10'), []);

  // ── 달 넘는 주(12/28~1/3)는 일요일(1/3)이 든 1월 기간에 귀속. 적용 시작 2027-01-01: 12월 기간은 계산 안 함,
  //    시작일 전 무단결근(12/29)은 개근을 깨지 않는다 ──
  const M = id(9612);
  await employee(M, S, 'QA-wr-M', 'part_time');
  await schedule(M, S, TUE_THU_SAT);
  await weekWork(M, '2026-12-28', [1, 3, 5], 330, 10700); // 12/29, 12/31, 1/2
  await weekWork(M, '2026-12-21', [1, 3, 5], 330, 10700);
  await exception(M, '2026-12-26', 'absence_unexcused');
  await setStart('2027-01-01');
  check('M: week 12/28~1/3 belongs to January (35,310)', pick(await wr(M, '2027-01-01', '2027-01-31', '2027-02-01')).slice(0, 1),
    [['2026-12-28', 990, 'schedule', 'ok', 35310]]);
  check('M: December period has no weeks before the rules start', await wr(M, '2026-12-01', '2026-12-31', '2027-02-01'), []);
  await exception(M, '2026-12-29', 'absence_unexcused');
  check('M: unexcused absence before the start date does not break the week', pick(await wr(M, '2027-01-01', '2027-01-31', '2027-02-01'), ['reason'])[0], ['ok']);
  await exception(M, '2027-01-02', 'absence_unexcused');
  check('M: unexcused absence after the start date breaks it', pick(await wr(M, '2027-01-01', '2027-01-31', '2027-02-01'), ['reason', 'amount'])[0], ['unexcused_absence', 0]);
  await setStart('2026-06-01');

  // ── 예상 조회(관리자는 매장 전체), 확인(더하기) ──
  const estimates = (user, today = '2026-08-10') => claimed(user, 'SELECT private.get_weekly_rest_estimates_on($1,$2,$3) e', [S, '2026-07', today]).then(r => r.rows[0].e);
  const est = async eid => (await estimates(users.owner)).find(e => e.employee_id === eid);
  const a0 = await est(A);
  check('estimate before a payslip: total, not confirmed, no payroll', [a0.total, a0.confirmed, a0.confirmed_amount, a0.payroll_id, a0.edited, a0.stale], [141240, false, null, null, false, false]);
  check('manager reads estimates too', (await estimates(users.manager)).length, (await estimates(users.owner)).length);
  for (const key of ['regular', 'outside']) await rejects(`${key} cannot read store estimates`, 'PAYROLL_CLOSE_FORBIDDEN', () => estimates(users[key]));
  // A 7월 명세: 7월 날짜 13일 × 330분 × 10,700 ÷ 60(= 58,850) = 765,050원.
  const pA = await applyMonth(ctx, users.owner, A, '2026-07', 765050);
  check('A payslip without weekly rest: weekly_rest_pay NULL (not 0)', [Number(pA.gross), pA.weekly_rest_pay, Number(pA.paid_absence_pay)], [765050, null, 0]);
  const confirm = (user, payrollId, revision, amount, edited, gross, today = '2026-08-10') =>
    claimed(user, 'SELECT to_jsonb(private.confirm_weekly_rest_on($1,$2,$3,$4,$5::jsonb,$6)) r', [payrollId, revision, amount, edited, JSON.stringify(zeroCalc(gross)), today]).then(r => r.rows[0].r);
  await rejects('amount must equal the server total unless edited', 'WEEKLY_REST_INVALID', () => confirm(users.owner, pA.id, pA.revision, 141000, false, 906050));
  await rejects('gross must be daily + paid absence + amount', 'WEEKLY_REST_INVALID', () => confirm(users.owner, pA.id, pA.revision, 141240, false, 765050));
  await rejects('old revision', 'WEEKLY_REST_CHANGED', () => confirm(users.owner, pA.id, pA.revision - 1, 141240, false, 906290));
  await rejects('negative edited amount', 'WEEKLY_REST_INVALID', () => confirm(users.owner, pA.id, pA.revision, -1, true, 765049));
  for (const key of ['regular', 'part', 'outside']) await rejects(`${key} cannot confirm`, 'WEEKLY_REST_FORBIDDEN', () => confirm(users[key], pA.id, pA.revision, 141240, false, 906290));
  const c1 = await confirm(users.manager, pA.id, pA.revision, 141240, false, 906290);
  check('confirm stores amount, snapshot, who/when, gross = 765,050 + 141,240', [Number(c1.gross), Number(c1.weekly_rest_pay), c1.weekly_rest_snapshot.length,
    c1.weekly_rest_confirmed_by, c1.weekly_rest_confirmed_at != null, c1.weekly_rest_edited, c1.is_settled], [906290, 141240, 4, users.manager, true, false, false]);
  const a1 = await est(A);
  check('estimate after confirm', [a1.confirmed, Number(a1.confirmed_amount), a1.stale, a1.payroll_id], [true, 141240, false, pA.id]);
  const c2 = await confirm(users.owner, pA.id, c1.revision, 100000, true, 865050);
  check('owner edits the amount', [Number(c2.weekly_rest_pay), c2.weekly_rest_edited, Number(c2.gross)], [100000, true, 865050]);
  const c3 = await confirm(users.owner, pA.id, c2.revision, null, false, 765050);
  check('NULL amount removes weekly rest (back to undecided)', [c3.weekly_rest_pay, c3.weekly_rest_snapshot, c3.weekly_rest_confirmed_by, c3.weekly_rest_edited, Number(c3.gross)], [null, null, null, false, 765050]);
  const c4 = await confirm(users.owner, pA.id, c3.revision, 141240, false, 906290);
  // 다시 반영하면서 주휴를 포함한 세전을 보내면 유지, 빼면 풀린다.
  const kept = await applyMonth(ctx, users.owner, A, '2026-07', 906290, c4.revision);
  check('apply_daily_payroll keeps a current confirmation when gross includes it', [Number(kept.weekly_rest_pay), Number(kept.gross)], [141240, 906290]);
  // 정산 → 일별 근무(그 주 마지막 날 시급)가 바뀌면 주휴 계산이 달라져 다시 확인 필요, 정산도 풀린다.
  await settle(ctx, users.owner, A, '2026-07');
  check('settled with weekly rest', (await q("SELECT is_settled FROM payroll WHERE id=$1", [pA.id]))[0].is_settled, true);
  // 한 번 정산된 달: 지금 계산과 같은(stale 아닌) 주휴를 줄이거나 풀거나, 주휴를 뺀 세전으로 다시 반영하면 막는다.
  // (위 c2·c3의 줄이기·풀기는 정산한 적 없는 달이라 허용. 아래 근무가 바뀐 뒤(stale)의 다시 반영은 허용.)
  const ps = (await q("SELECT revision FROM payroll WHERE id=$1", [pA.id]))[0];
  await rejects('settled month: lowering the current weekly rest', 'PAYROLL_SETTLED_REDUCTION', () => confirm(users.owner, pA.id, ps.revision, 100000, true, 865050));
  await rejects('settled month: removing the current weekly rest', 'PAYROLL_SETTLED_REDUCTION', () => confirm(users.owner, pA.id, ps.revision, null, false, 765050));
  await rejects('settled month: re-apply dropping the current weekly rest', 'PAYROLL_SETTLED_REDUCTION', () => applyMonth(ctx, users.owner, A, '2026-07', 765050, ps.revision));
  // 주휴만 정확히 뺀 세전이 아닌 불일치(예: 유급 결근을 엇갈려 64,200을 더 넣음)는 지금처럼 합계 불일치다(다시 불러오면 풀림).
  await rejects('settled month: other gross mismatch stays a total mismatch', 'DAILY_PAYROLL_TOTAL_MISMATCH', () => applyMonth(ctx, users.owner, A, '2026-07', 765050 + 64200, ps.revision));
  check('rejected reductions keep the settlement and weekly rest', (await q("SELECT is_settled, weekly_rest_pay::int w, revision FROM payroll WHERE id=$1", [pA.id]))[0],
    { is_settled: true, w: 141240, revision: ps.revision });
  await db.query("UPDATE payroll_daily_work SET applied_hourly_wage=11000, gross=round(330*11000/60.0) WHERE employee_id=$1 AND work_date='2026-07-18'", [A]);
  check('changed daily work unsettles the month with weekly rest', (await q("SELECT is_settled, weekly_rest_pay::int w FROM payroll WHERE id=$1", [pA.id]))[0], { is_settled: false, w: 141240 });
  const a2 = await est(A);
  check('estimate shows stale: confirmed false, amount still in gross', [a2.confirmed, Number(a2.confirmed_amount), a2.stale, a2.total], [false, 141240, true, 141240 - 35310 + 36300]);
  const p2 = (await q("SELECT revision FROM payroll WHERE id=$1", [pA.id]))[0];
  await rejects('stale month cannot be confirmed before re-applying daily work', 'WEEKLY_REST_CHANGED', () => confirm(users.owner, pA.id, p2.revision, 142230, false, 789580));
  // 새 일별 합계 = 765,050 − 58,850 + 60,500 = 766,700. 주휴를 뺀 세전을 보내면 확인이 풀린다.
  await rejects('keeping a stale confirmation is a mismatch', 'DAILY_PAYROLL_TOTAL_MISMATCH', () => applyMonth(ctx, users.owner, A, '2026-07', 766700 + 141240, p2.revision));
  const re = await applyMonth(ctx, users.owner, A, '2026-07', 766700, p2.revision);
  check('re-apply without weekly rest clears the stale confirmation', [re.weekly_rest_pay, re.weekly_rest_snapshot, Number(re.gross)], [null, null, 766700]);
  // 풀린 뒤에도 마지막 정산 때 주휴(141,240)가 하한으로 남는다: 하한 = least(141,240, 지금 계산 142,230) = 141,240.
  check('last settled weekly rest kept after the clear', Number((await q('SELECT settled_weekly_rest_pay s FROM payroll WHERE id=$1', [pA.id]))[0].s), 141240);
  await rejects('cleared: confirming 0 by edit is refused', 'PAYROLL_SETTLED_REDUCTION', () => confirm(users.owner, pA.id, re.revision, 0, true, 766700));
  await rejects('cleared: confirming below the floor is refused', 'PAYROLL_SETTLED_REDUCTION', () => confirm(users.owner, pA.id, re.revision, 141239, true, 766700 + 141239));
  await rejects('cleared: settling again without weekly rest is refused', 'WEEKLY_REST_CHANGED', () => settle(ctx, users.owner, A, '2026-07'));
  const sAfter = async () => (await q('SELECT is_settled, settled_weekly_rest_pay::int s FROM payroll WHERE id=$1', [pA.id]))[0];
  check('failed settle keeps settled_weekly_rest_pay (141,240) and stays unsettled', await sAfter(), { is_settled: false, s: 141240 });
  // 하한(141,240) 이상·지금 계산(142,230) 미만 금액은 받는다(사장님이 고친 금액). 정산이 아닌 수정이라 마지막 정산 금액은 그대로다.
  const cm = await confirm(users.owner, pA.id, re.revision, 141500, true, 766700 + 141500);
  check('between floor and calculation: 141,500 edit is accepted', [Number(cm.weekly_rest_pay), cm.weekly_rest_edited], [141500, true]);
  check('non-settle update keeps settled_weekly_rest_pay (141,240)', await sAfter(), { is_settled: false, s: 141240 });
  const c5 = await confirm(users.owner, pA.id, cm.revision, 142230, false, 766700 + 142230);
  check('confirm again with the new total (35,310 × 3 + 36,300 = 142,230)', Number(c5.weekly_rest_pay), 142230);
  // 정산한 적 있는 달에서 계산이 바뀐(stale) 뒤의 확인: 7/20부터 근무표를 11~18시로 늘려 계산을 올린다(일별 근무는 그대로).
  await kit.schedule(A, S, { 2: ['11:00', '18:00'], 4: ['11:00', '18:00'], 6: ['11:00', '18:00'] }, '2026-07-20');
  const upEst = await est(A);
  const up = upEst.total;
  check('schedule change raises the estimate and marks it stale', [up > 142230, upEst.stale], [true, true]);
  await rejects('stale settled month: editing down to 0 is refused', 'PAYROLL_SETTLED_REDUCTION', () => confirm(users.owner, pA.id, c5.revision, 0, true, 766700));
  // 하한은 마지막 정산 금액 기준(141,240): 정산 뒤 확인만 한 142,230보다 낮아도 하한 이상이면 받는다(아래 c8 앞에서 확인).
  await rejects('stale settled month: below the last settled amount is refused', 'PAYROLL_SETTLED_REDUCTION', () => confirm(users.owner, pA.id, c5.revision, 141239, true, 766700 + 141239));
  await rejects('stale settled month: removing while the calculation is above 0', 'PAYROLL_SETTLED_REDUCTION', () => confirm(users.owner, pA.id, c5.revision, null, false, 766700));
  const c6 = await confirm(users.owner, pA.id, c5.revision, up, false, 766700 + up);
  check('stale settled month: the new calculated amount is accepted', [Number(c6.weekly_rest_pay), c6.weekly_rest_edited], [up, false]);
  const c7 = await confirm(users.owner, pA.id, c6.revision, up + 1000, true, 766700 + up + 1000);
  check('increase is always accepted', Number(c7.weekly_rest_pay), up + 1000);
  // 근무표를 되돌리면 계산이 142,230으로 낮아진다: 다시 계산한 낮은 금액 그대로는 받고, 그보다 낮게 고치는 것은 거절.
  await db.query("DELETE FROM employee_schedule_history WHERE employee_id=$1 AND valid_from='2026-07-20'", [A]);
  await rejects('recomputed lower: editing below the floor is refused', 'PAYROLL_SETTLED_REDUCTION', () => confirm(users.owner, pA.id, c7.revision, 141239, true, 766700 + 141239));
  const c8 = await confirm(users.owner, pA.id, c7.revision, 142230, false, 766700 + 142230);
  check('recomputed lower amount is accepted as calculated', [Number(c8.weekly_rest_pay), (await est(A)).stale], [142230, false]);
  // 지금 계산 금액으로 다시 확인하면 정산이 통과하고, 마지막 정산 금액이 새 금액으로 바뀐다.
  const rowA = async () => (await q('SELECT is_settled, revision, weekly_rest_pay w, settled_weekly_rest_pay s FROM payroll WHERE id=$1', [pA.id]))[0];
  await settle(ctx, users.owner, A, '2026-07');
  check('re-settled with the confirmed amount; last settled = 142,230', [(await rowA()).is_settled, Number((await rowA()).s)], [true, 142230]);
  // 정산한 달에서 계산이 낮아진 경우(7/20부터 11~16시로 줄임): 낮아진 금액으로 확인·정산을 받는다.
  await kit.schedule(A, S, { 2: ['11:00', '16:00'], 4: ['11:00', '16:00'], 6: ['11:00', '16:00'] }, '2026-07-20');
  const low = (await est(A)).total;
  const c9 = await confirm(users.owner, pA.id, (await rowA()).revision, low, false, 766700 + low);
  await settle(ctx, users.owner, A, '2026-07');
  check('lower recalculated amount confirms and settles', [low < 142230, Number(c9.weekly_rest_pay), (await rowA()).is_settled, Number((await rowA()).s)], [true, low, true, low]);
  await db.query("DELETE FROM employee_schedule_history WHERE employee_id=$1 AND valid_from='2026-07-20'", [A]);
  // 지금 계산이 0이 된 경우(시급에 주휴 포함으로 바꿈): 다시 넣기로 주휴가 풀린 채 정산을 받는다(하한 0).
  await db.query('UPDATE employees SET weekly_rest_included=true WHERE id=$1', [A]);
  await applyMonth(ctx, users.owner, A, '2026-07', 766700, (await rowA()).revision);
  await settle(ctx, users.owner, A, '2026-07');
  check('calculation 0: settles without weekly rest, last settled = 0', [(await rowA()).is_settled, (await rowA()).w, Number((await rowA()).s)], [true, null, 0]);
  await db.query('UPDATE employees SET weekly_rest_included=NULL WHERE id=$1', [A]);
  // 되돌리면 계산 142,230. 마지막 정산이 0이라 하한이 없고, 늘려 확인한 뒤 정산한다(아래 흐름이 주휴가 있는 정산된 달을 쓴다).
  const c10 = await confirm(users.owner, pA.id, (await rowA()).revision, 142230, false, 766700 + 142230);
  check('increase after a 0 settlement', Number(c10.weekly_rest_pay), 142230);
  // settled_weekly_rest_pay가 NULL인 예전 정산 줄은 하한이 없다(같은 줄을 잠시 NULL로 바꿔 하한 함수를 본다).
  const floorA = async () => Number((await q("SELECT private.weekly_rest_floor(p,'2026-08-10') f FROM payroll p WHERE id=$1", [pA.id]))[0].f);
  await db.exec('ALTER TABLE payroll DISABLE TRIGGER USER');
  await db.query('UPDATE payroll SET settled_weekly_rest_pay=NULL WHERE id=$1', [pA.id]);
  const floorNull = await floorA();
  await db.query('UPDATE payroll SET settled_weekly_rest_pay=0 WHERE id=$1', [pA.id]);
  await db.exec('ALTER TABLE payroll ENABLE TRIGGER USER');
  check('old settled row with NULL settled_weekly_rest_pay has no floor', floorNull, 0);
  // 쉰 날 답(무단결근)이 바뀌어도 주휴가 걸린 달 정산이 풀린다: B 7월 명세 없이 A로 확인 — 예외 줄 추가.
  await settle(ctx, users.owner, A, '2026-07');
  await exception(A, '2026-07-01', 'absence_approved', { paid: false });
  check('exception in the month unsettles', (await q("SELECT is_settled FROM payroll WHERE id=$1", [pA.id]))[0].is_settled, false);
  // 이미 정산한 적 있는 달의 주휴를 없애는 무단결근 답은 막는다(쉰 날 후보가 되도록 근무 한 줄을 지운다).
  await db.query("DELETE FROM payroll_daily_work WHERE employee_id=$1 AND work_date='2026-07-23'", [A]);
  await db.query("DELETE FROM schedule_day_exceptions WHERE employee_id=$1 AND work_date='2026-07-01'", [A]);
  await rejects('unexcused answer removing settled weekly rest', 'PAYROLL_SETTLED_REDUCTION', () =>
    claimed(users.owner, "SELECT private.answer_rest_day_on($1,'2026-07-23','absence_unexcused',NULL,false,'2026-08-10')", [A]));
  await claimed(users.owner, "SELECT private.answer_rest_day_on($1,'2026-07-23','absence_approved',false,false,'2026-08-10')", [A]);
  check('approved (unpaid) absence on that day is allowed and keeps weekly rest', pick(await july(A), ['reason'])[3], ['ok']);
  // 정산 → 일별 근무가 바뀜(7/25 시급 11,000 → 그 주 주휴 계산이 달라져 stale) → 다시 넣기로 주휴가 풀림(weekly_rest_pay NULL)
  // → 이미 답한 날(7/23 승인 결근)을 무단결근으로 바꾸기: 마지막 정산 때 주휴가 남아 있으므로 막는다(하한을 내리는 길).
  const dailySum = async () => Number((await q("SELECT sum(gross) g FROM payroll_daily_work WHERE employee_id=$1 AND status='approved' AND work_date BETWEEN '2026-07-01' AND '2026-07-31'", [A]))[0].g);
  // 7/23 근무를 지웠으니 먼저 다시 넣고(주휴가 풀려 있으면 지금 계산으로 다시 확인) 정산한다.
  const r0 = await rowA();
  if (r0.w == null) {
    const ra = await applyMonth(ctx, users.owner, A, '2026-07', await dailySum(), r0.revision);
    await confirm(users.owner, pA.id, ra.revision, (await est(A)).total, false, (await dailySum()) + (await est(A)).total);
  } else {
    await applyMonth(ctx, users.owner, A, '2026-07', (await dailySum()) + Number(r0.w), r0.revision);
  }
  await settle(ctx, users.owner, A, '2026-07');
  check('settled again with weekly rest before the change', [(await rowA()).is_settled, Number((await rowA()).s) > 0], [true, true]);
  await db.query("UPDATE payroll_daily_work SET applied_hourly_wage=11000, gross=round(330*11000/60.0) WHERE employee_id=$1 AND work_date='2026-07-25'", [A]);
  const dailyJuly = await dailySum();
  await applyMonth(ctx, users.owner, A, '2026-07', dailyJuly, (await rowA()).revision);
  check('re-apply cleared weekly rest; last settled stays above 0', [(await rowA()).w, Number((await rowA()).s) > 0], [null, true]);
  await rejects('cleared: changing an answered day to unexcused is refused', 'PAYROLL_SETTLED_REDUCTION', () =>
    claimed(users.owner, "SELECT private.answer_rest_day_on($1,'2026-07-23','absence_unexcused',NULL,false,'2026-08-10')", [A]));
  // 같은 판정(weekly_rest_month_locked)을 휴게 다시 빼기·마감 뒤 출퇴근 감액 판정도 쓴다: 그 주 일요일이 든 달 기준.
  const locked = async d => (await q('SELECT private.weekly_rest_month_locked($1,$2::date) l', [A, d]))[0].l;
  check('week lock: 7/23 (Sunday 7/26, July settled with weekly rest) locked; 7/28 (Sunday 8/2, no August payslip) not',
    [await locked('2026-07-23'), await locked('2026-07-28')], [true, false]);

  // ── 권한·서버 칸: 앱이 주휴 칸을 직접 못 쓴다 ──
  await rejects('client cannot write settled_weekly_rest_pay', 'PAYROLL_SERVER_OWNED', () =>
    kit.as(users.owner, 'UPDATE payroll SET settled_weekly_rest_pay=0 WHERE id=$1', [pA.id]));
  await rejects('client cannot write weekly_rest_pay directly', 'PAYROLL_SERVER_OWNED', () =>
    kit.as(users.owner, 'UPDATE payroll SET weekly_rest_pay=1 WHERE id=$1', [pA.id]));
  await rejects('anon cannot call confirm', 'permission denied', () => kit.as(null, "SELECT confirm_weekly_rest($1,0,1,false,'{}'::jsonb)", [pA.id]));
  check('public estimate wrapper works for the owner', Array.isArray((await kit.as(users.owner, "SELECT get_weekly_rest_estimates($1,'2026-07') e", [S])).rows[0].e), true);
  await db.query("DELETE FROM store_break_rules WHERE store_id=$1", [S]);
  console.log(`PASS weekly rest: ${kit.checks} checks (QA-20261206-ABSENCE-RULES, local PGlite, no remote).`);
  return kit.checks;

  function aPick(weeks) { return [weeks[0].week_start, weeks[0].promised_minutes, weeks[0].reason, weeks[0].hourly_wage, weeks[0].amount]; }
}

runChainIfMain(import.meta.url);
