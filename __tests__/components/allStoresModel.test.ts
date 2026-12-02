import {
  cellOf, compareLine, josa, manWon, neededMonths, periodName, previousMonths, profitStreak, seriesFor, storeSentences, totalOf, totalSentences,
  type Cell, type Sentence, type SummaryGrid,
} from '../../lib/components/allStores/allStoresModel';
import { buildDashboardView } from '../../lib/components/allStores/allStoresView';

const text = (sentence: Sentence | null) => sentence?.map(part => part.t).join('') ?? null;
const cell = (revenue: number, profit: number | null): Cell => ({ hasRevenue: revenue !== 0, revenue, profit });
const sc = (id: string, name: string, current: Cell, previous: Cell) => ({ id, name, current, now: current, previous });

describe('기간', () => {
  it('월별은 고른 달까지 6달, 해를 넘겨도 이어진다', () => {
    expect(seriesFor({ kind: 'month', month: '2026-02' }).map(item => item.key)).toEqual(['2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02']);
  });
  it('올해는 작년 같은 기간(1월~이번 달)과 비교한다', () => {
    expect(previousMonths({ kind: 'year', year: 2026 }, '2026-11')).toHaveLength(11);
    expect(previousMonths({ kind: 'year', year: 2026 }, '2026-11').at(-1)).toBe('2025-11');
    expect(previousMonths({ kind: 'year', year: 2025 }, '2026-11')).toHaveLength(12);
    expect(periodName({ kind: 'year', year: 2026 }, '2026-11')).toBe('2026년(1~11월)');
  });
  it('필요한 달은 이번 달을 넘지 않는다', () => {
    const months = neededMonths({ kind: 'year', year: 2026 }, '2026-11');
    expect(months[0]).toBe('2024-01');
    expect(months.at(-1)).toBe('2026-11');
    expect(months).toHaveLength(12 + 12 + 11);
  });
});

describe('값', () => {
  const grid: SummaryGrid = {
    a: { '2026-10': { revenue: 100_000, profit: 30_000 }, '2026-11': { revenue: 0, profit: -50_000 } },
    b: { '2026-10': { revenue: 200_000, profit: null }, '2026-11': { revenue: 300_000, profit: 60_000 } },
  };
  it('매출이 0원인 달은 기록 없음이고 이익을 더하지 않는다', () => {
    expect(cellOf(grid, 'a', ['2026-11'])).toEqual({ hasRevenue: false, revenue: 0, profit: null });
    expect(cellOf(grid, 'a', ['2026-10', '2026-11'])).toEqual({ hasRevenue: true, revenue: 100_000, profit: 30_000 });
  });
  it('인건비를 모르는 매장이 있으면 합계 이익은 0원이 아니라 모른다', () => {
    const total = totalOf([cellOf(grid, 'a', ['2026-10']), cellOf(grid, 'b', ['2026-10'])]);
    expect(total).toMatchObject({ hasRevenue: true, revenue: 300_000, profit: null, storeCount: 2 });
  });
  it('기록 없는 매장은 합계에서 빼고 매장 수에도 넣지 않는다', () => {
    const total = totalOf([cellOf(grid, 'a', ['2026-11']), cellOf(grid, 'b', ['2026-11'])]);
    expect(total).toMatchObject({ revenue: 300_000, profit: 60_000, storeCount: 1 });
  });
});

describe('글', () => {
  it('비교 한 줄: 늘었어요·비슷해요·기록 없음·확인 필요', () => {
    expect(text(compareLine(cell(1, 1_000_000), cell(1, 547_000), '지난달'))).toBe('지난달보다 45.3만원 늘었어요');
    expect(compareLine(cell(1, 100_000), cell(1, 200_000), '지난달')?.[1].tone).toBe('neg');
    expect(text(compareLine(cell(1, 100_000), cell(1, 97_000), '작년 같은 기간'))).toBe('작년 같은 기간과 비슷해요');
    expect(text(compareLine(cell(1, 100_000), cell(0, null), '지난달'))).toBe('지난달 기록이 없어 비교할 수 없어요');
    expect(text(compareLine(cell(1, null), cell(1, 1), '지난달'))).toBe('급여 명세를 다 쓰면 지난달과 비교해요');
    expect(compareLine(cell(0, null), cell(1, 1), '지난달')).toBeNull();
  });
  it('조사를 받침에 맞춘다', () => {
    expect(josa('연남점', '이', '가')).toBe('이');
    expect(josa('래틀', '이', '가')).toBe('이');
    expect(josa('카페', '이', '가')).toBe('가');
    expect(josa('Cafe', '이', '가')).toBe('이');
  });
  const yn = sc('a', '연남점', cell(1, 6_130_000), cell(1, 5_800_000));
  const ss = sc('b', '성수점', cell(1, 3_020_000), cell(1, 4_300_000));
  it('전체 카드: 가장 많이 남긴 매장 + 가장 많이 줄어든 매장, 2문장까지', () => {
    expect(totalSentences([yn, ss], cell(1, 9_150_000), '지난달').map(text)).toEqual(['연남점이 613만원으로 가장 많이 남겼어요.', '성수점은 지난달보다 128만원 덜 남겼어요.']);
  });
  it('전체 카드: 이익을 모르는 매장이 있으면 가장 많이 남긴 매장을 단정하지 않는다', () => {
    const unknown = sc('c', '카페', cell(1, null), cell(1, 1));
    expect(totalSentences([yn, ss, unknown], cell(1, null), '지난달').map(text)).toEqual(['급여 명세를 확인할 매장이 있어 이익을 아직 몰라요.', '성수점은 지난달보다 128만원 덜 남겼어요.']);
  });
  it('전체 카드: 모두 적자면 가장 많이 남겼다고 하지 않고, 진행 중인 달은 줄어든 매장을 말하지 않는다', () => {
    const loss = [sc('a', '연남점', cell(1_000_000, -72_000), yn.previous), sc('b', '성수점', cell(1_000_000, -100_000), ss.previous)];
    expect(totalSentences(loss, cell(2_000_000, -172_000), '지난달').map(text)).toEqual(['연남점은 지난달보다 587만원 덜 남겼어요.']);
    expect(totalSentences([yn, ss], cell(1, 9_150_000), '지난달', true).map(text)).toEqual(['연남점이 613만원으로 가장 많이 남겼어요.']);
  });
  it('진행 중인 이번 달은 지난달 한 달 전체와 비교하지 않는다', () => {
    expect(text(compareLine(cell(1, 100_000), cell(1, 5_000_000), '지난달', true))).toBe('이번 달이 끝나면 지난달과 비교해요');
    expect(storeSentences(cell(1_000_000, 100_000), cell(1, 5_000_000), '지난달', '12월', 0, true).map(text)).toEqual(['매출 100만원 중 10%가 남았어요.']);
  });
  it('전체 카드: 매장이 하나면 남은 비율로 안내한다', () => {
    const stores = [sc('a', '연남점', cell(1_000_000, 250_000), cell(0, null))];
    expect(totalSentences(stores, cell(1_000_000, 250_000), '지난달').map(text)).toEqual(['매출 100만원 중 25%가 남았어요.']);
  });
  it('매장 카드: 매출과 이익 변화, 3달 넘게 늘면 한 줄 더', () => {
    const lines = storeSentences(cell(30_000_000, 3_020_000), cell(32_400_000, 4_300_000), '지난달', '11월', 4).map(text);
    expect(lines).toEqual(['지난달보다 매출이 240만원 줄고 이익은 128만원 줄었어요.', '4달 연속 이익이 늘고 있어요.']);
    expect(storeSentences(cell(1, null), cell(1, 1), '지난달', '11월', 5).map(text)).toEqual(['급여 명세를 확인할 직원이 있어 이익을 아직 몰라요.']);
    expect(storeSentences(cell(0, null), cell(1, 1), '지난달', '11월', 0).map(text)).toEqual(['11월에는 매출 기록이 없어요.']);
    expect(storeSentences(cell(1_000_000, -72_000), cell(0, null), '지난달', '11월', 0).map(text)).toEqual(['매출보다 쓴 돈이 7.2만원 많았어요.']);
  });
  it('연속 증가는 모르는 달에서 끊는다', () => {
    expect(profitStreak([cell(1, 1), cell(1, 2), cell(1, 3), cell(1, 4)])).toBe(3);
    expect(profitStreak([cell(1, 1), cell(1, null), cell(1, 3), cell(1, 4)])).toBe(1);
  });
  it('만원 단위 짧은 금액', () => {
    expect(manWon(6_130_000)).toBe('613만원');
    expect(manWon(-453_000)).toBe('−45.3만원');
  });
});

describe('화면 자료', () => {
  it('전체 카드 막대 = 매장 합계, 인건비 모르는 매장을 따로 모은다', () => {
    const grid: SummaryGrid = { a: {}, b: {} };
    for (let m = 6; m <= 11; m++) {
      const month = `2026-${String(m).padStart(2, '0')}`;
      grid.a[month] = { revenue: 1_000_000, profit: m * 10_000 };
      grid.b[month] = { revenue: 2_000_000, profit: m === 11 ? null : 50_000 };
    }
    const view = buildDashboardView(grid, [{ id: 'a', name: '연남점' }, { id: 'b', name: '망원점' }], { kind: 'month', month: '2026-11' }, '2026-12');
    expect(view.pages.map(page => page.name)).toEqual(['전체 매장', '연남점', '망원점']);
    expect(view.pages[0].bars[4].cell.profit).toBe(150_000);
    expect(view.pages[0].cell.profit).toBeNull();
    expect(view.unknownLabor.map(store => store.id)).toEqual(['b']);
    expect(view.pages[1].sentences.map(text)).toContain('5달 연속 이익이 늘고 있어요.');
    expect(view.trendRows[0].cells).toHaveLength(6);
    expect(view.unknownMonth).toBe('2026-11');
  });
  it('전체 합계 비교는 두 달 다 기록 있는 매장끼리, 뺀 매장을 밝힌다', () => {
    const grid: SummaryGrid = {
      a: { '2026-10': { revenue: 1, profit: 5_000_000 }, '2026-11': { revenue: 1, profit: 5_000_000 } },
      b: { '2026-10': { revenue: 0, profit: 0 }, '2026-11': { revenue: 1, profit: 1_000_000 } },
    };
    const view = buildDashboardView(grid, [{ id: 'a', name: '연남점' }, { id: 'b', name: '합정점' }], { kind: 'month', month: '2026-11' }, '2026-12');
    expect(view.pages[0].cell.profit).toBe(6_000_000);
    expect(text(view.pages[0].comparison)).toBe('지난달과 비슷해요 · 합정점 빼고 비교');
  });
  it('연도별 올해는 작년 1월~이번 달과 비교한다(작년 12월은 빼고)', () => {
    const grid: SummaryGrid = { a: {} };
    for (let m = 1; m <= 12; m++) grid.a[`2025-${String(m).padStart(2, '0')}`] = { revenue: 1, profit: m === 12 ? 90_000_000 : 1_000_000 };
    for (let m = 1; m <= 11; m++) grid.a[`2026-${String(m).padStart(2, '0')}`] = { revenue: 1, profit: 1_100_000 };
    const view = buildDashboardView(grid, [{ id: 'a', name: '연남점' }], { kind: 'year', year: 2026 }, '2026-11');
    expect(view.pages[1].cell.profit).toBe(12_100_000);
    // 진행 중인 11월은 양쪽에서 빼고 1~10월끼리 비교: 1,100만 − 1,000만
    expect(text(view.pages[1].comparison)).toBe('작년 같은 기간(1~10월)보다 100만원 늘었어요');
    expect(view.pages[1].bars[1].cell.profit).toBe(101_000_000);
  });
  it('1월에 연도별 올해를 보면 아직 비교하지 않는다', () => {
    const grid: SummaryGrid = { a: { '2026-01': { revenue: 1_000_000, profit: 900_000 }, '2027-01': { revenue: 1_000_000, profit: 100_000 } } };
    const view = buildDashboardView(grid, [{ id: 'a', name: '연남점' }], { kind: 'year', year: 2027 }, '2027-01');
    expect(text(view.pages[1].comparison)).toBe('이번 달이 끝나면 작년 같은 기간과 비교해요');
    expect(view.pages[1].sentences.map(text)).toEqual(['매출 100만원 중 10%가 남았어요.']);
    expect(periodName({ kind: 'year', year: 2027 }, '2027-01')).toBe('2027년(1월)');
  });
  it('올해 이익을 모르면(이번 달만 몰라도) 비교 줄도 숫자로 내지 않는다', () => {
    const grid: SummaryGrid = { a: {}, b: {} };
    for (let m = 1; m <= 11; m++) {
      const key = String(m).padStart(2, '0');
      grid.a[`2025-${key}`] = { revenue: 1, profit: 1_000_000 }; grid.b[`2025-${key}`] = { revenue: 1, profit: 2_000_000 };
      grid.a[`2026-${key}`] = { revenue: 1, profit: m === 11 ? null : 1_100_000 }; grid.b[`2026-${key}`] = { revenue: 1, profit: 1_000_000 };
    }
    const view = buildDashboardView(grid, [{ id: 'a', name: '연남점' }, { id: 'b', name: '망원점' }], { kind: 'year', year: 2026 }, '2026-11');
    expect(text(view.pages[1].comparison)).toBe('급여 명세를 다 쓰면 작년 같은 기간(1~10월)과 비교해요');
    expect(text(view.pages[0].comparison)).toBe('급여 명세를 다 쓰면 작년 같은 기간(1~10월)과 비교해요');
    expect(view.pages[0].sentences.map(text)).toEqual(['급여 명세를 확인할 매장이 있어 이익을 아직 몰라요.', '망원점은 작년 같은 기간(1~10월)보다 1,000만원 덜 남겼어요.']);
  });
  it('지난 해 연도별은 12달 전체끼리 비교한다', () => {
    const grid: SummaryGrid = { a: {} };
    for (let m = 1; m <= 12; m++) {
      grid.a[`2024-${String(m).padStart(2, '0')}`] = { revenue: 1, profit: 1_000_000 };
      grid.a[`2025-${String(m).padStart(2, '0')}`] = { revenue: 1, profit: 1_100_000 };
    }
    const view = buildDashboardView(grid, [{ id: 'a', name: '연남점' }], { kind: 'year', year: 2025 }, '2026-11');
    expect(text(view.pages[1].comparison)).toBe('작년보다 120만원 늘었어요');
  });
});
