import { notifyManager } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
beforeAll(() => { notifyManager.setNotifyFunction(callback => { act(() => callback()); }); });
afterAll(() => { notifyManager.setNotifyFunction(callback => callback()); });
import { clearQueryData } from '../../lib/query/client';
import { AdminDashboardScreen } from '../../app/admin/index';

type Store = { id: string; name: string; owner_id: string; closing_time: string };
const mockGrid = jest.fn();
const mockSelectStoreScope = jest.fn(async () => {});
const mockSetHomeMode = jest.fn();
const mockSwitchStore = jest.fn(async () => {});
const mockPush = jest.fn();
let mockOwner = true;
let mockStores: Store[] = [];
let mockMonth = '2026-11';
const mockSetMonth = jest.fn((month: string) => { mockMonth = month; });

jest.mock('expo-router', () => ({ router: { push: (...args: unknown[]) => mockPush(...args), replace: jest.fn() } }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({
  user: { id: 'owner' }, stores: mockStores, canViewOwnerDashboard: mockOwner, devPreviewMode: 'self', switchStore: mockSwitchStore,
}) }));
jest.mock('../../lib/contexts/TabPagerContext', () => {
  const { createContext } = jest.requireActual('react');
  return {
    TabPagerContext: createContext(null),
    useTabPager: () => ({ selectStoreScope: mockSelectStoreScope, selectedMonth: mockMonth, setSelectedMonth: mockSetMonth, setHomeMode: mockSetHomeMode }),
  };
});
jest.mock('../../lib/services/adminDashboard', () => ({ getMultiStoreMonthGrid: (...args: unknown[]) => mockGrid(...args) }));

const NOW = new Date('2026-11-20T12:00:00+09:00');
const store = (id: string, name: string): Store => ({ id, name, owner_id: 'owner', closing_time: '23:00' });

function gridFor(stores: Store[], months: string[], profit: (storeId: string, month: string) => number | null, revenue = () => 10_000_000) {
  return Object.fromEntries(stores.map(s => [s.id, Object.fromEntries(months.map(month => [month, { revenue: revenue(), profit: profit(s.id, month) }]))]));
}

beforeEach(async () => {
  jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  await act(async () => { await clearQueryData(); });
  jest.clearAllMocks();
  mockOwner = true; mockMonth = '2026-11';
  mockStores = [store('a', '연남점'), store('b', '망원점')];
  mockGrid.mockImplementation(async (stores: Store[], months: string[]) => gridFor(stores, months, (id, month) => (id === 'a' ? 6_000_000 : 4_000_000) + Number(month.slice(5)) * 10_000));
});
afterEach(async () => { await act(async () => { await clearQueryData(); }); jest.useRealTimers(); });

async function rendered(total = '10,220,000원') {
  const view = render(<AdminDashboardScreen embedded />);
  await waitFor(() => expect(screen.getByText(total)).toBeTruthy());
  return view;
}

it('진행 중인 이번 달은 지난달 한 달 전체와 비교하지 않는다', async () => {
  await rendered();
  expect(within(screen.getByTestId('store-card-all')).getByText('이번 달이 끝나면 지난달과 비교해요')).toBeTruthy();
  expect(screen.queryByText(/지난달보다/)).toBeNull();
});

it('지난 달은 전체 카드에 매장 합계·지난달 비교·글 안내, 아래 매장별 추이를 보인다', async () => {
  mockMonth = '2026-10';
  await rendered('10,200,000원');
  expect(within(screen.getByTestId('store-card-all')).getByText('지난달보다 2만원 늘었어요')).toBeTruthy();
  expect(screen.getByText('연남점이 610만원으로 가장 많이 남겼어요.')).toBeTruthy();
  expect(screen.getByText('매장별 추이')).toBeTruthy();
  expect(screen.getByLabelText('연남점 610만원, 카드로 넘기기')).toBeTruthy();
  // 칩·원형 차트·근무표·청소 칸이 없다.
  expect(screen.queryByText('이번 주 청소 진행률')).toBeNull();
  expect(screen.queryByLabelText('전체 매장 영업이익')).toBeNull();
  const months = mockGrid.mock.calls[0][1] as string[];
  expect(months).toEqual(['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10']);
});

it('추이 줄을 누르면 그 매장 카드로 넘어가고 손익 자세히·매장 홈 바로 가기가 생긴다', async () => {
  await rendered();
  expect(screen.queryByText('망원점 홈으로 가기')).toBeNull();
  fireEvent.press(screen.getByLabelText('망원점 411만원, 카드로 넘기기'));
  expect(screen.getByLabelText('망원점').props.accessibilityState.selected).toBe(true);
  fireEvent.press(screen.getByLabelText('망원점 홈으로 가기'));
  expect(mockSelectStoreScope).toHaveBeenCalledWith('b', 'home');
  await act(async () => { fireEvent.press(screen.getByLabelText('망원점 손익 자세히 보기')); });
  expect(mockSwitchStore).toHaveBeenCalledWith('b');
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/profit-loss', params: { yearMonth: '2026-11' } });
});

it('인건비를 모르는 매장이 있으면 합계는 확인 필요, 확인하기는 그 매장 인건비로 간다', async () => {
  mockGrid.mockImplementation(async (stores: Store[], months: string[]) => gridFor(stores, months, (id, month) => id === 'b' && month === '2026-11' ? null : 1_000_000));
  render(<AdminDashboardScreen embedded />);
  await waitFor(() => expect(screen.getByText('망원점은 11월 급여 명세를 확인할 직원이 있어 인건비와 이익을 아직 몰라요')).toBeTruthy());
  expect(within(screen.getByTestId('store-card-all')).getByText('확인 필요')).toBeTruthy();
  expect(within(screen.getByTestId('store-card-all')).queryByText('0원')).toBeNull();
  fireEvent.press(screen.getByText('확인하기'));
  expect(mockSelectStoreScope).toHaveBeenCalledWith('b', 'payroll');
});

it('연도별은 올해를 작년 같은 기간(1~11월)과 비교하고 작년 12월은 뺀다', async () => {
  // 작년 12월만 크게 두어, 12달 전체와 비교하면 금액이 크게 달라지게 한다.
  mockGrid.mockImplementation(async (stores: Store[], months: string[]) => gridFor(stores, months, (_id, month) => month === '2025-12' ? 90_000_000 : month.startsWith('2026') ? 1_100_000 : 1_000_000));
  await rendered('2,200,000원');
  fireEvent.press(screen.getByLabelText('연도별'));
  await waitFor(() => expect(within(screen.getByTestId('store-card-all')).getByText('24,200,000원')).toBeTruthy());
  // 진행 중인 11월은 빼고 1~10월끼리: 2,200만 − 2,000만
  expect(within(screen.getByTestId('store-card-all')).getByText('200만원 늘었어요')).toBeTruthy();
  expect(within(screen.getByTestId('store-card-all')).getByText('작년 같은 기간(1~10월)보다 ')).toBeTruthy();
  expect(screen.getByLabelText('다음 기간').props.accessibilityState.disabled).toBe(true);
});

it('카드를 손으로 넘기면 그 매장의 바로 가기가 나온다', async () => {
  await rendered();
  const carousel = screen.getByTestId('store-carousel');
  fireEvent(carousel, 'layout', { nativeEvent: { layout: { width: 335, height: 300 } } });
  fireEvent.scroll(carousel, { nativeEvent: { contentOffset: { x: 670, y: 0 }, contentSize: { width: 1005, height: 300 }, layoutMeasurement: { width: 335, height: 300 } } });
  expect(screen.getByLabelText('망원점 홈으로 가기')).toBeTruthy();
  expect(screen.queryByLabelText('연남점 홈으로 가기')).toBeNull();
});

it('서버가 권한을 거절하면 기록 없음 대신 권한 안내와 다시 불러오기를 보인다', async () => {
  mockGrid.mockRejectedValue({ code: '42501', message: 'permission denied' });
  render(<AdminDashboardScreen embedded />);
  await waitFor(() => expect(screen.getByText('전체 매장 손익은 사장님만 볼 수 있어요')).toBeTruthy());
  expect(screen.queryByText('기록 없음')).toBeNull();
  mockGrid.mockImplementation(async (stores: Store[], months: string[]) => gridFor(stores, months, () => 1_000_000));
  await act(async () => { fireEvent.press(screen.getByText('다시 불러오기')); });
  await waitFor(() => expect(within(screen.getByTestId('store-card-all')).getByText('2,000,000원')).toBeTruthy());
});

it('세션이 만료돼 거절되면 권한 안내가 아니라 다시 불러오기를 보인다', async () => {
  mockGrid.mockRejectedValue({ code: 'PGRST303', message: 'JWT expired' });
  render(<AdminDashboardScreen embedded />);
  await waitFor(() => expect(screen.getByText('매장 손익을 불러오지 못했어요')).toBeTruthy());
  expect(screen.queryByText('전체 매장 손익은 사장님만 볼 수 있어요')).toBeNull();
});

it('지난 달에 새로 연 매장은 합계 비교에서 빼고 그 사실을 밝힌다', async () => {
  mockMonth = '2026-10';
  mockGrid.mockImplementation(async (stores: Store[], months: string[]) => Object.fromEntries(stores.map(s => [s.id, Object.fromEntries(months.map(month => [month,
    s.id === 'b' && month < '2026-10' ? { revenue: 0, profit: 0 } : { revenue: 5_000_000, profit: 1_000_000 }]))])));
  render(<AdminDashboardScreen embedded />);
  await waitFor(() => expect(within(screen.getByTestId('store-card-all')).getByText('2,000,000원')).toBeTruthy());
  expect(within(screen.getByTestId('store-card-all')).getByText(' · 망원점 빼고 비교')).toBeTruthy();
  expect(within(screen.getByTestId('store-card-all')).getByText('지난달과 비슷해요')).toBeTruthy();
});

it('연도별 인건비 안내의 월별로 보기는 인건비를 모르는 달로 간다', async () => {
  mockGrid.mockImplementation(async (stores: Store[], months: string[]) => gridFor(stores, months, (id, month) => id === 'b' && month === '2026-03' ? null : 1_000_000));
  await rendered('2,000,000원');
  fireEvent.press(screen.getByLabelText('연도별'));
  await waitFor(() => expect(screen.getByText('월별로 보기')).toBeTruthy());
  fireEvent.press(screen.getByText('월별로 보기'));
  expect(mockSetMonth).toHaveBeenCalledWith('2026-03');
});

it('매장 목록이 바뀌면 첫 카드로 돌아가 다른 매장 바로 가기를 보이지 않는다', async () => {
  const view = await rendered();
  fireEvent.press(screen.getByLabelText('망원점 411만원, 카드로 넘기기'));
  expect(screen.getByLabelText('망원점 홈으로 가기')).toBeTruthy();
  mockStores = [store('a', '연남점'), store('c', '합정점')];
  view.rerender(<AdminDashboardScreen embedded />);
  expect(screen.queryByLabelText('합정점 홈으로 가기')).toBeNull();
  expect(screen.queryByLabelText('망원점 홈으로 가기')).toBeNull();
});

it('이번 달 뒤로는 못 가고 이전 달로는 간다', async () => {
  await rendered();
  expect(screen.getByLabelText('다음 기간').props.accessibilityState.disabled).toBe(true);
  fireEvent.press(screen.getByLabelText('이전 기간'));
  expect(mockSetMonth).toHaveBeenCalledWith('2026-10');
});

it('매출 기록이 없는 매장은 기록 없음으로 쓰고 합계에서 뺀다', async () => {
  mockGrid.mockImplementation(async (stores: Store[], months: string[]) => Object.fromEntries(stores.map(s => [s.id, Object.fromEntries(months.map(month => [month,
    s.id === 'b' && month === '2026-11' ? { revenue: 0, profit: -3_040_000 } : { revenue: 5_000_000, profit: 1_000_000 }]))])));
  render(<AdminDashboardScreen embedded />);
  await waitFor(() => expect(within(screen.getByTestId('store-card-all')).getByText('1,000,000원')).toBeTruthy());
  expect(screen.getByLabelText('망원점 기록 없음, 카드로 넘기기')).toBeTruthy();
  expect(within(screen.getByTestId('store-card-b')).getByText('11월에는 매출 기록이 없어요.')).toBeTruthy();
});

it('매장이 6곳 이상이면 점 대신 카드 머리의 숫자로만 위치를 보인다', async () => {
  mockStores = ['가', '나', '다', '라', '마', '바'].map((name, i) => store(String(i), `${name}점`));
  render(<AdminDashboardScreen embedded />);
  await waitFor(() => expect(screen.getByText('1 / 7')).toBeTruthy());
  expect(screen.queryByLabelText('매장 고르기')).toBeNull();
});

it('불러오지 못하면 다시 불러오기를 보인다', async () => {
  mockGrid.mockRejectedValue(new Error('network'));
  render(<AdminDashboardScreen embedded />);
  await waitFor(() => expect(screen.getByText('매장 손익을 불러오지 못했어요')).toBeTruthy());
  mockGrid.mockImplementation(async (stores: Store[], months: string[]) => gridFor(stores, months, () => 1_000_000));
  await act(async () => { fireEvent.press(screen.getByText('다시 불러오기')); });
  await waitFor(() => expect(within(screen.getByTestId('store-card-all')).getByText('2,000,000원')).toBeTruthy());
});

it('사장님이 아니면 손익을 부르지 않고 매장 홈으로 가기를 보인다', () => {
  mockOwner = false;
  render(<AdminDashboardScreen embedded />);
  expect(screen.getByText('전체 매장 손익은 사장님만 볼 수 있어요')).toBeTruthy();
  fireEvent.press(screen.getByText('매장 홈으로 가기'));
  expect(mockSetHomeMode).toHaveBeenCalledWith('store');
  expect(mockGrid).not.toHaveBeenCalled();
});
