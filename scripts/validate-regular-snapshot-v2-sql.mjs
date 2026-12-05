// 로컬 PGlite 전용 / QA-20261206-ABSENCE-RULES. 가상 매장·직원(QA-rs-*), 2026-07 명세. 자격증명·네트워크·원격 쓰기 없음.
// 20261206130000의 정규직 급여 스냅샷 2판 검증(public.validate_regular_snapshot)·세전 합계(regular_snapshot_gross)·하루치 공제.
// 정책: docs/intent/결원-대타-주휴-인건비.md 「정규직 공제·퇴사」. 앱 계산은 lib/utils/regularWages.ts(같은 식):
//   하루치 = 그날 기본급 × 수습 계수 ÷ 그 달 일수, 세전 = 공제하지 않은 날 하루치 합계를 원 단위 반올림.
// 실행: validate-rest-days-sql.mjs의 묶음이 부른다. 이 파일을 단독으로 실행하면 QR 체인 묶음을 자식 프로세스로 돌린다.
import { makeKit, runChainIfMain, settle } from './validate-rest-days-sql.mjs';

const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const julyDays = (to = 31) => Array.from({ length: to }, (_, i) => `2026-07-${String(i + 1).padStart(2, '0')}`);
const day = (date, extra = {}) => ({ date, base_salary: 2600000, non_taxable: 200000, factor: 1, ...extra });

export async function validateRegularSnapshotV2(ctx) {
  const { db, users, S } = ctx;
  const kit = makeKit(ctx);
  const { q, check, rejects, claimed, setStart, schedule, employee } = kit;
  await setStart('2026-06-01');
  const insert = (eid, gross, snapshot) => kit.as(users.owner,
    "INSERT INTO payroll(store_id,employee_id,year_month,gross,regular_wage_snapshot) VALUES($1,$2,'2026-07',$3,$4::jsonb) RETURNING id, revision",
    [S, eid, gross, JSON.stringify(snapshot)]).then(r => r.rows[0]);
  const update = (eid, gross, snapshot) => kit.as(users.owner,
    "UPDATE payroll SET gross=$2, regular_wage_snapshot=$3::jsonb WHERE employee_id=$1 AND year_month='2026-07' RETURNING revision",
    [eid, gross, JSON.stringify(snapshot)]).then(r => r.rows[0]);
  const v1 = days => ({ version: 1, year_month: '2026-07', employment_start: '2026-01-01', days });
  const v2 = (days, end = null) => ({ version: 2, year_month: '2026-07', employment_start: '2026-01-01', ...(end ? { employment_end: end } : {}), days });

  // ── 1판은 지금과 같이 통과: 2,600,000 × 31 ÷ 31 = 2,600,000원 ──
  const R2 = id(9701), R3 = id(9702), R4 = id(9703), R5 = id(9704);
  await employee(R2, S, 'QA-rs-full', 'regular');
  await insert(R2, 2600000, v1(julyDays().map(d => day(d))));
  check('version 1 full month still accepted', Number((await q("SELECT gross FROM payroll WHERE employee_id=$1", [R2]))[0].gross), 2600000);
  await rejects('version 1 with a deducted key', 'INVALID_REGULAR_SNAPSHOT', () => update(R2, 2516129, v1(julyDays().map(d => day(d, d === '2026-07-07' ? { deducted: true } : {})))));
  await rejects('unknown version', 'INVALID_REGULAR_SNAPSHOT', () => update(R2, 2600000, { ...v1(julyDays().map(d => day(d))), version: 3 }));

  // ── 퇴사 일할: 7/15 퇴사 → 7/1~7/15, 15 × 2,600,000 ÷ 31 = 1,258,064.52 → 1,258,065원 ──
  await employee(R3, S, 'QA-rs-left', 'regular', { active: false, resigned: '2026-07-15' });
  // 마지막 근무일(resigned_on) 뒤 날짜는 1판·2판 모두 고정 코드로 거절한다(31일짜리 1판 = 예전 설치본).
  await rejects('v2 day after resigned_on', 'REGULAR_SNAPSHOT_EMPLOYMENT_END_MISMATCH', () => insert(R3, 1341935, v2(julyDays(16).map(d => day(d)))));
  await rejects('v1 full month for a resigned employee', 'REGULAR_SNAPSHOT_EMPLOYMENT_END_MISMATCH', () => insert(R3, 2600000, v1(julyDays().map(d => day(d)))));
  // 재직 중(is_active)이면 resigned_on이 남아 있어도 없는 것으로 본다(앱과 같은 규칙): 31일짜리 1판이 통과한다.
  const R6 = id(9705);
  await employee(R6, S, 'QA-rs-active-with-date', 'regular', { active: true, resigned: '2026-07-15' });
  await insert(R6, 2600000, v1(julyDays().map(d => day(d))));
  check('active employee with a leftover resigned_on: full month accepted', Number((await q("SELECT gross FROM payroll WHERE employee_id=$1", [R6]))[0].gross), 2600000);
  await rejects('v2 day after employment_end', 'INVALID_REGULAR_SNAPSHOT', () => insert(R3, 1173871, v2(julyDays(15).map(d => day(d)), '2026-07-14')));
  await rejects('v2 employment_end in another month', 'INVALID_REGULAR_SNAPSHOT', () => insert(R3, 1258065, v2(julyDays(15).map(d => day(d)), '2026-08-15')));
  await rejects('v2 without employment_start', 'INVALID_REGULAR_SNAPSHOT', () => insert(R3, 1258065, { version: 2, year_month: '2026-07', days: julyDays(15).map(d => day(d)) }));
  await rejects('v2 gross must match', 'REGULAR_SNAPSHOT_GROSS_MISMATCH', () => insert(R3, 1258064, v2(julyDays(15).map(d => day(d)), '2026-07-15')));
  await insert(R3, 1258065, v2(julyDays(15).map(d => day(d)), '2026-07-15'));
  check('resignation proration 1,258,065', Number((await q("SELECT gross FROM payroll WHERE employee_id=$1", [R3]))[0].gross), 1258065);

  // ── 하루치 공제: 7/7 무단결근(공제) → 2,600,000 ÷ 31 = 83,870.97 → 83,871원. 세전 30일 = 2,516,129.03 → 2,516,129원 ──
  await employee(R4, S, 'QA-rs-deduct', 'regular');
  await schedule(R4, S, Object.fromEntries([1, 2, 3, 4, 5].map(d => [d, ['09:00', '18:00']])));
  // 정규직은 일별 근무 줄이 없고 출퇴근만 있다(그 달 기록 1건 이상이어야 쉰 날을 묻는다).
  await kit.punch(R4, S, 'clock_in', '2026-07-01T00:00:00Z', '2026-07-01');
  await kit.punch(R4, S, 'clock_out', '2026-07-01T09:00:00Z', '2026-07-01');
  const answered = await claimed(users.owner, "SELECT private.answer_rest_day_on($1,'2026-07-07','absence_unexcused',NULL,true,'2026-08-10') r", [R4]).then(r => r.rows[0].r);
  check('deduct_amount = base ÷ days in month', [answered.deduct_pay, Number(answered.deduct_amount)], [true, 83871]);
  await rejects('version 1 is refused while a deduction is live', 'REGULAR_SNAPSHOT_DEDUCTION_MISMATCH', () => insert(R4, 2600000, v1(julyDays().map(d => day(d)))));
  await rejects('v2 deducting another day', 'REGULAR_SNAPSHOT_DEDUCTION_MISMATCH', () => insert(R4, 2516129, v2(julyDays().map(d => day(d, d === '2026-07-08' ? { deducted: true } : {})))));
  await rejects('deducted must be true', 'INVALID_REGULAR_SNAPSHOT', () => insert(R4, 2600000, v2(julyDays().map(d => day(d, d === '2026-07-07' ? { deducted: false } : {})))));
  await rejects('deducted day still counted in gross', 'REGULAR_SNAPSHOT_GROSS_MISMATCH', () => insert(R4, 2600000, v2(julyDays().map(d => day(d, d === '2026-07-07' ? { deducted: true } : {})))));
  const deductedSnap = v2(julyDays().map(d => day(d, d === '2026-07-07' ? { deducted: true } : {})));
  await insert(R4, 2516129, deductedSnap);
  const row = (await q("SELECT gross, absence_snapshot FROM payroll WHERE employee_id=$1 AND year_month='2026-07'", [R4]))[0];
  check('v2 with one deducted day: gross and the copied exception (non_taxable stays in the snapshot)',
    [Number(row.gross), row.absence_snapshot.map(x => [x.work_date, x.kind, x.deduct_pay, Number(x.deduct_amount)]), deductedSnap.days[6].non_taxable],
    [2516129, [['2026-07-07', 'absence_unexcused', true, 83871]], 200000]);
  check('server sum equals the app rule', (await q("SELECT regular_snapshot_gross($1::jsonb) g", [JSON.stringify(deductedSnap)]))[0].g, '2516129');
  // 답을 '공제 없는 승인 결근(유급)'으로 바꾸면 늘어나는 변경이라 받고, 같은 스냅샷으로는 정산할 수 없다.
  await claimed(users.owner, "SELECT private.answer_rest_day_on($1,'2026-07-07','absence_approved',NULL,false,'2026-08-10')", [R4]);
  await rejects('settling with a stale deduction list', 'REGULAR_SNAPSHOT_DEDUCTION_MISMATCH', () => settle(ctx, users.owner, R4, '2026-07'));
  // 나머지 쉰 날(근무표 평일, 기록 없음)은 승인 결근(정규직 기본 유급, 공제 없음)으로 답해야 정산할 수 있다.
  for (const r of (await q("SELECT work_date::text d FROM private.rest_day_candidates($1,'2026-07-01','2026-07-31','2026-08-10') WHERE employee_id=$2", [S, R4])))
    await claimed(users.owner, "SELECT private.answer_rest_day_on($1,$2,'absence_approved',NULL,false,'2026-08-10')", [R4, r.d]);
  await update(R4, 2600000, v1(julyDays().map(d => day(d))));
  await settle(ctx, users.owner, R4, '2026-07');
  check('re-saved without the deduction settles', (await q("SELECT is_settled, absence_snapshot->0->>'kind' k FROM payroll WHERE employee_id=$1 AND year_month='2026-07'", [R4]))[0],
    { is_settled: true, k: 'absence_approved' });
  // 정산한 적 있는 달에 다시 공제하면 줄어드는 답이라 막는다.
  await rejects('deduct again after settling', 'PAYROLL_SETTLED_REDUCTION', () =>
    claimed(users.owner, "SELECT private.answer_rest_day_on($1,'2026-07-07','absence_unexcused',NULL,true,'2026-08-10')", [R4]));

  // ── 수습 계수: 수습(0.9) 중 하루치 = 2,600,000 × 0.9 ÷ 31 = 75,483.87 → 75,484원 ──
  await employee(R5, S, 'QA-rs-probation', 'regular');
  await db.query("UPDATE employees SET is_probation=true, probation_ends_on='2026-09-30', probation_rate=0.9 WHERE id=$1", [R5]);
  check('probation factor in the one-day amount', (await q("SELECT private.regular_day_deduction($1,'2026-07-09') a", [R5]))[0].a, '75484');
  check('no probation → 83,871', (await q("SELECT private.regular_day_deduction($1,'2026-07-09') a", [R4]))[0].a, '83871');
  check('30-day month → 2,600,000 ÷ 30 = 86,667', (await q("SELECT private.regular_day_deduction($1,'2026-06-09') a", [R4]))[0].a, '86667');

  // ── resigned_on은 입사일보다 앞일 수 없다 ──
  await rejects('resigned_on before joined_at', 'employees_resigned_on_after_join', () => db.query("UPDATE employees SET resigned_on='2025-12-31' WHERE id=$1", [R2]));
  console.log(`PASS regular snapshot v2: ${kit.checks} checks (QA-20261206-ABSENCE-RULES, local PGlite, no remote).`);
  return kit.checks;
}

runChainIfMain(import.meta.url);
