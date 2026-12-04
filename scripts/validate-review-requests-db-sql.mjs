// 로컬 PGlite 축약 스키마 전용. QA-20261204-FIX1-A, 가상 매장·주문만 사용, 원격 연결·자격증명 없음.
// 검토 묶음 1 세션 A의 SQL 세 파일을 검사한다.
//   20261204150000 user_id 인덱스(재실행 안전·겹침 없음)
//   20261204151000 주문 유일 키 (store_id, toss_order_id)와 저장 함수 ON CONFLICT(본문·가드·권한 보존, 다른 매장 같은 주문 번호 허용)
//   20261204152000 get_pos_order_totals(권한·RLS·경계, 그리고 앱 계산 lib/services/posOrderTotals.ts와 같은 가상 자료로 결과 동등)
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
const { PGlite } = await import(process.env.RATTLE_PGLITE_MODULE ?? '@electric-sql/pglite');
const migration = name => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8');
const INDEXES = '20261204150000_user_id_lookup_indexes.sql';
const ORDER_KEY = '20261204151000_toss_orders_store_unique_key.sql';
const TOTALS = '20261204152000_pos_order_totals.sql';
let checks = 0;
const check = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };
const owner = '00000000-0000-0000-0000-0000000000a1', stranger = '00000000-0000-0000-0000-0000000000a2', viewer = '00000000-0000-0000-0000-0000000000a3';
const storeA = '00000000-0000-0000-0000-0000000000b1', storeB = '00000000-0000-0000-0000-0000000000b2';

// 앱 계산(sumPosOrderRows)을 그대로 불러 서버 결과와 비교한다.
const source = await readFile(new URL('../lib/services/posOrderTotals.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } });
const { sumPosOrderRows } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);

async function baseDb() {
  const db = new PGlite();
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth; CREATE SCHEMA private;
    GRANT USAGE ON SCHEMA public TO anon, authenticated;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    GRANT USAGE ON SCHEMA auth TO anon, authenticated; GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated;
    CREATE TABLE stores(id uuid PRIMARY KEY, owner_id uuid, share boolean NOT NULL DEFAULT true);
    CREATE TABLE store_members(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid, user_id uuid, UNIQUE(store_id, user_id));
    CREATE FUNCTION user_has_store_access(s uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
      SELECT EXISTS(SELECT 1 FROM stores WHERE id=s AND owner_id=auth.uid()) OR EXISTS(SELECT 1 FROM store_members WHERE store_id=s AND user_id=auth.uid()) $$;
    CREATE FUNCTION can_read_store_financials(s uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
      SELECT EXISTS(SELECT 1 FROM stores WHERE id=s AND owner_id=auth.uid())
        OR EXISTS(SELECT 1 FROM stores st JOIN store_members m ON m.store_id=st.id WHERE st.id=s AND m.user_id=auth.uid() AND st.share) $$;
    GRANT EXECUTE ON FUNCTION user_has_store_access(uuid), can_read_store_financials(uuid) TO authenticated;
    -- 20260403 toss_sales → 20260408 이름 변경 그대로: 제약 이름은 toss_sales_*로 남는다.
    CREATE TABLE toss_sales(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL REFERENCES stores(id), toss_order_id text NOT NULL UNIQUE,
      order_at timestamptz NOT NULL, total_amount numeric, status text DEFAULT 'COMPLETED', card_amount numeric(12,0) DEFAULT 0, cash_amount numeric(12,0) DEFAULT 0);
    ALTER TABLE toss_sales RENAME TO toss_orders;
    CREATE TABLE toss_order_items(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid REFERENCES toss_orders(id) ON DELETE CASCADE, store_id uuid,
      item_id text, item_name text, category_name text NOT NULL DEFAULT '', quantity numeric, unit_price numeric, total_price numeric, option_choices jsonb NOT NULL DEFAULT '[]');
    CREATE TABLE toss_catalog(store_id uuid, item_id text, category_name text, UNIQUE(store_id, item_id));
    INSERT INTO stores(id, owner_id) VALUES ('${storeA}', '${owner}'), ('${storeB}', '${owner}');
    SELECT set_config('request.jwt.claim.sub', '${owner}', false);`);
  return db;
}

// ---- 20261204150000 인덱스 ----
{
  const db = new PGlite();
  await db.exec(`CREATE SCHEMA private;
    CREATE TABLE store_members(id uuid PRIMARY KEY, store_id uuid, user_id uuid, UNIQUE(store_id, user_id));
    CREATE TABLE employees(id uuid PRIMARY KEY, store_id uuid, user_id uuid);
    CREATE UNIQUE INDEX uq_employees_store_user ON employees(store_id, user_id) WHERE user_id IS NOT NULL;
    CREATE TABLE private.store_managers(store_id uuid PRIMARY KEY, user_id uuid);
    CREATE TABLE payroll_daily_work_history(id uuid PRIMARY KEY, store_id uuid, employee_id uuid, work_date date, changed_at timestamptz);
    CREATE TABLE notifications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid, is_read boolean NOT NULL DEFAULT false, created_at timestamptz DEFAULT now());
    CREATE INDEX idx_notifications_store_created ON notifications (store_id, created_at DESC);`);
  const sql = await migration(INDEXES);
  await db.exec(sql);
  await db.exec(sql); // 재실행 안전
  const defs = (await db.query(`SELECT indexname, indexdef FROM pg_indexes WHERE indexname IN
    ('store_members_user_id','employees_user_id','store_managers_user_id','payroll_daily_work_history_employee_date','notifications_store_unread') ORDER BY 1`)).rows;
  check(defs.map(r => r.indexname), ['employees_user_id', 'notifications_store_unread', 'payroll_daily_work_history_employee_date', 'store_managers_user_id', 'store_members_user_id'], 'five indexes created once');
  const def = name => defs.find(r => r.indexname === name).indexdef;
  assert.match(def('notifications_store_unread'), /\(store_id\) WHERE \(is_read = false\)/); checks++;
  // 배지 조회(안 읽은 수)가 대부분 읽은 표에서 부분 인덱스를 쓰는지 본다.
  await db.exec(`INSERT INTO notifications(store_id, is_read) SELECT '00000000-0000-0000-0000-000000000001', g > 20 FROM generate_series(1, 5000) g; ANALYZE notifications;`);
  const plan = (await db.query(`EXPLAIN SELECT count(*) FROM notifications WHERE store_id='00000000-0000-0000-0000-000000000001' AND is_read = false`)).rows.map(r => r['QUERY PLAN']).join('\n');
  assert.match(plan, /notifications_store_unread/, 'unread count uses the partial index'); checks++;
  assert.match(def('employees_user_id'), /\(user_id\) WHERE \(user_id IS NOT NULL\)/); checks++;
  assert.match(def('payroll_daily_work_history_employee_date'), /\(employee_id, work_date, changed_at DESC\)/); checks++;
  assert.match(def('store_managers_user_id'), /private\.store_managers USING btree \(user_id\)/); checks++;
  // 겹침: user_id로 시작하는 인덱스는 표마다 하나뿐이다.
  const leading = (await db.query(`SELECT t.relname, count(*)::int n FROM pg_index i JOIN pg_class t ON t.oid=i.indrelid
    JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=i.indkey[0] WHERE a.attname='user_id' GROUP BY 1 ORDER BY 1`)).rows;
  check(leading, [{ relname: 'employees', n: 1 }, { relname: 'store_managers', n: 1 }, { relname: 'store_members', n: 1 }], 'no overlapping user_id indexes');
  await db.close();
}

// ---- 20261204151000 주문 유일 키 ----
async function orderKeyDb() {
  const db = await baseDb();
  await db.exec(await migration('20261023121000_pos_read_models.sql'));
  await db.exec(await migration('20261117100000_pos_skip_unchanged.sql'));
  await db.exec(await migration('20260409_toss_order_items_category_options.sql'));
  // 20261023123000처럼 예전 함수에 재무 공유 가드를 넣어 둔 상태를 만든다.
  await db.exec(`DO $g$ DECLARE d text; BEGIN
    d := pg_get_functiondef('public.upsert_toss_order_with_items(uuid,text,timestamptz,numeric,text,jsonb)'::regprocedure);
    EXECUTE regexp_replace(d, E'\\\\mBEGIN\\\\M', 'BEGIN IF NOT public.can_read_store_financials(p_store_id) THEN RAISE EXCEPTION ''FINANCIAL_SHARING_DENIED'' USING ERRCODE=''42501''; END IF;', 'i');
  END $g$;
  REVOKE ALL ON FUNCTION upsert_toss_order_with_items(uuid,text,timestamptz,numeric,text,jsonb) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION upsert_toss_order_with_items(uuid,text,timestamptz,numeric,text,jsonb) TO authenticated;`);
  return db;
}
const fnState = db => db.query(`SELECT p.proname, p.proacl::text acl, p.prosecdef, pg_get_userbyid(p.proowner) own,
  p.prosrc ~ 'FINANCIAL_SHARING_DENIED' guarded FROM pg_proc p WHERE p.proname IN ('upsert_pos_order_batch','upsert_toss_order_with_items') ORDER BY 1`).then(r => r.rows);
const uniqueKeys = db => db.query(`SELECT array_agg(a.attname ORDER BY a.attname)::text cols FROM pg_index i
  JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum = ANY(i.indkey) WHERE i.indrelid='toss_orders'::regclass AND i.indisunique AND NOT i.indisprimary
  GROUP BY i.indexrelid ORDER BY 1`).then(r => r.rows.map(x => x.cols));
{
  const db = await orderKeyDb();
  const before = await fnState(db);
  check(await uniqueKeys(db), ['{toss_order_id}'], 'starts with the global order key');
  const order = (id, amount = 100) => ({ orderId: id, orderAt: '2026-12-01T03:00:00Z', totalAmount: amount, cardAmount: amount, cashAmount: 0, status: 'COMPLETED',
    items: [{ itemId: 'QA-i', itemName: 'QA 메뉴', quantity: 1, unitPrice: amount, totalPrice: amount }] });
  const batch = (s, orders) => db.query('SELECT upsert_pos_order_batch($1,$2::jsonb) n', [s, JSON.stringify(orders)]).then(r => r.rows[0].n);
  await batch(storeA, [order('QA-1')]);
  await assert.rejects(() => batch(storeB, [order('QA-1')]), /another store|duplicate/); checks++;

  const sql = await migration(ORDER_KEY);
  await db.exec(sql);
  await db.exec(sql); // 재실행 안전
  check(await uniqueKeys(db), ['{store_id,toss_order_id}'], 'only the store-scoped order key remains');
  check(await fnState(db), before, 'function owner, ACL, SECURITY DEFINER and finance guard preserved');
  const sources = (await db.query(`SELECT proname, prosrc FROM pg_proc WHERE proname IN ('upsert_pos_order_batch','upsert_toss_order_with_items') ORDER BY 1`)).rows;
  for (const { proname, prosrc } of sources) {
    assert.match(prosrc, /ON\s+CONFLICT\s*\(\s*store_id\s*,\s*toss_order_id\s*\)/i, proname); checks++;
    assert.doesNotMatch(prosrc, /ON\s+CONFLICT\s*\(\s*toss_order_id\s*\)/i, proname); checks++;
  }
  // 다른 매장의 같은 주문 번호가 이제 들어가고, 같은 매장 재전송은 행을 늘리지 않고 고친다.
  check(await batch(storeB, [order('QA-1', 300)]), 1, 'same order id in another store is accepted');
  check(await batch(storeA, [order('QA-1', 150)]), 1, 'same-store resend updates');
  const rows = (await db.query(`SELECT store_id, total_amount::int amount, (SELECT count(*)::int FROM toss_order_items i WHERE i.order_id=o.id) items
    FROM toss_orders o WHERE toss_order_id='QA-1' ORDER BY store_id`)).rows;
  check(rows, [{ store_id: storeA, amount: 150, items: 1 }, { store_id: storeB, amount: 300, items: 1 }], 'one row per store, details kept per order');
  // 예전 함수도 같은 키로 동작한다.
  const legacy = (s, id, amount) => db.query(`SELECT upsert_toss_order_with_items($1,$2,'2026-12-01T03:00:00Z',$3,'COMPLETED','[]'::jsonb) id`, [s, id, amount]).then(r => r.rows[0].id);
  const first = await legacy(storeA, 'QA-L', 10); const again = await legacy(storeA, 'QA-L', 20); const otherStore = await legacy(storeB, 'QA-L', 30);
  check(first === again && first !== otherStore, true, 'legacy upsert keys by store and order id');
  await db.close();
}
{
  // 같은 매장 같은 주문 번호 중복이 이미 있으면(옛 키가 없던 서버) 아무것도 바꾸지 않고 멈춘다.
  const db = await orderKeyDb();
  await db.exec(`ALTER TABLE toss_orders DROP CONSTRAINT toss_sales_toss_order_id_key;
    INSERT INTO toss_orders(store_id, toss_order_id, order_at, total_amount) VALUES ('${storeA}','QA-D','2026-12-01T03:00:00Z',1), ('${storeA}','QA-D','2026-12-01T03:00:00Z',2);`);
  await assert.rejects(async () => db.exec(await migration(ORDER_KEY)), /TOSS_ORDERS_DUPLICATE_STORE_ORDER/); checks++;
  await db.exec('ROLLBACK').catch(() => {});
  check(await uniqueKeys(db), [], 'duplicate stop leaves the table unchanged');
  await db.close();
}

// ---- 20261204152000 주문 합계 ----
{
  const db = await baseDb();
  await db.exec(`INSERT INTO store_members(store_id, user_id) VALUES ('${storeA}', '${viewer}');
    UPDATE stores SET share = false WHERE id = '${storeA}';
    GRANT SELECT ON toss_orders TO authenticated;
    ALTER TABLE toss_orders ENABLE ROW LEVEL SECURITY;
    CREATE POLICY qa_member_read ON toss_orders FOR SELECT TO authenticated USING (user_has_store_access(store_id));
    CREATE POLICY qa_financial_gate ON toss_orders AS RESTRICTIVE FOR ALL TO authenticated USING (can_read_store_financials(store_id));`);
  // 가상 주문: 영업일 경계(시작·끝 정각), 카드·현금 칸 없는 예전 주문, 둘 다 0원, 음수(환불 보정), 취소, 다른 매장, NULL.
  const rows = [
    [storeA, 'QA-T1', '2026-11-01T14:00:00Z', 12000, 12000, 0, 'COMPLETED'],
    [storeA, 'QA-T2', '2026-11-15T03:00:00Z', 8000, 3000, 5000, 'COMPLETED'],
    [storeA, 'QA-T3', '2026-11-16T03:00:00Z', 7000, 0, 0, 'COMPLETED'],
    [storeA, 'QA-T4', '2026-11-17T03:00:00Z', 4000, null, null, 'COMPLETED'],
    [storeA, 'QA-T5', '2026-11-18T03:00:00Z', -2000, -2000, 0, 'COMPLETED'],
    [storeA, 'QA-T6', '2026-11-19T03:00:00Z', 99000, 99000, 0, 'CANCELLED'],
    [storeA, 'QA-T7', '2026-12-01T14:00:00Z', 5000, 5000, 0, 'COMPLETED'],
    [storeA, 'QA-T8', '2026-11-01T13:59:59Z', 6000, 6000, 0, 'COMPLETED'],
    [storeA, 'QA-T9', '2026-11-20T03:00:00Z', null, null, null, 'COMPLETED'],
    [storeB, 'QA-T1', '2026-11-15T03:00:00Z', 77000, 77000, 0, 'COMPLETED'],
  ];
  await db.exec(`ALTER TABLE toss_orders ALTER COLUMN card_amount DROP NOT NULL, ALTER COLUMN cash_amount DROP NOT NULL, ALTER COLUMN total_amount DROP NOT NULL;
    ALTER TABLE toss_orders DROP CONSTRAINT toss_sales_toss_order_id_key; ALTER TABLE toss_orders ADD UNIQUE(store_id, toss_order_id);`);
  for (const [s, id, at, total, card, cash, status] of rows) {
    await db.query(`INSERT INTO toss_orders(store_id, toss_order_id, order_at, total_amount, card_amount, cash_amount, status) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [s, id, at, total, card, cash, status]);
  }
  const sql = await migration(TOTALS);
  await db.exec(sql);
  await db.exec(sql); // 재실행 안전
  const meta = (await db.query(`SELECT prosecdef, proconfig::text cfg, proacl::text acl FROM pg_proc WHERE proname='get_pos_order_totals'`)).rows[0];
  check(meta.prosecdef, false, 'SECURITY INVOKER keeps table RLS');
  check(meta.cfg, '{search_path=public}', 'search_path pinned');
  assert.doesNotMatch(meta.acl, /(^|[{,])=X|anon=X/); assert.match(meta.acl, /authenticated=X/); checks += 2;

  async function as(user, fn) {
    await db.exec('BEGIN');
    try {
      await db.exec('SET LOCAL ROLE authenticated');
      await db.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user]);
      return await fn();
    } finally { await db.exec('ROLLBACK'); }
  }
  const server = (user, s, from, to) => as(user, () => db.query('SELECT * FROM get_pos_order_totals($1,$2,$3)', [s, from, to]))
    .then(r => r.rows.map(x => ({ cardAmount: Number(x.card_amount), cashAmount: Number(x.cash_amount), revenue: Number(x.revenue), orderCount: Number(x.order_count) })));
  // 앱 대체 경로와 같은 조회(.eq store·COMPLETED, .gte/.lte order_at)를 같은 사용자로 한 뒤 앱 함수로 더한다.
  const app = (user, s, from, to) => as(user, () => db.query(`SELECT total_amount, card_amount, cash_amount FROM toss_orders
    WHERE store_id=$1 AND status='COMPLETED' AND order_at >= $2 AND order_at <= $3 ORDER BY id`, [s, from, to])).then(r => [sumPosOrderRows(r.rows)]);
  const ranges = [
    ['2026-11-01T14:00:00Z', '2026-12-01T14:00:00Z'], // 11월 영업일(마감 23:00), 끝 포함
    ['2026-11-01T14:00:00Z', '2026-11-20T03:00:00Z'], // 진행 중인 달(asOf까지)
    ['2026-10-01T14:00:00Z', '2026-11-01T14:00:00Z'],
    ['2026-12-01T14:00:00Z', '2026-11-20T03:00:00Z'], // 시작 전 달: from > to
  ];
  for (const [from, to] of ranges) {
    const expected = await app(owner, storeA, from, to);
    check(await server(owner, storeA, from, to), expected, `server totals equal app totals ${from}..${to}`);
  }
  check(await server(owner, storeA, ranges[0][0], ranges[0][1]), [{ cardAmount: 18000, cashAmount: 5000, revenue: 34000, orderCount: 7 }], 'November reference totals');
  check(await server(owner, storeA, ranges[3][0], ranges[3][1]), [{ cardAmount: 0, cashAmount: 0, revenue: 0, orderCount: 0 }], 'not-started month is one zero row');
  check(await server(owner, storeB, ranges[0][0], ranges[0][1]), [{ cardAmount: 77000, cashAmount: 0, revenue: 77000, orderCount: 1 }], 'other store is separate');
  // 권한: 매장 밖 사용자·손익 공유가 꺼진 멤버는 0원이 아니라 거절, 기간 검사.
  await assert.rejects(() => server(stranger, storeA, ranges[0][0], ranges[0][1]), /store access denied/); checks++;
  await assert.rejects(() => server(viewer, storeA, ranges[0][0], ranges[0][1]), /FINANCIAL_SHARING_DENIED/); checks++;
  await assert.rejects(() => server(owner, storeA, '2025-01-01T00:00:00Z', '2026-12-01T00:00:00Z'), /invalid POS period/); checks++;
  await db.exec('SET ROLE anon');
  await assert.rejects(() => db.query('SELECT * FROM get_pos_order_totals($1,$2,$3)', [storeA, ranges[0][0], ranges[0][1]]), /permission denied/); checks++;
  await db.exec('RESET ROLE');
  await db.close();
}
console.log(`PASS review-requests-db SQL ${checks} checks (PGlite isolated, no remote state)`);
