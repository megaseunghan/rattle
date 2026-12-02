/* S09 표(매장 × 달)에서 화면이 쓰는 카드·추이 줄·확인 필요 매장을 한 번에 만든다. */
import {
  cellFor, compareLine, totalOf, monthsOfPeriod, periodName, previousMonths, previousWord, profitStreak, seriesFor, storeSentences, totalSentences,
  type DashboardPeriod, type StoreCells, type SummaryGrid,
} from './allStoresModel';
import type { CarouselPage } from './StoreCarousel';
import type { TrendRow } from './StoreTrendCard';

interface StoreRef { id: string; name: string }

export interface DashboardView {
  pages: CarouselPage[];
  trendRows: TrendRow[];
  unknownLabor: StoreCells[];
  /** 연도별에서 '월별로 보기'로 갈 달: 첫 확인 필요 매장의 그 해 마지막 확인 필요 달 */
  unknownMonth: string | null;
}

const EMPTY = { hasRevenue: false, revenue: 0, profit: null };

export function buildDashboardView(grid: SummaryGrid | null, stores: StoreRef[], period: DashboardPeriod, currentMonth: string): DashboardView {
  const series = seriesFor(period);
  const ids = stores.map(store => store.id);
  const word = previousWord(period, currentMonth);
  const currentMonths = monthsOfPeriod(period, currentMonth);
  const beforeMonths = previousMonths(period, currentMonth);
  const at = (storeId: string | null, months: string[]) => grid ? cellFor(grid, ids, storeId, months) : EMPTY;

  const storeCells: StoreCells[] = stores.map(store => ({ id: store.id, name: store.name, current: at(store.id, currentMonths), previous: at(store.id, beforeMonths) }));
  const total = at(null, currentMonths);
  const inProgress = period.kind === 'month' && period.month === currentMonth;
  // 전체 합계 비교는 두 기간 모두 매출 기록이 있는 매장끼리(새로 열었거나 쉰 매장 때문에 늘거나 줄어 보이지 않게).
  const both = storeCells.filter(store => store.current.hasRevenue && store.previous.hasRevenue);
  const excluded = storeCells.filter(store => store.current.hasRevenue !== store.previous.hasRevenue).map(store => store.name);
  const totalNow = totalOf(both.map(store => store.current)), totalBefore = totalOf(both.map(store => store.previous));
  const barsOf = (storeId: string | null) => series.map(item => ({ item, cell: at(storeId, monthsOfPeriod(item.period, currentMonth)) }));

  const totalPage: CarouselPage = {
    key: 'all', name: '전체 매장', cell: total, comparison: grid ? compareLine(both.length ? totalNow : total, totalBefore, word, inProgress, excluded) : null,
    bars: barsOf(null), sentences: grid ? totalSentences(storeCells, total, word, inProgress) : [],
  };
  const storePages: CarouselPage[] = storeCells.map(store => {
    const bars = barsOf(store.id);
    const streak = period.kind === 'month' && !inProgress ? profitStreak(bars.map(bar => bar.cell)) : 0;
    return {
      key: store.id, name: store.name, cell: store.current, comparison: grid ? compareLine(store.current, store.previous, word, inProgress) : null,
      bars, sentences: grid ? storeSentences(store.current, store.previous, word, periodName(period, currentMonth), streak, inProgress) : [],
    };
  });
  const unknownLabor = grid ? storeCells.filter(store => store.current.hasRevenue && store.current.profit == null) : [];
  const first = unknownLabor[0];
  const unknownMonth = first && grid ? [...currentMonths].reverse().find(month => {
    const row = grid[first.id]?.[month];
    return !!row && row.revenue !== 0 && row.profit == null;
  }) ?? null : null;
  return {
    pages: [totalPage, ...storePages],
    trendRows: storePages.map(page => ({ id: page.key, name: page.name, cells: page.bars.map(bar => bar.cell) })),
    unknownLabor, unknownMonth,
  };
}
