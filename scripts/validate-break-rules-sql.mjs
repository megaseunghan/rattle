// 로컬 PGlite 전용 / QA-20261206-BREAK-RULES. 가상 매장·직원(QA-break-*), 2026-11 근무일. 자격증명·네트워크·원격 쓰기 없음.
// 20261206120000_break_rules.sql(휴게 기준·'휴게 못 줬어요'·일별 근무 자동 반영 재정의)을 실제 QR 출퇴근 체인 위에서 검사한다.
// 정책: docs/intent/결원-대타-주휴-인건비.md 「휴게」「권한」.
// 실행: validate-qr-auto-work-sql.mjs(= validate-qr-attendance-sql.mjs 묶음)가 QR 정정 후속 검사(이 파일 적용 뒤) 끝에
//   validateBreakRules를 부른다. 이 파일을 단독으로 실행하면 그 묶음을 자식 프로세스로 돌린다(같은 검사, 약 20초).
// 한계: 단일 연결이라 실제 동시 트랜잭션·잠금 대기는 검증하지 않는다. 원격 적용 상태를 보증하지 않는다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * private.break_minutes(raw, gap, min4, min8)의 사례 표. 앱 lib/payroll/breakRule.ts의 Jest도 같은 표
 * (scripts/fixtures/break-rule-cases.json)를 읽는다. 표를 바꾸면 RATTLE_WRITE_BREAK_FIXTURE=1로 한 번 실행해 JSON을 다시 쓴다.
 * 규칙: raw ≥ 480이면 min8, raw ≥ 240이면 min4, 아니면 0. 쌍 사이 빈 시간(gap)은 이미 쉰 것 → greatest(0, 규칙 − gap). raw를 넘지 않는다.
 */
export const BREAK_RULE_CASES = [
  { raw: 0, gap: 0, min4: 30, min8: 60, expected: 0 },
  { raw: 120, gap: 0, min4: 30, min8: 60, expected: 0 },
  { raw: 239, gap: 0, min4: 30, min8: 60, expected: 0 },
  { raw: 240, gap: 0, min4: 30, min8: 60, expected: 30 },
  { raw: 300, gap: 0, min4: 30, min8: 60, expected: 30 },
  { raw: 479, gap: 0, min4: 30, min8: 60, expected: 30 },
  { raw: 480, gap: 0, min4: 30, min8: 60, expected: 60 },
  { raw: 540, gap: 0, min4: 30, min8: 60, expected: 60 },
  { raw: 1440, gap: 0, min4: 30, min8: 60, expected: 60 },
  { raw: 300, gap: 10, min4: 30, min8: 60, expected: 20 },
  { raw: 300, gap: 30, min4: 30, min8: 60, expected: 0 },
  { raw: 300, gap: 45, min4: 30, min8: 60, expected: 0 },
  { raw: 520, gap: 20, min4: 30, min8: 60, expected: 40 },
  { raw: 480, gap: 60, min4: 30, min8: 60, expected: 0 },
  { raw: 480, gap: 240, min4: 30, min8: 60, expected: 0 },
  { raw: 230, gap: 0, min4: 30, min8: 60, expected: 0 },
  { raw: 240, gap: 0, min4: 0, min8: 60, expected: 0 },
  { raw: 480, gap: 0, min4: 30, min8: 0, expected: 0 },
  { raw: 480, gap: 0, min4: 30, min8: 30, expected: 30 },
  { raw: 600, gap: 0, min4: 45, min8: 90, expected: 90 },
  { raw: 240, gap: 0, min4: 180, min8: 180, expected: 180 },
  { raw: 480, gap: 5, min4: 180, min8: 180, expected: 175 },
  { raw: 0, gap: 30, min4: 180, min8: 180, expected: 0 },
];

const FIXTURE = new URL('./fixtures/break-rule-cases.json', import.meta.url);
const MIGRATION = '20261206120000_break_rules.sql';

export async function validateBreakRules({ db, users, store, emp, as, migration }) {
  let checks = 0;
  const check = (label, actual, expected) => { assert.deepEqual(actual, expected, label); checks++; };
  const rejects = async (label, code, fn) => {
    await assert.rejects(fn, e => String(e.message).includes(code), `${label} (${code})`); checks++;
  };
  const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
  const E1 = id(9101), E2 = id(9102);
  const q = async (sql, params = []) => (await db.query(sql, params)).rows;
  /** 로그인한 사용자로 안쪽(private) 함수를 부른다: 클라이언트 역할은 실행 권한이 없으므로 소유자 연결 + JWT sub만 흉내 낸다. */
  const claimed = async (user, sql, params = []) => {
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [user ?? '']);
    try { return await db.query(sql, params); } finally { await db.query("SELECT set_config('request.jwt.claim.sub','',false)"); }
  };
  const setRuleOn = (user, payType, enabled, min4, min8, today) =>
    claimed(user, 'SELECT private.set_store_break_rule_on($1,$2,$3,$4,$5,$6)', [store, payType, enabled, min4, min8, today]);
  const manual = (eid, kind, at) => as(users.owner, 'SELECT record_manual_attendance($1,$2,$3,$4,$5) r', [store, eid, kind, at, 'QA-break']);
  /** KST 날짜 date의 hh:mm(UTC) 출근~퇴근 한 쌍(UTC 00~14시는 같은 KST 날짜). */
  const pair = async (eid, date, from, to) => { await manual(eid, 'clock_in', `${date}T${from}:00Z`); await manual(eid, 'clock_out', `${date}T${to}:00Z`); };
  const day = async (eid, date) => (await q(`SELECT raw_minutes AS raw, break_minutes AS brk, break_waived AS waived, worked_minutes AS worked,
    gross::int AS gross, applied_hourly_wage::int AS rate, status, record_source AS source FROM payroll_daily_work WHERE employee_id=$1 AND work_date=$2`, [eid, date]))[0];
  const revision = async (eid, date) => (await q('SELECT revision FROM payroll_daily_work WHERE employee_id=$1 AND work_date=$2', [eid, date]))[0].revision;
  const allDaily = async () => (await q('SELECT to_jsonb(w)::text AS r FROM payroll_daily_work w ORDER BY id')).map(row => row.r);
  const waive = (user, eid, date, waived) => as(user, 'SELECT set_daily_break_waived($1,$2,$3)', [eid, date, waived]);
  const migrationSql = await migration(MIGRATION);

  // 0) 사례 표: SQL 순수 함수와 JSON(앱 Jest가 읽는 표)이 같은지.
  if (process.env.RATTLE_WRITE_BREAK_FIXTURE === '1') await writeFile(FIXTURE, `${JSON.stringify(BREAK_RULE_CASES, null, 2)}\n`);
  check('fixture JSON equals the case table', JSON.parse(await readFile(FIXTURE, 'utf8')), BREAK_RULE_CASES);
  for (const c of BREAK_RULE_CASES) {
    const [{ v }] = await q('SELECT private.break_minutes($1,$2,$3,$4) AS v', [c.raw, c.gap, c.min4, c.min8]);
    check(`break_minutes(${c.raw},${c.gap},${c.min4},${c.min8})`, v, c.expected);
  }
  check('null raw/gap are 0', (await q('SELECT private.break_minutes(NULL,0,30,60) a, private.break_minutes(480,NULL,30,60) b'))[0], { a: 0, b: 60 });

  // 1) 권한: 안쪽 함수·표는 클라이언트가 못 쓰고, 공개 RPC는 로그인 사용자만.
  for (const fn of ['private.break_minutes(integer,integer,integer,integer)', 'private.set_store_break_rule_on(uuid,text,boolean,integer,integer,date)',
    'private.refresh_attendance_daily_work(uuid,date[])']) {
    for (const role of ['anon', 'authenticated']) check(`${role} cannot execute ${fn}`, (await q('SELECT has_function_privilege($1,$2,$3) ok', [role, fn, 'EXECUTE']))[0].ok, false);
  }
  for (const fn of ['public.get_store_break_rules(uuid)', 'public.set_store_break_rule(uuid,text,boolean,integer,integer)', 'public.set_daily_break_waived(uuid,date,boolean)']) {
    check(`anon cannot execute ${fn}`, (await q('SELECT has_function_privilege($1,$2,$3) ok', ['anon', fn, 'EXECUTE']))[0].ok, false);
    check(`authenticated executes ${fn}`, (await q('SELECT has_function_privilege($1,$2,$3) ok', ['authenticated', fn, 'EXECUTE']))[0].ok, true);
  }
  for (const [table, priv] of [['public.store_break_rules', 'SELECT'], ['public.store_break_rules', 'INSERT'], ['public.store_break_rules', 'UPDATE'],
    ['private.attendance_break_waivers', 'SELECT'], ['private.attendance_break_waivers', 'INSERT']]) {
    check(`authenticated has no ${priv} on ${table}`, (await q('SELECT has_table_privilege($1,$2,$3) ok', ['authenticated', table, priv]))[0].ok, false);
  }
  check('RLS on store_break_rules', (await q("SELECT relrowsecurity r FROM pg_class WHERE oid='public.store_break_rules'::regclass"))[0].r, true);
  await rejects('owner cannot insert rules directly', 'permission denied', () =>
    as(users.owner, "INSERT INTO store_break_rules(store_id,pay_type,effective_from,enabled,min4_minutes,min8_minutes) VALUES($1,'hourly','2026-11-01',true,30,60)", [store]));
  const definers = await q(`SELECT p.oid::regprocedure::text AS f, p.prosecdef AS d, coalesce(array_to_string(p.proconfig,','),'') AS c FROM pg_proc p
    WHERE p.oid IN ('private.refresh_attendance_daily_work(uuid,date[])'::regprocedure,'private.set_store_break_rule_on(uuid,text,boolean,integer,integer,date)'::regprocedure,
     'public.get_store_break_rules(uuid)'::regprocedure,'public.set_store_break_rule(uuid,text,boolean,integer,integer)'::regprocedure,
     'public.set_daily_break_waived(uuid,date,boolean)'::regprocedure) ORDER BY 1`);
  check('every new definer function pins search_path', definers.filter(r => !r.d || !r.c.startsWith('search_path=')).map(r => r.f), []);

  // 2) 예전 줄은 그대로(raw NULL·0·false), 아직 규칙이 없어 모든 줄이 0분 차감.
  const legacy = (await q('SELECT count(*)::int n, count(*) FILTER (WHERE break_minutes<>0 OR break_waived)::int bad FROM payroll_daily_work WHERE raw_minutes IS NULL'))[0];
  assert.ok(legacy.n > 0, 'chain has rows written before this migration'); checks++;
  check('legacy rows keep raw NULL, break 0, waived false', legacy.bad, 0);
  check('no rule yet: QR rows written by the new definition deduct nothing',
    (await q("SELECT count(*)::int n FROM payroll_daily_work WHERE raw_minutes IS NOT NULL AND (break_minutes<>0 OR worked_minutes<>raw_minutes)"))[0].n, 0);

  await as(users.owner, "INSERT INTO employees(id,store_id,user_id,name,is_active,employment_type,hourly_wage,joined_at) VALUES($1,$2,NULL,'QA-break-1',true,'part_time',12000,'2026-01-01')", [E1, store]);
  await pair(E1, '2026-11-02', '00:00', '09:00');
  check('before any rule: 540 raw, no break', await day(E1, '2026-11-02'),
    { raw: 540, brk: 0, waived: false, worked: 540, gross: 108000, rate: 12000, status: 'approved', source: 'qr_auto' });

  // 3) 휴게 기준 저장: 사장만. 점장·직원·파트·다른 매장·로그인 없음은 거절. 분 0~180.
  for (const key of ['manager', 'regular', 'part', 'outside']) {
    await rejects(`${key} cannot save a break rule`, 'BREAK_RULE_OWNER_REQUIRED', () => as(users[key], "SELECT set_store_break_rule($1,'hourly',true,30,60)", [store]));
  }
  await rejects('manager cannot use the dated inner function either', 'BREAK_RULE_OWNER_REQUIRED', () => setRuleOn(users.manager, 'hourly', true, 30, 60, '2026-11-01'));
  await rejects('anon cannot save a break rule', 'permission denied', () => as(null, "SELECT set_store_break_rule($1,'hourly',true,30,60)", [store]));
  for (const [label, args] of [['181 minutes', ['hourly', true, 30, 181]], ['negative minutes', ['hourly', true, -1, 60]], ['unknown pay type', ['weekly', true, 30, 60]],
    ['enabled null', ['hourly', null, 30, 60]], ['enabled without minutes', ['hourly', true, null, 60]]]) {
    await rejects(`owner input check: ${label}`, 'BREAK_RULE_INVALID', () => as(users.owner, 'SELECT set_store_break_rule($1,$2,$3,$4,$5)', [store, ...args]));
  }
  const before = await allDaily();
  await as(users.owner, "SELECT set_store_break_rule($1,'monthly',true,30,60)", [store]);
  const [{ today }] = await q("SELECT ((now() AT TIME ZONE 'Asia/Seoul')::date)::text AS today");
  check('public save applies from the Korean date today',
    await q("SELECT effective_from::text f, enabled, min4_minutes, min8_minutes, created_by::text AS creator FROM store_break_rules WHERE store_id=$1", [store]),
    [{ f: today, enabled: true, min4_minutes: 30, min8_minutes: 60, creator: users.owner }]);
  await setRuleOn(users.owner, 'hourly', true, 30, 60, '2026-11-03');
  check('saving rules recalculates no stored daily work', await allDaily(), before);

  // 4) 켠 날부터 적용: 찍힌 분·뺀 분 저장과 금액 제약.
  await pair(E1, '2026-11-03', '00:00', '09:00');
  check('8h+ day deducts min8', await day(E1, '2026-11-03'),
    { raw: 540, brk: 60, waived: false, worked: 480, gross: 96000, rate: 12000, status: 'approved', source: 'qr_auto' });
  await pair(E1, '2026-11-04', '00:00', '04:00');
  check('first pair alone (240) deducts min4', (await day(E1, '2026-11-04')).brk, 30);
  await pair(E1, '2026-11-04', '04:20', '09:00');
  check('gap between pairs counts as break already taken', await day(E1, '2026-11-04'),
    { raw: 520, brk: 40, waived: false, worked: 480, gross: 96000, rate: 12000, status: 'approved', source: 'qr_auto' });
  await pair(E1, '2026-11-05', '00:00', '05:00');
  check('4h+ day deducts min4', (await day(E1, '2026-11-05')), { raw: 300, brk: 30, waived: false, worked: 270, gross: 54000, rate: 12000, status: 'approved', source: 'qr_auto' });
  await pair(E1, '2026-11-06', '00:00', '03:59');
  check('under 4h deducts nothing', (await day(E1, '2026-11-06')), { raw: 239, brk: 0, waived: false, worked: 239, gross: 47800, rate: 12000, status: 'approved', source: 'qr_auto' });
  // 켜기 전 날짜는 나중에 다시 계산돼도 0분이다.
  // 빈 시간 10분 → 규칙이 맞았다면 50분을 뺐을 날이다.
  await pair(E1, '2026-11-02', '09:10', '10:00');
  check('date before the rule stays undeducted when recalculated', await day(E1, '2026-11-02'),
    { raw: 590, brk: 0, waived: false, worked: 590, gross: 118000, rate: 12000, status: 'approved', source: 'qr_auto' });
  check('every row keeps gross = round(worked × rate / 60) and worked = raw − break',
    (await q('SELECT count(*)::int n FROM payroll_daily_work WHERE gross<>round(worked_minutes*applied_hourly_wage/60) OR (raw_minutes IS NOT NULL AND worked_minutes<>raw_minutes-break_minutes)'))[0].n, 0);
  await rejects('shape check rejects a stale raw/worked pair', 'payroll_daily_work_break_shape', () =>
    db.query("UPDATE payroll_daily_work SET worked_minutes=worked_minutes-1, gross=round((worked_minutes-1)*applied_hourly_wage/60) WHERE employee_id=$1 AND work_date='2026-11-03'", [E1]));
  check('month snapshot shape unchanged (keys compared by app/server)',
    (await q("SELECT array_agg(k ORDER BY k) keys FROM jsonb_object_keys(daily_work_month_snapshot($1,'2026-11')->0) k", [E1]))[0].keys,
    ['applied_hourly_wage', 'gross', 'id', 'revision', 'status', 'work_date', 'worked_minutes']);

  // 5) '휴게 못 줬어요': 사장 또는 본인이 아닌 점장. 그 날짜만 다시 계산, 다시 계산돼도 유지.
  const rev3 = await revision(E1, '2026-11-03');
  await waive(users.owner, E1, '2026-11-03', true);
  check('waived day pays all punched minutes', await day(E1, '2026-11-03'),
    { raw: 540, brk: 0, waived: true, worked: 540, gross: 108000, rate: 12000, status: 'approved', source: 'qr_auto' });
  check('waive bumps the revision once', await revision(E1, '2026-11-03'), rev3 + 1);
  check('history keeps the waived transition', (await q("SELECT new_record->>'break_waived' w, new_record->>'break_minutes' b FROM payroll_daily_work_history WHERE employee_id=$1 AND work_date='2026-11-03' ORDER BY changed_at DESC, id DESC LIMIT 1", [E1]))[0], { w: 'true', b: '0' });
  await waive(users.owner, E1, '2026-11-03', true);
  check('same state again is a no-op', await revision(E1, '2026-11-03'), rev3 + 1);
  await waive(users.owner, E1, '2026-11-03', false);
  check('unwaive in an unsettled month deducts again', (await day(E1, '2026-11-03')).brk, 60);
  await waive(users.manager, E1, '2026-11-05', true);
  check('manager may waive another employee', (await day(E1, '2026-11-05')), { raw: 300, brk: 0, waived: true, worked: 300, gross: 60000, rate: 12000, status: 'approved', source: 'qr_auto' });
  await pair(E1, '2026-11-05', '05:10', '06:00');
  check('waiver survives recalculation from a new pair', (await day(E1, '2026-11-05')), { raw: 350, brk: 0, waived: true, worked: 350, gross: 70000, rate: 12000, status: 'approved', source: 'qr_auto' });
  await pair(emp.manager, '2026-11-03', '00:00', '09:00');
  check('manager own day is deducted too', (await day(emp.manager, '2026-11-03')).brk, 60);
  await rejects('manager cannot waive own day', 'BREAK_WAIVE_FORBIDDEN', () => waive(users.manager, emp.manager, '2026-11-03', true));
  for (const key of ['regular', 'part', 'outside']) {
    await rejects(`${key} cannot waive`, 'BREAK_WAIVE_FORBIDDEN', () => waive(users[key], E1, '2026-11-04', true));
  }
  await rejects('anon cannot waive', 'permission denied', () => waive(null, E1, '2026-11-04', true));
  await waive(users.owner, emp.manager, '2026-11-03', true);
  check('owner may waive the manager day', (await day(emp.manager, '2026-11-03')).waived, true);
  await rejects('no QR daily work on that date', 'BREAK_WAIVE_NOT_FOUND', () => waive(users.owner, E1, '2026-11-20', true));
  await rejects('unknown employee is forbidden (no existence leak)', 'BREAK_WAIVE_FORBIDDEN', () => waive(users.owner, id(9199), '2026-11-03', true));
  check('failed attempts leave no waiver rows', (await q("SELECT count(*)::int n FROM private.attendance_break_waivers WHERE work_date='2026-11-20' OR employee_id=$1", [id(9199)]))[0].n, 0);

  // 6) 정산한 달: '다시 빼기'(급여 감소)는 거절, 더 주는 쪽(못 줬어요)은 기존 규칙대로 정산만 풀린다.
  await waive(users.owner, E1, '2026-11-04', true);
  await db.query(`INSERT INTO payroll(store_id,employee_id,year_month,gross,worked_minutes,daily_work_snapshot,is_settled,settled_at)
    SELECT $1,$2,'2026-11',sum(gross),sum(worked_minutes),daily_work_month_snapshot($2,'2026-11'),true,now()
    FROM payroll_daily_work WHERE employee_id=$2 AND to_char(work_date,'YYYY-MM')='2026-11' AND status='approved'`, [store, E1]);
  const settledDay = await day(E1, '2026-11-04');
  await rejects('unwaive in a settled month', 'PAYROLL_SETTLED_REDUCTION', () => waive(users.owner, E1, '2026-11-04', false));
  check('rejected unwaive keeps the waiver and the day', [await day(E1, '2026-11-04'),
    (await q("SELECT count(*)::int n FROM private.attendance_break_waivers WHERE employee_id=$1 AND work_date='2026-11-04'", [E1]))[0].n], [settledDay, 1]);
  check('rejected unwaive keeps the settlement', (await q("SELECT is_settled FROM payroll WHERE employee_id=$1 AND year_month='2026-11'", [E1]))[0].is_settled, true);
  await waive(users.owner, E1, '2026-11-03', true);
  check('increase in a settled month recalculates and clears settlement (existing rule)',
    [(await day(E1, '2026-11-03')).worked, (await q("SELECT is_settled FROM payroll WHERE employee_id=$1 AND year_month='2026-11'", [E1]))[0].is_settled], [540, false]);
  await db.query("UPDATE payroll SET settled_at=now() WHERE employee_id=$1 AND year_month='2026-11'", [E1]);
  await rejects('settled_at alone still counts as settled once', 'PAYROLL_SETTLED_REDUCTION', () => waive(users.owner, E1, '2026-11-04', false));

  // 7) 규칙 바꾸기: 끈 날, 같은 날 다시 저장(그날 줄만 바뀜), 월급제 줄은 파트타이머에 안 맞음.
  await setRuleOn(users.owner, 'hourly', false, 30, 60, '2026-11-10');
  await pair(E1, '2026-11-10', '00:00', '09:00');
  check('rule turned off: no break', (await day(E1, '2026-11-10')).brk, 0);
  const beforeResave = await allDaily();
  await setRuleOn(users.owner, 'hourly', true, 45, 90, '2026-11-10');
  check('same-day save replaces that row only', await q("SELECT effective_from::text f, enabled, min4_minutes a, min8_minutes b FROM store_break_rules WHERE store_id=$1 AND pay_type='hourly' ORDER BY effective_from", [store]),
    [{ f: '2026-11-03', enabled: true, a: 30, b: 60 }, { f: '2026-11-10', enabled: true, a: 45, b: 90 }]);
  check('same-day save recalculates nothing either', await allDaily(), beforeResave);
  await pair(E1, '2026-11-11', '00:00', '09:00');
  check('new minutes apply from the next calculation', await day(E1, '2026-11-11'),
    { raw: 540, brk: 90, waived: false, worked: 450, gross: 90000, rate: 12000, status: 'approved', source: 'qr_auto' });
  // 시급제는 하루 먼저 끄고 월급제를 더 늦은 날 켠다: 형태 구분이 빠지면 월급제 줄이 최신으로 잡혀 바로 드러난다.
  await setRuleOn(users.owner, 'hourly', false, 30, 60, '2026-11-11');
  await setRuleOn(users.owner, 'monthly', true, 30, 60, '2026-11-12');
  await pair(E1, '2026-11-12', '00:00', '09:00');
  check('monthly rule does not apply to part-timers', (await day(E1, '2026-11-12')).brk, 0);
  check('regular member reads the rules in force today', await as(users.regular, 'SELECT pay_type, enabled, min4_minutes, min8_minutes, effective_from::text f FROM get_store_break_rules($1)', [store]).then(r => r.rows),
    [{ pay_type: 'hourly', enabled: false, min4_minutes: 30, min8_minutes: 60, f: '2026-11-11' }, { pay_type: 'monthly', enabled: true, min4_minutes: 30, min8_minutes: 60, f: today }]);
  check('part-timer reads too', (await as(users.part, 'SELECT count(*)::int n FROM get_store_break_rules($1)', [store])).rows[0].n, 2);
  await rejects('other store member cannot read', 'STORE_ACCESS_DENIED', () => as(users.outside, 'SELECT * FROM get_store_break_rules($1)', [store]));
  await rejects('anon cannot read', 'permission denied', () => as(null, 'SELECT * FROM get_store_break_rules($1)', [store]));

  // 8) 수습 트리거와 함께: 휴게를 뺀 분 × 수습 시급, '못 줬어요'로 다시 계산해도 시급을 두 번 곱하지 않는다.
  const probation = await migration('20261127130000_probation_rate.sql');
  const fnStart = probation.indexOf('CREATE OR REPLACE FUNCTION private.apply_part_time_probation()');
  const fnEnd = probation.indexOf('END $$;', fnStart) + 'END $$;'.length;
  const trigger = await migration('20261127124000_part_time_probation_daily_work.sql');
  const trStart = trigger.indexOf('DROP TRIGGER IF EXISTS payroll_daily_work_probation');
  const trEnd = trigger.indexOf('private.apply_part_time_probation();', trStart) + 'private.apply_part_time_probation();'.length;
  await db.exec(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS is_probation boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS probation_ends_on date, ADD COLUMN IF NOT EXISTS probation_started_at timestamptz, ADD COLUMN IF NOT EXISTS probation_rate numeric(5,4);
    ${probation.slice(fnStart, fnEnd)}
    ${trigger.slice(trStart, trEnd)}`);
  await as(users.owner, "INSERT INTO employees(id,store_id,user_id,name,is_active,employment_type,hourly_wage,joined_at,is_probation,probation_ends_on,probation_rate) VALUES($1,$2,NULL,'QA-break-2',true,'part_time',12000,'2026-11-01',true,'2026-11-30',0.9)", [E2, store]);
  await setRuleOn(users.owner, 'hourly', true, 30, 60, '2026-11-13');
  await pair(E2, '2026-11-13', '00:00', '09:00');
  check('probation rate applies to minutes after break', await day(E2, '2026-11-13'),
    { raw: 540, brk: 60, waived: false, worked: 480, gross: 86400, rate: 10800, status: 'approved', source: 'qr_auto' });
  await waive(users.owner, E2, '2026-11-13', true);
  check('waive recalculation keeps the probation rate (no double multiply)', await day(E2, '2026-11-13'),
    { raw: 540, brk: 0, waived: true, worked: 540, gross: 97200, rate: 10800, status: 'approved', source: 'qr_auto' });
  check('all QR syncs completed', (await q("SELECT count(*)::int n FROM private.attendance_work_sync WHERE employee_id IN ($1,$2) AND state<>'completed'", [E1, E2]))[0].n, 0);

  // 9) 다시 실행해도 같은 결과, 고치지 않는 함수는 이 파일에 없다.
  const rulesBefore = await q('SELECT to_jsonb(r)::text r FROM store_break_rules r ORDER BY id');
  const dailyBefore = await allDaily();
  await db.exec(migrationSql);
  check('rerun keeps rules', await q('SELECT to_jsonb(r)::text r FROM store_break_rules r ORDER BY id'), rulesBefore);
  check('rerun recalculates nothing', await allDaily(), dailyBefore);
  const code = migrationSql.replace(/--[^\n]*/g, '');
  check('wrapped in one transaction', [code.trim().startsWith('BEGIN;'), code.trim().endsWith('COMMIT;')], [true, true]);
  check('does not touch summary/labor/snapshot functions or the settlement guards',
    ['get_financial_summaries_v2', 'get_daily_labor_sources', 'daily_work_month_snapshot', 'validate_daily_payroll_snapshot', 'guard_manager_self_pay', 'sync_attendance_daily_work_trigger']
      .filter(name => code.includes(name)), []);
  check('no backfill or bulk recalculation in the migration', /PERFORM\s+private\.refresh_attendance_daily_work/.test(code.slice(0, code.indexOf('CREATE OR REPLACE FUNCTION public.set_daily_break_waived'))), false);

  console.log(`PASS break rules: ${checks} checks (QA-20261206-BREAK-RULES, local PGlite, no remote).`);
  return { checks };
}

// 단독 실행: QR 자동 반영 묶음을 자식 프로세스로 돌린다(그 묶음이 이 검사를 부른다). 같은 모듈을 다시 import하면 TLA 순환이 생겨서 프로세스를 나눈다.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const chain = fileURLToPath(new URL('./validate-qr-auto-work-sql.mjs', import.meta.url));
  const run = spawnSync(process.execPath, [chain], { stdio: 'inherit', env: process.env });
  if (run.status !== 0) process.exit(run.status ?? 1);
}
