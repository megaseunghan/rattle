import { buildMonthBars, compareSpend, comparisonDay, dailyTotals, diffLine, formatManWon, sumUpToDay, summaryTitle } from '../../lib/ledger/spendMonth';
import { categoryRows, filterPurchases, OTHER_LABEL, purchasesUpToDay, suppliersOf } from '../../lib/purchases/purchaseMonth';
import {
  buildExpenseEntries, emptyCategoryNote, EXPENSE_CATEGORIES, expenseCalendar, expenseGroups, expenseIconOf, expenseSubline, legacyCarriedOf, scheduledTotal, spentUpToDay,
} from '../../lib/expenses/expenseMonth';
import type { Purchase } from '../../types';
import type { DatedExpense } from '../../lib/types/expenses';

// 매입·비용 달력(S06 v2) 계산. 진행 중인 달은 같은 날까지 비교, 지난 달은 달 전체, 예정 비용은 합계에서 뺀다.
const TODAY = '2026-11-29';

describe('쓴 돈 비교', () => {
  it('진행 중인 달은 오늘 날짜까지, 지난 달은 달 전체와 비교한다', () => {
    expect(comparisonDay('2026-11', TODAY)).toBe(29);
    expect(comparisonDay('2026-10', TODAY)).toBeNull();
    expect(summaryTitle('2026-11', TODAY, '매입')).toBe('11월 매입 · 29일까지');
    expect(summaryTitle('2026-10', TODAY, '매입')).toBe('10월 매입');
  });

  it('날짜 모르는 예전 기록은 달 전체 금액이라 같은 날 비교에도 늘 더한다', () => {
    const rows = [{ date: '2026-10-05', amount: 100 }, { date: '2026-10-30', amount: 50 }, { date: null, amount: 7 }];
    expect(sumUpToDay(rows, 29)).toBe(107);
    expect(sumUpToDay(rows, null)).toBe(157);
    expect(dailyTotals(rows).get('2026-10-05')).toBe(100);
    expect(dailyTotals(rows).size).toBe(2);
  });

  it('1만 원보다 작은 차이는 비슷하다고 하고, 늘어도 초록으로 칭찬하지 않는다', () => {
    expect(compareSpend(105_000, 100_000, '2026-11', TODAY, '매입')).toEqual({ lead: '지난달 이때와', emphasis: '비슷하게 썼어요', direction: 'neutral' });
    expect(compareSpend(520_000, 100_000, '2026-11', TODAY, '매입')).toEqual({ lead: '지난달 이때보다', emphasis: '42만원 더 썼어요', direction: 'neutral' });
    expect(compareSpend(80_000, 100_000, '2026-10', TODAY, '비용')?.lead).toBe('9월보다');
    expect(compareSpend(80_000, 100_000, '2026-10', TODAY, '비용')?.emphasis).toBe('2만원 덜 썼어요');
  });

  it('이번 달이 비어 있으면 지난달 이때까지 쓴 돈을 알려 주고, 지난달을 모르면 비교하지 않는다', () => {
    expect(compareSpend(0, 300_000, '2026-11', TODAY, '매입')).toEqual({ lead: '지난달 이때까지는 매입', emphasis: '300,000원을 썼어요', direction: 'neutral' });
    expect(compareSpend(100, null, '2026-11', TODAY, '매입')).toBeNull();
    expect(diffLine(100, null, '2026-11', TODAY)).toBeNull();
    expect(diffLine(50_000, 20_000, '2026-11', TODAY)).toBe('지난달 이때보다 3만원 더');
    expect(formatManWon(-9_000)).toBe('9,000원');
  });

  it('세 달 막대는 오래된 달부터, 고른 달만 선택되고 모르는 값은 null로 남긴다', () => {
    const bars = buildMonthBars('2026-01', [null, 10, 20]);
    expect(bars.map(bar => [bar.month, bar.label, bar.value, bar.selected])).toEqual([
      ['2025-11', '11월', null, false], ['2025-12', '12월', 10, false], ['2026-01', '1월', 20, true],
    ]);
  });
});

const purchase = (id: string, date: string, amount: number, extra: Partial<Purchase> = {}): Purchase => ({
  id, store_id: 's', date, supplier: '동네상회', amount, category: '식자재', type: '수기', note: null, created_at: '', ...extra,
} as Purchase);

describe('매입 거르기·카테고리별', () => {
  it('카테고리를 고르면 그 카테고리 금액만 세고 원본은 바꾸지 않는다', () => {
    const mixed = purchase('a', '2026-11-03', 300, { category_amounts: { 식자재: 200, 비품: 100 } });
    const result = filterPurchases([mixed, purchase('b', '2026-11-04', 50, { category: '주류', supplier: '술집' })], { category: '비품', supplier: null });
    expect(result).toEqual([{ ...mixed, amount: 100 }]);
    expect(mixed.amount).toBe(300);
    expect(filterPurchases([mixed], { category: null, supplier: '술집' })).toEqual([]);
    expect(suppliersOf([mixed, purchase('c', '2026-11-05', 1, { supplier: '  ' })])).toEqual(['동네상회']);
  });

  it('금액 큰 3개 + 그 외, 가장 큰 것만 파랑 칩, 지난달 같은 날까지와 비교한다', () => {
    const current = [
      purchase('1', '2026-11-01', 500_000), purchase('2', '2026-11-02', 300_000, { category: '주류' }),
      purchase('3', '2026-11-03', 100_000, { category: '비품' }), purchase('4', '2026-11-04', 60_000, { category: '포장재' }),
      purchase('5', '2026-11-05', 40_000, { category: '소모품' }),
    ];
    const previous = purchasesUpToDay([purchase('p', '2026-10-10', 200_000), purchase('q', '2026-10-30', 999_000)], 29);
    const rows = categoryRows(current, previous, ['식자재', '주류', '비품'], '2026-11', TODAY);
    expect(rows.map(row => row.label)).toEqual(['식자재', '주류', '비품', OTHER_LABEL]);
    expect(rows[0].chip).toEqual({ text: '50%', highlight: true });
    expect(rows[1].chip?.highlight).toBe(false);
    expect(rows[0].diff).toBe('지난달 이때보다 30만원 더');
    expect(rows[3]).toMatchObject({ filter: null, amount: 100_000 });
  });

  it('이번 달 금액이 없는 카테고리도 줄은 남기고 비교 글은 비운다', () => {
    const rows = categoryRows([], [], ['식자재'], '2026-11', TODAY);
    expect(rows).toEqual([{ label: '식자재', filter: '식자재', amount: 0, chip: null, diff: null }]);
  });
});

const expense = (id: string, category: DatedExpense['category'], amount: number, occurred_on: string | null, year_month = '2026-11'): DatedExpense =>
  ({ id, store_id: 's', year_month, category, name: id, amount, occurred_on, created_at: '' } as DatedExpense);
const occurrence = (rule: string, date: string, amount: number) => ({
  id: `recurring:${rule}:${date.slice(0, 7)}`, rule_id: rule, year_month: date.slice(0, 7), name: rule, amount, payment_day: Number(date.slice(8, 10)),
  occurred_on: date, status: date > TODAY ? 'scheduled' as const : 'due' as const,
});

describe('비용 한 달', () => {
  it('반복으로 옮겨진 원본은 빼고, 고정비 발생분과 직접 적은 비용을 함께 센다. 오늘 뒤는 예정이다', () => {
    const entries = buildExpenseEntries({
      month: '2026-11', today: TODAY,
      expenses: [expense('rent-src', '고정비', 2_800_000, '2026-11-25'), expense('전기', '공과금', 400_000, '2026-11-18')],
      carried: [],
      schedule: { occurrences: [occurrence('월세', '2026-11-25', 2_800_000), occurrence('정수기', '2026-11-30', 29_900)], adoptedSourceIds: ['rent-src'] },
    });
    expect(entries.map(entry => entry.name)).toEqual(['전기', '월세', '정수기']);
    expect(spentUpToDay(entries, null)).toBe(3_200_000);
    expect(scheduledTotal(entries)).toBe(29_900);
    const calendar = expenseCalendar(entries);
    expect(calendar.totals.get('2026-11-30')).toBe(29_900);
    expect([...calendar.scheduledDays]).toEqual(['2026-11-30']);
    expect(expenseSubline(entries[1], true)).toBe('매달 25일');
    expect(expenseSubline(entries[1], false)).toBe('고정비 · 매달 25일');
    expect(expenseSubline(entries[0], true)).toBe('11월 18일');
  });

  it('이번 달 고정비가 없을 때만 예전 월 단위 고정비 이월을 날짜 없이 더한다', () => {
    const carried = [expense('old-rent', '고정비', 100, null, '2026-10'), expense('recurring:x:2026-11', '고정비', 5, '2026-11-01')];
    const none = { occurrences: [], adoptedSourceIds: [] };
    expect(legacyCarriedOf([], carried, none).map(item => item.id)).toEqual(['old-rent']);
    expect(legacyCarriedOf([expense('m', '고정비', 1, '2026-11-02')], carried, none)).toEqual([]);
    expect(legacyCarriedOf([], carried, { occurrences: [], adoptedSourceIds: ['old-rent'] })).toEqual([]);
    const entries = buildExpenseEntries({ month: '2026-11', today: TODAY, expenses: [], carried, schedule: none });
    expect(entries).toEqual([expect.objectContaining({ kind: 'carried', date: null, amount: 100, scheduled: false })]);
    expect(spentUpToDay(entries, 1)).toBe(100);
  });

  it('분류별 카드는 예정을 빼고 다섯 분류(기타는 맨 아래)를 늘 보이며, 가장 큰 분류만 파랑 칩이다', () => {
    const entries = buildExpenseEntries({ month: '2026-11', today: TODAY,
      expenses: [expense('광고', '마케팅', 150_000, '2026-11-03'), expense('전기', '공과금', 450_000, '2026-11-18')], carried: [],
      schedule: { occurrences: [occurrence('정수기', '2026-11-30', 29_900)], adoptedSourceIds: [] } });
    const previous = buildExpenseEntries({ month: '2026-10', today: TODAY, expenses: [expense('광고10', '마케팅', 150_000, '2026-10-03', '2026-10')],
      carried: [], schedule: { occurrences: [], adoptedSourceIds: [] } });
    const groups = expenseGroups(entries, previous, 29, '2026-11', TODAY);
    expect(groups.map(group => [group.category, group.amount, group.chip?.highlight ?? null])).toEqual([
      ['고정비', 0, null], ['공과금', 450_000, true], ['마케팅', 150_000, false], ['시설보수', 0, null], ['기타', 0, null],
    ]);
    expect(groups[0].entries).toHaveLength(1);
    expect(groups[2].diff).toBe('지난달 이때와 비슷해요');
    expect(groups[1].diff).toBe('지난달 이때보다 45만원 더');
  });
});

describe('기타 분류(2026-12-04)', () => {
  it('기타는 그날 비용으로 합계·분류 카드·목록 작은 글자에 들어간다', () => {
    const entries = buildExpenseEntries({ month: '2026-12', today: '2026-12-31',
      expenses: [expense('명절 수당', '기타', 300_000, '2026-12-24', '2026-12'), expense('직원 식대', '기타', 84_000, '2026-12-03', '2026-12'),
        expense('광고', '마케팅', 150_000, '2026-12-02', '2026-12')], carried: [], schedule: { occurrences: [], adoptedSourceIds: [] } });
    expect(spentUpToDay(entries, null)).toBe(534_000);
    const etc = expenseGroups(entries, null, null, '2026-12', '2026-12-31').at(-1)!;
    expect([etc.category, etc.amount, etc.chip?.highlight]).toEqual(['기타', 384_000, true]);
    expect(etc.entries.map(entry => entry.name)).toEqual(['명절 수당', '직원 식대']);
    expect(expenseSubline(etc.entries[0], false)).toBe('기타');
    expect(expenseSubline(etc.entries[0], true)).toBe('12월 24일');
    expect(expenseIconOf('기타')).toEqual({ name: 'grid-outline', tone: 'gray' });
    expect(EXPENSE_CATEGORIES).toEqual(['고정비', '공과금', '마케팅', '시설보수', '기타']);
  });
});

describe('조사', () => {
  it('지난 달 비교는 받침 있는 "월" 뒤에 "과"를 쓴다', () => {
    expect(compareSpend(100_000, 101_000, '2026-10', TODAY, '매입')?.lead).toBe('9월과');
    expect(diffLine(100_000, 101_000, '2026-10', TODAY)).toBe('9월과 비슷해요');
    expect(diffLine(100_000, 101_000, '2026-11', TODAY)).toBe('지난달 이때와 비슷해요');
  });

  it('빈 분류 글은 받침에 따라 "이"/"가"를 쓴다', () => {
    expect(emptyCategoryNote('2026-12', '공과금')).toBe('12월에 적은 공과금이 없어요');
    expect(emptyCategoryNote('2026-12', '마케팅')).toBe('12월에 적은 마케팅이 없어요');
    expect(emptyCategoryNote('2026-12', '고정비')).toBe('12월에 적은 고정비가 없어요');
    expect(emptyCategoryNote('2026-09', '시설보수')).toBe('9월에 적은 시설보수가 없어요');
    expect(emptyCategoryNote('2026-12', '기타')).toBe('12월에 적은 기타가 없어요');
  });
});

describe('예정 판정', () => {
  it('직접 적은 비용은 날짜가 오늘 뒤여도 예정이 아니라 이미 적힌 비용으로 센다', () => {
    const entries = buildExpenseEntries({ month: '2026-11', today: TODAY,
      expenses: [expense('선결제 광고', '마케팅', 50_000, '2026-11-30')], carried: [], schedule: { occurrences: [], adoptedSourceIds: [] } });
    expect(entries[0].scheduled).toBe(false);
    expect(spentUpToDay(entries, null)).toBe(50_000);
    expect(scheduledTotal(entries)).toBe(0);
    expect(expenseCalendar(entries).scheduledDays.size).toBe(0);
  });
});
