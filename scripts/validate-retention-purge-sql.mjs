// Local PGlite only: no environment credentials, no network, no remote writes. QA-20261204-retention-purge (가상 자료만).
// 보유 기간 파기 장치 세 파일을 축약 스키마에 올려 확인한다.
//   20261204220000_retention_purge.sql — 기간 설정·dry-run 스위치·파기 함수·퇴사 시각·토스 대기 정보·열람 기록 기한
//   20261204221000_store_purge_recipe_photos.sql — 매장 파기 때 레시피 사진도 지우고 확인될 때까지 매장 파기 대기
//   20261204222000_retention_purge_schedule.sql — pg_cron이 없으면 건너뛰는지(예약 자체는 PGlite가 못 돌린다)
// 한계: 표는 파기 판정에 필요한 칸만 둔 축약 정의다. 실제 표의 다른 트리거(수습·암호화·알림 갱신 등)는 올리지 않는다.
//   audit_payroll_work·guard_daily_labor_entry는 마이그레이션이 바꾼 본문 그대로 쓴다. 시각은 실행 시점 기준 상대값이다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const root = new URL('../', import.meta.url);
const file = path => readFile(new URL(path, root), 'utf8');
const MAIN = 'supabase/migrations/20261204220000_retention_purge.sql';
const PHOTOS = 'supabase/migrations/20261204221000_store_purge_recipe_photos.sql';
const SCHEDULE = 'supabase/migrations/20261204222000_retention_purge_schedule.sql';

const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let checks = 0;
const check = (actual, expected, name) => { assert.deepEqual(actual, expected, name); checks++; };
async function rejects(promise, pattern, name) {
  await assert.rejects(promise, e => pattern.test(String(e.message)), name); checks++;
}
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
const count = async (table, where = 'true', params = []) => (await one(`SELECT count(*)::int AS c FROM ${table} WHERE ${where}`, params)).c;
const exists = async (table, rowId) => (await count(table, 'id = $1', [rowId])) === 1;

const store = id(1), deletedStore = id(2), purgeStore = id(3);
const user = { owner: id(11), e2: id(12), e3: id(13), active: id(14), reapply: id(15), left: id(16), stale: id(17), fresh: id(18), stale2: id(19), resignedDel: id(20), noEmp: id(35), resigned6y: id(36), exOwner: id(37), left6y: id(38) };
const emp = { active: id(21), resigned4y: id(22), resigned1y: id(23), legacy: id(24), deletedStoreEmp: id(25), reapply4y: id(26), leftEmp: id(27), resigned6y: id(31), resigned6yPay: id(32) };

// 날짜는 실행 시점 기준. y(n) = n년 전(서울 날짜), m(n) = n년 전 달의 'YYYY-MM'.
const y = n => `((now() AT TIME ZONE 'Asia/Seoul')::date - interval '${n} years')::date`;
const ts = n => `(now() - interval '${n} years')`;
const m = n => `to_char(now() AT TIME ZONE 'Asia/Seoul' - interval '${n} years', 'YYYY-MM')`;
// 반영 실패 기록을 기다리는 경계(보관 5년 + 1년의 달 경계, 사용자 결정 12-05). 이 날짜 이후 실패는 기다리고, 전날 이전은 정리한다.
const FC = `date_trunc('month', (now() AT TIME ZONE 'Asia/Seoul')::date - interval '6 years')::date`;

await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE SCHEMA auth; CREATE SCHEMA private; CREATE SCHEMA storage;
  CREATE TABLE auth.users(id uuid PRIMARY KEY);
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  GRANT USAGE ON SCHEMA public, auth, private TO anon, authenticated, service_role;
  GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
  -- 관리자 판정 흉내: qa.is_admin=off면 관리자가 아니다(파기 실행처럼 로그인 사용자 없음).
  CREATE FUNCTION public.is_store_admin(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('qa.is_admin', true), 'on') = 'on' $$;
  -- Supabase 기본값처럼 새 표·함수가 클라이언트에 열리게 해 두고, 마이그레이션이 회수하는지 본다.
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA private GRANT ALL ON TABLES TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA private GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA private GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;

  CREATE TABLE public.stores(id uuid PRIMARY KEY, owner_id uuid, deleted_at timestamptz, purge_after timestamptz);
  CREATE TABLE public.employees(id uuid PRIMARY KEY, store_id uuid NOT NULL, user_id uuid, name text NOT NULL,
    is_active boolean NOT NULL DEFAULT true, phone text, bank_name text, account_number text,
    account_last4 text GENERATED ALWAYS AS (right(account_number, 4)) STORED, created_at timestamptz NOT NULL DEFAULT now(),
    base_salary numeric(12,0) NOT NULL DEFAULT 0, non_taxable numeric(12,0) NOT NULL DEFAULT 0, hourly_wage numeric(12,0));
  CREATE TABLE public.payroll_work_submissions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL, employee_id uuid NOT NULL,
    year_month text NOT NULL, submitted_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE public.payroll(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL, employee_id uuid NOT NULL,
    year_month char(7) NOT NULL, gross numeric NOT NULL DEFAULT 0, daily_work_snapshot jsonb, regular_wage_snapshot jsonb,
    work_submission_id uuid REFERENCES public.payroll_work_submissions(id) ON DELETE RESTRICT, created_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE public.payroll_work_history(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL, employee_id uuid,
    year_month char(7) NOT NULL, operation text NOT NULL, old_record jsonb, new_record jsonb, changed_at timestamptz NOT NULL DEFAULT now(), changed_by uuid);
  -- 마이그레이션이 본문을 바꾸는 트리거 함수: 자리만 만들어 두고 트리거를 건다.
  CREATE FUNCTION public.audit_payroll_work() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$;
  CREATE TRIGGER audit_payroll_work AFTER INSERT OR UPDATE OR DELETE ON public.payroll FOR EACH ROW EXECUTE FUNCTION public.audit_payroll_work();
  CREATE TABLE public.payroll_daily_work(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL, employee_id uuid NOT NULL,
    work_date date NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE public.payroll_daily_work_history(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL, employee_id uuid NOT NULL,
    work_date date NOT NULL, changed_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE private.attendance_work_sync(employee_id uuid NOT NULL, store_id uuid NOT NULL, work_date date NOT NULL,
    daily_work_id uuid REFERENCES public.payroll_daily_work(id) ON DELETE SET NULL, state text NOT NULL DEFAULT 'completed', updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(employee_id, work_date));
  -- SET NULL로 동기화 행이 바뀌면 실제로는 알림 갱신 트리거가 돈다. 파기가 이 UPDATE를 만들지 않는지 본다.
  CREATE TABLE private.qa_sync_updates(n int);
  CREATE FUNCTION private.qa_note_sync_update() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN INSERT INTO private.qa_sync_updates VALUES (1); RETURN NEW; END $$;
  CREATE TRIGGER qa_note_sync_update AFTER UPDATE ON private.attendance_work_sync FOR EACH ROW EXECUTE FUNCTION private.qa_note_sync_update();
  CREATE TABLE public.attendance_punches(id uuid PRIMARY KEY, store_id uuid NOT NULL, employee_id uuid NOT NULL, work_date date NOT NULL,
    source text NOT NULL DEFAULT 'scan', is_void boolean NOT NULL DEFAULT false,
    supersedes_id uuid REFERENCES public.attendance_punches(id) ON DELETE CASCADE, created_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE public.attendance_correction_requests(id uuid PRIMARY KEY, store_id uuid NOT NULL, employee_id uuid NOT NULL,
    target_punch_id uuid REFERENCES public.attendance_punches(id) ON DELETE SET NULL,
    applied_punch_id uuid REFERENCES public.attendance_punches(id) ON DELETE SET NULL,
    paired_applied_punch_id uuid REFERENCES public.attendance_punches(id) ON DELETE SET NULL,
    requested_time timestamptz, original_snapshot jsonb, created_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE private.attendance_work_shifts(clock_out_id uuid PRIMARY KEY REFERENCES public.attendance_punches(id) ON DELETE CASCADE,
    clock_in_id uuid NOT NULL REFERENCES public.attendance_punches(id) ON DELETE CASCADE, employee_id uuid NOT NULL, store_id uuid NOT NULL,
    work_date date NOT NULL, active boolean NOT NULL DEFAULT true);
  CREATE TABLE public.attendance(id uuid PRIMARY KEY, store_id uuid NOT NULL, employee_id uuid NOT NULL, "timestamp" timestamptz NOT NULL,
    latitude double precision NOT NULL, longitude double precision NOT NULL);
  CREATE TABLE public.attendance_corrections(id uuid PRIMARY KEY, store_id uuid NOT NULL, employee_id uuid NOT NULL, attendance_date date NOT NULL);
  CREATE TABLE public.schedule_requests(id uuid PRIMARY KEY, store_id uuid NOT NULL, employee_id uuid NOT NULL,
    requested_at timestamptz NOT NULL DEFAULT now(), reviewed_at timestamptz);
  CREATE TABLE public.employee_wage_history(id uuid PRIMARY KEY, store_id uuid NOT NULL, employee_id uuid NOT NULL, effective_date date NOT NULL);
  CREATE TABLE public.daily_laborers(id uuid PRIMARY KEY, store_id uuid NOT NULL, name text NOT NULL, phone text, bank_name text, account_number text,
    weekday_wage integer, weekend_wage integer, memo text, is_active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE public.daily_labor_payments(id uuid PRIMARY KEY, store_id uuid NOT NULL, laborer_id uuid NOT NULL REFERENCES public.daily_laborers(id) ON DELETE RESTRICT,
    paid_on date NOT NULL);
  CREATE TABLE public.daily_labor_entries(id uuid PRIMARY KEY, store_id uuid NOT NULL, laborer_id uuid NOT NULL REFERENCES public.daily_laborers(id) ON DELETE RESTRICT,
    work_date date NOT NULL, daily_wage integer NOT NULL DEFAULT 100000, extra_pay integer NOT NULL DEFAULT 0, day_income_tax integer NOT NULL DEFAULT 0,
    employment_insurance integer NOT NULL DEFAULT 0, payment_id uuid REFERENCES public.daily_labor_payments(id), revision integer NOT NULL DEFAULT 0,
    created_by uuid, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
  CREATE FUNCTION private.guard_daily_labor_entry() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN coalesce(NEW, OLD); END $$;
  CREATE TABLE public.store_members(id uuid PRIMARY KEY, store_id uuid NOT NULL, user_id uuid NOT NULL, status text NOT NULL,
    applicant_name text, phone text, user_email text, role text NOT NULL DEFAULT 'member', UNIQUE(store_id, user_id));
  CREATE TABLE public.store_join_profiles(member_id uuid PRIMARY KEY REFERENCES public.store_members(id) ON DELETE CASCADE, store_id uuid NOT NULL,
    applicant_user_id uuid NOT NULL, bank_name text NOT NULL, account_number text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE public.notifications(id uuid PRIMARY KEY, store_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
    attendance_employee_id uuid, attendance_punch_id uuid REFERENCES public.attendance_punches(id) ON DELETE CASCADE, resolved_at timestamptz,
    category text NOT NULL DEFAULT 'general', type text, message text, is_read boolean NOT NULL DEFAULT false, attendance_work_date date);
  CREATE TABLE private.store_manager_events(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, store_id uuid NOT NULL, revision bigint NOT NULL,
    event text NOT NULL, previous_member_id uuid, previous_employee_id uuid, previous_user_id uuid, member_id uuid, employee_id uuid, user_id uuid,
    actor_id uuid, occurred_at timestamptz NOT NULL DEFAULT now(), UNIQUE(store_id, revision));
  CREATE TABLE public.personal_info_access_logs(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, store_id uuid NOT NULL,
    occurred_at timestamptz NOT NULL DEFAULT now(), retain_until date);
  CREATE TABLE public.toss_pending_installations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), toss_merchant_id text NOT NULL UNIQUE,
    business_number text, merchant_name text, owner_name text, phone_number text, address text, raw_payload jsonb,
    status text NOT NULL DEFAULT 'pending', created_at timestamptz NOT NULL DEFAULT now(), matched_store_id uuid);
  -- 매장 파기(20261204221000)에 필요한 표
  CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text NOT NULL, name text NOT NULL);
  CREATE TABLE private.evidence_purge_attempts(path text PRIMARY KEY, store_id uuid NOT NULL, outcome text NOT NULL DEFAULT 'unknown');
  CREATE TABLE public.store_purge_failures(store_id uuid, sqlstate text, message text);
  CREATE TABLE public.transaction_evidence(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL);
  CREATE TABLE public.recurring_fixed_expenses(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL);
  CREATE TABLE public.recurring_fixed_expense_versions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), rule_id uuid NOT NULL);`);
await db.exec(`CREATE TRIGGER daily_labor_entries_guard BEFORE INSERT OR UPDATE OR DELETE ON public.daily_labor_entries
  FOR EACH ROW EXECUTE FUNCTION private.guard_daily_labor_entry();
  -- 직원 계정 연결 보호(20261019). 본문은 마이그레이션이 같은 판정 + 파기 예외로 바꾼다.
  CREATE FUNCTION public.guard_employee_account_link() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
  CREATE TRIGGER guard_employee_account_link BEFORE INSERT OR UPDATE ON public.employees FOR EACH ROW EXECUTE FUNCTION public.guard_employee_account_link();`);

// ---- 가상 자료(마이그레이션 전에 있던 자료) ----
await db.query(`INSERT INTO public.stores(id, owner_id, deleted_at, purge_after) VALUES ($1, $4, NULL, NULL),
  ($2, $4, now() - interval '1 day', now() + interval '6 days'), ($3, $4, now() - interval '8 days', now() - interval '1 day')`,
  [store, deletedStore, purgeStore, user.owner]);
await db.query(`INSERT INTO public.employees(id, store_id, user_id, name, is_active, phone, bank_name, account_number) VALUES
  ($1, $6, $7, '가상재직', true, '01000000001', '가상은행', 'enc:v1:1111:a'),
  ($2, $6, $8, '가상퇴사4년', true, '01000000002', '가상은행', 'enc:v1:2222:b'),
  ($3, $6, $9, '가상퇴사1년', true, '01000000003', '가상은행', 'enc:v1:3333:c'),
  ($4, $6, NULL, '가상예전퇴사', false, '01000000004', '가상은행', 'enc:v1:4444:d'),
  ($5, $10, NULL, '가상삭제매장', true, '01000000005', '가상은행', 'enc:v1:5555:e'),
  ($11, $6, $12, '가상재신청', false, NULL, NULL, NULL),
  ($13, $6, $14, '가상빠짐', true, NULL, NULL, NULL),
  ($15, $6, $17, '가상퇴사6년', false, '01000000031', '가상은행', 'enc:v1:3131:f'),
  ($16, $6, NULL, '가상퇴사6년명세', false, '01000000032', NULL, NULL)`,
  [emp.active, emp.resigned4y, emp.resigned1y, emp.legacy, emp.deletedStoreEmp, store, user.active, user.e2, user.e3, deletedStore, emp.reapply4y, user.reapply,
   emp.leftEmp, user.left, emp.resigned6y, emp.resigned6yPay, user.resigned6y]);
await db.query(`UPDATE public.employees SET base_salary = 2000000, non_taxable = 100000 WHERE id = $1`, [emp.resigned6y]);
await db.query(`UPDATE public.employees SET hourly_wage = 10000 WHERE id = $1`, [emp.resigned6yPay]);

// 급여: 6년 전 달(기간 밖), 1년 전 달(기간 안). 1년 전 명세는 스냅샷을 가진다.
await db.exec(`INSERT INTO public.payroll_work_submissions(id, store_id, employee_id, year_month) VALUES
  ('${id(101)}', '${store}', '${emp.active}', ${m(6)}),
  ('${id(102)}', '${store}', '${emp.active}', ${m(7)}),
  ('${id(103)}', '${store}', '${emp.active}', ${m(1)});
  INSERT INTO public.payroll(id, store_id, employee_id, year_month, gross, daily_work_snapshot, regular_wage_snapshot, work_submission_id, created_at) VALUES
  ('${id(111)}', '${store}', '${emp.active}', ${m(6)}, 100, NULL, NULL, '${id(101)}', ${ts(1)}),
  ('${id(112)}', '${store}', '${emp.active}', ${m(1)}, 200, '[{"work_date":"x","worked_minutes":60}]', '{"base_salary":2000000}', '${id(102)}', ${ts(1)}),
  ('${id(113)}', '${deletedStore}', '${emp.deletedStoreEmp}', ${m(6)}, 300, NULL, NULL, NULL, ${ts(6)});
  INSERT INTO public.payroll_work_history(store_id, employee_id, year_month, operation, changed_at) VALUES
  ('${store}', '${emp.active}', ${m(6)}, 'UPDATE', ${ts(6)}), ('${store}', '${emp.active}', ${m(1)}, 'UPDATE', ${ts(1)});
  INSERT INTO public.payroll_daily_work(id, store_id, employee_id, work_date) VALUES
  ('${id(121)}', '${store}', '${emp.active}', ${y(6)}), ('${id(122)}', '${store}', '${emp.active}', ${y(6)} + 1),
  ('${id(123)}', '${store}', '${emp.active}', ${y(1)}), ('${id(124)}', '${store}', '${emp.active}', ${y(6)} + 2);
  INSERT INTO public.payroll_daily_work_history(store_id, employee_id, work_date) VALUES
  ('${store}', '${emp.active}', ${y(6)}), ('${store}', '${emp.active}', ${y(1)});
  INSERT INTO private.attendance_work_sync(employee_id, store_id, work_date, daily_work_id) VALUES
  ('${emp.active}', '${store}', ${y(6)}, '${id(121)}'), ('${emp.active}', '${store}', ${y(1)}, '${id(122)}');
  -- 반영 실패 기록(처리 안 된 '인건비 반영 실패' 알림의 근거)은 기간이 지나도 남고, 가리키는 일별 근무도 남는다.
  -- 실제 함수는 반영 실패 때 daily_work_id를 비우므로 일별 근무는 직원·근무일로만 묶인다.
  INSERT INTO private.attendance_work_sync(employee_id, store_id, work_date, daily_work_id, state) VALUES ('${emp.active}', '${store}', ${y(6)} + 2, NULL, 'failed');`);

// 출퇴근: 같은 날 정정 묶음(원래 줄 + 정정 줄) / 기간 안 정정 줄이 가리키는 옛 줄 / 남는 정정 요청이 가리키는 옛 줄 / 최근 줄
await db.exec(`INSERT INTO public.attendance_punches(id, store_id, employee_id, work_date, source, supersedes_id) VALUES
  ('${id(201)}', '${store}', '${emp.active}', ${y(6)}, 'scan', NULL),
  ('${id(202)}', '${store}', '${emp.active}', ${y(6)}, 'correction', '${id(201)}'),
  ('${id(203)}', '${store}', '${emp.active}', ${y(6)}, 'scan', NULL),
  ('${id(204)}', '${store}', '${emp.active}', ${y(6)}, 'correction', '${id(203)}'),
  ('${id(205)}', '${store}', '${emp.active}', ${y(1)}, 'correction', '${id(204)}'),
  ('${id(206)}', '${store}', '${emp.active}', ${y(6)}, 'scan', NULL),
  ('${id(207)}', '${store}', '${emp.active}', ${y(1)}, 'scan', NULL),
  ('${id(208)}', '${store}', '${emp.active}', ${y(6)}, 'scan', NULL),
  ('${id(209)}', '${store}', '${emp.active}', ${y(6)}, 'correction', '${id(208)}'),
  ('${id(291)}', '${store}', '${emp.active}', ${y(6)} + 2, 'scan', NULL), ('${id(292)}', '${store}', '${emp.active}', ${y(6)} + 2, 'scan', NULL);
  INSERT INTO public.attendance_correction_requests(id, store_id, employee_id, target_punch_id, requested_time, created_at) VALUES
  ('${id(211)}', '${store}', '${emp.active}', '${id(201)}', ${ts(6)}, ${ts(6)}),
  ('${id(212)}', '${store}', '${emp.active}', NULL, ${ts(1)}, ${ts(1)}),
  -- 반영 실패한 날(y(6)+2)의 오래된 정정 요청은 다시 반영할 때 짝의 근거라 남는다.
  ('${id(213)}', '${store}', '${emp.active}', NULL, (${y(6)} + 2)::timestamp AT TIME ZONE 'Asia/Seoul' + interval '9 hours', ${ts(6)});
  UPDATE public.attendance_correction_requests SET applied_punch_id = '${id(206)}' WHERE id = '${id(212)}';
  -- 반영 실패한 날(y(6)+2): 그날 근무 묶음의 퇴근 줄(295, 근무일 +3)과, 짝의 원래 줄(297)이 그날인 요청(214)과 그 고치려는 줄(296)을 남긴다.
  INSERT INTO public.attendance_punches(id, store_id, employee_id, work_date, source) VALUES
  ('${id(294)}', '${store}', '${emp.active}', ${y(6)} + 2, 'scan'), ('${id(295)}', '${store}', '${emp.active}', ${y(6)} + 3, 'scan'),
  ('${id(296)}', '${store}', '${emp.active}', ${y(6)} + 4, 'scan'), ('${id(297)}', '${store}', '${emp.active}', ${y(6)} + 2, 'scan');
  -- 295를 무효로 한 정정 줄(298)도 남는다(지우면 295가 다시 유효해짐). 남는 요청(212)의 짝 원래 줄(299, 실패한 날 아님)도 남는다.
  INSERT INTO public.attendance_punches(id, store_id, employee_id, work_date, source, is_void, supersedes_id) VALUES
  ('${id(298)}', '${store}', '${emp.active}', ${y(6)} + 3, 'correction', true, '${id(295)}'),
  ('${id(299)}', '${store}', '${emp.active}', ${y(6)} + 5, 'scan', false, NULL),
  -- 기간 안 원래 줄(1281)을 고친 기간 밖 줄(1282)과 그 자손(1283)도 남는다(지우면 1281이 다시 유효해짐).
  ('${id(1281)}', '${store}', '${emp.active}', ${y(1)}, 'scan', false, NULL);
  INSERT INTO public.attendance_punches(id, store_id, employee_id, work_date, source, is_void, supersedes_id) VALUES
  ('${id(1282)}', '${store}', '${emp.active}', ${y(6)}, 'correction', false, '${id(1281)}');
  INSERT INTO public.attendance_punches(id, store_id, employee_id, work_date, source, is_void, supersedes_id) VALUES
  ('${id(1283)}', '${store}', '${emp.active}', ${y(6)}, 'correction', true, '${id(1282)}');
  UPDATE public.attendance_correction_requests SET original_snapshot = jsonb_build_object('paired_original', jsonb_build_object('punch_id', '${id(299)}'))
    WHERE id = '${id(212)}';
  INSERT INTO private.attendance_work_shifts(clock_out_id, clock_in_id, employee_id, store_id, work_date) VALUES
  ('${id(295)}', '${id(294)}', '${emp.active}', '${store}', ${y(6)} + 2);
  INSERT INTO public.attendance_correction_requests(id, store_id, employee_id, target_punch_id, original_snapshot, created_at) VALUES
  ('${id(214)}', '${store}', '${emp.active}', '${id(296)}', jsonb_build_object('paired_original', jsonb_build_object('punch_id', '${id(297)}')), ${ts(6)});
  INSERT INTO public.attendance(id, store_id, employee_id, "timestamp", latitude, longitude) VALUES
  ('${id(221)}', '${store}', '${emp.active}', ${ts(6)}, 37.5, 127.0), ('${id(222)}', '${store}', '${emp.active}', ${ts(1)}, 37.5, 127.0);
  INSERT INTO public.attendance_corrections(id, store_id, employee_id, attendance_date) VALUES
  ('${id(231)}', '${store}', '${emp.active}', ${y(6)}), ('${id(232)}', '${store}', '${emp.active}', ${y(1)});
  INSERT INTO public.schedule_requests(id, store_id, employee_id, requested_at, reviewed_at) VALUES
  ('${id(241)}', '${store}', '${emp.active}', ${ts(6)}, ${ts(6)}), ('${id(242)}', '${store}', '${emp.active}', ${ts(6)}, ${ts(1)});`);

// 급여 조건 이력: 재직자(-8 최초, -7 중간, -6 기준일 당시 적용, -2 현재) / 퇴사자(-8, -7 마지막)
await db.exec(`INSERT INTO public.employee_wage_history(id, store_id, employee_id, effective_date) VALUES
  ('${id(251)}', '${store}', '${emp.active}', ${y(8)}), ('${id(252)}', '${store}', '${emp.active}', ${y(7)}),
  ('${id(253)}', '${store}', '${emp.active}', ${y(6)}), ('${id(254)}', '${store}', '${emp.active}', ${y(2)}),
  ('${id(255)}', '${store}', '${emp.legacy}', ${y(8)}), ('${id(256)}', '${store}', '${emp.legacy}', ${y(7)}),
  ('${id(271)}', '${store}', '${emp.resigned6y}', ${y(8)}), ('${id(272)}', '${store}', '${emp.resigned6y}', ${y(7)}),
  ('${id(273)}', '${store}', '${emp.resigned6yPay}', ${y(7)});
  INSERT INTO public.payroll(id, store_id, employee_id, year_month) VALUES ('${id(117)}', '${store}', '${emp.resigned6yPay}', ${m(1)});`);

// 일용: 옛 지급 묶음(근무·지급 모두 6년 전) / 옛 근무지만 최근 지급 / 연락처 판정용(4년 전 마지막 근무, 1년 전 근무, 근무 없음 옛·최근)
await db.exec(`INSERT INTO public.daily_laborers(id, store_id, name, phone, bank_name, account_number, created_at) VALUES
  ('${id(301)}', '${store}', '가상일용옛', '01011110001', '가상은행', 'enc:v1:0001:a', ${ts(7)}),
  ('${id(302)}', '${store}', '가상일용최근', '01011110002', '가상은행', 'enc:v1:0002:b', ${ts(7)}),
  ('${id(303)}', '${store}', '가상일용무근무옛', '01011110003', NULL, NULL, ${ts(4)}),
  ('${id(304)}', '${store}', '가상일용무근무새', '01011110004', NULL, NULL, now()),
  ('${id(305)}', '${store}', '가상일용4년', '01011110005', '가상은행', 'enc:v1:0005:c', now());
  INSERT INTO public.daily_labor_payments(id, store_id, laborer_id, paid_on) VALUES
  ('${id(311)}', '${store}', '${id(301)}', ${y(6)}), ('${id(312)}', '${store}', '${id(302)}', ${y(1)});
  INSERT INTO public.daily_labor_entries(id, store_id, laborer_id, work_date) VALUES
  ('${id(321)}', '${store}', '${id(301)}', ${y(6)}), ('${id(322)}', '${store}', '${id(302)}', ${y(6)}),
  ('${id(323)}', '${store}', '${id(302)}', ${y(1)}), ('${id(324)}', '${store}', '${id(305)}', ${y(4)});
  UPDATE public.daily_labor_entries SET payment_id = '${id(311)}' WHERE id = '${id(321)}';
  UPDATE public.daily_labor_entries SET payment_id = '${id(312)}' WHERE id = '${id(322)}';
  UPDATE public.daily_laborers SET memo = '가상메모', weekday_wage = 100000, weekend_wage = 120000 WHERE id IN ('${id(301)}', '${id(302)}');`);

// 매장 멤버(신청 때 휴대폰·이메일): 4년 전 퇴사자 / 1년 전 퇴사자 / 재직자 / 직원 없는 멤버 / 4년 전 퇴사 뒤 다시 신청(대기)
await db.query(`INSERT INTO public.store_members(id, store_id, user_id, status, applicant_name, phone, user_email) VALUES
  ($1, $3, $4, 'approved', '가상퇴사4년', '01000000002', 'qa-e2@example.invalid'), ($2, $3, $5, 'approved', '가상퇴사1년', '01000000003', 'qa-e3@example.invalid'),
  ($6, $3, $8, 'approved', '가상재직', '01000000001', 'qa-active@example.invalid'), ($7, $3, $9, 'approved', NULL, NULL, 'qa-owner@example.invalid'),
  ($10, $3, $11, 'pending', '가상재신청', '01000000006', 'qa-reapply@example.invalid'),
  ($12, $3, $13, 'approved', '가상빠짐', '01000000007', 'qa-left@example.invalid'), ($14, $3, $15, 'pending', '가상오래대기', '01000000008', 'qa-stale@example.invalid'),
  ($16, $3, $17, 'pending', '가상대기수정', '01000000010', 'qa-stale2@example.invalid'),
  ($18, $3, $19, 'approved', '가상직원없는멤버', '01000000011', NULL), ($20, $3, $21, 'approved', '가상퇴사6년', '01000000036', 'qa-r6@example.invalid')`,
  [id(401), id(402), store, user.e2, user.e3, id(403), id(404), user.active, user.owner, id(405), user.reapply, id(406), user.left, id(407), user.stale,
   id(409), user.stale2, id(411), user.noEmp, id(412), user.resigned6y]);
// 소유권을 넘긴 이전 사장(관리자 멤버 행, 직원 행 없음)
await db.query(`INSERT INTO public.store_members(id, store_id, user_id, status, role, applicant_name, phone) VALUES ($1, $2, $3, 'approved', 'admin', '가상이전사장', '01000000037')`,
  [id(413), store, user.exOwner]);
await db.query(`INSERT INTO public.store_members(id, store_id, user_id, status, applicant_name, phone) VALUES ($1, $2, $3, 'approved', '가상빠짐6년', '01000000038')`,
  [id(414), store, user.left6y]);
await db.query(`INSERT INTO public.store_join_profiles(member_id, store_id, applicant_user_id, bank_name, account_number) VALUES
  ($1, $3, $4, '가상은행', 'enc:v1:2222:b'), ($2, $3, $5, '가상은행', 'enc:v1:3333:c')`, [id(401), id(402), store, user.e2, user.e3]);
// 대기 신청서: 4년 전 신청·수정 없음(행 전체 삭제) / 4년 전 신청·최근 신청서 수정(남음)
await db.query(`INSERT INTO public.store_join_profiles(member_id, store_id, applicant_user_id, bank_name, account_number, updated_at) VALUES
  ($1, $3, $4, '가상은행', 'enc:v1:0407:g', now() - interval '4 years'), ($2, $3, $5, '가상은행', 'enc:v1:0409:h', now())`, [id(407), id(409), store, user.stale, user.stale2]);

await db.exec(`INSERT INTO public.notifications(id, store_id, created_at, attendance_employee_id, resolved_at) VALUES
  ('${id(501)}', '${store}', ${ts(2)}, NULL, NULL), ('${id(502)}', '${store}', ${ts(2)}, '${emp.active}', NULL),
  ('${id(503)}', '${store}', now(), NULL, NULL), ('${id(504)}', '${deletedStore}', ${ts(2)}, NULL, NULL),
  ('${id(505)}', '${store}', ${ts(3)}, NULL, NULL);
  INSERT INTO public.notifications(id, store_id, created_at, attendance_employee_id, attendance_punch_id, resolved_at) VALUES
  ('${id(506)}', '${store}', ${ts(2)}, '${emp.active}', '${id(209)}', NULL);
  -- 퇴사 5년 직원의 처리 안 된 출퇴근 알림(문구에 실명): 가린 뒤 해결. 명세가 남은 직원의 알림은 그대로.
  INSERT INTO public.attendance_punches(id, store_id, employee_id, work_date, source) VALUES ('${id(293)}', '${store}', '${emp.resigned6y}', '2020-03-05', 'scan');
  INSERT INTO public.notifications(id, store_id, created_at, category, type, message, attendance_employee_id, attendance_work_date, resolved_at) VALUES
  ('${id(520)}', '${store}', now(), 'attendance', 'attendance_missing_checkout', '가상퇴사6년님 · 3월 5일 · 출퇴근 기록을 확인하고 정정을 요청해주세요',
   '${emp.resigned6y}', '2020-03-05', NULL),
  ('${id(521)}', '${store}', now(), 'attendance', 'attendance_missing_checkout', '가상퇴사6년명세님 · 3월 6일 · 출퇴근 기록을 확인하고 정정을 요청해주세요',
   '${emp.resigned6yPay}', '2020-03-06', NULL),
  -- 실패 기록이 없는 오래된 '인건비를 확인해주세요' 알림도 가리고 해결한다(실패 기록이 남은 직원은 아래 따로 검사).
  ('${id(522)}', '${store}', now(), 'attendance', 'attendance_labor_failed', '가상퇴사6년님 · 3월 7일 · 퇴근 기록의 인건비를 반영하지 못했어요. 급여 탭에서 확인해주세요',
   '${emp.resigned6y}', '2020-03-07', NULL),
  ('${id(523)}', '${store}', now(), 'attendance', 'attendance_labor_failed', '가상퇴사6년님 · 3월 8일 · 퇴근 기록의 인건비를 반영하지 못했어요. 급여 탭에서 확인해주세요',
   '${emp.resigned6y}', '2020-03-08', NULL);
  UPDATE public.notifications SET attendance_punch_id = '${id(293)}' WHERE id = '${id(520)}';
  -- 점장 지정 이력: 퇴사 5년 직원 줄(지정·해제)의 계정·멤버 ID만 비운다. 재직자 줄은 그대로.
  INSERT INTO private.store_manager_events(store_id, revision, event, member_id, employee_id, user_id, actor_id) VALUES
  ('${store}', 1, 'assigned', '${id(412)}', '${emp.resigned6y}', '${user.resigned6y}', '${user.owner}'),
  ('${store}', 3, 'assigned', '${id(401)}', '${emp.active}', '${user.active}', '${user.owner}');
  INSERT INTO private.store_manager_events(store_id, revision, event, previous_member_id, previous_employee_id, previous_user_id, actor_id) VALUES
  ('${store}', 2, 'cleared', '${id(412)}', '${emp.resigned6y}', '${user.resigned6y}', '${user.owner}'),
  ('${store}', 4, 'member_deleted', '${id(412)}', '${emp.resigned6y}', '${user.resigned6y}', '${user.resigned6y}');
  INSERT INTO public.personal_info_access_logs(store_id, occurred_at) VALUES ('${store}', ${ts(3)}), ('${deletedStore}', ${ts(3)}), ('${store}', ${ts(1)});
  INSERT INTO public.toss_pending_installations(toss_merchant_id, business_number, merchant_name, owner_name, phone_number, address, raw_payload, status, created_at) VALUES
  ('qa-old-pending', '1234567890', '가상가맹점', '가상대표', '01099990001', '가상주소', '{"x":1}', 'pending', now() - interval '40 days'),
  ('qa-new-pending', '1234567891', '가상가맹점2', '가상대표2', '01099990002', '가상주소2', '{"x":2}', 'pending', now() - interval '3 days'),
  ('qa-matched', '1234567892', '가상가맹점3', '가상대표3', '01099990003', '가상주소3', '{"x":3}', 'matched', now() - interval '3 days');`);

// ---- 적용(두 번: 재실행 안전) ----
for (const path of [MAIN, PHOTOS, SCHEDULE]) await db.exec(await file(path));
await db.query("UPDATE private.retention_settings SET batch_limit = 7");
for (const path of [MAIN, PHOTOS, SCHEDULE]) await db.exec(await file(path));
check((await one('SELECT delete_enabled, batch_limit FROM private.retention_settings')), { delete_enabled: false, batch_limit: 7 }, 'rerun keeps settings, delete off by default');
await db.query('UPDATE private.retention_settings SET batch_limit = 5000');
check((await one("SELECT array_agg(item || '=' || keep_for::text ORDER BY item) AS a FROM private.retention_policies")).a,
  ['access_logs=2 years', 'notifications=1 year', 'resigned_staff=5 years', 'staff_contacts=3 years', 'toss_pending=30 days', 'work_records=5 years'], 'temporary periods in one table');
await rejects(db.query("UPDATE private.retention_policies SET keep_for = interval '1 day' WHERE item = 'notifications'"), /check constraint/i, 'period floor 30 days');

// 퇴사 시각: 비활성으로 바뀔 때 서버가 적고, 다시 활성이면 비우고, 직접 넣은 값은 무시한다.
await db.query('UPDATE public.employees SET is_active = false WHERE id IN ($1, $2)', [emp.resigned4y, emp.resigned1y]);
check((await one('SELECT resigned_at IS NOT NULL AS s FROM public.employees WHERE id = $1', [emp.resigned4y])).s, true, 'deactivation stamps resigned_at');
await db.query("UPDATE public.employees SET resigned_at = now() - interval '9 years' WHERE id = $1", [emp.resigned1y]);
check((await one("SELECT resigned_at > now() - interval '1 minute' AS s FROM public.employees WHERE id = $1", [emp.resigned1y])).s, true, 'client-supplied resigned_at ignored');
await db.query('UPDATE public.employees SET is_active = true WHERE id = $1', [emp.resigned1y]);
check((await one('SELECT resigned_at FROM public.employees WHERE id = $1', [emp.resigned1y])).resigned_at, null, 'reactivation clears resigned_at');
await db.query('UPDATE public.employees SET is_active = false WHERE id = $1', [emp.resigned1y]);
check((await one('SELECT resigned_at FROM public.employees WHERE id = $1', [emp.legacy])).resigned_at, null, 'already-inactive employee: resigned_at unknown (not guessed)');
// 시험용: 트리거를 잠시 꺼서 과거 퇴사 시각을 만든다(가상 자료).
await db.exec(`ALTER TABLE public.employees DISABLE TRIGGER employees_resigned_at;
  UPDATE public.employees SET resigned_at = now() - interval '4 years' WHERE id = '${emp.resigned4y}';
  UPDATE public.employees SET resigned_at = now() - interval '1 year' WHERE id = '${emp.resigned1y}';
  UPDATE public.employees SET resigned_at = now() - interval '4 years' WHERE id = '${emp.reapply4y}';
  UPDATE public.employees SET resigned_at = now() - interval '6 years' WHERE id IN ('${emp.resigned6y}', '${emp.resigned6yPay}');
  ALTER TABLE public.employees ENABLE TRIGGER employees_resigned_at;`);

// 매장 멤버 기준 시각: 대기 신청은 넣을 때·다시 낼 때 신청 시각을 적고, 클라이언트가 넣은 값은 무시한다.
await db.query(`INSERT INTO public.store_members(id, store_id, user_id, status, applicant_name, phone, user_email, requested_at, left_at)
  VALUES ($1, $2, $3, 'pending', '가상새신청', '01000000009', 'qa-fresh@example.invalid', now() - interval '9 years', now() - interval '9 years')`, [id(408), store, user.fresh]);
check(await one("SELECT requested_at > now() - interval '1 minute' AS r, left_at IS NULL AS l FROM public.store_members WHERE id = $1", [id(408)]), { r: true, l: true },
  'new pending request stamps requested_at; client values ignored');
check((await one('SELECT requested_at FROM public.store_members WHERE id = $1', [id(405)])).requested_at, null, 'pre-existing pending request: requested_at unknown (not guessed)');
await db.query("UPDATE public.store_members SET requested_at = now() - interval '9 years', left_at = now() - interval '9 years' WHERE id = $1", [id(405)]);
check(await one('SELECT requested_at IS NULL AS r, left_at IS NULL AS l FROM public.store_members WHERE id = $1', [id(405)]), { r: true, l: true }, 'client cannot set member retention times');
await db.query("UPDATE public.store_members SET phone = '01000000016' WHERE id = $1", [id(405)]);
check((await one("SELECT requested_at > now() - interval '1 minute' AS r FROM public.store_members WHERE id = $1", [id(405)])).r, true, 'resubmitted pending request restamps requested_at');
await db.query("UPDATE public.store_members SET phone = '01000000006' WHERE id = $1", [id(405)]);
// 직원 행이 지워져 같은 매장·계정의 직원이 없으면 승인된 멤버 행에 빠진 시각을 적는다. 다른 직원 행이 남아 있으면 적지 않는다.
await db.query('DELETE FROM public.employees WHERE id = $1', [emp.leftEmp]);
check((await one("SELECT left_at > now() - interval '1 minute' AS l FROM public.store_members WHERE id = $1", [id(406)])).l, true, 'employee delete stamps left_at');
await db.query(`INSERT INTO public.employees(id, store_id, user_id, name, is_active) VALUES ($1, $2, $3, '가상직원둘', false), ($4, $2, $3, '가상직원셋', true)`,
  [id(28), store, user.fresh, id(29)]);
await db.query("UPDATE public.store_members SET status = 'approved' WHERE id = $1", [id(408)]);
await db.query('DELETE FROM public.employees WHERE id = $1', [id(28)]);
check((await one('SELECT left_at FROM public.store_members WHERE id = $1', [id(408)])).left_at, null, 'another employee row remains: left_at not stamped');
await db.query('DELETE FROM public.store_members WHERE id = $1', [id(408)]);
await db.query('DELETE FROM public.employees WHERE id = $1', [id(29)]);
// 기존에 직원 행 없이 남은 승인 멤버는 적용 시각으로 채우고(추정 안 함), 소유자 본인 행은 비워 둔다.
check(await one('SELECT (SELECT left_at = (SELECT legacy_resigned_basis FROM private.retention_settings) FROM public.store_members WHERE id = $1) AS a,'
  + ' (SELECT left_at IS NULL FROM public.store_members WHERE id = $2) AS b', [id(411), id(404)]), { a: true, b: true }, 'backfill left_at = apply time; owner row skipped');
check((await one('SELECT left_at FROM public.store_members WHERE id = $1', [id(413)])).left_at, null, 'previous owner (admin member) not treated as left');
// 이미 퇴사 처리된 직원 행을 나중에 지우면 빠진 시각은 삭제 시각이 아니라 퇴사 시각이다.
await db.query(`INSERT INTO public.store_members(id, store_id, user_id, status, applicant_name, phone, user_email)
  VALUES ($1, $2, $3, 'approved', '가상퇴사뒤삭제', '01000000012', 'qa-resdel@example.invalid')`, [id(410), store, user.resignedDel]);
await db.query(`INSERT INTO public.employees(id, store_id, user_id, name, is_active) VALUES ($1, $2, $3, '가상퇴사뒤삭제', true)`, [id(33), store, user.resignedDel]);
await db.query('UPDATE public.employees SET is_active = false WHERE id = $1', [id(33)]);
await db.exec(`ALTER TABLE public.employees DISABLE TRIGGER employees_resigned_at;
  UPDATE public.employees SET resigned_at = now() - interval '4 years' WHERE id = '${id(33)}';
  ALTER TABLE public.employees ENABLE TRIGGER employees_resigned_at;`);
await db.query('DELETE FROM public.employees WHERE id = $1', [id(33)]);
check((await one("SELECT abs(extract(epoch FROM left_at - (now() - interval '4 years'))) < 60 AS ok FROM public.store_members WHERE id = $1", [id(410)])).ok, true,
  'deleting an already-resigned employee stamps left_at = resigned_at');
// 시험용: 트리거를 잠시 꺼서 4년 전에 빠진 멤버·4년 전 대기 신청을 만든다(가상 자료).
await db.exec(`ALTER TABLE public.store_members DISABLE TRIGGER store_members_retention_stamp;
  UPDATE public.store_members SET left_at = now() - interval '4 years' WHERE id = '${id(406)}';
  UPDATE public.store_members SET requested_at = now() - interval '4 years' WHERE id IN ('${id(407)}', '${id(409)}');
  UPDATE public.store_members SET left_at = now() - interval '6 years' WHERE id IN ('${id(413)}', '${id(414)}');
  ALTER TABLE public.store_members ENABLE TRIGGER store_members_retention_stamp;`);

// 열람 기록 기한: 기존 행은 열람일 + 2년으로 채우고, 새 행도 넣을 때 채운다.
check(await count('public.personal_info_access_logs', 'retain_until IS NULL'), 0, 'existing access logs get retain_until');
await db.query('INSERT INTO public.personal_info_access_logs(store_id) VALUES ($1)', [store]);
check((await one(`SELECT retain_until = ((now() AT TIME ZONE 'Asia/Seoul')::date + interval '2 years')::date AS ok FROM public.personal_info_access_logs ORDER BY id DESC LIMIT 1`)).ok, true, 'new access log retain_until = +2y');

// 토스: 스위치가 꺼져 있으면 연결돼도 아직 비우지 않는다(dry-run). 다시 대기로 바뀌면 30일을 새로 센다.
await db.query("UPDATE public.toss_pending_installations SET status = 'ignored' WHERE toss_merchant_id = 'qa-new-pending'");
check((await one("SELECT owner_name FROM public.toss_pending_installations WHERE toss_merchant_id = 'qa-new-pending'")).owner_name, '가상대표2', 'dry-run: unlink keeps info');
await db.query("UPDATE public.toss_pending_installations SET status = 'pending' WHERE toss_merchant_id = 'qa-new-pending'");
check((await one("SELECT pending_since > now() - interval '1 minute' AS fresh FROM public.toss_pending_installations WHERE toss_merchant_id = 'qa-new-pending'")).fresh, true, 're-pending restarts the 30-day clock');
check((await one("SELECT pending_since < now() - interval '39 days' AS old FROM public.toss_pending_installations WHERE toss_merchant_id = 'qa-old-pending'")).old, true, 'backfill pending_since = created_at');

// ---- 권한 ----
for (const role of ['anon', 'authenticated', 'service_role']) {
  for (const fn of ['private.run_retention_purge(boolean)', 'private.retention_apply(bigint,text,text,text,text,text,boolean,integer,timestamptz,date)',
    'private.retention_keep_for(text)', 'private.retention_delete_enabled()', 'private.confirm_reconciled_store_file_purge(text,text,text)']) {
    check((await one('SELECT has_function_privilege($1, $2, \'EXECUTE\') AS ok', [role, fn])).ok, false, `${role} cannot execute ${fn}`);
  }
  for (const table of ['private.retention_settings', 'private.retention_policies', 'private.retention_purge_runs', 'private.retention_purge_results',
    'private.store_file_purge_attempts', 'private.retention_purge_alerts', 'private.store_file_purge_alerts']) {
    check((await one(`SELECT has_table_privilege($1, $2, 'SELECT') OR has_table_privilege($1, $2, 'UPDATE') OR has_table_privilege($1, $2, 'DELETE') AS ok`, [role, table])).ok,
      false, `${role} has no access to ${table}`);
  }
}
for (const fn of ['public.claim_expired_store_file_paths()', 'public.record_store_file_purge_result(text,text,text)', 'public.purge_expired_deleted_stores()']) {
  check((await one("SELECT has_function_privilege('authenticated', $1, 'EXECUTE') OR has_function_privilege('anon', $1, 'EXECUTE') AS ok", [fn])).ok, false, `clients cannot execute ${fn}`);
  check((await one("SELECT has_function_privilege('service_role', $1, 'EXECUTE') AS ok", [fn])).ok, true, `service_role executes ${fn}`);
}
await rejects(db.transaction(async tx => { await tx.exec('SET LOCAL ROLE authenticated'); await tx.query('SELECT private.run_retention_purge()'); }),
  /permission denied/, 'authenticated cannot run purge');

// ---- dry-run: 아무것도 지우거나 비우지 않는다 ----
const TABLES = ['public.payroll', 'public.payroll_work_history', 'public.payroll_work_submissions', 'public.payroll_daily_work', 'public.payroll_daily_work_history',
  'private.attendance_work_sync', 'public.attendance_punches', 'public.attendance_correction_requests', 'public.attendance', 'public.attendance_corrections',
  'public.schedule_requests', 'public.employee_wage_history', 'public.daily_labor_entries', 'public.daily_labor_payments', 'public.store_join_profiles',
  'public.notifications', 'public.personal_info_access_logs', 'public.toss_pending_installations', 'public.employees', 'public.daily_laborers', 'public.store_members',
  'private.store_manager_events'];
const snapshot = async () => {
  const out = {};
  for (const t of TABLES) out[t] = (await db.query(`SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) AS h, count(*)::int AS c FROM ${t} x`)).rows[0];
  return out;
};
const before = await snapshot();
const dry = await one('SELECT private.run_retention_purge() AS r');
check(dry.r.dry_run, true, 'default run is dry-run');
const forced = await one('SELECT private.run_retention_purge(false) AS r');
check(forced.r.dry_run, true, 'cannot force deletion while switch is off');
check(await snapshot(), before, 'dry-run changes nothing');
const matched = Object.fromEntries(dry.r.results.map(r => [r.target, r.matched]));
check(dry.r.results.every(r => r.affected === 0 && r.error === null), true, 'dry-run affected 0, no errors');
// 참조하는 행이 지워진 뒤에야 지울 수 있는 표(제출·일별 근무·일용 지급)는 dry-run에서 0으로 센다(실제 실행에서는 같은 날 함께 지워짐).
// 직원 행 이름 가림(employees_identity)도 같은 계정 멤버 행 처리가 먼저라 dry-run에서는 최소값이다(실제 실행에서는 같은 날 처리).
check(matched, {
  attendance_work_sync: 1, payroll: 1, payroll_work_history: 1, payroll_work_submissions: 0, payroll_daily_work: 0, payroll_daily_work_history: 1,
  attendance_correction_requests: 1, attendance_punches: 2, attendance_legacy: 1, attendance_corrections_legacy: 1, schedule_requests: 1,
  employee_wage_history: 3, daily_labor_entries: 1, daily_labor_payments: 0,
  employees: 3, store_members: 2, store_members_left: 3, store_members_pending: 1, store_join_profiles: 1, daily_laborers: 3,
  employee_wage_history_resigned: 2, employees_identity: 0, daily_laborers_identity: 1, store_members_identity: 1, store_members_resigned: 1,
  store_manager_events: 3, notifications_identity: 3, notifications_failed_expired: 2,
  notifications: 2, personal_info_access_logs: 2, toss_pending_unlinked: 1, toss_pending_linked: 1,
}, 'dry-run counts per target');

// 평소(파기 밖)에는 지급된 일용 근무를 지울 수 없다.
await rejects(db.query('DELETE FROM public.daily_labor_entries WHERE id = $1', [id(321)]), /DAILY_LABOR_PAID_LOCKED/, 'paid entry still locked outside purge');

// ---- 스위치 켜기: 실제 파기 ----
const kept112 = await one('SELECT daily_work_snapshot, regular_wage_snapshot FROM public.payroll WHERE id = $1', [id(112)]);
// 파기 실행에는 로그인 사용자가 없다(관리자 아님). 파기 밖에서 관리자가 아니면 계정 연결을 끊을 수 없다.
await db.exec("SET qa.is_admin = 'off'");
await rejects(db.query('UPDATE public.employees SET user_id = NULL WHERE id = $1', [emp.resigned4y]), /관리자만/, 'non-admin cannot unlink an account outside purge');
await db.query('UPDATE private.retention_settings SET delete_enabled = true');
const run = await one('SELECT private.run_retention_purge() AS r');
check(run.r.dry_run, false, 'switch on → real run');
check(run.r.results.filter(r => r.error !== null), [], 'no target failed');
// 급여: 6년 전 달만 지우고, 지운 명세의 사본을 이력에 남기지 않는다. 남은 명세의 스냅샷은 그대로.
check([await exists('public.payroll', id(111)), await exists('public.payroll', id(112)), await exists('public.payroll', id(113))], [false, true, true], 'payroll by month; deleted store untouched');
check(await count('public.payroll_work_history', "operation = 'DELETE'"), 0, 'no audit copy of purged payroll');
check(await count('public.payroll_work_history'), 1, 'old payroll history deleted, recent kept');
check(await one('SELECT daily_work_snapshot, regular_wage_snapshot FROM public.payroll WHERE id = $1', [id(112)]), kept112, 'kept payroll snapshots unchanged');
check([await exists('public.payroll_work_submissions', id(101)), await exists('public.payroll_work_submissions', id(102)), await exists('public.payroll_work_submissions', id(103))],
  [false, true, true], 'old submission referenced by kept payroll stays');
// 근무 원장: 기간 안 동기화 행이 가리키는 옛 줄은 남긴다(SET NULL UPDATE 없음).
check([await exists('public.payroll_daily_work', id(121)), await exists('public.payroll_daily_work', id(122)), await exists('public.payroll_daily_work', id(123))],
  [false, true, true], 'daily work by work_date, referenced by live sync kept');
check(await count('private.qa_sync_updates'), 0, 'no SET NULL updates on sync rows');
check(await count('private.attendance_work_sync'), 2, 'old sync row deleted; failed sync kept');
check(await exists('public.payroll_daily_work', id(124)), true, 'daily work behind a failed sync kept');
check(await count('public.payroll_daily_work_history'), 1, 'old daily work history deleted');
// 출퇴근: 같은 날 정정 묶음은 함께 지우고, 기간 안 정정 줄의 조상과 남는 정정 요청이 가리키는 줄은 남긴다.
const punches = (await db.query('SELECT id FROM public.attendance_punches ORDER BY id')).rows.map(r => r.id);
check(punches, [id(203), id(204), id(205), id(206), id(207), id(208), id(209), id(291), id(292), id(293), id(294), id(295), id(296), id(297), id(298), id(299), id(1281), id(1282), id(1283)],
  'punch chains kept whole; old correction group deleted; 293 kept (its notice is resolved later in the same run)');
// 반영 실패한 날(291·292)의 출퇴근 줄은 다시 반영할 수 있게 모두 남는다.
// 처리 안 된 출퇴근 알림이 가리키는 정정 줄(209)과 그 조상 줄(208)은 남고, 알림도 남는다.
check(await exists('public.notifications', id(506)), true, 'open attendance notification not cascaded away');
check([await exists('public.attendance_correction_requests', id(211)), await exists('public.attendance_correction_requests', id(212)),
  await exists('public.attendance_correction_requests', id(213)), await exists('public.attendance_correction_requests', id(214))], [false, true, true, true],
  'correction request by original date; failed-date requests kept (requested date, paired original)');
check((await one('SELECT applied_punch_id FROM public.attendance_correction_requests WHERE id = $1', [id(212)])).applied_punch_id, id(206), 'kept request still points at its punch');
check([await exists('public.attendance', id(221)), await exists('public.attendance', id(222))], [false, true], 'legacy GPS attendance purged by date');
check([await exists('public.attendance_corrections', id(231)), await exists('public.schedule_requests', id(241)), await exists('public.schedule_requests', id(242))],
  [false, false, true], 'legacy corrections and schedule requests');
// 급여 조건 이력: 재직자의 최초·당시·현재 조건은 남고, 기준일 전에 바뀐 중간 조건만 지운다. 퇴사자는 마지막 조건만 남는다.
check((await db.query('SELECT id FROM public.employee_wage_history ORDER BY id')).rows.map(r => r.id), [id(251), id(253), id(254), id(256), id(273)],
  'wage history exceptions; resigned 5y rows deleted unless payroll remains');
// 일용: 지급 묶음은 함께 지우고, 최근 지급에 묶인 옛 근무는 남긴다.
check([await exists('public.daily_labor_entries', id(321)), await exists('public.daily_labor_payments', id(311)), await exists('public.daily_labor_entries', id(322)),
  await exists('public.daily_labor_payments', id(312))], [false, false, true, true], 'daily labor entries with payments');
// 연락처 비우기: 4년 전 퇴사자만. 이름은 남는다. 1년 전 퇴사·예전 퇴사(시각 모름)·재직자는 그대로.
const contacts = (await db.query(`SELECT name, phone, bank_name, account_number, account_last4 FROM public.employees WHERE store_id = $1 ORDER BY id`, [store])).rows;
check(contacts.map(r => [r.name, r.phone === null, r.account_number === null, r.account_last4 === null]), [
  ['가상재직', false, false, false], ['가상퇴사4년', true, true, true], ['가상퇴사1년', false, false, false], ['가상예전퇴사', false, false, false],
  ['가상재신청', true, true, true], ['(퇴사 직원)', true, true, true], ['가상퇴사6년명세', true, true, true]], 'employee contacts');
// 퇴사 5년: 이름 가림·급여 값 비움. 4년 전 퇴사자는 그대로.
check((await db.query('SELECT id, name, base_salary::int AS b, non_taxable::int AS n, hourly_wage FROM public.employees WHERE id = ANY($1) ORDER BY id',
  [[emp.resigned4y, emp.resigned6y, emp.resigned6yPay]])).rows.map(r => [r.name, r.b, r.n, r.hourly_wage === null ? null : Number(r.hourly_wage)]),
  [['가상퇴사4년', 0, 0, null], ['(퇴사 직원)', 0, 0, null], ['가상퇴사6년명세', 0, 0, 10000]], 'resigned 5y: name masked, pay values cleared; kept while payroll remains');
// 퇴사 5년: 로그인 계정 연결도 끊는다(4년 전 퇴사자는 그대로). 끊기 전에 멤버 행에 빠진 시각(퇴사 시각)을 적어 둔다.
check((await db.query('SELECT user_id FROM public.employees WHERE id = ANY($1) ORDER BY id', [[emp.resigned4y, emp.resigned6y]])).rows.map(r => r.user_id),
  [user.e2, null], 'resigned 5y: account link removed');
check(await exists('public.store_members', id(412)), false, 'member row of resigned 5y staff deleted before unlink');
// 남는 연결 단서: 점장 지정 이력의 계정·멤버 ID 비움(직원 ID·순서·지정한 사람은 남김), 출퇴근 알림 문구 가림·해결.
check((await db.query(`SELECT revision::int AS r, member_id, employee_id, user_id, previous_member_id, previous_employee_id, previous_user_id, actor_id
  FROM private.store_manager_events ORDER BY revision`)).rows, [
  { r: 1, member_id: null, employee_id: emp.resigned6y, user_id: null, previous_member_id: null, previous_employee_id: null, previous_user_id: null, actor_id: user.owner },
  { r: 2, member_id: null, employee_id: null, user_id: null, previous_member_id: null, previous_employee_id: emp.resigned6y, previous_user_id: null, actor_id: user.owner },
  { r: 3, member_id: id(401), employee_id: emp.active, user_id: user.active, previous_member_id: null, previous_employee_id: null, previous_user_id: null, actor_id: user.owner },
  { r: 4, member_id: null, employee_id: null, user_id: null, previous_member_id: null, previous_employee_id: emp.resigned6y, previous_user_id: null, actor_id: null },
], 'manager events: account and member ids cleared for resigned 5y staff only');
check((await db.query('SELECT message, resolved_at IS NOT NULL AS resolved, is_read FROM public.notifications WHERE id = ANY($1) ORDER BY id', [[id(520), id(521), id(522), id(523)]])).rows, [
  { message: '(퇴사 직원)님 · 3월 5일 · 출퇴근 기록을 확인하고 정정을 요청해주세요', resolved: true, is_read: true },
  { message: '가상퇴사6년명세님 · 3월 6일 · 출퇴근 기록을 확인하고 정정을 요청해주세요', resolved: false, is_read: false },
  { message: '(퇴사 직원)님 · 3월 7일 · 퇴근 기록의 인건비를 반영하지 못했어요. 급여 탭에서 확인해주세요', resolved: true, is_read: true },
  { message: '(퇴사 직원)님 · 3월 8일 · 퇴근 기록의 인건비를 반영하지 못했어요. 급여 탭에서 확인해주세요', resolved: true, is_read: true },
], 'attendance notification: name masked and resolved; kept while payroll remains');
// 매장 멤버 행의 휴대폰·이메일: 4년 전 퇴사자·4년 전 매장에서 빠진 멤버·4년 된 대기 신청만 비운다. 이름은 남는다.
//   최근 대기 재신청·재직자·1년 전 퇴사자·빠진 시각을 모르는 멤버(적용 시각 기준)는 그대로.
const members = (await db.query('SELECT id, applicant_name, phone, user_email FROM public.store_members ORDER BY id')).rows;
check(members.map(r => [r.id, r.applicant_name, r.phone === null, r.user_email === null]), [
  [id(401), '가상퇴사4년', true, true], [id(402), '가상퇴사1년', false, false], [id(403), '가상재직', false, false],
  [id(404), null, true, false], [id(405), '가상재신청', false, false], [id(406), '가상빠짐', true, true], [id(409), '가상대기수정', false, false],
  [id(410), '가상퇴사뒤삭제', true, true], [id(411), '가상직원없는멤버', false, true], [id(413), '가상이전사장', false, true], [id(414), null, true, true]],
  'store member contacts of resigned staff and left members; stale pending request deleted, recently edited one kept');
check([await count('public.store_join_profiles', 'member_id = $1', [id(407)]), await count('public.store_join_profiles', 'member_id = $1', [id(409)])], [0, 1],
  'stale pending join profile deleted with its request');
check((await one("SELECT left_at < now() - interval '3 years' AS old FROM public.store_members WHERE id = $1", [id(406)])).old, true, 'purge does not restamp left_at');
check([await count('public.store_join_profiles', 'member_id = $1', [id(401)]), await count('public.store_join_profiles', 'member_id = $1', [id(402)])], [0, 1], 'join profile copy of account');
const laborers = (await db.query('SELECT name, phone IS NULL AS gone FROM public.daily_laborers ORDER BY id')).rows;
check(laborers.map(r => [r.name, r.gone]), [['(일용근로자)', true], ['가상일용최근', false], ['가상일용무근무옛', true], ['가상일용무근무새', false], ['가상일용4년', true]],
  'laborer contacts by last work date');
check((await db.query('SELECT memo, weekday_wage, weekend_wage, is_active FROM public.daily_laborers WHERE id = ANY($1) ORDER BY id', [[id(301), id(302)]])).rows,
  [{ memo: null, weekday_wage: null, weekend_wage: null, is_active: false }, { memo: '가상메모', weekday_wage: 100000, weekend_wage: 120000, is_active: true }], 'laborer 5y after last work: memo and wages cleared');
check((await db.query('SELECT id FROM public.notifications ORDER BY id')).rows.map(r => r.id), [id(502), id(503), id(504), id(506), id(520), id(521), id(522), id(523)],
  'notifications 1y, open attendance task and deleted store kept (520 resolved but under 1 year)');
check(await count('public.personal_info_access_logs'), 2, 'access logs past retain_until deleted (deleted store too)');
const toss = (await db.query('SELECT toss_merchant_id, owner_name, phone_number, raw_payload FROM public.toss_pending_installations ORDER BY toss_merchant_id')).rows;
check(toss, [{ toss_merchant_id: 'qa-matched', owner_name: null, phone_number: null, raw_payload: null },
  { toss_merchant_id: 'qa-new-pending', owner_name: '가상대표2', phone_number: '01099990002', raw_payload: { x: 2 } }], 'toss pending deleted / linked cleared');
// 스위치가 켜진 뒤에는 연결·해제 순간 바로 비운다.
await db.query("UPDATE public.toss_pending_installations SET status = 'matched' WHERE toss_merchant_id = 'qa-new-pending'");
check(await one("SELECT business_number, merchant_name, owner_name, phone_number, address, raw_payload FROM public.toss_pending_installations WHERE toss_merchant_id = 'qa-new-pending'"),
  { business_number: null, merchant_name: null, owner_name: null, phone_number: null, address: null, raw_payload: null }, 'link clears immediately when enabled');

// 파기가 끝나면 예외가 꺼져 지급된 일용 근무는 다시 지울 수 없다.
await rejects(db.query('DELETE FROM public.daily_labor_entries WHERE id = $1', [id(322)]), /DAILY_LABOR_PAID_LOCKED/, 'paid lock restored after purge');
// 다시 돌려도 더 지울 것이 없다. 한 대상이 실패해도 나머지는 계속한다. batch_limit만큼만 지운다.
const again = await one('SELECT private.run_retention_purge() AS r');
// 해결된 출퇴근 알림(520)은 다음 실행에서 보존이 풀린 출퇴근 줄과 함께(CASCADE) 지워진다.
check([again.r.results.filter(r => r.matched > 0).map(r => r.target), await exists('public.attendance_punches', id(293)), await exists('public.notifications', id(520))],
  [['attendance_punches'], false, false], 'second run: only the punch behind the resolved notice, which cascades');
check((await one('SELECT private.run_retention_purge() AS r')).r.results.filter(r => r.matched > 0).map(r => r.target), [], 'third run finds nothing');
await db.exec(`INSERT INTO public.notifications(id, store_id, created_at) VALUES ('${id(511)}', '${store}', ${ts(2)}), ('${id(512)}', '${store}', ${ts(2)});
  INSERT INTO public.attendance(id, store_id, employee_id, "timestamp", latitude, longitude) VALUES ('${id(223)}', '${store}', '${emp.active}', ${ts(6)}, 0, 0);
  CREATE FUNCTION public.qa_block_delete() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'QA_BLOCKED'; END $$;
  CREATE TRIGGER qa_block_delete BEFORE DELETE ON public.attendance FOR EACH ROW EXECUTE FUNCTION public.qa_block_delete();
  UPDATE private.retention_settings SET batch_limit = 1;
  -- 기간 밖 정정 사슬(1291 → 1292 → 1293). 원래 줄을 다시 써서 물리 순서상 맨 뒤로 보낸다(정렬이 없으면 정정 줄을 먼저 고르게).
  INSERT INTO public.attendance_punches(id, store_id, employee_id, work_date, source) VALUES ('${id(1291)}', '${store}', '${emp.active}', ${y(6)}, 'scan');
  INSERT INTO public.attendance_punches(id, store_id, employee_id, work_date, source, supersedes_id) VALUES ('${id(1292)}', '${store}', '${emp.active}', ${y(6)}, 'correction', '${id(1291)}');
  INSERT INTO public.attendance_punches(id, store_id, employee_id, work_date, source, supersedes_id) VALUES ('${id(1293)}', '${store}', '${emp.active}', ${y(6)}, 'correction', '${id(1292)}');
  UPDATE public.attendance_punches SET is_void = is_void WHERE id = '${id(1291)}';`);
const partial = await one('SELECT private.run_retention_purge() AS r');
const byTarget = Object.fromEntries(partial.r.results.map(r => [r.target, r]));
check([byTarget.attendance_legacy.error, byTarget.notifications.matched, byTarget.notifications.affected], ['P0001', 2, 1], 'failure isolated, batch limit respected');
check(await exists('public.attendance', id(223)), true, 'failed target rolled back');
check(await count('public.notifications', 'id IN ($1, $2)', [id(511), id(512)]), 1, 'one of two old notifications deleted');
// 한도로 나눠 지울 때 사슬 첫 줄부터 지워 CASCADE로 사슬째 사라진다(정정 줄만 지워져 원래 줄이 되살아나지 않음).
check([await count('public.attendance_punches', 'id = ANY($1)', [[id(1291), id(1292), id(1293)]]), byTarget.attendance_punches.matched, byTarget.attendance_punches.affected],
  [0, 3, 1], 'batch limit: chain head deleted first, whole chain cascades (affected counts direct deletes only)');
// 경보: 실패한 대상과 다 못 지운 대상이 드러난다. 최근 실행이 있으니 '실행 없음'은 없다.
const alerts = (await db.query("SELECT issue, target FROM private.retention_purge_alerts WHERE since >= now() - interval '1 minute' ORDER BY issue, target")).rows;
check(alerts.some(a => a.issue === 'failed' && a.target === 'attendance_legacy') && alerts.some(a => a.issue === 'backlog' && a.target === 'notifications')
  && !alerts.some(a => a.issue === 'no_recent_run'), true, 'purge alerts show failure and backlog');

// 로그인한 요청은 rattle.retention_purge를 켜도 파기 예외를 쓸 수 없다(지급 잠금·명세 삭제 이력 그대로).
await rejects(db.transaction(async tx => {
  await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true), set_config('rattle.retention_purge', 'on', true)", [user.owner]);
  await tx.query('DELETE FROM public.daily_labor_entries WHERE id = $1', [id(322)]);
}), /DAILY_LABOR_PAID_LOCKED/, 'logged-in session cannot use purge exception (paid lock)');
await rejects(db.transaction(async tx => {
  await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true), set_config('rattle.retention_purge', 'on', true)", [user.owner]);
  await tx.query('DELETE FROM public.payroll WHERE id = $1', [id(112)]);
  const audited = (await tx.query("SELECT count(*)::int AS c FROM public.payroll_work_history WHERE operation = 'DELETE'")).rows[0].c;
  throw new Error(`QA_ROLLBACK audited=${audited}`);
}), /QA_ROLLBACK audited=1/, 'logged-in session cannot skip payroll delete audit');
await rejects(db.transaction(async tx => {
  await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true), set_config('rattle.retention_purge', 'on', true)", [user.owner]);
  await tx.query('UPDATE public.employees SET user_id = NULL WHERE id = $1', [emp.resigned4y]);
}), /관리자만/, 'logged-in session cannot use purge exception (account unlink)');
check(await db.transaction(async tx => {
  await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true), set_config('rattle.retention_purge', 'on', true)", [user.owner]);
  await tx.query("UPDATE public.store_members SET left_at = now() - interval '9 years' WHERE id = $1", [id(411)]);
  return (await tx.query('SELECT left_at = (SELECT legacy_resigned_basis FROM private.retention_settings) AS same FROM public.store_members WHERE id = $1', [id(411)])).rows[0].same;
}), true, 'logged-in session cannot set left_at');

// 같은 계정의 멤버 행을 처리하지 못한 날(잠금·배치 한도·오류)에는 직원 행의 계정 연결도 끊지 않고 다음 실행에 함께 한다.
await db.exec("SET qa.is_admin = 'on'");
await db.query(`INSERT INTO public.employees(id, store_id, user_id, name, is_active) VALUES ($1, $2, $3, '가상밀림', false)`, [id(39), store, id(40)]);
await db.query(`INSERT INTO public.store_members(id, store_id, user_id, status, applicant_name) VALUES ($1, $2, $3, 'approved', '가상밀림')`, [id(415), store, id(40)]);
await db.exec(`SET qa.is_admin = 'off';
  ALTER TABLE public.employees DISABLE TRIGGER employees_resigned_at;
  UPDATE public.employees SET resigned_at = now() - interval '6 years' WHERE id = '${id(39)}';
  ALTER TABLE public.employees ENABLE TRIGGER employees_resigned_at;
  CREATE FUNCTION private.qa_block_member() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'QA_MEMBER_LOCKED'; END $$;
  CREATE TRIGGER qa_block_member BEFORE DELETE ON public.store_members FOR EACH ROW WHEN (OLD.id = '${id(415)}') EXECUTE FUNCTION private.qa_block_member();`);
await one('SELECT private.run_retention_purge()');
check(await one('SELECT user_id IS NOT NULL AS linked, name FROM public.employees WHERE id = $1', [id(39)]), { linked: true, name: '가상밀림' },
  'member row not processed: account link and name kept for the next run');
await db.exec('DROP TRIGGER qa_block_member ON public.store_members');
await one('SELECT private.run_retention_purge()');
check([await one('SELECT user_id, name FROM public.employees WHERE id = $1', [id(39)]), await exists('public.store_members', id(415))],
  [{ user_id: null, name: '(퇴사 직원)' }, false], 'next run deletes member row then unlinks');
// 남은 명세가 있는 퇴사 6년 직원의 멤버 행은 지우지 않고 연결도 끊지 않는다. 같은 계정의 대기 재신청 행은 연결 끊기를 막지 않는다.
await db.exec("SET qa.is_admin = 'on'");
await db.query(`INSERT INTO public.employees(id, store_id, user_id, name, is_active) VALUES ($1, $2, $3, '가상명세남음', false), ($4, $2, $5, '가상재신청6년', false)`,
  [id(43), store, id(44), id(45), id(46)]);
await db.query(`INSERT INTO public.store_members(id, store_id, user_id, status, applicant_name) VALUES ($1, $2, $3, 'approved', '가상명세남음'), ($4, $2, $5, 'pending', '가상재신청6년')`,
  [id(417), store, id(44), id(418), id(46)]);
await db.query(`INSERT INTO public.payroll(id, store_id, employee_id, year_month) VALUES ($1, $2, $3, ${m(1)})`, [id(118), store, id(43)]);
await db.exec(`SET qa.is_admin = 'off';
  ALTER TABLE public.employees DISABLE TRIGGER employees_resigned_at;
  UPDATE public.employees SET resigned_at = now() - interval '6 years' WHERE id IN ('${id(43)}', '${id(45)}');
  ALTER TABLE public.employees ENABLE TRIGGER employees_resigned_at;`);
await one('SELECT private.run_retention_purge()');
check([await exists('public.store_members', id(417)), (await one('SELECT user_id IS NOT NULL AS l FROM public.employees WHERE id = $1', [id(43)])).l,
  await exists('public.store_members', id(418)), (await one('SELECT user_id FROM public.employees WHERE id = $1', [id(45)])).user_id],
  [true, true, true, null], 'payroll remains: member kept and linked; pending reapply kept and does not block unlink');
// 관리자 멤버 행(신청 이름·연락처·신청서 사본 있음, 빠진 시각 없음) + 6년 전 퇴사한 연결 직원: 한 번 실행으로 멤버 행을 비우고(빠진 시각은 그대로)
// 신청서 사본을 지운 뒤 직원 행 계정 연결을 끊는다(조용히 영원히 미뤄지지 않음).
await db.exec("SET qa.is_admin = 'on'");
await db.query(`INSERT INTO public.employees(id, store_id, user_id, name, is_active) VALUES ($1, $2, $3, '가상관리자퇴사', false)`, [id(41), store, id(42)]);
await db.query(`INSERT INTO public.store_members(id, store_id, user_id, status, role, applicant_name, phone, user_email) VALUES ($1, $2, $3, 'approved', 'admin', '가상관리자퇴사', '01000000042', 'qa-admin@example.invalid')`,
  [id(416), store, id(42)]);
await db.query(`INSERT INTO public.store_join_profiles(member_id, store_id, applicant_user_id, bank_name, account_number) VALUES ($1, $2, $3, '가상은행', 'enc:v1:0416:i')`, [id(416), store, id(42)]);
await db.exec(`SET qa.is_admin = 'off';
  ALTER TABLE public.employees DISABLE TRIGGER employees_resigned_at;
  UPDATE public.employees SET resigned_at = now() - interval '6 years' WHERE id = '${id(41)}';
  ALTER TABLE public.employees ENABLE TRIGGER employees_resigned_at;`);
await one('SELECT private.run_retention_purge()');
check([await one('SELECT user_id, name FROM public.employees WHERE id = $1', [id(41)]),
  await one('SELECT applicant_name, phone, user_email, left_at FROM public.store_members WHERE id = $1', [id(416)]),
  await count('public.store_join_profiles', 'member_id = $1', [id(416)])],
  [{ user_id: null, name: '(퇴사 직원)' }, { applicant_name: null, phone: null, user_email: null, left_at: null }, 0],
  'admin member + resigned staff: member cleared, profile deleted, then unlinked in one run');
// 인건비 반영 실패 기록이 남은 퇴사 6년 직원: 조건 이력·멤버 행·이름·계정 연결·알림을 모두 그대로 둔다. 실패 기록이 처리되면 다음 실행에서 한다.
await db.exec("SET qa.is_admin = 'on'");
await db.query(`INSERT INTO public.employees(id, store_id, user_id, name, is_active, hourly_wage) VALUES ($1, $2, $3, '가상반영실패', false, 10000)`, [id(47), store, id(48)]);
await db.query(`INSERT INTO public.store_members(id, store_id, user_id, status, applicant_name) VALUES ($1, $2, $3, 'approved', '가상반영실패')`, [id(419), store, id(48)]);
await db.exec(`SET qa.is_admin = 'off';
  ALTER TABLE public.employees DISABLE TRIGGER employees_resigned_at;
  UPDATE public.employees SET resigned_at = now() - interval '6 years' WHERE id = '${id(47)}';
  ALTER TABLE public.employees ENABLE TRIGGER employees_resigned_at;
  INSERT INTO private.attendance_work_sync(employee_id, store_id, work_date, state) VALUES ('${id(47)}', '${store}', ${FC} + 70, 'failed'),
  ('${id(47)}', '${store}', ${FC}, 'failed');
  INSERT INTO public.employee_wage_history(id, store_id, employee_id, effective_date) VALUES
  ('${id(264)}', '${store}', '${id(47)}', ${FC} + 30), ('${id(265)}', '${store}', '${id(47)}', ${FC} + 60), ('${id(266)}', '${store}', '${id(47)}', ${FC} + 90);
  INSERT INTO public.notifications(id, store_id, created_at, category, type, message, attendance_employee_id, attendance_work_date) VALUES
  ('${id(524)}', '${store}', now(), 'attendance', 'attendance_labor_failed', '가상반영실패님 · 3월 9일 · 퇴근 기록의 인건비를 반영하지 못했어요. 급여 탭에서 확인해주세요',
   '${id(47)}', ${FC} + 70);`);
const failedState = async () => [await one('SELECT name, user_id IS NOT NULL AS linked, hourly_wage IS NOT NULL AS wage FROM public.employees WHERE id = $1', [id(47)]),
  await exists('public.store_members', id(419)), await one('SELECT message LIKE $2 AS masked, resolved_at IS NOT NULL AS resolved FROM public.notifications WHERE id = $1', [id(524), '(퇴사 직원)%'])];
await one('SELECT private.run_retention_purge()');
check(await failedState(), [{ name: '가상반영실패', linked: true, wage: true }, true, { masked: false, resolved: false }], 'failed sync left: resigned 5y step waits entirely');
const wageIds = async () => (await db.query('SELECT id FROM public.employee_wage_history WHERE employee_id = $1 ORDER BY effective_date', [id(47)])).rows.map(r => r.id);
check(await wageIds(), [id(264), id(265), id(266)], 'wage rows used on failed dates kept (in effect on FC+70; earliest for FC (boundary day) before any row)');
await db.exec(`UPDATE private.attendance_work_sync SET state = 'completed' WHERE employee_id = '${id(47)}'`);
await one('SELECT private.run_retention_purge()');
check(await failedState(), [{ name: '(퇴사 직원)', linked: false, wage: false }, false, { masked: true, resolved: true }], 'after failed sync handled: next run masks, deletes member, unlinks, resolves notice');
await one('SELECT private.run_retention_purge()');  // batch_limit = 1 (위 부분 실행 검사)이라 한 번 더
check(await wageIds(), [], 'after failed sync handled: remaining wage rows deleted');

// 경계: 모든 근무 기록은 그 날짜가 속한 달이 끝난 날이 기준 날짜(서울 오늘 - 5년) 전일 때만 지운다(사용자 결정 12-04).
//   기준 날짜가 든 달의 명세·일별 근무·출퇴근은 남고, 그 달에 적용되던 급여 조건도 남는다. 그 전 달은 지운다.
const CD = `((now() AT TIME ZONE 'Asia/Seoul')::date - interval '5 years')::date`;
const CM = `date_trunc('month', ${CD})::date`;
await db.exec(`DROP TRIGGER qa_block_delete ON public.attendance; UPDATE private.retention_settings SET batch_limit = 5000;
  INSERT INTO public.payroll(id, store_id, employee_id, year_month) VALUES
  ('${id(114)}', '${store}', '${emp.active}', to_char(${CD}, 'YYYY-MM')),
  ('${id(116)}', '${store}', '${emp.active}', to_char((${CM} - 1), 'YYYY-MM'));
  INSERT INTO public.payroll_daily_work(id, store_id, employee_id, work_date) VALUES
  ('${id(131)}', '${store}', '${emp.active}', ${CM}), ('${id(132)}', '${store}', '${emp.resigned1y}', ${CM}),
  ('${id(133)}', '${store}', '${emp.resigned1y}', (${CM} - 1));
  INSERT INTO public.attendance_punches(id, store_id, employee_id, work_date) VALUES
  ('${id(281)}', '${store}', '${emp.active}', ${CM}), ('${id(282)}', '${store}', '${emp.active}', (${CM} - 1));
  INSERT INTO public.employee_wage_history(id, store_id, employee_id, effective_date) VALUES
  ('${id(261)}', '${store}', '${id(30)}', (${CM} - interval '2 months')::date), ('${id(262)}', '${store}', '${id(30)}', (${CM} - interval '1 month')::date),
  ('${id(263)}', '${store}', '${id(30)}', ${CD});`);
const cutoffIsFirst = (await one(`SELECT extract(day FROM ${CD}) = 1 AS f`)).f;
await one('SELECT private.run_retention_purge()');
check([await exists('public.payroll', id(114)), await exists('public.payroll', id(116))], [true, false],
  'payroll kept through the cutoff month (month end basis); previous month deleted');
check([await exists('public.payroll_daily_work', id(131)), await exists('public.payroll_daily_work', id(132)), await exists('public.payroll_daily_work', id(133))],
  [true, true, false], 'daily work kept through the cutoff month; previous month deleted');
check([await exists('public.attendance_punches', id(281)), await exists('public.attendance_punches', id(282))], [true, false], 'punches by month end too');
check([await exists('public.employee_wage_history', id(261)), await exists('public.employee_wage_history', id(262)), await exists('public.employee_wage_history', id(263))],
  [false, !cutoffIsFirst, true], 'wage row applying in the kept cutoff month stays');

const syncAt = async (emp, d) => (await one(`SELECT count(*)::int AS c FROM private.attendance_work_sync WHERE employee_id = $1 AND work_date = ${d}`, [emp])).c;
// 반영 실패 기록의 기다림 상한(보관 5년 + 1년, 사용자 결정 12-05): 경계 날(FC)의 실패는 기다리고, 하루 전(FC-1)은 정리한다.
//   재직자: 그날 일별 근무·출퇴근 줄은 남거나 지워지고, 하루 전 실패의 알림은 해결돼 출퇴근 줄과 함께(CASCADE) 사라진다.
//   퇴사 6년 직원: 하루 전 실패만 있으면 바로 가리고 연결을 끊고, 경계 날 실패가 있으면 기다린다.
await db.exec("SET qa.is_admin = 'on'");
await db.query(`INSERT INTO public.employees(id, store_id, user_id, name, is_active) VALUES ($1, $2, $3, '가상실패만료', false), ($4, $2, $5, '가상실패경계', false)`,
  [id(49), store, id(50), id(51), id(52)]);
await db.exec(`SET qa.is_admin = 'off';
  ALTER TABLE public.employees DISABLE TRIGGER employees_resigned_at;
  UPDATE public.employees SET resigned_at = now() - interval '6 years' WHERE id IN ('${id(49)}', '${id(51)}');
  ALTER TABLE public.employees ENABLE TRIGGER employees_resigned_at;
  INSERT INTO public.payroll_daily_work(id, store_id, employee_id, work_date) VALUES
  ('${id(141)}', '${store}', '${emp.active}', ${FC}), ('${id(142)}', '${store}', '${emp.active}', ${FC} - 1);
  INSERT INTO public.attendance_punches(id, store_id, employee_id, work_date, source) VALUES
  ('${id(1301)}', '${store}', '${emp.active}', ${FC}, 'scan'), ('${id(1302)}', '${store}', '${emp.active}', ${FC} - 1, 'scan');
  INSERT INTO private.attendance_work_sync(employee_id, store_id, work_date, state) VALUES
  ('${emp.active}', '${store}', ${FC}, 'failed'), ('${emp.active}', '${store}', ${FC} - 1, 'failed'),
  ('${id(49)}', '${store}', ${FC} - 1, 'failed'), ('${id(51)}', '${store}', ${FC}, 'failed');
  INSERT INTO public.notifications(id, store_id, created_at, category, type, message, attendance_employee_id, attendance_punch_id, attendance_work_date) VALUES
  ('${id(531)}', '${store}', now(), 'attendance', 'attendance_labor_failed', '가상재직님 · 경계', '${emp.active}', '${id(1301)}', ${FC}),
  ('${id(532)}', '${store}', now(), 'attendance', 'attendance_labor_failed', '가상재직님 · 하루 전', '${emp.active}', '${id(1302)}', ${FC} - 1);
  -- 하루 전 실패에 묶여 있던 다른 기록: 정정 요청(요청 시각이 그날), 그날 근무 묶음의 출퇴근 줄(근무일은 그 전날), 그날 적용되던 조건 줄.
  INSERT INTO public.attendance_punches(id, store_id, employee_id, work_date, source) VALUES
  ('${id(1303)}', '${store}', '${emp.active}', ${FC} - 2, 'scan'), ('${id(1304)}', '${store}', '${emp.active}', ${FC} - 2, 'scan');
  INSERT INTO private.attendance_work_shifts(clock_out_id, clock_in_id, employee_id, store_id, work_date) VALUES
  ('${id(1304)}', '${id(1303)}', '${emp.active}', '${store}', ${FC} - 1);
  INSERT INTO public.attendance_correction_requests(id, store_id, employee_id, requested_time, created_at) VALUES
  ('${id(215)}', '${store}', '${emp.active}', ((${FC} - 1) + interval '12 hours') AT TIME ZONE 'Asia/Seoul', ${ts(6)});
  INSERT INTO public.employee_wage_history(id, store_id, employee_id, effective_date) VALUES
  ('${id(267)}', '${store}', '${emp.active}', ${FC} - 40), ('${id(268)}', '${store}', '${emp.active}', ${FC} - 20), ('${id(269)}', '${store}', '${emp.active}', ${FC});
  -- 실패 기록 삭제가 막힌 날(잠금·한도·오류)에도 다른 단계는 기한만 보고 정리해야 한다: 실패 기록 삭제만 막고 돌린다.
  CREATE FUNCTION private.qa_block_sync() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'QA_SYNC_LOCKED'; END $$;
  CREATE TRIGGER qa_block_sync BEFORE DELETE ON private.attendance_work_sync FOR EACH ROW EXECUTE FUNCTION private.qa_block_sync();`);
await one('SELECT private.run_retention_purge()');
check([await syncAt(emp.active, `${FC} - 1`), await syncAt(id(49), `${FC} - 1`)], [1, 1], 'sync deletion blocked: expired failed syncs remain this run');
check([await exists('public.payroll_daily_work', id(142)), await exists('public.attendance_punches', id(1302)), await exists('public.attendance_punches', id(1303)),
  await exists('public.attendance_punches', id(1304)), await exists('public.attendance_correction_requests', id(215)),
  await exists('public.employee_wage_history', id(267)), await exists('public.employee_wage_history', id(268)), await exists('public.employee_wage_history', id(269)),
  (await one('SELECT name FROM public.employees WHERE id = $1', [id(49)])).name],
  [false, false, false, false, false, false, false, true, '(퇴사 직원)'],  // 267: 앞선 조건(251)이 있어 원래 규칙으로 지움
  'expired failed sync still present: daily work, punch, shift punches, request, wage row in effect and resigned step go by the limit alone');
check([await exists('public.payroll_daily_work', id(141)), await exists('public.attendance_punches', id(1301))], [true, true], 'boundary-day failed sync still keeps its records');
await db.exec('DROP TRIGGER qa_block_sync ON private.attendance_work_sync');
await one('SELECT private.run_retention_purge()');
check([await syncAt(emp.active, FC), await exists('public.payroll_daily_work', id(141)), await exists('public.attendance_punches', id(1301)),
  (await one('SELECT resolved_at IS NULL AS open FROM public.notifications WHERE id = $1', [id(531)])).open],
  [1, true, true, true], 'failed sync on the 5y+1y boundary day: kept with its daily work, punch and open notice');
check([await syncAt(emp.active, `${FC} - 1`), await exists('public.payroll_daily_work', id(142)), await exists('public.attendance_punches', id(1302)),
  await exists('public.notifications', id(532))],
  [0, false, false, false], 'failed sync one day before the boundary: deleted with its daily work; notice resolved, punch and notice gone');
check([await one('SELECT name, user_id FROM public.employees WHERE id = $1', [id(49)]), await one('SELECT name, user_id IS NOT NULL AS linked FROM public.employees WHERE id = $1', [id(51)]),
  await syncAt(id(49), `${FC} - 1`), await syncAt(id(51), FC)],
  [{ name: '(퇴사 직원)', user_id: null }, { name: '가상실패경계', linked: true }, 0, 1], 'resigned 5y: expired failed sync no longer blocks; boundary-day failed sync still waits');

// ---- 매장 파기: 레시피 사진 ----
const photoA = `${purgeStore}/${id(601)}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg`, photoC = `${purgeStore}/${id(601)}/cccccccc-cccc-4ccc-8ccc-cccccccccccc.jpg`;
await db.query("INSERT INTO storage.objects(bucket_id, name) VALUES ('recipe-photos', $1), ('recipe-photos', $2), ('recipe-photos', $3)",
  [photoA, `${store}/${id(602)}/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.jpg`, photoC]);
check((await one('SELECT public.purge_expired_deleted_stores() AS n')).n, 0, 'store purge waits for recipe photos');
const claimed = (await db.query('SELECT bucket_id, path FROM public.claim_expired_store_file_paths()')).rows;
check(claimed, [{ bucket_id: 'recipe-photos', path: photoA }, { bucket_id: 'recipe-photos', path: photoC }], 'only due store photos claimed');
check((await db.query('SELECT * FROM public.claim_expired_store_file_paths()')).rows, [], '5-minute lease: no double claim');
// 확인 안 됨에 멈춘 경로(C): 24시간이 지나면 경보에 드러나고, 파일이 남아 있는 동안은 운영자가 확정할 수 없다.
await db.query("UPDATE private.store_file_purge_attempts SET first_attempted_at = now() - interval '25 hours' WHERE path = $1", [photoC]);
check((await db.query('SELECT path FROM private.store_file_purge_alerts')).rows, [{ path: photoC }], 'stuck photo shows in alerts');
await rejects(db.query("SELECT private.confirm_reconciled_store_file_purge('recipe-photos', $1, 'QA-ref')", [photoC]), /STORE_FILE_STORAGE_OBJECT_PRESENT/, 'cannot reconcile while file exists');
await db.query("DELETE FROM storage.objects WHERE bucket_id = 'recipe-photos' AND name IN ($1, $2)", [photoA, photoC]); // Storage API 삭제를 흉내
check((await one('SELECT public.purge_expired_deleted_stores() AS n')).n, 0, 'unconfirmed attempt still blocks');
await rejects(db.query("SELECT private.confirm_reconciled_store_file_purge('recipe-photos', $1, ' ')", [photoC]), /STORE_FILE_PROVIDER_REFERENCE_REQUIRED/, 'reconcile needs a reference');
await rejects(db.query("SELECT private.confirm_reconciled_store_file_purge('recipe-photos', $1, 'QA-ref')", [`${store}/x.jpg`]), /STORE_FILE_UNRESOLVED_NOT_FOUND/, 'reconcile only unresolved paths');
await db.query("SELECT private.confirm_reconciled_store_file_purge('recipe-photos', $1, 'QA-ref')", [photoC]);
check(await one('SELECT outcome, reconciled_by IS NOT NULL AS by FROM private.store_file_purge_attempts WHERE path = $1', [photoC]), { outcome: 'confirmed', by: true }, 'operator reconciled stuck photo');
check(await count('private.store_file_purge_alerts'), 0, 'alert cleared after reconcile');
await db.query("SELECT public.record_store_file_purge_result('recipe-photos', $1, 'confirmed')", [photoA]);
await db.query("SELECT public.record_store_file_purge_result('recipe-photos', $1, 'failed')", [photoA]);
check((await one('SELECT outcome FROM private.store_file_purge_attempts WHERE path = $1', [photoA])).outcome, 'confirmed', 'late failure cannot overwrite confirmation');
await rejects(db.query("SELECT public.record_store_file_purge_result('recipe-photos', 'x', 'bogus')"), /STORE_FILE_PURGE_OUTCOME_INVALID/, 'outcome validated');
check((await one('SELECT public.purge_expired_deleted_stores() AS n')).n, 1, 'store purged after confirmed photo deletion');
check([await count('public.stores', 'id = $1', [purgeStore]), await count('storage.objects', "bucket_id = 'recipe-photos'")], [0, 1], 'other store photo untouched');
// 매장 없이 남은 사진은 경보(orphan)에 보인다.
await db.query("INSERT INTO storage.objects(bucket_id, name) VALUES ('recipe-photos', $1)", [`${id(9)}/x/orphan.jpg`]);
check((await db.query('SELECT issue FROM private.store_file_purge_alerts')).rows, [{ issue: 'orphan' }], 'orphan photo shows in alerts');
await db.query("DELETE FROM storage.objects WHERE name = $1", [`${id(9)}/x/orphan.jpg`]);
// 확인으로 적혔는데 파일이 남은 경로: 경보에 보이고, 다음 실행에서 다시 빌려 가며 '확인 안 됨'으로 되돌린다.
const purgeStore2 = id(4), photoD = `${id(4)}/${id(603)}/dddddddd-dddd-4ddd-8ddd-dddddddddddd.jpg`;
await db.query("INSERT INTO public.stores(id, owner_id, deleted_at, purge_after) VALUES ($1, $2, now() - interval '8 days', now() - interval '1 day')", [purgeStore2, user.owner]);
await db.query("INSERT INTO storage.objects(bucket_id, name) VALUES ('recipe-photos', $1)", [photoD]);
check((await db.query('SELECT path FROM public.claim_expired_store_file_paths()')).rows, [{ path: photoD }], 'claim new store photo');
await db.query("SELECT public.record_store_file_purge_result('recipe-photos', $1, 'confirmed')", [photoD]);
await db.query("UPDATE private.store_file_purge_attempts SET attempted_at = now() - interval '10 minutes' WHERE path = $1", [photoD]);
check((await db.query('SELECT issue FROM private.store_file_purge_alerts')).rows, [{ issue: 'confirmed_but_present' }], 'confirmed but present shows in alerts');
check((await one('SELECT public.purge_expired_deleted_stores() AS n')).n, 0, 'store purge waits while confirmed photo still exists');
check((await db.query('SELECT path FROM public.claim_expired_store_file_paths()')).rows, [{ path: photoD }], 'confirmed-but-present photo re-claimed');
check((await one('SELECT outcome FROM private.store_file_purge_attempts WHERE path = $1', [photoD])).outcome, 'unknown', 're-claim resets confirmation');
check(await count('private.store_file_purge_alerts'), 0, 're-claimed photo starts a fresh alert clock');

console.log(`retention purge SQL checks passed (${checks})`);
