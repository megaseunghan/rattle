/**
 * S09 전체 매장(B안) 계산 모음. 화면과 떨어진 순수 함수만 둔다.
 * - 기간: 월(6달 막대) / 연(3년 막대). 올해는 작년 같은 기간과 비교하되(질문함 #15) 진행 중인 이번 달은 양쪽에서 빼고 1월~지난달끼리 본다(1월이면 미룸, allStoresView).
 * - 매출이 0원인 매장·기간은 '기록 없음'으로 보고 합계·비교에서 뺀다(S27 '매출 기록 없음'과 같은 기준).
 * - 인건비를 모르면 이익은 null('확인 필요'). 0원으로 채우지 않는다(sumKnown).
 * - 글 안내는 한 카드에 2문장까지(질문함 #16).
 * - 진행 중인 이번 달은 지난달 한 달 전체와 비교하지 않는다(며칠 치와 한 달을 견주면 매달 초 모두 '줄었어요'가 된다). S27과 같은 기준.
 * - 전체 합계 비교는 두 기간 모두 매출 기록이 있는 매장끼리만 한다.
 */
import { sumKnown } from '../../utils/financialCoverage';

export type DashboardPeriod = { kind: 'month'; month: string } | { kind: 'year'; year: number };
export type TrendMetric = 'profit' | 'revenue';

/** 한 매장 한 달 요약(월 손익 요약에서 필요한 값만). */
export interface MonthSummary { revenue: number; profit: number | null }
/** storeId → 'YYYY-MM' → 요약 */
export type SummaryGrid = Record<string, Record<string, MonthSummary>>;

/** 한 매장(또는 합계)의 한 기간 값. hasRevenue=false면 '기록 없음'. */
export interface Cell { hasRevenue: boolean; revenue: number; profit: number | null; storeCount?: number }

export interface SeriesItem { key: string; label: string; name: string; period: DashboardPeriod }

/** 문장 조각. b=굵게, pos=늘어남(초록), neg=줄어듦(빨강). */
export interface Segment { t: string; tone?: 'b' | 'pos' | 'neg' }
export type Sentence = Segment[];

const SIMILAR_WON = 5_000;
const STREAK_MIN = 3;

export function monthKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const index = y * 12 + (m - 1) + delta;
  return monthKey(Math.floor(index / 12), (index % 12) + 1);
}

export function monthsOfYear(year: number, currentMonth: string): string[] {
  const [currentYear, currentNo] = currentMonth.split('-').map(Number);
  const count = year > currentYear ? 0 : year === currentYear ? currentNo : 12;
  return Array.from({ length: count }, (_, i) => monthKey(year, i + 1));
}

function monthNo(month: string): number { return Number(month.slice(5)); }

export function periodName(period: DashboardPeriod, currentMonth: string): string {
  if (period.kind === 'year') return period.year === Number(currentMonth.slice(0, 4)) ? `${period.year}년(${monthNo(currentMonth) === 1 ? '1월' : `1~${monthNo(currentMonth)}월`})` : `${period.year}년`;
  return period.month.slice(0, 4) === currentMonth.slice(0, 4) ? `${monthNo(period.month)}월` : `${period.month.slice(0, 4)}년 ${monthNo(period.month)}월`;
}

/** 기간 한 줄의 짧은 이름: '11월', '2025년 12월', '2026년' */
export function periodTitle(period: DashboardPeriod, currentMonth: string): string {
  return period.kind === 'year' ? `${period.year}년` : periodName(period, currentMonth);
}

/** 카드 막대: 월이면 고른 달까지 6달, 연이면 고른 해까지 3년. */
export function seriesFor(period: DashboardPeriod): SeriesItem[] {
  if (period.kind === 'year') return [2, 1, 0].map(back => {
    const year = period.year - back;
    return { key: String(year), label: `${String(year).slice(2)}년`, name: `${year}년`, period: { kind: 'year', year } };
  });
  return [5, 4, 3, 2, 1, 0].map(back => {
    const month = shiftMonth(period.month, -back);
    return { key: month, label: `${monthNo(month)}월`, name: `${month.slice(0, 4)}년 ${monthNo(month)}월`, period: { kind: 'month', month } };
  });
}

/** 비교할 앞 기간의 달 목록. 올해는 작년 1월~이번 달 번호까지. */
export function previousMonths(period: DashboardPeriod, currentMonth: string): string[] {
  if (period.kind === 'month') return [shiftMonth(period.month, -1)];
  const isCurrentYear = period.year === Number(currentMonth.slice(0, 4));
  const all = monthsOfYear(period.year - 1, currentMonth);
  return isCurrentYear ? all.slice(0, monthNo(currentMonth)) : all;
}

export function monthsOfPeriod(period: DashboardPeriod, currentMonth: string): string[] {
  return period.kind === 'month' ? [period.month] : monthsOfYear(period.year, currentMonth);
}

/** 이 화면에 필요한 달 전체(막대 기간 + 비교 기간). */
export function neededMonths(period: DashboardPeriod, currentMonth: string): string[] {
  const months = new Set<string>();
  for (const item of seriesFor(period)) for (const month of monthsOfPeriod(item.period, currentMonth)) months.add(month);
  for (const month of previousMonths(period, currentMonth)) months.add(month);
  return [...months].filter(month => month <= currentMonth).sort();
}

/** 여러 달을 한 값으로. 매출이 있는 달만 더하고, 그 달 중 이익을 모르는 달이 있으면 이익은 null. */
export function cellOf(grid: SummaryGrid, storeId: string, months: string[]): Cell {
  const rows = months.map(month => grid[storeId]?.[month]).filter((row): row is MonthSummary => !!row && row.revenue !== 0);
  if (!rows.length) return { hasRevenue: false, revenue: 0, profit: null };
  return { hasRevenue: true, revenue: rows.reduce((sum, row) => sum + row.revenue, 0), profit: sumKnown(rows.map(row => row.profit)) };
}

/** 전체 매장 합계. 기록 없는 매장은 빼고, 이익을 모르는 매장이 있으면 합계 이익도 모른다. */
export function totalOf(cells: Cell[]): Cell {
  const known = cells.filter(cell => cell.hasRevenue);
  if (!known.length) return { hasRevenue: false, revenue: 0, profit: null, storeCount: 0 };
  return { hasRevenue: true, revenue: known.reduce((sum, cell) => sum + cell.revenue, 0), profit: sumKnown(known.map(cell => cell.profit)), storeCount: known.length };
}

/** storeId=null이면 전체 합계. */
export function cellFor(grid: SummaryGrid, storeIds: string[], storeId: string | null, months: string[]): Cell {
  return storeId ? cellOf(grid, storeId, months) : totalOf(storeIds.map(id => cellOf(grid, id, months)));
}

export function metricValue(cell: Cell, metric: TrendMetric): number | null {
  if (!cell.hasRevenue) return null;
  return metric === 'revenue' ? cell.revenue : cell.profit;
}

/** '613만원', '45.3만원', '−7.2만원' */
export function manWon(value: number): string {
  return `${manShort(value)}원`;
}

/** '613만', '45.3만', '1,526만' */
export function manShort(value: number): string {
  const man = Math.abs(value) / 10_000;
  const text = man >= 100 ? Math.round(man).toLocaleString('ko-KR') : (Math.round(man * 10) / 10).toLocaleString('ko-KR');
  return `${value < 0 ? '−' : ''}${text}만`;
}

export function wonText(value: number): string {
  return `${value < 0 ? '−' : ''}${Math.round(Math.abs(value)).toLocaleString('ko-KR')}원`;
}

/** 받침에 맞춘 조사. 한글이 아니면 받침 있는 쪽을 쓴다. */
export function josa(word: string, withFinal: string, withoutFinal: string): string {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  if (code < 0 || code > 11171) return withFinal;
  return code % 28 === 0 ? withoutFinal : withFinal;
}

/** 비교 말: 지난달 / 작년 같은 기간 / 작년 */
export function previousWord(period: DashboardPeriod, currentMonth: string): string {
  if (period.kind === 'month') return '지난달';
  return period.year === Number(currentMonth.slice(0, 4)) ? '작년 같은 기간' : '작년';
}

/** 큰 금액 아래 비교 한 줄. 기록 없는 기간이면 null. */
export function compareLine(current: Cell, previous: Cell, word: string, inProgress = false, excluded: string[] = []): Sentence | null {
  if (!current.hasRevenue) return null;
  if (inProgress) return [{ t: `이번 달이 끝나면 ${word}${josa(word, '과', '와')} 비교해요` }];
  const line = compareCore(current, previous, word);
  const compared = line.some(part => part.tone) || line[0].t.endsWith('비슷해요');
  if (!excluded.length || !compared) return line;
  return [...line, { t: ` · ${excluded[0]}${excluded.length > 1 ? ` 외 ${excluded.length - 1}곳` : ''} 빼고 비교` }];
}

function compareCore(current: Cell, previous: Cell, word: string): Sentence {
  if (current.profit == null) return [{ t: `급여 명세를 다 쓰면 ${word}${josa(word, '과', '와')} 비교해요` }];
  if (!previous.hasRevenue) return [{ t: `${word} 기록이 없어 비교할 수 없어요` }];
  if (previous.profit == null) return [{ t: `${word} 인건비를 몰라 비교할 수 없어요` }];
  const delta = current.profit - previous.profit;
  if (Math.abs(delta) < SIMILAR_WON) return [{ t: `${word}${josa(word, '과', '와')} 비슷해요` }];
  return [{ t: `${word}보다 ` }, { t: `${manWon(Math.abs(delta))} ${delta > 0 ? '늘었어요' : '줄었어요'}`, tone: delta > 0 ? 'pos' : 'neg' }];
}

/** current: 화면에 보이는 기간, now: 비교에 쓰는 기간(올해 연도별은 진행 중인 이번 달을 뺀 1월~지난달), previous: 앞 기간 같은 달들 */
export interface StoreCells { id: string; name: string; current: Cell; now: Cell; previous: Cell }

function marginSentence(cell: Cell): Sentence {
  if (cell.profit == null) return [];
  if (cell.profit < 0) return [{ t: '매출보다 쓴 돈이 ' }, { t: manWon(-cell.profit), tone: 'neg' }, { t: ' 많았어요.' }];
  return [{ t: `매출 ${manWon(cell.revenue)} 중 ` }, { t: `${Math.round(cell.profit / cell.revenue * 100)}%`, tone: 'b' }, { t: '가 남았어요.' }];
}

/** 전체 카드 글 안내: 가장 많이 남긴 매장 + 가장 많이 줄어든 매장. */
export function totalSentences(stores: StoreCells[], total: Cell, word: string, inProgress = false): Sentence[] {
  if (!total.hasRevenue) return [[{ t: '이 기간에는 매출 기록이 없어요.' }]];
  const lines: Sentence[] = [];
  const known = stores.filter(store => store.current.hasRevenue && store.current.profit != null)
    .sort((a, b) => b.current.profit! - a.current.profit!);
  const unknown = stores.some(store => store.current.hasRevenue && store.current.profit == null);
  // 이익을 모르는 매장이 있으면 '가장 많이 남긴 매장'을 단정하지 않는다(질문함 #16 '확인 필요' 안내).
  if (unknown) lines.push([{ t: '급여 명세를 확인할 매장이 있어 이익을 아직 몰라요.' }]);
  else if (known.length >= 2 && known[0].current.profit! > 0) {
    const top = known[0];
    lines.push([{ t: top.name, tone: 'b' }, { t: `${josa(top.name, '이', '가')} ${manWon(top.current.profit!)}으로 가장 많이 남겼어요.` }]);
  }
  const drops = inProgress ? [] : stores.filter(store => store.current.profit != null && store.now.hasRevenue && store.now.profit != null && store.previous.hasRevenue && store.previous.profit != null)
    .map(store => ({ store, delta: store.now.profit! - store.previous.profit! }))
    .filter(item => item.delta <= -SIMILAR_WON)
    .sort((a, b) => a.delta - b.delta);
  if (drops.length) {
    const { store, delta } = drops[0];
    lines.push([{ t: store.name, tone: 'b' }, { t: `${josa(store.name, '은', '는')} ${word}보다 ` }, { t: `${manWon(-delta)} 덜`, tone: 'neg' }, { t: ' 남겼어요.' }]);
  }
  if (!lines.length) lines.push(marginSentence(total));
  return lines.filter(line => line.length).slice(0, 2);
}

/** 월별에서 고른 달부터 거슬러 이익이 연속으로 는 달 수. */
export function profitStreak(cells: Cell[]): number {
  let streak = 0;
  for (let i = cells.length - 1; i > 0; i--) {
    const now = cells[i], before = cells[i - 1];
    if (!now.hasRevenue || !before.hasRevenue || now.profit == null || before.profit == null || now.profit <= before.profit) break;
    streak++;
  }
  return streak;
}

/** 매장 카드 글 안내: 앞 기간보다 이익(과 매출) 변화 + 3달 넘게 연속 증가. */
export function storeSentences(current: Cell, previous: Cell, word: string, period: string, streak: number, inProgress = false, now: Cell = current): Sentence[] {
  if (!current.hasRevenue) return [[{ t: `${period}에는 매출 기록이 없어요.` }]];
  if (current.profit == null) return [[{ t: '급여 명세를 확인할 직원이 있어 이익을 아직 몰라요.' }]];
  const lines: Sentence[] = [];
  if (!inProgress && now.hasRevenue && now.profit != null && previous.hasRevenue && previous.profit != null) {
    const delta = now.profit - previous.profit, revenueDelta = now.revenue - previous.revenue;
    const profitPart: Segment = Math.abs(delta) < SIMILAR_WON ? { t: '비슷해요.' }
      : { t: `${manWon(Math.abs(delta))} ${delta > 0 ? '늘었어요.' : '줄었어요.'}`, tone: delta > 0 ? 'pos' : 'neg' };
    lines.push(Math.abs(revenueDelta) < SIMILAR_WON
      ? [{ t: `${word}보다 이익이 ` }, profitPart]
      : [{ t: `${word}보다 매출이 ${manWon(Math.abs(revenueDelta))} ${revenueDelta > 0 ? '늘고' : '줄고'} 이익은 ` }, profitPart]);
  } else lines.push(marginSentence(current));
  if (streak >= STREAK_MIN) lines.push([{ t: `${streak}달 연속 이익이 늘고 있어요.`, tone: 'b' }]);
  return lines.filter(line => line.length).slice(0, 2);
}

