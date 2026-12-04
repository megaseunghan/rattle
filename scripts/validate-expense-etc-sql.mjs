// Local PGlite only: no environment credentials or remote writes. QA-20261204-expense-etc.
// 20261204190000_expense_category_etc.sql을 축약 스키마에 적용해 비용 분류 '기타'를 확인한다.
//   (1) 적용 전에는 '기타'가 막히고, 적용 뒤에는 저장된다(이름 필수·금액 양수·알 수 없는 분류 거절은 그대로).
//   (2) get_effective_expense_rows(실제 20261105130000 정의)가 그달 '기타' 행을 돌려준다(일별 비용·홈 요약이 이 함수를 쓴다).
//   (3) get_financial_summaries_v2(실제 20261127122000 정의 텍스트)의 변동비 목록에 '기타'가 정확히 한 번 들어간다.
//   (4) 함수 권한(REVOKE/GRANT)이 유지되고, 다시 적용하면 가드에서 멈춰 아무것도 바뀌지 않는다.
// get_financial_summaries_v2 실행(인건비·매출 표 전체)과 원격 본문 차이는 검사하지 않는다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const MIGRATION = '20261204190000_expense_category_etc.sql';
const db = new PGlite();
const store = '00000000-0000-4000-8000-000000000021';
let checks = 0;
const check = (actual, expected, name) => { assert.deepEqual(actual, expected, name); checks++; };
async function rejects(promise, pattern, name) { await assert.rejects(promise, pattern, name); checks++; }
const migration = name => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8');
/** 마이그레이션 파일에서 함수 정의 한 덩어리만 꺼낸다(시작 문구부터 끝 문구까지). */
async function extract(file, start, end) {
  const text = await migration(file);
  const from = text.indexOf(start);
  assert.ok(from >= 0, `${file}: ${start} 없음`);
  const to = text.indexOf(end, from);
  assert.ok(to > from, `${file}: ${end} 없음`);
  return text.slice(from, to + end.length);
}

await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth; CREATE SCHEMA private;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  CREATE TABLE public.stores(id uuid PRIMARY KEY);
  -- 20260602 인라인 CHECK(원격 이름을 모르므로 다른 이름으로 두고 찾아 지우는지 본다) + 20261105120000 날짜 열·월 일치 제약.
  CREATE TABLE public.expenses(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL REFERENCES public.stores(id),
    year_month char(7) NOT NULL, category text NOT NULL CONSTRAINT legacy_expense_cat CHECK (category IN ('마케팅','고정비','시설보수','공과금')),
    name text NOT NULL DEFAULT '', amount numeric(12,0) NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now(), occurred_on date,
    CONSTRAINT expenses_occurrence_month CHECK (occurred_on IS NULL OR year_month = to_char(occurred_on, 'YYYY-MM')));
  -- 판정·보조 함수 축약본(실제 정의는 20261117150000·20261105130000).
  CREATE FUNCTION public.can_write_store_sales(p_store_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
  CREATE FUNCTION public.assert_store_finance_access(p_store_id uuid) RETURNS void LANGUAGE sql AS $$ SELECT $$;
  CREATE FUNCTION public.validate_recurring_expense_month(p_month text) RETURNS void LANGUAGE sql AS $$ SELECT $$;
  CREATE FUNCTION public.get_recurring_fixed_expenses(p_store_id uuid, p_year_month text) RETURNS jsonb LANGUAGE sql STABLE
    AS $$ SELECT '{"occurrences":[],"adoptedSourceIds":[]}'::jsonb $$;
  INSERT INTO public.stores VALUES ('${store}');`);

// 실제 정의를 그대로 올린다.
await db.exec(await extract('20261204140000_ledger_permissions_regular_fixed_part_view.sql',
  'CREATE OR REPLACE FUNCTION public.validate_expense_occurrence()', 'END $$;'));
await db.exec(`CREATE TRIGGER expenses_validate_occurrence BEFORE INSERT OR UPDATE ON public.expenses
  FOR EACH ROW EXECUTE FUNCTION public.validate_expense_occurrence();`);
const effective = await extract('20261105130000_recurring_fixed_expenses.sql',
  'CREATE FUNCTION public.get_effective_expense_rows', 'TO authenticated;');
await db.exec(effective);
// plpgsql 본문은 만들 때 표를 확인하지 않으므로 실제 텍스트를 그대로 올린다(실행은 하지 않는다).
const summaries = await extract('20261127122000_payroll_v2_labor_read_models.sql',
  'CREATE OR REPLACE FUNCTION public.get_financial_summaries_v2', '$function$;');
await db.exec(summaries);
await db.exec(`REVOKE ALL ON FUNCTION public.get_financial_summaries_v2(uuid[],text[],boolean) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.get_financial_summaries_v2(uuid[],text[],boolean) TO authenticated;`);

const insert = (category, name, amount, occurredOn) => db.query(
  'INSERT INTO public.expenses(store_id, year_month, category, name, amount, occurred_on) VALUES ($1, $2, $3, $4, $5, $6) RETURNING year_month',
  [store, occurredOn.slice(0, 7), category, name, amount, occurredOn]);

// 적용 전: '기타'는 막힌다.
await rejects(insert('기타', '명절 수당', 300000, '2026-12-24'), /EXPENSE_INPUT_INVALID|legacy_expense_cat/, '적용 전 기타 거절');
await insert('마케팅', '인스타그램 광고', 150000, '2026-12-02');

const sql = await migration(MIGRATION);
await db.exec(sql);

// (1) 저장 규칙
check((await insert('기타', '명절 수당', 300000, '2026-12-24')).rows[0].year_month, '2026-12', '기타 저장, 월은 날짜에서');
await insert('기타', '퇴직금 나눠 넣기', 250000, '2026-12-01');
await insert('기타', '지난달 식대', 70000, '2026-11-20');
await rejects(insert('기타', '   ', 1000, '2026-12-03'), /EXPENSE_INPUT_INVALID/, '기타도 이름 필수');
await rejects(insert('기타', '식대', 0, '2026-12-03'), /EXPENSE_INPUT_INVALID/, '기타도 금액 양수');
await rejects(insert('잡비', '식대', 1000, '2026-12-03'), /EXPENSE_INPUT_INVALID/, '알 수 없는 분류는 거절');
await rejects(db.query(`UPDATE public.expenses SET category = '잡비' WHERE category = '마케팅'`), /EXPENSE_INPUT_INVALID/, '고치기에서도 알 수 없는 분류 거절');
await db.query(`ALTER TABLE public.expenses DISABLE TRIGGER expenses_validate_occurrence`);
await rejects(insert('잡비', '식대', 1000, '2026-12-03'), /expenses_category_check/, '트리거 없이도 표 제약이 막는다');
await db.query(`ALTER TABLE public.expenses ENABLE TRIGGER expenses_validate_occurrence`);
check((await db.query(`SELECT convalidated v FROM pg_constraint WHERE conrelid = 'public.expenses'::regclass AND conname = 'expenses_category_check'`)).rows,
  [{ v: true }], '분류 제약 하나, 검증됨');
check((await db.query(`SELECT count(*)::int v FROM pg_constraint WHERE conrelid = 'public.expenses'::regclass AND contype = 'c'
  AND pg_get_constraintdef(oid) LIKE '%category%'`)).rows[0].v, 1, '옛 분류 제약은 지워짐');

// (2) 그달 비용 행
const rows = (await db.query(`SELECT category, name, amount::int amount, origin FROM public.get_effective_expense_rows($1, '2026-12') ORDER BY name`, [store])).rows;
check(rows, [
  { category: '기타', name: '명절 수당', amount: 300000, origin: 'manual' },
  { category: '마케팅', name: '인스타그램 광고', amount: 150000, origin: 'manual' },
  { category: '기타', name: '퇴직금 나눠 넣기', amount: 250000, origin: 'manual' },
], '12월 행에 기타 포함, 11월 기타는 빠짐');

// (3) 월 손익 요약의 변동비 목록
const def = (await db.query(`SELECT pg_get_functiondef('public.get_financial_summaries_v2(uuid[],text[],boolean)'::regprocedure) v`)).rows[0].v;
check(def.split(`e.category IN ('마케팅','시설보수','공과금','기타') GROUP BY q.sid,q.ym`).length - 1, 1, '변동비에 기타 한 번');
check(def.includes(`e.category IN ('마케팅','시설보수','공과금') GROUP BY`), false, '옛 변동비 목록 없음');

// (4) 권한 유지·재실행 가드
const grants = (await db.query(`SELECT p.proname, has_function_privilege('authenticated', p.oid, 'EXECUTE') auth, has_function_privilege('anon', p.oid, 'EXECUTE') anon
  FROM pg_proc p WHERE p.proname IN ('get_effective_expense_rows', 'get_financial_summaries_v2') ORDER BY p.proname`)).rows;
check(grants, [
  { proname: 'get_effective_expense_rows', auth: true, anon: false },
  { proname: 'get_financial_summaries_v2', auth: true, anon: false },
], '함수 권한 유지');
// 저장 검사 함수가 140000보다 앞선 판이면 멈춘다(뒤에 140000이 덮어써 기타가 빠지는 일을 막는다)는 아래 별도 DB에서 본다.
check((await db.query(`SELECT proname, prosecdef, proconfig FROM pg_proc
  WHERE proname IN ('get_effective_expense_rows', 'get_financial_summaries_v2', 'validate_expense_occurrence') ORDER BY proname`)).rows, [
  { proname: 'get_effective_expense_rows', prosecdef: true, proconfig: ['search_path=public, pg_temp'] },
  { proname: 'get_financial_summaries_v2', prosecdef: true, proconfig: ['search_path=public'] },
  { proname: 'validate_expense_occurrence', prosecdef: false, proconfig: ['search_path=public'] },
], 'SECURITY DEFINER·search_path 유지');
await rejects(db.exec(sql), /EXPENSE_CATEGORY_ETC_BASE_CHANGED/, '다시 적용하면 가드에서 멈춤');
await db.exec('ROLLBACK').catch(() => {});
check((await db.query(`SELECT count(*)::int v FROM pg_constraint WHERE conrelid = 'public.expenses'::regclass AND conname = 'expenses_category_check' AND convalidated`)).rows[0].v,
  1, '재실행 실패 뒤에도 분류 제약 그대로');
check((await insert('기타', '직원 식대', 84000, '2026-12-03')).rows.length, 1, '재실행 실패 뒤에도 기타 저장');

console.log(`expense etc SQL checks passed (${checks})`);

// 가드: 저장 검사 함수가 20261204140000 판이 아니면(LEDGER_WRITE_DENIED 없음) 멈추고 아무것도 바꾸지 않는다.
{
  const old = new PGlite();
  await old.exec(`CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE TABLE public.expenses(id uuid PRIMARY KEY, category text NOT NULL CHECK (category IN ('마케팅','고정비','시설보수','공과금')), name text, amount numeric, year_month text, occurred_on date, store_id uuid);`);
  await old.exec(await extract('20261105120000_expense_occurrence_dates.sql', 'CREATE FUNCTION public.validate_expense_occurrence()', 'END $$;'));
  await old.exec(effective.replace('PERFORM public.assert_store_finance_access(p_store_id);', '').replace('PERFORM public.validate_recurring_expense_month(p_year_month);', '')
    .replace('recurring:=public.get_recurring_fixed_expenses(p_store_id,p_year_month);', "recurring:='{}'::jsonb;"));
  await old.exec(summaries);
  await assert.rejects(old.exec(sql), /EXPENSE_CATEGORY_ETC_BASE_CHANGED/, '앞선 판 저장 검사 함수면 멈춤'); checks++;
  await old.exec('ROLLBACK').catch(() => {});
  check((await old.query(`SELECT count(*)::int v FROM pg_constraint WHERE conrelid = 'public.expenses'::regclass AND pg_get_constraintdef(oid) LIKE '%기타%'`)).rows[0].v,
    0, '멈춘 뒤 기타 제약 없음');
  check((await old.query(`SELECT count(*)::int v FROM pg_constraint WHERE conrelid = 'public.expenses'::regclass AND contype = 'c' AND convalidated
    AND pg_get_constraintdef(oid) LIKE '%마케팅%'`)).rows[0].v, 1, '멈춘 뒤 옛 분류 제약 그대로');
  check((await old.query(`SELECT position('기타' IN pg_get_functiondef('public.validate_expense_occurrence()'::regprocedure)) v`)).rows[0].v,
    0, '멈춘 뒤 저장 검사 함수 그대로');
  console.log(`expense etc SQL guard checks passed (${checks})`);
}
