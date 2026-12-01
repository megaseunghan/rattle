import { buildMondayGrid, canGoNextMonth, formatCompactWon, formatDayLabel, formatMonthLabel } from '../../lib/calendar/monthGrid';
import {
  bestSalesDates, compareMonths, emptyPastDates, paymentShareChips, rowsUpToSameDay, summarizeManualSales, summarizePosDays, validateManualDraft,
} from '../../lib/sales/salesMonth';
import type { ManualSale } from '../../types';

const sale = (date: string, card: number, cash: number, discount = 0): ManualSale => ({
  id: date, store_id: 's', date, card_amount: card, cash_amount: cash, discount_amount: discount, memo: null, created_by: null, created_at: '',
});

describe('월요일 시작 달력', () => {
  it('2026년 12월은 화요일 1일이라 첫 칸 하나가 비고 5주다', () => {
    const grid = buildMondayGrid('2026-12', '2026-12-10');
    expect(grid).toHaveLength(5);
    expect(grid[0][0]).toBeNull();
    expect(grid[0][1]).toMatchObject({ date: '2026-12-01', day: 1, isToday: false, isFuture: false });
    expect(grid[1][3]).toMatchObject({ date: '2026-12-10', isToday: true });
    expect(grid[1][4]).toMatchObject({ date: '2026-12-11', isFuture: true });
    expect(grid[4].filter(Boolean)).toHaveLength(4);
  });

  it('이번 달에서는 다음 달로 넘기지 않는다', () => {
    expect(canGoNextMonth('2026-12', '2026-12-01')).toBe(false);
    expect(canGoNextMonth('2026-11', '2026-12-01')).toBe(true);
  });

  it('날짜·달 이름은 한국어로, 다른 해는 연도를 붙인다', () => {
    expect(formatDayLabel('2026-11-05')).toBe('11월 5일(목)');
    expect(formatMonthLabel('2026-11', '2026-12-01')).toBe('11월');
    expect(formatMonthLabel('2025-12', '2026-01-02')).toBe('2025년 12월');
  });

  it('달력 칸 금액은 만 단위, 1억 이상은 억 단위, 1만 원 미만은 원 단위다', () => {
    expect(formatCompactWon(1_065_000)).toBe('107만');
    expect(formatCompactWon(15_000)).toBe('2만');
    expect(formatCompactWon(8_500)).toBe('8,500');
    expect(formatCompactWon(123_000_000)).toBe('1.2억');
    expect(formatCompactWon(12_340_000)).toBe('1,234만');
  });
});

describe('매출 달력 계산', () => {
  it('합계는 카드 + 현금이고 할인은 따로 더한다', () => {
    expect(summarizeManualSales([sale('2026-11-01', 100, 50, 10), sale('2026-11-02', 0, 30)]))
      .toEqual({ total: 180, card: 100, cash: 80, discount: 10, days: 2 });
    expect(summarizePosDays([{ date: '2026-11-01', dateFrom: '', dateTo: '', totalAmount: 500, orderCount: 3 }]))
      .toEqual({ total: 500, orders: 3, days: 1 });
  });

  it('진행 중인 달은 지난달 같은 날까지만, 지난 달은 지난달 전체와 비교한다', () => {
    const previous = [sale('2026-10-01', 100, 0), sale('2026-10-05', 100, 0), sale('2026-10-20', 100, 0)];
    expect(rowsUpToSameDay(previous, '2026-11', '2026-11-05').map(r => r.date)).toEqual(['2026-10-01', '2026-10-05']);
    expect(rowsUpToSameDay(previous, '2026-10', '2026-11-05')).toHaveLength(3);
  });

  it('지난달 자료를 모르거나 한 날도 없으면 비교 문구를 두지 않는다(0원과 비교 안 함)', () => {
    expect(compareMonths(1000, null, 0, true)).toBeNull();
    expect(compareMonths(1000, 0, 0, true)).toBeNull();
    expect(compareMonths(1500, 1000, 3, true)).toEqual({ lead: '지난달 같은 날까지보다', emphasis: '500원 많아요', direction: 'up' });
    expect(compareMonths(500, 1000, 3, false)).toEqual({ lead: '지난달보다', emphasis: '500원 적어요', direction: 'down' });
    expect(compareMonths(1000, 1000, 3, false)).toEqual({ lead: '지난달과', emphasis: '같아요', direction: 'same' });
    expect(compareMonths(1000, 1000, 3, true)?.lead).toBe('지난달 같은 날까지와');
  });

  it('비어 있는 날은 오늘·미래·매장을 만들기 전 날을 빼고 지난 날만 센다', () => {
    const filled = new Set(['2026-11-02']);
    expect(emptyPastDates('2026-11', filled, '2026-11-05', null)).toEqual(['2026-11-01', '2026-11-03', '2026-11-04']);
    expect(emptyPastDates('2026-11', filled, '2026-11-05', '2026-11-03')).toEqual(['2026-11-03', '2026-11-04']);
    expect(emptyPastDates('2026-12', new Set(), '2026-11-05', null)).toEqual([]);
  });

  it('최고 매출인 날은 이틀 이상 매출이 있을 때만 고르고 같은 금액이면 모두 고른다', () => {
    expect([...bestSalesDates([{ date: 'a', amount: 100 }, { date: 'b', amount: 300 }, { date: 'c', amount: 300 }])]).toEqual(['b', 'c']);
    expect(bestSalesDates([{ date: 'a', amount: 100 }]).size).toBe(0);
    expect(bestSalesDates([{ date: 'a', amount: 100 }, { date: 'b', amount: 0 }]).size).toBe(0);
  });

  it('카드·현금 비율 칩은 큰 쪽만 강조하고 합계 0이면 두지 않는다', () => {
    expect(paymentShareChips(700, 300)).toEqual({ card: { text: '70%', highlight: true }, cash: { text: '30%', highlight: false } });
    expect(paymentShareChips(0, 0)).toEqual({ card: null, cash: null });
  });

  it('입력은 카드+현금이 0보다 커야 하고 1조 원 미만이어야 한다', () => {
    expect(validateManualDraft(0, 0, 100)).toBe('카드나 현금 금액을 입력해 주세요.');
    expect(validateManualDraft(1e12, 0, 0)).toBe('금액은 1조 원 미만으로 입력해 주세요.');
    expect(validateManualDraft(1000, 0, 0)).toBeNull();
  });
});
