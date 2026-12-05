// 로컬 PGlite 전용 / QA-20261206-ABSENCE-RULES. 가상 매장·직원(QA-abs-*), 2026-03~09 근무일. 자격증명·네트워크·원격 쓰기 없음.
// 20261206100000~140000(근무표 이력·대타·휴게·쉰 날·주휴·정산 막기·마감 뒤 감액 정정)을 실제 QR 출퇴근 체인 위에서 검사한다.
// 이 파일: 체인 준비(축약 보조 표·함수 + 실제 마이그레이션 적용)와 쉰 날 검사. 나머지 검사는 아래 파일들이 맡고 여기서 차례로 부른다.
//   validate-weekly-rest-sql.mjs, validate-regular-snapshot-v2-sql.mjs, validate-settle-gate-sql.mjs, validate-pay-reduction-sql.mjs
// 정책: docs/intent/결원-대타-주휴-인건비.md 「쉰 날」「매장이 쉰 날」「적용 시작」「권한」.
// 실행: validate-qr-auto-work-sql.mjs(= validate-qr-attendance-sql.mjs 묶음)가 휴게 검사 뒤 validateAbsenceRulesSuite를 부른다.
//   이 파일(또는 위 네 파일)을 단독으로 실행하면 그 묶음을 자식 프로세스로 돌린다.
// 날짜에 기대는 판단은 '오늘'을 인자로 받는 안쪽 함수(private.*_on)로 검사한다(KST 새벽에도 깨지지 않게).
// 한계: 단일 연결이라 실제 동시 트랜잭션·잠금 대기는 검증하지 않는다. 원격 적용 상태를 보증하지 않는다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ABSENCE_MIGRATIONS = ['20261206100000_schedule_history_and_day_exceptions.sql', '20261206110000_shift_cover.sql',
  '20261206130000_rest_days_weekly_rest.sql', '20261206140000_settle_gate_and_pay_reduction.sql'];

const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;

/** 검사 도우미 묶음. 각 검사 파일이 같은 모양으로 쓴다. */
export function makeKit({ db, as, users }) {
  const kit = { checks: 0 };
  kit.q = async (sql, params = []) => (await db.query(sql, params)).rows;
  kit.check = (label, actual, expected) => { assert.deepEqual(actual, expected, label); kit.checks++; };
  kit.ok = (label, value) => { assert.ok(value, label); kit.checks++; };
  kit.rejects = async (label, code, fn) => {
    await assert.rejects(fn, e => String(e.message).includes(code), `${label} (${code})`); kit.checks++;
  };
  kit.as = as;
  /** 로그인한 사용자로 안쪽(private) 함수를 부른다: 소유자 연결 + JWT sub만 흉내 낸다(클라이언트 역할은 실행 권한이 없다). */
  kit.claimed = async (user, sql, params = []) => {
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [user ?? '']);
    try { return await db.query(sql, params); } finally { await db.query("SELECT set_config('request.jwt.claim.sub','',false)"); }
  };
  kit.setStart = date => db.query("UPDATE private.payroll_rule_settings SET value=$1 WHERE key='absence_rules_start'", [date]);
  /** 요일별 근무표 이력(일요일=0). days: {1:['11:00','17:00'], ...} 나머지 요일은 쉬는 날. */
  kit.schedule = async (eid, store, days, validFrom = '2026-01-01') => {
    for (let dow = 0; dow < 7; dow++) {
      const slot = days[dow];
      await db.query(`INSERT INTO employee_schedule_history(store_id,employee_id,day_of_week,is_working,start_time,end_time,valid_from,source)
        VALUES($1,$2,$3,$4,$5,$6,$7,'edit')`, [store, eid, dow, !!slot, slot?.[0] ?? null, slot?.[1] ?? null, validFrom]);
    }
  };
  /** 승인된 일별 근무 한 줄(수기). 세전 = round(분 × 시급 ÷ 60). */
  kit.work = (eid, store, date, minutes, rate) => db.query(`INSERT INTO payroll_daily_work(store_id,employee_id,work_date,worked_minutes,applied_hourly_wage,gross,status,record_source,note)
    VALUES($1,$2,$3,$4,$5,round($4::int*$5::numeric/60.0),'approved','manual','QA-abs')`, [store, eid, date, minutes, rate]);
  /** 출퇴근 한 줄(관리자 수기 기록 모양). at은 timestamptz 문자열. */
  kit.punch = (eid, store, kind, at, date) => db.query(`INSERT INTO attendance_punches(store_id,employee_id,kind,punched_at,work_date,source,note)
    VALUES($1,$2,$3,$4::timestamptz,$5::date,'manual','QA-abs') RETURNING id`, [store, eid, kind, at, date]).then(r => r.rows[0].id);
  // 직원 추가는 사장으로(채용 급여 확인 트리거가 관리자 계정을 본다).
  kit.employee = (eid, store, name, type, extra = {}) => kit.claimed(users.owner, `INSERT INTO employees(id,store_id,user_id,name,is_active,employment_type,hourly_wage,base_salary,joined_at,
      weekly_minutes,weekly_rest_included,resigned_on)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, [eid, store, extra.user ?? null, name, extra.active ?? true, type,
    extra.wage ?? (type === 'part_time' ? 10700 : null), extra.base ?? (type === 'part_time' ? null : 2600000), extra.joined ?? '2026-01-01',
    extra.weeklyMinutes ?? null, extra.included ?? null, extra.resigned ?? null]);
  return kit;
}

/** 공제 0원 계산값(앱 calculatePayroll 결과 모양). 세전 = 과세 = 실지급. */
export const zeroCalc = gross => ({ gross, taxable_base: gross, national_pension: 0, health_insurance: 0, long_term_care: 0, employment_insurance: 0,
  income_tax: 0, local_income_tax: 0, withholding_tax: 0, net_pay: gross, calculation_version: 'qa-abs' });

/** 파트타이머 월 명세 반영(apply_daily_payroll, 로그인 사용자). 일별 근무 스냅샷은 서버 함수로 만든다. 저장된 줄을 돌려준다. */
export async function applyMonth({ db, as }, user, eid, ym, gross, revision = null) {
  const [{ s }] = (await db.query('SELECT daily_work_month_snapshot($1,$2) s', [eid, ym])).rows;
  const rows = (await as(user, 'SELECT to_jsonb(apply_daily_payroll($1,$2,$3::jsonb,$4::jsonb,$5)) r', [eid, ym, JSON.stringify(s), JSON.stringify(zeroCalc(gross)), revision])).rows;
  return rows[0].r;
}

/** 정산 완료로 바꾼다(소유자 연결 + 그 사용자의 JWT sub: prepare_payroll_work의 관리자 확인이 그 사용자로 돈다). */
export async function settle({ db }, user, eid, ym) {
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [user]);
  try { return await db.query("UPDATE payroll SET is_settled=true, settled_at=now() WHERE employee_id=$1 AND year_month=$2", [eid, ym]); }
  finally { await db.query("SELECT set_config('request.jwt.claim.sub','',false)"); }
}

/**
 * QR 체인 끝에 결원·주휴 마이그레이션을 얹는다. 체인에 없는 보조 표·함수는 같은 뜻의 축약본으로 만든다.
 * 실제 정의를 쓰는 것: prepare_payroll_work(20261018), validate_regular_snapshot 트리거(20261027010000 정의를 130000이 다시 정의),
 *   점장 본인 급여 가드(20261202200000), 수습 트리거(break-rules 검사가 이미 넣음), 100000·110000·130000·140000.
 */
export async function prepareAbsenceChain({ db, users, store, migration }) {
  const q = async (sql, params = []) => (await db.query(sql, params)).rows;
  const resigned = await migration('20261204233000_resigned_member_access.sql');
  const currentMember = resigned.match(/CREATE OR REPLACE FUNCTION private\.is_current_store_member\([\s\S]*?\n\$\$;/)?.[0];
  assert.ok(currentMember, 'is_current_store_member definition found');
  await db.exec(`CREATE SCHEMA IF NOT EXISTS rls; GRANT USAGE ON SCHEMA rls TO anon, authenticated, service_role;
    CREATE OR REPLACE FUNCTION rls.admin_store_ids() RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
      SELECT coalesce(array_agg(s.id ORDER BY s.id), '{}'::uuid[]) FROM public.stores s WHERE public.is_store_admin(s.id) $$;
    CREATE OR REPLACE FUNCTION rls.my_employee_keys() RETURNS TABLE(store_id uuid, employee_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
      SELECT e.store_id, e.id FROM public.employees e WHERE e.user_id = (SELECT auth.uid()) $$;
    GRANT EXECUTE ON FUNCTION rls.admin_store_ids(), rls.my_employee_keys() TO authenticated;
    ${currentMember}
    ALTER TABLE notifications ADD COLUMN IF NOT EXISTS recipient_user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
      ADD COLUMN IF NOT EXISTS board_post_id uuid, ADD COLUMN IF NOT EXISTS board_comment_id uuid, ADD COLUMN IF NOT EXISTS push_claimed_at timestamptz;
    -- 체인의 급여 변경 이력은 축약본이다. 130000 백필(정산됐다가 풀린 달)이 읽는 changed_at만 실제 정의(20261016)와 같게 더한다.
    ALTER TABLE payroll_work_history ADD COLUMN IF NOT EXISTS changed_at timestamptz NOT NULL DEFAULT now();
    CREATE TABLE IF NOT EXISTS notification_user_settings(store_id uuid NOT NULL, user_id uuid NOT NULL, setting_key text NOT NULL,
      enabled boolean NOT NULL, PRIMARY KEY(store_id, user_id, setting_key));
    CREATE TABLE IF NOT EXISTS push_tokens(token text PRIMARY KEY, user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE, platform text NOT NULL DEFAULT 'ios');
    ALTER TABLE employees ADD COLUMN IF NOT EXISTS weekly_minutes integer, ADD COLUMN IF NOT EXISTS weekly_rest_included boolean,
      ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
      ADD COLUMN IF NOT EXISTS is_probation boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS probation_ends_on date,
      ADD COLUMN IF NOT EXISTS probation_started_at timestamptz, ADD COLUMN IF NOT EXISTS probation_rate numeric(5,4);`);
  // 실제 payroll 트리거(체인에는 없는 것): 값 보정·정산 해제, 정규직 스냅샷 검증, 점장 본인 급여 가드.
  const prepare = await migration('20261018_part_time_minutes_settlement.sql');
  const wages = await migration('20261027010000_wage_effective_baselines.sql');
  const regularFn = wages.match(/CREATE (OR REPLACE )?FUNCTION public\.validate_regular_snapshot\(\)[\s\S]*?END \$\$;/)?.[0];
  assert.ok(regularFn, 'validate_regular_snapshot definition found');
  await db.exec(`${prepare.replace(/^BEGIN;|COMMIT;\s*$/gm, '')}
    DROP TRIGGER IF EXISTS prepare_payroll_work ON payroll;
    CREATE TRIGGER prepare_payroll_work BEFORE INSERT OR UPDATE ON public.payroll FOR EACH ROW EXECUTE FUNCTION public.prepare_payroll_work();
    ${regularFn.replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION')}
    DROP TRIGGER IF EXISTS validate_regular_snapshot ON payroll;
    CREATE TRIGGER validate_regular_snapshot BEFORE INSERT OR UPDATE ON public.payroll FOR EACH ROW EXECUTE FUNCTION public.validate_regular_snapshot();`);
  await db.exec(await migration('20261202200000_manager_self_pay_guard.sql'));
  for (const name of ABSENCE_MIGRATIONS) await db.exec(await migration(name));
  // 다시 실행해도 같은 결과(130000·140000).
  const before = await q('SELECT to_jsonb(p)::text r FROM payroll p ORDER BY id');
  for (const name of ABSENCE_MIGRATIONS.slice(2)) await db.exec(await migration(name));
  assert.deepEqual(await q('SELECT to_jsonb(p)::text r FROM payroll p ORDER BY id'), before, 'rerun of 130000/140000 changes no payroll row');
  // 이 검사의 매장 B(사장 = 체인 사장, 점장 = 체인 점장 계정의 새 직원). 체인 매장의 자료와 섞이지 않게 따로 둔다.
  const S = id(9500), MGR = id(9501), MGR_MEMBER = id(9502);
  await db.query("INSERT INTO stores(id,owner_id,name) VALUES($1,$2,'QA-abs-store')", [S, users.owner]);
  await db.query("INSERT INTO store_members(id,store_id,user_id,role,status) VALUES($1,$2,$3,'member','approved')", [MGR_MEMBER, S, users.manager]);
  await db.query(`INSERT INTO employees(id,store_id,user_id,name,is_active,employment_type,base_salary,joined_at)
    VALUES($1,$2,$3,'QA-abs-manager',true,'regular',3000000,'2026-01-01')`, [MGR, S, users.manager]);
  await db.query(`INSERT INTO private.store_managers(store_id,member_id,employee_id,user_id,assigned_by,assigned_at) VALUES($1,$2,$3,$4,$5,now())
    ON CONFLICT (store_id) DO UPDATE SET member_id=excluded.member_id, employee_id=excluded.employee_id, user_id=excluded.user_id,
      assigned_by=excluded.assigned_by, assigned_at=excluded.assigned_at,
      revision=private.store_managers.revision+1, last_event='assigned'`, [S, MGR_MEMBER, MGR, users.manager, users.owner]);
  return { S, MGR, store };
}

/** 쉰 날 검사(rest_day_candidates·get_payroll_close_gaps·answer_rest_day·answer_store_closed_day). */
export async function validateRestDays(ctx) {
  const { users, S, MGR } = ctx;
  const kit = makeKit(ctx);
  const { q, check, rejects, claimed, setStart, schedule, work, employee, as } = kit;
  const P1 = id(9511), P2 = id(9512), R1 = id(9513), NOQR = id(9514), LEFT = id(9515);
  const TODAY = '2026-05-01';
  await setStart('2026-04-06');
  // 파트타이머 P1·P2: 월~금 10~16시. 정규직 R1: 월~금 09~18시. NOQR: 근무표만 있고 4월 기록 0건(QR 안 씀). LEFT: 4/15 퇴사.
  await employee(P1, S, 'QA-abs-p1', 'part_time');
  await employee(P2, S, 'QA-abs-p2', 'part_time');
  await employee(R1, S, 'QA-abs-r1', 'regular');
  await employee(NOQR, S, 'QA-abs-noqr', 'part_time');
  await employee(LEFT, S, 'QA-abs-left', 'part_time', { active: false, resigned: '2026-04-15' });
  const weekday = { 1: ['10:00', '16:00'], 2: ['10:00', '16:00'], 3: ['10:00', '16:00'], 4: ['10:00', '16:00'], 5: ['10:00', '16:00'] };
  for (const eid of [P1, P2, NOQR, LEFT]) await schedule(eid, S, weekday);
  await schedule(R1, S, { 1: ['09:00', '18:00'], 2: ['09:00', '18:00'], 3: ['09:00', '18:00'], 4: ['09:00', '18:00'], 5: ['09:00', '18:00'] });
  // 4월(1일 수요일): 적용 시작 4/6. P1은 4/13~4/24 평일 근무, 4/20 하루 빠짐. P2는 4/13~4/30 근무 중 4/21 빠짐.
  // R1은 4/7 하루만 기록. LEFT는 4/13·4/14 근무(4/15 빠짐, 4/16 이후는 퇴사 뒤).
  const dates = (from, to) => { const out = []; for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10)); return out; };
  const weekdays = (from, to) => dates(from, to).filter(d => ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()));
  for (const d of weekdays('2026-04-06', '2026-04-30')) {
    if (d !== '2026-04-20' && d >= '2026-04-13' && d <= '2026-04-24') await work(P1, S, d, 360, 10700);
    if (d !== '2026-04-21' && d >= '2026-04-13') await work(P2, S, d, 360, 10700);
  }
  await work(R1, S, '2026-04-07', 480, 1);
  await work(LEFT, S, '2026-04-13', 360, 10700); await work(LEFT, S, '2026-04-14', 360, 10700);
  const cands = async (from, to, today = TODAY) => (await q(`SELECT employee_id::text e, work_date::text d, start_time::text s, end_time::text t
    FROM private.rest_day_candidates($1,$2,$3,$4)`, [S, from, to, today]));
  const short = rows => rows.map(r => `${r.e === P1 ? 'P1' : r.e === P2 ? 'P2' : r.e === R1 ? 'R1' : r.e === LEFT ? 'LEFT' : r.e}:${r.d.slice(5)}`);
  // 기대(손으로 셈): 적용 시작 4/6 이후, 오늘(5/1) 전, 평일, 기록 없는 날.
  //  P1: 4/6~4/10(5일)·4/20·4/27~4/30(4일) = 10일. P2: 4/6~4/10·4/21 = 6일.
  //  R1: 4/6, 4/8~4/10, 4/13~4/17, 4/20~4/24, 4/27~4/30 = 1+3+5+5+4 = 18일. NOQR 없음(그 달 기록 0건). LEFT: 4/6~4/10·4/15 = 6일.
  const april = await cands('2026-04-01', '2026-04-30');
  const count = who => short(april).filter(s => s.startsWith(`${who}:`)).length;
  check('candidates per person (P1 10, P2 6, R1 18, LEFT 6, NOQR 0)', [count('P1'), count('P2'), count('R1'), count('LEFT'), april.filter(r => r.e === NOQR).length], [10, 6, 18, 6, 0]);
  check('candidate carries the schedule times', april.find(r => r.e === P1 && r.d === '2026-04-20'), { e: P1, d: '2026-04-20', s: '10:00:00', t: '16:00:00' });
  check('nothing before the rules start (4/1~4/3 are workdays)', april.filter(r => r.d < '2026-04-06').length, 0);
  check('today and later are not asked', (await cands('2026-04-01', '2026-04-30', '2026-04-20')).filter(r => r.d >= '2026-04-20').length, 0);
  check('resigned person is not asked after the last day', april.filter(r => r.e === LEFT && r.d > '2026-04-15').length, 0);
  // 공휴일: 5/5 어린이날(화)은 묻지 않는다. 5월에 P1 기록 한 줄을 두어 대상이 되게 한다.
  await work(P1, S, '2026-05-04', 360, 10700);
  const may = await cands('2026-05-01', '2026-05-31', '2026-05-08');
  check('public holiday is not asked (5/5)', short(may).filter(s => s.startsWith('P1:')), ['P1:05-01', 'P1:05-06', 'P1:05-07']);
  // 대타로 쉰 날은 묻지 않는다.
  await db().query(`INSERT INTO schedule_day_exceptions(store_id,employee_id,work_date,kind,start_time,end_time) VALUES($1,$2,'2026-05-06','cover_out','10:00','16:00')`, [S, P1]);
  check('cover-out day is not asked', short(await cands('2026-05-01', '2026-05-31', '2026-05-08')).filter(s => s.startsWith('P1:')), ['P1:05-01', 'P1:05-07']);
  // 반려된 일별 근무는 기록이 아니다.
  await db().query(`INSERT INTO payroll_daily_work(store_id,employee_id,work_date,worked_minutes,applied_hourly_wage,gross,status,record_source,note)
    VALUES($1,$2,'2026-05-07',360,10700,64200,'rejected','manual','QA-abs')`, [S, P1]);
  check('rejected daily work still asks', short(await cands('2026-05-01', '2026-05-31', '2026-05-08')).filter(s => s.startsWith('P1:')), ['P1:05-01', 'P1:05-07']);

  // ── 공개 조회: 사장·점장만. 직원·다른 매장·로그인 없음 거절 ──
  const gaps = (user, ym, today = TODAY) => claimed(user, 'SELECT private.get_payroll_close_gaps_on($1,$2,$3) g', [S, ym, today]).then(r => r.rows[0].g);
  const g = await gaps(users.owner, '2026-04');
  check('gaps.rest_days equals candidates', g.rest_days.length, april.length);
  check('gaps keys', Object.keys(g).sort(), ['answered', 'needs_reapply', 'open_punches', 'rest_days', 'store_closed_candidates']);
  // 매장이 쉰 날 후보: 그날 매장에 기록이 하나도 없는 날 = 4/6~4/10(P2·P1도 기록 없음). 4/7은 R1 기록이 있어 아니다.
  check('store-closed candidates are days with no store record at all', g.store_closed_candidates.map(c => c.work_date), ['2026-04-06', '2026-04-08', '2026-04-09', '2026-04-10']);
  check('store-closed candidate lists everyone asked that day', g.store_closed_candidates[0].employee_ids.length, 4);
  check('manager reads the gaps too', (await gaps(users.manager, '2026-04')).rest_days.length, april.length);
  for (const key of ['regular', 'part', 'outside']) await rejects(`${key} cannot read gaps`, 'PAYROLL_CLOSE_FORBIDDEN', () => gaps(users[key], '2026-04'));
  await rejects('bad month', 'INVALID_YEAR_MONTH', () => gaps(users.owner, '2026-13'));
  await rejects('anon cannot call the public gaps', 'permission denied', () => as(null, 'SELECT get_payroll_close_gaps($1,$2)', [S, '2026-04']));
  check('public gaps callable by the owner', Object.keys((await as(users.owner, 'SELECT get_payroll_close_gaps($1,$2) g', [S, '2026-04'])).rows[0].g).length, 5);

  // ── 답하기 ──
  const answer = (user, eid, date, kind, paid = null, deduct = false, today = TODAY) =>
    claimed(user, 'SELECT private.answer_rest_day_on($1,$2,$3,$4,$5,$6) a', [eid, date, kind, paid, deduct, today]).then(r => r.rows[0].a);
  const live = async (eid, date) => (await q(`SELECT kind, is_paid, deduct_pay, deduct_amount::int amt, start_time::text s, end_time::text t, decided_by::text by
    FROM schedule_day_exceptions WHERE employee_id=$1 AND work_date=$2 AND revoked_at IS NULL`, [eid, date]));
  // 파트타이머 승인 결근: 기본 무급.
  const a1 = await answer(users.owner, P1, '2026-04-20', 'absence_approved');
  check('part-timer approved absence defaults to unpaid', [a1.kind, a1.is_paid, a1.deduct_pay, a1.paid_amount], ['absence_approved', false, false, null]);
  check('answer row copies schedule times and decider', await live(P1, '2026-04-20'),
    [{ kind: 'absence_approved', is_paid: false, deduct_pay: false, amt: null, s: '10:00:00', t: '16:00:00', by: users.owner }]);
  // 유급으로 바꾸기: 6시간 × 10,700 = 64,200원. 앞 줄 취소 + 새 줄.
  const a2 = await answer(users.owner, P1, '2026-04-20', 'absence_approved', true);
  check('paid approved absence = schedule minutes × wage (360 × 10,700 ÷ 60 = 64,200)', [a2.is_paid, Number(a2.paid_amount)], [true, 64200]);
  check('changing the answer revokes the old row and adds one', (await q("SELECT count(*)::int n, count(*) FILTER (WHERE revoked_at IS NOT NULL)::int r FROM schedule_day_exceptions WHERE employee_id=$1 AND work_date='2026-04-20'", [P1]))[0], { n: 2, r: 1 });
  const same = await answer(users.owner, P1, '2026-04-20', 'absence_approved', true);
  check('same answer again changes nothing', [same.id, (await q("SELECT count(*)::int n FROM schedule_day_exceptions WHERE employee_id=$1 AND work_date='2026-04-20'", [P1]))[0].n], [a2.id, 2]);
  // 휴게 규칙이 켜져 있으면 근무표 분에서 뺀다(6시간 → 30분): 330 × 10,700 ÷ 60 = 58,850.
  await db().query("INSERT INTO store_break_rules(store_id,pay_type,effective_from,enabled,min4_minutes,min8_minutes) VALUES($1,'hourly','2026-04-01',true,30,60)", [S]);
  check('paid absence follows the hourly break rule (330 × 10,700 ÷ 60 = 58,850)',
    Number((await q("SELECT private.paid_absence_amount($1,'2026-04-20','10:00','16:00') v", [P1]))[0].v), 58850);
  await db().query("DELETE FROM store_break_rules WHERE store_id=$1", [S]);
  // 정규직 승인 결근: 기본 유급(월급 그대로). 무급 + 하루치 공제: R1 기본급 2,600,000 ÷ 30(4월 일수) = 86,666.7 → 86,667원.
  const r1 = await answer(users.owner, R1, '2026-04-08', 'absence_approved');
  check('regular approved absence defaults to paid', [r1.is_paid, r1.deduct_pay, r1.deduct_amount], [true, false, null]);
  const r2 = await answer(users.owner, R1, '2026-04-09', 'absence_approved', false, true);
  check('regular unpaid + deduct = base ÷ days in month (2,600,000 ÷ 30 = 86,667)', [r2.is_paid, r2.deduct_pay, Number(r2.deduct_amount)], [false, true, 86667]);
  const r3 = await answer(users.owner, R1, '2026-04-10', 'absence_unexcused', null, true);
  check('regular unexcused + deduct', [r3.kind, r3.is_paid, Number(r3.deduct_amount)], ['absence_unexcused', false, 86667]);
  await rejects('deduct on a paid absence is invalid', 'REST_DAY_INVALID', () => answer(users.owner, R1, '2026-04-13', 'absence_approved', true, true));
  await rejects('deduct for a part-timer is invalid', 'REST_DAY_INVALID', () => answer(users.owner, P2, '2026-04-21', 'absence_unexcused', null, true));
  await rejects('unexcused cannot be paid', 'REST_DAY_INVALID', () => answer(users.owner, P2, '2026-04-21', 'absence_unexcused', true));
  await rejects('unknown kind', 'REST_DAY_INVALID', () => answer(users.owner, P2, '2026-04-21', 'store_closed'));
  await rejects('worked day is not a candidate', 'REST_DAY_NOT_CANDIDATE', () => answer(users.owner, P2, '2026-04-22', 'absence_unexcused'));
  await rejects('holiday is not a candidate', 'REST_DAY_NOT_CANDIDATE', () => answer(users.owner, P1, '2026-05-05', 'absence_unexcused', null, false, '2026-05-08'));
  await rejects('today is not a candidate yet', 'REST_DAY_NOT_CANDIDATE', () => answer(users.owner, P2, '2026-04-21', 'absence_unexcused', null, false, '2026-04-21'));
  await rejects('QR-less person is not a candidate', 'REST_DAY_NOT_CANDIDATE', () => answer(users.owner, NOQR, '2026-04-21', 'absence_unexcused'));
  // 권한: 점장은 다른 사람 가능, 본인(MGR) 것은 사장만. 직원·다른 매장 거절.
  await answer(users.manager, P2, '2026-04-21', 'absence_unexcused');
  check('manager answers for another employee', (await live(P2, '2026-04-21'))[0].kind, 'absence_unexcused');
  await schedule(MGR, S, weekday);
  await work(MGR, S, '2026-04-13', 360, 1);
  await rejects('manager cannot answer own rest day', 'REST_DAY_FORBIDDEN', () => answer(users.manager, MGR, '2026-04-14', 'absence_approved'));
  await answer(users.owner, MGR, '2026-04-14', 'absence_approved');
  check('owner answers the manager rest day', (await live(MGR, '2026-04-14'))[0].kind, 'absence_approved');
  for (const key of ['regular', 'part', 'outside']) await rejects(`${key} cannot answer`, 'REST_DAY_FORBIDDEN', () => answer(users[key], P1, '2026-04-27', 'absence_unexcused'));
  await rejects('unknown employee is forbidden (no existence leak)', 'REST_DAY_FORBIDDEN', () => answer(users.owner, id(9599), '2026-04-27', 'absence_unexcused'));
  await rejects('anon cannot call the public answer', 'permission denied', () => as(null, "SELECT answer_rest_day($1,'2026-04-27','absence_unexcused')", [P1]));
  // 지우기: NULL → 줄 취소, 결과 null. 답 없는 날 지우기도 null.
  check('clearing an answer returns null', await answer(users.owner, R1, '2026-04-08', null), null);
  check('cleared day is asked again', (await cands('2026-04-01', '2026-04-30')).filter(r => r.d === '2026-04-08' && r.e === R1).length, 1);
  check('clearing a day with no answer is a no-op', await answer(users.owner, R1, '2026-04-08', null), null);
  // 답한 날은 후보에서 빠지고 answered에 나온다(paid_amount 포함).
  const g2 = await gaps(users.owner, '2026-04');
  check('answered days leave the candidates', g2.rest_days.some(r => r.employee_id === P1 && r.work_date === '2026-04-20'), false);
  check('answered row for paid part-timer absence carries paid_amount', g2.answered.find(r => r.employee_id === P1 && r.work_date === '2026-04-20').paid_amount, 64200);

  // ── 매장이 쉰 날 ──
  const closed = (user, date, today = TODAY) => claimed(user, 'SELECT private.answer_store_closed_day_on($1,$2,$3) n', [S, date, today]).then(r => r.rows[0].n);
  // 4/6: 후보 P1·P2·R1·LEFT(그날 매장 기록 없음). 점장 MGR은 4/6 근무표가 있지만 4월 기록이 4/13뿐 → 후보(본인이 아닌 사장이 답).
  const n6 = await closed(users.owner, '2026-04-06');
  check('store closed answers every candidate that day', n6, 5);
  check('store closed: part-timer unpaid, regular paid, no deduct', await q(`SELECT e.employment_type t, x.is_paid p, x.deduct_pay d FROM schedule_day_exceptions x JOIN employees e ON e.id=x.employee_id
    WHERE x.work_date='2026-04-06' AND x.revoked_at IS NULL AND x.kind='store_closed' ORDER BY e.employment_type, x.is_paid`),
    [{ t: 'part_time', p: false, d: false }, { t: 'part_time', p: false, d: false }, { t: 'part_time', p: false, d: false }, { t: 'regular', p: true, d: false }, { t: 'regular', p: true, d: false }]);
  await rejects('store closed on a day with a store record', 'REST_DAY_NOT_CANDIDATE', () => closed(users.owner, '2026-04-07'));
  await rejects('store closed twice: nobody left to answer', 'REST_DAY_NOT_CANDIDATE', () => closed(users.owner, '2026-04-06'));
  // 점장이 답하면 본인 줄은 건너뛴다(4/8: P1·P2·LEFT·MGR, R1은 위에서 지운 뒤 후보).
  const n8 = await closed(users.manager, '2026-04-08');
  check('manager store-closed skips own row', [n8, (await live(MGR, '2026-04-08')).length], [4, 0]);
  await rejects('part-timer cannot mark the store closed', 'REST_DAY_FORBIDDEN', () => closed(users.part, '2026-04-09'));
  // 매장이 쉰 날 → 결근으로 답 바꾸기 가능(앞 줄 취소).
  await answer(users.owner, P1, '2026-04-06', 'absence_unexcused');
  check('store-closed answer can be changed to an absence', (await live(P1, '2026-04-06'))[0].kind, 'absence_unexcused');

  // ── 마감한 달: 급여가 줄어드는 답은 막는다 ──
  // P1 4월: 남은 쉰 날을 무급 승인 결근으로 답하고 명세를 만든 뒤 정산한다.
  for (const r of (await cands('2026-04-01', '2026-04-30')).filter(r => r.e === P1)) await answer(users.owner, P1, r.d, 'absence_approved', false);
  // 세전 = 일별 9일 × 64,200(= 577,800) + 유급 결근 4/20 64,200 = 642,000. 예외 복사 10줄(4/6 무단·4/8 매장 쉼·나머지 승인 결근).
  const p1 = await applyMonth(ctx, users.owner, P1, '2026-04', 642000);
  check('apply_daily_payroll stores paid absence and the exception copy',
    [Number(p1.gross), Number(p1.paid_absence_pay), p1.absence_snapshot.length, p1.absence_snapshot.filter(x => x.paid_amount != null).map(x => [x.work_date, x.paid_amount])],
    [642000, 64200, 10, [['2026-04-20', 64200]]]);
  await rejects('gross without paid absence is a mismatch', 'DAILY_PAYROLL_TOTAL_MISMATCH', () => applyMonth(ctx, users.owner, P1, '2026-04', 577800, p1.revision));
  await settle(ctx, users.owner, P1, '2026-04');
  check('settled once', (await q("SELECT is_settled, first_settled_at IS NOT NULL f FROM payroll WHERE employee_id=$1 AND year_month='2026-04'", [P1]))[0], { is_settled: true, f: true });
  await rejects('paid → unpaid in a settled month', 'PAYROLL_SETTLED_REDUCTION', () => answer(users.owner, P1, '2026-04-20', 'absence_approved', false));
  await rejects('clearing a paid absence in a settled month', 'PAYROLL_SETTLED_REDUCTION', () => answer(users.owner, P1, '2026-04-20', null));
  check('rejected reduction keeps the answer and the settlement', [(await live(P1, '2026-04-20'))[0].is_paid,
    (await q("SELECT is_settled FROM payroll WHERE employee_id=$1 AND year_month='2026-04'", [P1]))[0].is_settled], [true, true]);
  // 늘어나는 답(무급 → 유급)은 받고, 그 달 정산을 푼다(명세를 다시 반영해야 한다).
  await answer(users.owner, P1, '2026-04-09', 'absence_approved', true);
  check('increase in a settled month unsettles but keeps first_settled_at',
    (await q("SELECT is_settled, first_settled_at IS NOT NULL f FROM payroll WHERE employee_id=$1 AND year_month='2026-04'", [P1]))[0], { is_settled: false, f: true });
  await rejects('stale exception copy cannot be settled', 'DAILY_WORK_REVIEW_REQUIRED', () => settle(ctx, users.owner, P1, '2026-04'));
  await rejects('still a reduction after the settlement was released', 'PAYROLL_SETTLED_REDUCTION', () => answer(users.owner, P1, '2026-04-09', 'absence_approved', false));
  // 정규직 하루치 공제도 줄어드는 답: 정산한 적 있는 달이면 막는다.
  await db().query("INSERT INTO payroll(store_id,employee_id,year_month,gross,is_settled) VALUES($1,$2,'2026-04',0,false)", [S, R1]);
  await db().query("UPDATE payroll SET settled_at=now() WHERE employee_id=$1 AND year_month='2026-04'", [R1]);
  await rejects('regular deduct in a settled-once month', 'PAYROLL_SETTLED_REDUCTION', () => answer(users.owner, R1, '2026-04-13', 'absence_unexcused', null, true));
  // ── 예외로 정산을 푸는 것은 금액이 바뀔 수 있을 때만: 정규직 점장이 대타를 받아도 본인 명세는 그대로, 하루치 공제 줄은 푼다 ──
  //    MGR 5월 1판 스냅샷(기본급 3,000,000, 31일) → 정산. 5월에 MGR 기록이 없어 쉰 날 후보가 아니다.
  const mayDays = Array.from({ length: 31 }, (_, i) => ({ date: `2026-05-${String(i + 1).padStart(2, '0')}`, base_salary: 3000000, non_taxable: 0, factor: 1 }));
  await as(users.owner, "INSERT INTO payroll(store_id,employee_id,year_month,gross,regular_wage_snapshot) VALUES($1,$2,'2026-05',3000000,$3::jsonb)",
    [S, MGR, JSON.stringify({ version: 1, year_month: '2026-05', days: mayDays })]);
  await settle(ctx, users.owner, MGR, '2026-05');
  const mgrMay = async () => (await q("SELECT is_settled FROM payroll WHERE employee_id=$1 AND year_month='2026-05'", [MGR]))[0].is_settled;
  check('regular manager May settled', await mgrMay(), true);
  await db().query("INSERT INTO schedule_day_exceptions(store_id,employee_id,work_date,kind,start_time,end_time) VALUES($1,$2,'2026-05-12','cover_in','10:00','16:00')", [S, MGR]);
  check('regular manager accepting a cover keeps own payslip settled', await mgrMay(), true);
  const [{ id: dx }] = await q(`INSERT INTO schedule_day_exceptions(store_id,employee_id,work_date,kind,is_paid,deduct_pay,deduct_amount)
    VALUES($1,$2,'2026-05-13','absence_unexcused',false,true,96774) RETURNING id`, [S, MGR]);
  check('a deduction row for a regular unsettles the month', await mgrMay(), false);
  await db().query('UPDATE schedule_day_exceptions SET revoked_at=now() WHERE id=$1', [dx]);
  // 직원 행이 지워지는 연쇄 삭제 중에는 건너뛴다(오류 없이 지워진다).
  const GONE = id(9598);
  await employee(GONE, S, 'QA-abs-gone', 'part_time');
  await db().query("INSERT INTO schedule_day_exceptions(store_id,employee_id,work_date,kind,start_time,end_time) VALUES($1,$2,'2026-04-22','cover_in','10:00','16:00')", [S, GONE]);
  await db().query('DELETE FROM employees WHERE id=$1', [GONE]);
  check('employee delete cascades exceptions without errors', (await q('SELECT count(*)::int n FROM schedule_day_exceptions WHERE employee_id=$1', [GONE]))[0].n, 0);
  ctx.restDays = { P1, P2, R1, LEFT, NOQR };
  console.log(`PASS rest days: ${kit.checks} checks (QA-20261206-ABSENCE-RULES, local PGlite, no remote).`);
  return kit.checks;

  function db() { return ctx.db; }
}

/** 묶음: 체인 준비 → 각 검사. validate-qr-auto-work-sql.mjs가 부른다. */
export async function validateAbsenceRulesSuite(base) {
  const prepared = await prepareAbsenceChain(base);
  const ctx = { ...base, ...prepared };
  let total = await validateRestDays(ctx);
  for (const [file, fn] of [['./validate-weekly-rest-sql.mjs', 'validateWeeklyRest'], ['./validate-regular-snapshot-v2-sql.mjs', 'validateRegularSnapshotV2'],
    ['./validate-settle-gate-sql.mjs', 'validateSettleGate'], ['./validate-pay-reduction-sql.mjs', 'validatePayReduction']]) {
    total += await (await import(file))[fn](ctx);
  }
  console.log(`PASS absence rules suite: ${total} checks (100000~140000, local PGlite, no remote).`);
}

/** 단독 실행: QR 자동 반영 묶음을 자식 프로세스로 돌린다(그 묶음이 이 검사를 부른다). */
export function runChainIfMain(metaUrl) {
  if (process.argv[1] && metaUrl === pathToFileURL(process.argv[1]).href) {
    const chain = fileURLToPath(new URL('./validate-qr-auto-work-sql.mjs', import.meta.url));
    const run = spawnSync(process.execPath, [chain], { stdio: 'inherit', env: process.env });
    if (run.status !== 0) process.exit(run.status ?? 1);
  }
}
runChainIfMain(import.meta.url);
