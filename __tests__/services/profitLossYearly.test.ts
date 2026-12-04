import { supabase } from '../../lib/supabase';
import { getProfitLossByMonth, getYearlyProfitLoss } from '../../lib/services/profitLoss';

// 2026-12-02 개발 DB가 멈추기 직전 연간 손익 화면이 5분에 약 340건을 보냈다.
// 연간 조회는 1년치를 한 번 받아 달별로 나누되, 결과는 달마다 따로 계산한 월별 손익과 같아야 한다.
// 실제 서비스 함수(매입·비용·수기 매출·급여 이력)를 그대로 쓰고, DB만 걸러 주는 가짜로 바꾼다.
jest.mock('../../lib/supabase', () => ({ supabase: { from: jest.fn(), rpc: jest.fn() } }));

type Row = Record<string, any>;
let mockTables: Record<string, Row[]> = {};
let mockCalls: string[] = [];
let mockActiveMonthly = 0;
let mockMaxActiveMonthly = 0;
let mockAccessError: unknown = null;
let mockTableErrors: Record<string, unknown> = {};
/** 서버 합계 함수 흉내: 'ok'(정상), 'missing'(함수 없음, PGRST202), 그 밖의 오류 객체, 'empty'(빈 응답). */
let mockTotalsMode: 'ok' | 'missing' | 'empty' | { code: string; message: string } = 'ok';
/** get_pos_order_totals의 SQL 식을 그대로 옮긴 가짜 서버 계산(앱 계산 함수와 따로 쓴다). */
function mockServerOrderTotals(args: { p_store_id: string; p_from: string; p_to: string }) {
  const rows = (mockTables.toss_orders ?? []).filter(o => o.store_id === args.p_store_id && o.status === 'COMPLETED'
    && o.order_at >= args.p_from && o.order_at <= args.p_to);
  const n = (v: unknown) => Number(v ?? 0);
  return [{
    card_amount: rows.reduce((t, o) => t + n(o.card_amount), 0),
    cash_amount: rows.reduce((t, o) => t + n(o.cash_amount), 0),
    revenue: rows.reduce((t, o) => t + (n(o.card_amount) + n(o.cash_amount) > 0 ? n(o.card_amount) + n(o.cash_amount) : n(o.total_amount)), 0),
    order_count: rows.length,
  }];
}

function query(table: string) {
  const filters: ((row: Row) => boolean)[] = [];
  const orders: { column: string; ascending: boolean }[] = [];
  let from = 0, to = Infinity, single = false;
  let columns: string[] | null = null;
  const builder: any = {
    // PostgREST처럼 고른 열만 돌려준다('*'가 있으면 전부). 필터·정렬은 열 선택과 상관없이 원본 행에 건다.
    select: (cols = '*') => { const list = cols.split(',').map(c => c.trim()); columns = list.includes('*') ? null : list; return builder; },
    eq: (c: string, v: unknown) => { filters.push(r => r[c] === v); return builder; },
    gte: (c: string, v: string) => { filters.push(r => r[c] >= v); return builder; },
    lte: (c: string, v: string) => { filters.push(r => r[c] <= v); return builder; },
    lt: (c: string, v: string) => { filters.push(r => r[c] < v); return builder; },
    order: (column: string, options?: { ascending?: boolean }) => { orders.push({ column, ascending: options?.ascending !== false }); return builder; },
    range: (start: number, end: number) => { from = start; to = end; return builder; },
    limit: (n: number) => { to = from + n - 1; return builder; },
    maybeSingle: () => { single = true; return builder; },
    then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => {
      const isMonthly = false;
      if (isMonthly) { mockActiveMonthly += 1; mockMaxActiveMonthly = Math.max(mockMaxActiveMonthly, mockActiveMonthly); }
      return Promise.resolve().then(() => {
        if (isMonthly) mockActiveMonthly -= 1;
        if (mockTableErrors[table]) return { data: null, error: mockTableErrors[table] };
        const rows = (mockTables[table] ?? []).filter(r => filters.every(f => f(r))).sort((a, b) => {
          for (const o of orders) {
            if (a[o.column] === b[o.column]) continue;
            return (a[o.column] < b[o.column] ? -1 : 1) * (o.ascending ? 1 : -1);
          }
          return 0;
        }).slice(from, to + 1).map(r => columns ? Object.fromEntries(columns.map(c => [c, r[c]])) : r);
        return single ? { data: rows[0] ?? null, error: null } : { data: rows, error: null };
      }).then(resolve, reject);
    },
  };
  return builder;
}

function seed() {
  const kst = (date: string, time: string) => new Date(`${date}T${time}:00+09:00`).toISOString();
  mockTables = {
    stores: [{ id: 'store', industrial_accident_industry: 'food' }],
    industrial_accident_rates: [
      { industry_code: 'food', effective_from: '2025-01-01', effective_to: '2026-06-30', rate: 0.008, commute_rate: 0.006, wage_claim_rate: 0.0009, asbestos_rate: 0.00003 },
      { industry_code: 'food', effective_from: '2026-07-01', effective_to: '2026-12-31', rate: 0.009, commute_rate: 0.006, wage_claim_rate: 0.0009, asbestos_rate: null },
      // 기간이 겹치면 그 달 1일을 포함하는 가장 늦은 시작 행을 쓴다(8~9월은 이 행).
      { industry_code: 'food', effective_from: '2026-08-01', effective_to: '2026-09-30', rate: 0.02, commute_rate: 0.006, wage_claim_rate: 0.0009, asbestos_rate: null },
    ],
    toss_orders: [
      // 영업일 경계(마감 23:00) 바로 앞·정각·바로 뒤, 다른 매장, 취소 주문
      { id: 'o1', store_id: 'store', status: 'COMPLETED', order_at: kst('2026-01-31', '22:59'), total_amount: 10000, card_amount: 10000, cash_amount: 0 },
      { id: 'o2', store_id: 'store', status: 'COMPLETED', order_at: kst('2026-01-31', '23:00'), total_amount: 20000, card_amount: 0, cash_amount: 20000 },
      { id: 'o3', store_id: 'store', status: 'COMPLETED', order_at: kst('2026-02-01', '01:00'), total_amount: 30000, card_amount: 0, cash_amount: 0 },
      { id: 'o4', store_id: 'store', status: 'CANCELLED', order_at: kst('2026-03-10', '12:00'), total_amount: 99000, card_amount: 99000, cash_amount: 0 },
      { id: 'o5', store_id: 'other', status: 'COMPLETED', order_at: kst('2026-03-10', '12:00'), total_amount: 77000, card_amount: 77000, cash_amount: 0 },
      { id: 'o6', store_id: 'store', status: 'COMPLETED', order_at: kst('2025-12-31', '23:30'), total_amount: 5000, card_amount: 5000, cash_amount: 0 },
      { id: 'o7', store_id: 'store', status: 'COMPLETED', order_at: kst('2026-11-20', '10:00'), total_amount: 8000, card_amount: 8000, cash_amount: 0 },
    ],
    manual_sales: [
      { id: 'm1', store_id: 'store', date: '2026-01-31', card_amount: 100000, cash_amount: 5000 },
      { id: 'm2', store_id: 'store', date: '2026-02-01', card_amount: 70000, cash_amount: 0 },
      { id: 'm3', store_id: 'store', date: '2025-12-31', card_amount: 999999, cash_amount: 0 },
      { id: 'm4', store_id: 'other', date: '2026-02-01', card_amount: 1, cash_amount: 1 },
    ],
    purchases: [
      { id: 'p1', store_id: 'store', date: '2026-02-28', supplier: '가나상회', amount: 30000, category: '식자재', category_amounts: null },
      { id: 'p2', store_id: 'store', date: '2026-03-01', supplier: ' ', amount: 12000, category: '식자재', category_amounts: { 식자재: 7000, 소모품: 5000 } },
      { id: 'p3', store_id: 'store', date: '2027-01-01', supplier: '다음해', amount: 50000, category: '식자재', category_amounts: null },
    ],
    expenses: [
      { id: 'e1', store_id: 'store', year_month: '2026-02', category: '마케팅', name: '전단', amount: 40000, created_at: '2026-02-03T00:00:00Z' },
      { id: 'e2', store_id: 'store', year_month: '2026-02', category: '공과금', name: '전기', amount: 90000, created_at: '2026-02-01T00:00:00Z' },
      { id: 'e3', store_id: 'store', year_month: '2026-05', category: '시설보수', name: '수리', amount: 15000, created_at: '2026-05-09T00:00:00Z' },
      { id: 'e4', store_id: 'store', year_month: '2026-05', category: '고정비', name: '월세', amount: 1000000, created_at: '2026-05-01T00:00:00Z' },
      { id: 'e5', store_id: 'store', year_month: '2026-02', category: '기타', name: '명절 수당', amount: 70000, created_at: '2026-02-10T00:00:00Z' },
    ],
    payroll: [
      { id: 'pay1', store_id: 'store', year_month: '2026-02', employee_id: 'part', gross: 300000, net_pay: 290100, applied_hourly_wage: 10030, work_source: 'manual', taxable_base: 300000, employment_insurance: 2700 },
      { id: 'pay2', store_id: 'store', year_month: '2026-03', employee_id: 'regular', gross: 2500000, net_pay: 2300000, taxable_base: 2300000, national_pension: 103500, health_insurance: 81535, long_term_care: 10557, employment_insurance: 20700, income_tax: 30000, local_income_tax: 3000 },
      // 같은 명세를 요율이 다른 8월·10월에 두어 산재 요율 선택이 금액에 드러나게 한다.
      { id: 'pay4', store_id: 'store', year_month: '2026-08', employee_id: 'part', gross: 300000, net_pay: 290100, applied_hourly_wage: 10030, work_source: 'manual', taxable_base: 300000, employment_insurance: 2700 },
      { id: 'pay5', store_id: 'store', year_month: '2026-10', employee_id: 'part', gross: 300000, net_pay: 290100, applied_hourly_wage: 10030, work_source: 'manual', taxable_base: 300000, employment_insurance: 2700 },
      { id: 'pay3', store_id: 'store', year_month: '2027-01', employee_id: 'part', gross: 1, net_pay: 1, applied_hourly_wage: 10030, work_source: 'manual' },
    ],
    employees: [
      { id: 'regular', store_id: 'store', employment_type: 'regular', is_active: true, joined_at: '2026-01-15', base_salary: 2500000, non_taxable: 200000, created_at: '2026-01-15T00:00:00Z' },
      { id: 'part', store_id: 'store', employment_type: 'part_time', is_active: true, joined_at: '2025-06-01' },
      { id: 'new', store_id: 'store', employment_type: 'regular', is_active: true, joined_at: '2026-08-01', created_at: '2026-08-01T00:00:00Z' },
    ],
    employee_wage_history: [
      { id: 'w1', store_id: 'store', employee_id: 'regular', effective_date: '2026-01-15', base_salary: 2500000, non_taxable: 200000, created_at: '2026-01-15T00:00:00Z' },
      { id: 'w2', store_id: 'store', employee_id: 'regular', effective_date: '2026-06-01', base_salary: 2800000, non_taxable: 200000, created_at: '2026-06-01T00:00:00Z' },
    ],
    daily_labor_entries: [
      { id: 'd1', store_id: 'store', work_date: '2026-04-30', gross: 120000, employment_insurance: 1080 },
      { id: 'd2', store_id: 'store', work_date: '2026-05-01', gross: 130000, employment_insurance: 1170 },
      { id: 'd3', store_id: 'store', work_date: '2025-12-31', gross: 999999, employment_insurance: 0 },
    ],
  };
}

beforeEach(() => {
  seed();
  mockCalls = [];
  mockActiveMonthly = 0;
  mockMaxActiveMonthly = 0;
  mockAccessError = null;
  mockTableErrors = {};
  mockTotalsMode = 'ok';
  (supabase.from as jest.Mock).mockImplementation((table: string) => { mockCalls.push(table); return query(table); });
  (supabase.rpc as jest.Mock).mockImplementation(async (name: string, args: { p_year_month?: string; p_store_id: string; p_from: string; p_to: string }) => {
    mockCalls.push(`rpc:${name}`);
    if (name === 'assert_store_finance_access') return { data: null, error: mockAccessError };
    if (name === 'get_pos_order_totals') {
      mockActiveMonthly += 1; mockMaxActiveMonthly = Math.max(mockMaxActiveMonthly, mockActiveMonthly);
      await Promise.resolve();
      mockActiveMonthly -= 1;
      if (mockTotalsMode === 'missing') return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.get_pos_order_totals' } };
      if (mockTotalsMode === 'empty') return { data: [], error: null };
      if (typeof mockTotalsMode === 'object') return { data: null, error: mockTotalsMode };
      return { data: mockServerOrderTotals(args), error: null };
    }
    if (name === 'get_effective_expense_rows') {
      // 서버 계산 결과를 흉내 낸다: 5월 월세를 6월부터 이어받는다.
      const month = args.p_year_month!;
      const rows = month >= '2026-05' ? [{ id: 'e4', category: '고정비', name: '월세', amount: 1000000, occurred_on: '2026-05-01',
        original_year_month: '2026-05', origin: month === '2026-05' ? 'manual' : 'carry', recurring_rule_id: null, schedule_status: 'dated' }] : [];
      return { data: rows, error: null };
    }
    throw new Error(`unexpected rpc ${name}`);
  });
});

const asOf = new Date('2026-11-20T03:00:00Z'); // 한국 시각 11월 20일 정오

it('연간 손익은 달마다 따로 계산한 월별 손익과 같다(경계·다른 매장·다음 해 자료 포함)', async () => {
  const yearly = await getYearlyProfitLoss('store', 2026, '23:00', asOf);
  expect(yearly.map(r => r.month)).toEqual(Array.from({ length: 11 }, (_, i) => i + 1));
  for (const { month, data } of yearly) {
    const ym = `2026-${String(month).padStart(2, '0')}`;
    await expect(getProfitLossByMonth('store', ym, '23:00', asOf)).resolves.toEqual(data);
  }
  // 자료가 실제로 들어간 달을 확인한다(가짜 DB가 비어 있어 둘 다 0인 경우를 막는다).
  const byMonth = Object.fromEntries(yearly.map(r => [r.month, r.data]));
  // 1월 매출 범위는 1/1 마감~2/1 마감(영업일 기준)이라 1/31 22:59·23:00, 2/1 01:00 주문이 모두 1월이다.
  expect(byMonth[1].revenue).toBe(10000 + 20000 + 30000 + 105000);
  expect(byMonth[2].revenue).toBe(70000);
  expect(byMonth[3].purchaseByCategory).toEqual({ 식자재: 7000, 소모품: 5000 });
  // 기타(2026-12-04)는 그날 비용(변동비)이다: 따로 보이고 변동비 합계·영업이익에 들어간다.
  expect(byMonth[2].otherExpense).toBe(70000);
  expect(byMonth[2].variableExpense - byMonth[2].cardFeeExpense).toBe(40000 + 90000 + 70000);
  expect(byMonth[3].otherExpense).toBe(0);
  expect(byMonth[5].fixedExpense).toBe(1000000);
  expect(byMonth[6].fixedExpense).toBe(1000000);
  expect(byMonth[5].dailyLaborGross).toBe(130000);
  expect(byMonth[11].revenue).toBe(8000);
  // 8월(겹친 행 요율 2%)이 10월(0.9%)보다 사업주 부담이 크다. 요율 행을 잘못 고르면 월별 결과와 달라진다.
  expect(byMonth[8].employerInsurance).not.toBeNull();
  expect(byMonth[8].employerInsurance!).toBeGreaterThan(byMonth[10].employerInsurance!);
});

it('1년치 자료 하나라도 읽지 못하면 0원으로 채우지 않고 실패한다', async () => {
  mockTableErrors = { payroll: { message: '급여 조회 실패' } };
  await expect(getYearlyProfitLoss('store', 2026, '23:00', asOf)).rejects.toEqual({ message: '급여 조회 실패' });
});

it('연간 손익은 권한 확인·직원·급여 이력·매입·비용·급여를 한 번씩만 묻는다', async () => {
  await getYearlyProfitLoss('store', 2026, '23:00', asOf);
  const count = (name: string) => mockCalls.filter(c => c === name).length;
  expect(count('rpc:assert_store_finance_access')).toBe(1);
  for (const table of ['employees', 'employee_wage_history', 'manual_sales', 'purchases', 'expenses', 'payroll', 'daily_labor_entries', 'stores', 'industrial_accident_rates']) {
    expect([table, count(table)]).toEqual([table, 1]);
  }
  // 영업일 경계가 있는 POS 주문 합계와 서버 계산 유효 고정비만 달마다 묻는다. 주문 원본 행은 받지 않는다(A6).
  expect(count('rpc:get_pos_order_totals')).toBe(11);
  expect(count('toss_orders')).toBe(0);
  expect(count('rpc:get_effective_expense_rows')).toBe(11);
  expect(mockCalls).toHaveLength(1 + 9 + 22);
  expect(mockMaxActiveMonthly).toBeLessThanOrEqual(2);
});

it('손익 조회 권한이 없으면 다른 자료를 묻지 않고 실패한다', async () => {
  mockAccessError = { message: 'FINANCE_ADMIN_REQUIRED' };
  await expect(getYearlyProfitLoss('store', 2026, '23:00', asOf)).rejects.toEqual({ message: 'FINANCE_ADMIN_REQUIRED' });
  expect(mockCalls).toEqual(['rpc:assert_store_finance_access']);
});

it('지난 해는 12달 모두 계산하고 산재 업종이 없으면 요율 표를 묻지 않는다', async () => {
  mockTables.stores = [{ id: 'store', industrial_accident_industry: null }];
  const yearly = await getYearlyProfitLoss('store', 2025, '23:00', asOf);
  expect(yearly).toHaveLength(12);
  expect(mockCalls.includes('industrial_accident_rates')).toBe(false);
  expect(yearly[11].data.revenue).toBe(5000 + 999999);
  await expect(getProfitLossByMonth('store', '2025-12', '23:00', asOf)).resolves.toEqual(yearly[11].data);
});

it('서버 합계 함수가 없는 서버(PGRST202)에서만 주문 원본으로 계산하고, 결과는 서버 합계와 같다', async () => {
  const viaServer = await getYearlyProfitLoss('store', 2026, '23:00', asOf);
  mockTotalsMode = 'missing'; mockCalls = [];
  const viaRows = await getYearlyProfitLoss('store', 2026, '23:00', asOf);
  expect(viaRows).toEqual(viaServer);
  expect(mockCalls.filter(c => c === 'toss_orders')).toHaveLength(11);
  // 월별도 같다(영업일 경계·다른 매장·취소 주문·카드/현금 칸 없는 예전 주문 포함).
  await expect(getProfitLossByMonth('store', '2026-01', '23:00', asOf)).resolves.toEqual(viaServer[0].data);
  expect(viaServer[0].data).toMatchObject({ cardRevenue: 10000 + 100000, cashRevenue: 20000 + 5000, hasRevenueRecords: true });
});

it('합계 함수의 권한·연결 오류는 원본 조회로 우회하지 않고, 빈 응답을 0원으로 채우지 않는다', async () => {
  mockTotalsMode = { code: '42501', message: 'FINANCIAL_SHARING_DENIED' };
  await expect(getProfitLossByMonth('store', '2026-01', '23:00', asOf)).rejects.toEqual({ code: '42501', message: 'FINANCIAL_SHARING_DENIED' });
  expect(mockCalls.includes('toss_orders')).toBe(false);
  mockTotalsMode = 'empty';
  await expect(getProfitLossByMonth('store', '2026-01', '23:00', asOf)).rejects.toThrow('POS 매출 합계');
});

it('합계 함수는 앱의 기존 조회와 같은 영업일 범위(마감 시각 기준, 끝 포함)로 묻는다', async () => {
  await getProfitLossByMonth('store', '2026-02', '23:00', asOf);
  expect(supabase.rpc).toHaveBeenCalledWith('get_pos_order_totals', {
    p_store_id: 'store', p_from: new Date('2026-02-01T23:00:00+09:00').toISOString(), p_to: new Date('2026-03-01T23:00:00+09:00').toISOString(),
  });
});
