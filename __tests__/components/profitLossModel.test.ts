import {
  breakdownLines, comparisonFor, dayBars, expenseItems, laborWithEmployer, monthBars, monthValue, profitCalc, remainingOccurrences,
  splitFixed, weekBars, wonText,
} from '../../lib/components/profitLoss/plModel';
import type { ProfitLossDetail } from '../../lib/types/profitLossDetail';
import type { EffectiveExpenseRow, RecurringFixedExpenseRule } from '../../lib/types/recurringExpenses';
import type { HomeValues } from '../../lib/utils/homeFinancialCard';

function pl(overrides: Partial<ProfitLossDetail> = {}): ProfitLossDetail {
  return {
    yearMonth: '2026-11', revenue: 1_000_000, cardRevenue: 700_000, cashRevenue: 300_000, purchaseCost: 300_000,
    purchaseByCategory: { 식자재: 200_000, 주류: 100_000 }, grossProfit: 700_000, laborCost: 200_000, employerInsurance: 20_000,
    regularGross: 150_000, regularWithholding: 0, partTimeGross: 50_000, partTimeWithholding: 0, dailyLaborGross: 0,
    fixedExpense: 100_000, variableExpense: 30_000, utilitiesExpense: 20_000, maintenanceExpense: 0, marketingExpense: 0, otherExpense: 0, cardFeeExpense: 10_000,
    operatingProfit: 350_000, taxReserve: 0, netProfit: 350_000,
    hasRevenueRecords: true, manualRevenue: { cardRevenue: 0, cashRevenue: 100_000, total: 100_000 },
    purchaseByCategorySupplier: { 식자재: { 가락상회: 150_000, 거래처미분류: 50_000 } }, regularHeadcount: 1, partTimeHeadcount: 2,
    ...overrides,
  } as ProfitLossDetail;
}

describe('monthValue', () => {
  it('매출 기록이 없는 달은 매출·이익을 0원 대신 매출 기록 없음으로 둔다', () => {
    const data = pl({ hasRevenueRecords: false, revenue: 0, operatingProfit: -500_000 });
    expect(monthValue(data, 'revenue')).toEqual({ amount: null, missing: 'norev' });
    expect(monthValue(data, 'profit')).toEqual({ amount: null, missing: 'norev' });
    expect(wonText(monthValue(data, 'profit'))).toBe('매출 기록 없음');
    expect(monthValue(data, 'purchase').amount).toBe(300_000);
  });

  it('인건비는 사업주 부담(예상)을 더하고, 모르면 확인 필요로 둔다', () => {
    expect(laborWithEmployer(pl())).toBe(220_000);
    expect(monthValue(pl({ laborCost: null }), 'labor')).toEqual({ amount: null, missing: 'unknown' });
    expect(monthValue(pl({ employerInsurance: null }), 'labor')).toEqual({ amount: null, missing: 'unknown' });
    expect(laborWithEmployer(pl({ employerInsurance: undefined }))).toBe(200_000);
    expect(monthValue(pl({ operatingProfit: null }), 'profit')).toEqual({ amount: null, missing: 'unknown' });
  });

  it('이익 계산 네 줄이 영업이익과 맞는다', () => {
    const lines = profitCalc(pl());
    const [revenue, purchase, labor, expense, profit] = lines.map(line => line.value.amount!);
    expect(revenue - purchase - labor - expense).toBe(profit);
    expect(lines[4].percent).toBe(35);
  });
});

describe('monthBars', () => {
  it('같은 해 안에서 고른 달까지 최대 6달, 이번 달 이름을 붙인다', () => {
    const rows = [1, 2, 3].map(month => ({ month, data: pl({ yearMonth: `2026-0${month}` }) }));
    const bars = monthBars(rows, '2026-03', '2026-03', 'revenue');
    expect(bars.map(bar => bar.label)).toEqual(['1월', '2월', '이번 달']);
    expect(monthBars(rows, '2026-11', '2026-12', 'revenue')).toHaveLength(6);
  });
});

describe('dayBars·weekBars', () => {
  const daily = new Map<string, HomeValues>();
  for (let day = 1; day <= 30; day++) {
    const date = `2026-11-${String(day).padStart(2, '0')}`;
    daily.set(date, { revenue: 10_000, purchase: day === 5 ? null : 1_000, labor: null, expense: 0, profit: null } as HomeValues);
  }
  it('일별 자료가 빠진 날 앞쪽은 보여 주지 않는다', () => {
    const bars = dayBars(daily, '2026-11-03', '2026-11-03', 'revenue');
    expect(bars.map(bar => bar.label)).toEqual(['1일', '2일', '오늘']);
  });
  it('모르는 날이 있는 주 합계는 0으로 채우지 않고 확인 필요로 둔다', () => {
    const bars = weekBars(daily, '2026-11-12', '2026-11-12', 'purchase');
    const week = bars.find(bar => bar.key === '2026-11-02');
    expect(week?.value.amount).toBeNull();
    expect(bars.at(-1)?.label).toBe('이번 주');
  });
  it('진행 중인 주는 지난주 같은 요일과 비교한다', () => {
    const bars = weekBars(daily, '2026-11-12', '2026-11-12', 'revenue');
    const result = comparisonFor({ period: 'week', bars, index: bars.length - 1, metric: 'revenue', sameDay: null, weekBase: 40_000 });
    expect(result.label).toBe('지난주 같은 요일보다');
    expect(result.comparison?.delta).toBe(0);
  });
});

describe('비교 줄을 두지 않는 경우', () => {
  const daily = new Map<string, HomeValues>();
  for (let day = 1; day <= 30; day++) daily.set(`2026-11-${String(day).padStart(2, '0')}`, { revenue: 10_000, purchase: 0, labor: 0, expense: 0, profit: 0 } as HomeValues);
  it('끝난 달 마지막 주가 한 주를 다 채우지 못하면 부분 주로 표시하고 온전한 주와 비교하지 않는다', () => {
    const bars = weekBars(daily, '2026-11-30', '2026-12-02', 'revenue');
    const last = bars.at(-1)!;
    expect(last.partial).toBe(true);
    expect(last.label).toBe('11/30');
    expect(last.name).toBe('11월 30일');
    expect(last.value.amount).toBe(10_000);
    expect(comparisonFor({ period: 'week', bars, index: bars.length - 1, metric: 'revenue', sameDay: null, weekBase: null }).hidden).toBe(true);
  });
  it('이번 달 인건비·영업이익은 일별 정의가 달라 같은 날 비교를 하지 않는다', () => {
    const rows = [{ month: 12, data: pl({ yearMonth: '2026-12' }) }];
    for (const metric of ['labor', 'profit'] as const) {
      const bars = monthBars(rows, '2026-12', '2026-12', metric);
      const result = comparisonFor({ period: 'month', bars, index: bars.length - 1, metric, sameDay: { now: 1, base: 2 }, weekBase: null });
      expect(result.hidden).toBe(true);
    }
  });
});

describe('breakdownLines', () => {
  it('매출은 직접 입력을 카드·현금에서 떼어 나눈다', () => {
    const lines = breakdownLines(pl(), 'revenue');
    expect(lines.map(line => [line.label, line.amount])).toEqual([['카드', 700_000], ['현금·계좌이체', 200_000], ['직접 입력', 100_000]]);
    expect(lines[0].top).toBe(true);
  });
  it('인건비는 사람 수와 예상 칩을 보이고 0원 줄은 뺀다', () => {
    const lines = breakdownLines(pl(), 'labor');
    expect(lines.map(line => line.label)).toEqual(['직원 1명', '파트타이머 2명', '사업주 부담 4대보험']);
    expect(lines[2].estimate).toBe(true);
  });
  it('비용에 기타 줄이 생기고(0원이면 뺀다), 누르면 적은 이름별로 보인다', () => {
    const lines = breakdownLines(pl({ otherExpense: 634_000, variableExpense: 664_000 }), 'expense');
    expect(lines.map(line => [line.key, line.amount])).toEqual([
      ['expense:기타', 634_000], ['expense:고정비', 100_000], ['expense:공과금', 20_000], ['cardFee', 10_000],
    ]);
    expect(breakdownLines(pl(), 'expense').some(line => line.key === 'expense:기타')).toBe(false);
    const rows = [
      { id: 'a', category: '기타', name: '퇴직금 나눠 넣기', amount: 250_000 },
      { id: 'b', category: '기타', name: '명절 수당', amount: 300_000 },
      { id: 'c', category: '마케팅', name: '광고', amount: 150_000 },
    ] as EffectiveExpenseRow[];
    expect(expenseItems(rows, '기타').map(item => [item.label, item.amount])).toEqual([['명절 수당', 300_000], ['퇴직금 나눠 넣기', 250_000]]);
  });
});

describe('고정 지출', () => {
  const row = (overrides: Partial<EffectiveExpenseRow>): EffectiveExpenseRow => ({
    id: 'x', category: '고정비', name: '월세', amount: 100_000, occurred_on: '2026-11-05', origin: 'manual', schedule_status: 'dated',
    recurring_rule_id: null, ...overrides,
  } as EffectiveExpenseRow);
  const rules = [{ id: 'r1', current: { end_month: '2027-02' } }, { id: 'r2', current: { end_month: null } }] as unknown as RecurringFixedExpenseRule[];

  it('적은 것·지난 반복은 나간, 이어받은 것·예정 반복은 아직 안 적은(예상)으로 나눈다', () => {
    const split = splitFixed([
      row({ id: 'a' }),
      row({ id: 'b', origin: 'recurring', schedule_status: 'due', recurring_rule_id: 'r1', amount: 50_000 }),
      row({ id: 'c', origin: 'carry', occurred_on: null, amount: 30_000 }),
      row({ id: 'd', origin: 'recurring', schedule_status: 'scheduled', occurred_on: '2026-11-25', recurring_rule_id: 'r2', amount: 20_000 }),
      row({ id: 'e', category: '공과금' }),
    ], rules, '2026-11');
    expect(split.paid.map(item => item.key)).toEqual(['a', 'b']);
    expect(split.pending.map(item => item.key)).toEqual(['c', 'd']);
    expect(split.paidTotal).toBe(150_000);
    expect(split.pendingTotal).toBe(50_000);
    expect(split.paid[1].remaining).toBe(4);
    expect(split.pending[1].remaining).toBeNull();
    expect(split.pending[0].note).toBe('지난달 금액');
    expect(split.pending[1].note).toBe('매달 25일 · 예정');
  });

  it('남은 회차는 이번 달을 포함해 끝 달까지 센다', () => {
    expect(remainingOccurrences('2026-11', '2026-11')).toBe(1);
    expect(remainingOccurrences('2026-11', '2027-01')).toBe(3);
    expect(remainingOccurrences('2026-11', '2026-10')).toBeNull();
    expect(remainingOccurrences('2026-11', null)).toBeNull();
  });
});
