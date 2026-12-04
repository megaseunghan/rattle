import { readAllRows } from './readAllRows';
import { supabase } from '../supabase';
import { ProfitLoss, PurchaseCategory, Employee, Payroll, Purchase, WageHistory } from '../../types';
import type { ProfitLossDetail } from '../types/profitLossDetail';
import type { DatedExpense as Expense } from '../types/expenses';
import { getPurchasesByMonth, getPurchasesInRange } from './purchases';
import { getExpensesByMonth, getExpensesForMonths, getEffectiveFixedExpenses } from './expenses';
import { getStoreWageHistory } from './wageHistory';
import { probationDayFactor } from './payroll';
import { getManualSalesTotals, getManualSalesInRange, sumManualSales } from './manualSales';
import { accruedRegularPayroll, koreanDate } from '../utils/regularWages';
import { UserFacingError } from '../utils/error';
import { estimateEmployerInsurance, industrialAccidentTotalRate, type IndustrialAccidentRate } from '../payroll';
import { sumPosOrderRows, type PosOrderRow, type PosOrderTotals } from './posOrderTotals';

function nextMonthStart(yearMonth: string): string {
  const [year, month] = yearMonth.split('-').map(Number);
  return month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
}

type AccidentRateRow = Record<keyof IndustrialAccidentRate, number | string | null>;
const ACCIDENT_RATE_COLUMNS = 'rate, commute_rate, wage_claim_rate, asbestos_rate';

function accidentTotalRate(row: AccidentRateRow): number | null {
  return industrialAccidentTotalRate({ rate: Number(row.rate), commute_rate: Number(row.commute_rate),
    wage_claim_rate: Number(row.wage_claim_rate), asbestos_rate: row.asbestos_rate == null ? null : Number(row.asbestos_rate) });
}

async function getStoreIndustry(storeId: string): Promise<string | null> {
  const { data: store, error } = await supabase.from('stores').select('industrial_accident_industry').eq('id', storeId).maybeSingle();
  if (error) throw error;
  return (store as { industrial_accident_industry?: string | null } | null)?.industrial_accident_industry ?? null;
}

/** 매장이 고른 산재 업종의 해당 월 합산 요율. 업종을 고르지 않았거나 그 달 요율이 없으면 null('산재보험 미포함'). */
async function getStoreIndustrialAccidentRate(storeId: string, yearMonth: string): Promise<number | null> {
  const industry = await getStoreIndustry(storeId);
  if (!industry) return null;
  const date = `${yearMonth}-01`;
  const { data, error: rateError } = await supabase.from('industrial_accident_rates')
    .select(ACCIDENT_RATE_COLUMNS).eq('industry_code', industry)
    .lte('effective_from', date).gte('effective_to', date).order('effective_from', { ascending: false }).limit(1).maybeSingle();
  if (rateError) throw rateError;
  return data ? accidentTotalRate(data as AccidentRateRow) : null;
}

/** 여러 달의 산재 합산 요율을 한 번에 받는다. 달마다 getStoreIndustrialAccidentRate와 같은 행(그 달 1일을 포함하는 가장 늦은 시작)을 고른다. */
async function getStoreIndustrialAccidentRates(storeId: string, yearMonths: string[]): Promise<Map<string, number | null>> {
  const result = new Map<string, number | null>(yearMonths.map(m => [m, null]));
  const industry = await getStoreIndustry(storeId);
  if (!industry || !yearMonths.length) return result;
  const { data, error } = await supabase.from('industrial_accident_rates')
    .select(`effective_from, effective_to, ${ACCIDENT_RATE_COLUMNS}`).eq('industry_code', industry)
    .lte('effective_from', `${yearMonths.at(-1)}-01`).gte('effective_to', `${yearMonths[0]}-01`)
    .order('effective_from', { ascending: false });
  if (error) throw error;
  const rows = (data ?? []) as (AccidentRateRow & { effective_from: string; effective_to: string })[];
  for (const month of yearMonths) {
    const date = `${month}-01`;
    const row = rows.find(r => r.effective_from <= date && r.effective_to >= date);
    result.set(month, row ? accidentTotalRate(row) : null);
  }
  return result;
}

// 카드 매출 대비 카드 수수료율 (1.25%)
const CARD_FEE_RATE = 0.0125;


function monthLastDay(yearMonth: string): string {
  const lastDay = new Date(Number(yearMonth.slice(0, 4)), Number(yearMonth.slice(5, 7)), 0).getDate();
  return `${yearMonth}-${String(lastDay).padStart(2, '0')}`;
}

/** 이 달 POS 주문 원본(마감 시각 기준 영업일 범위). 합계 함수가 없는 서버에서만 쓴다. 경계 처리는 서버 조회 그대로 둔다. */
function readMonthOrders(storeId: string, from: Date, to: Date) {
  return readAllRows<PosOrderRow>((start, end) => supabase
    .from('toss_orders')
    .select('total_amount, card_amount, cash_amount')
    .eq('store_id', storeId)
    .eq('status', 'COMPLETED')
    .gte('order_at', from.toISOString())
    .lte('order_at', to.toISOString()).order('id').range(start, end));
}

function totalsNumber(value: unknown): number {
  const amount = Number(value);
  // 합계를 읽지 못한 응답을 0원으로 바꾸지 않는다.
  if (value == null || !Number.isFinite(amount)) throw new Error('POS 매출 합계를 확인하지 못했어요.');
  return amount;
}

/**
 * 이 달 POS 주문 합계(아키텍처 A6 ①, 2026-12-04). 예전에는 주문 원본을 500행씩 모두 받아 앱에서 더했다.
 * 서버 합계 함수(get_pos_order_totals)가 아직 없는 서버(PGRST202)에서만 원본 행 조회로 같은 식을 계산한다.
 */
async function getMonthOrderTotals(storeId: string, yearMonth: string, closingTime: string, asOf: Date): Promise<PosOrderTotals> {
  const { from, to } = getMonthRevenueRange(yearMonth, closingTime, asOf);
  const { data, error } = await supabase.rpc('get_pos_order_totals', { p_store_id: storeId, p_from: from.toISOString(), p_to: to.toISOString() });
  if (error) {
    if (error.code === 'PGRST202') return sumPosOrderRows(await readMonthOrders(storeId, from, to));
    throw error;
  }
  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null | undefined;
  if (!row) throw new Error('POS 매출 합계를 확인하지 못했어요.');
  return { cardAmount: totalsNumber(row.card_amount), cashAmount: totalsNumber(row.cash_amount),
    revenue: totalsNumber(row.revenue), orderCount: totalsNumber(row.order_count) };
}

/**
 * 연간 손익. 2026-12-02 개발 DB가 멈추기 직전 이 화면이 5분에 약 340건을 보냈다(달마다 같은 직원·급여 이력·권한 확인을 다시 받음).
 * 달마다 바뀌지 않는 자료와 날짜·월로 나눌 수 있는 자료는 1년치를 한 번 받아 달별로 나누고,
 * 영업일 경계가 있는 POS 주문과 서버가 계산하는 유효 고정비만 달마다(동시에 두 달까지) 묻는다. 계산은 월별 손익과 같은 함수를 쓴다.
 */
export async function getYearlyProfitLoss(
  storeId: string,
  year: number,
  closingTime: string,
  asOf = new Date(),
): Promise<{ month: number; data: ProfitLossDetail }[]> {
  const today = koreanDate(asOf);
  const currentYear = Number(today.slice(0, 4));
  const currentMonth = Number(today.slice(5, 7));
  const maxMonth = year === currentYear ? currentMonth : 12;
  const yearMonths = Array.from({ length: maxMonth }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  const firstMonth = yearMonths[0], lastMonth = yearMonths[yearMonths.length - 1];

  const { error: accessError } = await supabase.rpc('assert_store_finance_access', { p_store_id: storeId });
  if (accessError) throw accessError;

  const [manualSales, purchases, expenses, payrolls, wageHistory, employees, dailyLaborRows, accidentRates] = await Promise.all([
    getManualSalesInRange(storeId, `${firstMonth}-01`, monthLastDay(lastMonth)),
    getPurchasesInRange(storeId, `${firstMonth}-01`, monthLastDay(lastMonth)),
    getExpensesForMonths(storeId, firstMonth, lastMonth),
    readAllRows((start, end) => supabase.from('payroll').select('*').eq('store_id', storeId)
      .gte('year_month', firstMonth).lte('year_month', lastMonth).order('id').range(start, end)),
    getStoreWageHistory(storeId),
    readAllRows((start, end) => supabase.from('employees').select('*').eq('store_id', storeId).order('id').range(start, end)),
    readAllRows<{ id: string; gross: number; employment_insurance: number; work_date: string }>((start, end) => supabase
      .from('daily_labor_entries').select('id, gross, employment_insurance, work_date').eq('store_id', storeId)
      .gte('work_date', `${firstMonth}-01`).lt('work_date', nextMonthStart(lastMonth)).order('id').range(start, end)),
    getStoreIndustrialAccidentRates(storeId, yearMonths),
  ]);

  const results: { month: number; data: ProfitLossDetail }[] = [];
  for (let i = 0; i < yearMonths.length; i += 2) {
    const batch = await Promise.all(yearMonths.slice(i, i + 2).map(async (yearMonth) => {
      const [orderTotals, effectiveFixed] = await Promise.all([
        getMonthOrderTotals(storeId, yearMonth, closingTime, asOf),
        getEffectiveFixedExpenses(storeId, yearMonth),
      ]);
      const monthManualSales = manualSales.filter(r => r.date.slice(0, 7) === yearMonth);
      const data = computeProfitLoss(yearMonth, asOf, {
        orderTotals,
        manualSalesTotals: sumManualSales(monthManualSales),
        manualSalesCount: monthManualSales.length,
        purchases: purchases.filter(p => p.date.slice(0, 7) === yearMonth),
        expenses: expenses.filter(e => e.year_month === yearMonth),
        effectiveFixed,
        payrolls: payrolls.filter(p => p.year_month === yearMonth),
        wageHistory,
        employees,
        dailyLaborRows: dailyLaborRows.filter(r => r.work_date.slice(0, 7) === yearMonth),
        accidentRate: accidentRates.get(yearMonth) ?? null,
      });
      return { month: Number(yearMonth.slice(5, 7)), data };
    }));
    results.push(...batch);
  }
  return results;
}

function getMonthRevenueRange(yearMonth: string, closingTime: string, asOf: Date): { from: Date; to: Date } {
  const [h, m] = closingTime.split(':').map(Number);
  const year = Number(yearMonth.slice(0, 4));
  const month = Number(yearMonth.slice(5, 7));

  // 토스 기준: 영업일 D = [D 마감, D+1 마감) → 월 매출 범위 = [M/1 마감, (M+1)/1 마감)
  const from = new Date(Date.UTC(year, month - 1, 1, h - 9, m));
  const to = new Date(Math.min(Date.UTC(year, month, 1, h - 9, m), asOf.getTime()));
  return { from, to };
}

export async function getProfitLossByMonth(
  storeId: string,
  yearMonth: string,
  closingTime: string,
  asOf = new Date(),
): Promise<ProfitLossDetail> {
  const { error: accessError } = await supabase.rpc('assert_store_finance_access', { p_store_id: storeId });
  if (accessError) throw accessError;

  const [orderTotals, manualSalesTotals, purchases, expenses, effectiveFixed, payrolls, wageHistory, employees, dailyLaborRows, accidentRate] = await Promise.all([
    getMonthOrderTotals(storeId, yearMonth, closingTime, asOf),
    getManualSalesTotals(storeId, yearMonth),
    getPurchasesByMonth(storeId, yearMonth),
    getExpensesByMonth(storeId, yearMonth),
    getEffectiveFixedExpenses(storeId, yearMonth),
    readAllRows((start, end) => supabase
      .from('payroll')
      .select('*')
      .eq('store_id', storeId)
      .eq('year_month', yearMonth).order('id').range(start, end)),
    // 급여 이력 (정규직 일할 누적 계산용)
    getStoreWageHistory(storeId),
    // 퇴사한 파트타이머도 이미 작성한 급여의 고용형태를 확인한다.
    readAllRows((start, end) => supabase
      .from('employees')
      .select('*')
      .eq('store_id', storeId).order('id').range(start, end)),
    // 계정 없는 일용근로자 하루 근무 기록(근무일이 속한 달 인건비).
    readAllRows<{ gross: number; employment_insurance: number }>((start, end) => supabase
      .from('daily_labor_entries')
      .select('id, gross, employment_insurance')
      .eq('store_id', storeId)
      .gte('work_date', `${yearMonth}-01`).lt('work_date', nextMonthStart(yearMonth)).order('id').range(start, end)),
    getStoreIndustrialAccidentRate(storeId, yearMonth),
  ]);
  return computeProfitLoss(yearMonth, asOf, { orderTotals, manualSalesTotals, purchases, expenses, effectiveFixed, payrolls, wageHistory, employees, dailyLaborRows, accidentRate });
}

interface MonthSources {
  /** POS 주문 합계(서버 get_pos_order_totals 또는 대체 경로 sumPosOrderRows). */
  orderTotals: PosOrderTotals;
  manualSalesTotals: { cardRevenue: number; cashRevenue: number; total: number };
  /** 직접 입력 매출 행 수. 모르면(월 합계만 받은 경우) 합계가 0이 아닌지로 기록 여부를 본다. */
  manualSalesCount?: number;
  purchases: Purchase[];
  expenses: Expense[];
  effectiveFixed: Expense[];
  payrolls: Payroll[];
  wageHistory: WageHistory[];
  employees: Employee[];
  dailyLaborRows: { gross: number; employment_insurance: number }[];
  accidentRate: number | null;
}

/** 한 달 손익 계산. 월별·연간 조회가 같은 계산을 쓰도록 자료 조회와 분리했다. */
function computeProfitLoss(yearMonth: string, asOf: Date, src: MonthSources): ProfitLossDetail {
  const { manualSalesTotals, purchases, expenses, effectiveFixed, wageHistory, dailyLaborRows, accidentRate } = src;
  const year = Number(yearMonth.slice(0, 4));
  const month = Number(yearMonth.slice(5, 7));

  // 1. 매출 (카드/현금 분리) — Toss POS 동기화분 + 수기 등록분 합산
  const { orderTotals } = src;
  const cardRevenue = orderTotals.cardAmount + manualSalesTotals.cardRevenue;
  const cashRevenue = orderTotals.cashAmount + manualSalesTotals.cashRevenue;
  // card+cash가 0이면 total_amount를 매출로 본다(구 데이터 호환, 규칙은 posOrderTotals.ts·서버 함수에 있음).
  const revenue = orderTotals.revenue + manualSalesTotals.total;

  const purchaseByCategory: Partial<Record<PurchaseCategory, number>> = Object.create(null);
  const purchaseByCategorySupplier: Record<string, Record<string, number>> = Object.create(null);
  for (const purchase of purchases) {
    const amounts = purchase.category_amounts ?? { [purchase.category]: purchase.amount };
    const supplier = purchase.supplier?.trim() || '거래처 미분류';
    for (const [category, amount] of Object.entries(amounts)) {
      purchaseByCategory[category] = (purchaseByCategory[category] ?? 0) + amount;
      const bySupplier = purchaseByCategorySupplier[category] ??= Object.create(null) as Record<string, number>;
      bySupplier[supplier] = (bySupplier[supplier] ?? 0) + Number(amount);
    }
  }
  const purchaseCost = purchases.reduce((s, p) => s + p.amount, 0);
  const grossProfit = revenue - purchaseCost;

  // 3. 인건비 (직원/파트타이머 분리)
  const payrolls = src.payrolls;
  const employees = src.employees;
  if (payrolls.some(p => p.gross == null || !Number.isFinite(Number(p.gross)))) {
    throw new UserFacingError('저장된 급여 금액을 확인하지 못했어요. 인건비에서 명세를 확인해주세요.');
  }
  let regularGross = 0, regularWithholding = 0;
  const regularPeople = new Set<string>();
  const partTimePeople = new Set<string>();
  const missingWageEmployeeIds: string[] = [];
  let partTimeGross = 0, partTimeWithholding = 0;

  const empTypes: Record<string, string> = {};
  for (const e of employees) empTypes[e.id] = e.employment_type;

  // 급여 이력을 직원별로 그룹화
  const historyByEmp: Record<string, typeof wageHistory> = {};
  for (const w of wageHistory) {
    (historyByEmp[w.employee_id] ??= []).push(w);
  }

  const daysInMonth = new Date(year, month, 0).getDate();
  const todayKst = koreanDate(asOf);


  // Saved slips retain their original amounts; current-month display accrues through the same KST day as the summary.
  const recordedEmployees = new Set(payrolls.map(p => p.employee_id).filter(Boolean));
  // 명세가 없는 재직 정규직만 해당 기간의 조건 이력으로 누적 계산한다.
  for (const e of employees) {
    if (e.employment_type === 'part_time' || !e.is_active || recordedEmployees.has(e.id)) continue;
    const monthStart = `${yearMonth}-01`;
    const applicableEnd = [todayKst, `${yearMonth}-${String(daysInMonth).padStart(2, '0')}`].sort()[0];
    const applicableStart = [monthStart, e.joined_at ?? monthStart].sort().at(-1)!;
    if (applicableStart > applicableEnd) continue;
    const history = historyByEmp[e.id] ?? [];
    try { regularGross += accruedRegularPayroll(e as Employee, history, undefined, yearMonth, asOf, probationDayFactor(e)); regularPeople.add(e.id); }
    catch { missingWageEmployeeIds.push(e.id); }
  }

  // 퇴사·연결 해제 후에도 저장된 정규직 명세 금액과 공제를 그대로 보존한다.
  for (const p of payrolls) {
    if (empTypes[p.employee_id] === 'part_time' || p.applied_hourly_wage != null || p.daily_work_snapshot != null || p.work_source === 'legacy_attendance') continue;
    const employee = employees.find(e => e.id === p.employee_id);
    // Detached slips follow the same current/past/future month rule as linked slips and the summary RPC.
    regularGross += accruedRegularPayroll(employee as Employee | undefined, employee ? historyByEmp[employee.id] ?? [] : [], p as Payroll, yearMonth, asOf, employee ? probationDayFactor(employee) : 1);
    regularPeople.add(p.employee_id ?? p.id);
    const withholding = Number(p.withholding_tax ?? 0) > 0
      ? Number(p.withholding_tax)
      : Number(p.national_pension ?? 0) + Number(p.health_insurance ?? 0) +
        Number(p.long_term_care ?? 0) + Number(p.employment_insurance ?? 0) +
        Number(p.income_tax ?? 0) + Number(p.local_income_tax ?? 0);
    regularWithholding += withholding;
  }

  // 저장된 월별 급여 금액을 사용해 시급 변경·퇴사 이후에도 작성 당시 금액을 보존한다.
  for (const p of payrolls) {
    if (empTypes[p.employee_id] !== 'part_time' && p.applied_hourly_wage == null && p.daily_work_snapshot == null && p.work_source !== 'legacy_attendance') continue;
    if (yearMonth > todayKst.slice(0, 7)) continue;
    partTimeGross += Number(p.gross);
    partTimePeople.add(p.employee_id ?? p.id);
    partTimeWithholding += Number(p.gross) - Number(p.net_pay ?? p.gross);
  }

  const dailyLaborGross = dailyLaborRows.reduce((sum, row) => sum + Number(row.gross), 0);
  const laborCost = missingWageEmployeeIds.length ? null : regularGross + partTimeGross + dailyLaborGross;
  const employer = yearMonth > todayKst.slice(0, 7) ? { amount: 0, industrialAccidentIncluded: accidentRate != null }
    : estimateEmployerInsurance(payrolls.map(p => ({ gross: Number(p.gross), taxable_base: Number(p.taxable_base ?? 0),
      national_pension: Number(p.national_pension ?? 0), health_insurance: Number(p.health_insurance ?? 0),
      long_term_care: Number(p.long_term_care ?? 0), employment_insurance: Number(p.employment_insurance ?? 0), withholding_tax: Number(p.withholding_tax ?? 0) })),
    dailyLaborRows.map(row => ({ gross: Number(row.gross), employment_insurance: Number(row.employment_insurance) })), yearMonth, accidentRate);

  // 4. 비용 (카테고리별)
  // 고정비: 해당 월 등록분이 없으면 직전 등록 월에서 이어받음 (등록일 이후 자동 반영)
  const fixedExpense = effectiveFixed.reduce((s, e) => s + e.amount, 0);
  const marketingExpense = expenses.filter(e => e.category === '마케팅').reduce((s, e) => s + e.amount, 0);
  const maintenanceExpense = expenses.filter(e => e.category === '시설보수').reduce((s, e) => s + e.amount, 0);
  const utilitiesExpense = expenses.filter(e => e.category === '공과금').reduce((s, e) => s + e.amount, 0);
  // 기타(2026-12-04): 네 분류에 맞지 않는 그날 비용. 서버 get_financial_summaries_v2 변동비와 같은 범위.
  const otherExpense = expenses.filter(e => e.category === '기타').reduce((s, e) => s + e.amount, 0);
  // 카드 수수료: 카드 매출 × 1.25% (자동 계산, 별도 입력 불필요)
  const cardFeeExpense = Math.round(cardRevenue * CARD_FEE_RATE);
  const variableExpense = marketingExpense + maintenanceExpense + utilitiesExpense + otherExpense + cardFeeExpense;

  // 5. 이익
  // 2026-v2: 사업주 부담 4대보험(예상)도 영업이익에서 뺀다(서버 get_financial_summaries_v2와 같은 식). 확인 못 하면 비운다.
  const operatingProfit = laborCost == null || employer.amount == null ? null : grossProfit - laborCost - fixedExpense - variableExpense - employer.amount;
  // 이 달 명세를 아직 작성하지 않은 재직 직원 수(사업주 부담 추정에서 빠짐).
  const writtenIds = new Set(payrolls.map(p => p.employee_id));
  const employerMissingSlips = yearMonth > todayKst.slice(0, 7) ? 0 : employees.filter(e => e.is_active !== false
    && (!e.joined_at || e.joined_at < nextMonthStart(yearMonth)) && !writtenIds.has(e.id)).length;
  const netProfit = operatingProfit;

  return {
    yearMonth,
    cardRevenue,
    cashRevenue,
    revenue,
    purchaseByCategory,
    purchaseBySupplier: purchases.reduce<Record<string, number>>((groups, purchase) => {
      const supplier = purchase.supplier?.trim() || '거래처 미분류';
      groups[supplier] = (groups[supplier] ?? 0) + Number(purchase.amount);
      return groups;
    }, Object.create(null)),
    purchaseCost,
    grossProfit,
    regularGross: missingWageEmployeeIds.length ? null : regularGross,
    missingWageEmployeeIds,
    regularWithholding,
    partTimeGross,
    partTimeWithholding,
    dailyLaborGross,
    laborCost,
    employerInsurance: employer.amount,
    employerInsuranceIncludesAccident: employer.industrialAccidentIncluded,
    employerInsuranceMissingSlips: employerMissingSlips,
    fixedExpense,
    marketingExpense,
    maintenanceExpense,
    utilitiesExpense,
    otherExpense,
    cardFeeExpense,
    variableExpense,
    operatingProfit,
    taxReserve: 0,
    netProfit,
    hasRevenueRecords: orderTotals.orderCount > 0 || (src.manualSalesCount ?? (manualSalesTotals.total !== 0 ? 1 : 0)) > 0,
    manualRevenue: { ...manualSalesTotals },
    purchaseByCategorySupplier,
    regularHeadcount: regularPeople.size,
    partTimeHeadcount: partTimePeople.size,
  };
}
