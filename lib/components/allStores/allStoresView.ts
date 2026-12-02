/* S09 표(매장 × 달)에서 화면이 쓰는 카드·추이 줄·확인 필요 매장을 한 번에 만든다. */
import {
  cellFor, compareLine, monthsOfPeriod, periodName, previousMonths, previousWord, profitStreak, seriesFor, storeSentences, totalSentences,
  type DashboardPeriod, type StoreCells, type SummaryGrid,
} from './allStoresModel';
import type { CarouselPage } from './StoreCarousel';
import type { TrendRow } from './StoreTrendCard';

interface StoreRef { id: string; name: string }

export interface DashboardView {
  pages: CarouselPage[];
  trendRows: TrendRow[];
  unknownLabor: StoreCells[];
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
  const total = at(null, currentMonths), totalBefore = at(null, beforeMonths);
  const barsOf = (storeId: string | null) => series.map(item => ({ item, cell: at(storeId, monthsOfPeriod(item.period, currentMonth)) }));

  const totalPage: CarouselPage = {
    key: 'all', name: '전체 매장', cell: total, comparison: grid ? compareLine(total, totalBefore, word) : null,
    bars: barsOf(null), sentences: grid ? totalSentences(storeCells, total, word) : [],
  };
  const storePages: CarouselPage[] = storeCells.map(store => {
    const bars = barsOf(store.id);
    const streak = period.kind === 'month' ? profitStreak(bars.map(bar => bar.cell)) : 0;
    return {
      key: store.id, name: store.name, cell: store.current, comparison: grid ? compareLine(store.current, store.previous, word) : null,
      bars, sentences: grid ? storeSentences(store.current, store.previous, word, periodName(period, currentMonth), streak) : [],
    };
  });
  return {
    pages: [totalPage, ...storePages],
    trendRows: storePages.map(page => ({ id: page.key, name: page.name, cells: page.bars.map(bar => bar.cell) })),
    unknownLabor: grid ? storeCells.filter(store => store.current.hasRevenue && store.current.profit == null) : [],
  };
}
