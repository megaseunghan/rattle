import { notifyManager } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
beforeAll(() => { notifyManager.setNotifyFunction(callback => { act(() => callback()); }); });
afterAll(() => { notifyManager.setNotifyFunction(callback => callback()); });
import { clearQueryData } from '../../lib/query/client';
import ProfitLossScreen from '../../app/profit-loss';

let mockSwipeEnd: ((event: { translationX: number }) => void) | null = null;
jest.mock('react-native-gesture-handler', () => {
  const pan: Record<string, unknown> = {};
  for (const name of ['activeOffsetX', 'failOffsetY', 'maxPointers']) pan[name] = () => pan;
  pan.onEnd = (callback: (event: { translationX: number }) => void) => { mockSwipeEnd = callback; return pan; };
  return { Gesture: { Pan: () => pan }, GestureDetector: ({ children }: { children: unknown }) => children };
});
jest.mock('react-native-worklets', () => ({ scheduleOnRN: (callback: (...args: unknown[]) => void, ...args: unknown[]) => callback(...args) }));

const mockLoad = jest.fn();
const mockTimeline = jest.fn();
const mockOpenSection = jest.fn();
let mockRole = 'admin';
let mockManagementCapability: boolean | null = null;
let mockStore = { id: 'a', name: '연남점', closing_time: '23:00', created_at: '2025-01-01T00:00:00Z' };
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({ router: { back: jest.fn(), push: jest.fn(), canGoBack: () => true, replace: jest.fn() }, useLocalSearchParams: () => mockParams }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ currentRole: mockRole, canManageStore: mockManagementCapability ?? mockRole === 'admin', store: mockStore }) }));
jest.mock('../../lib/hooks/useNotifications', () => ({ useNotifications: () => ({ unreadCount: 0 }) }));
jest.mock('../../lib/navigation/sections', () => ({ openSection: (...args: unknown[]) => mockOpenSection(...args) }));
jest.mock('../../lib/services/profitLoss', () => ({ getYearlyProfitLoss: (...args: unknown[]) => mockLoad(...args) }));
jest.mock('../../lib/services/homeFinancialTimeline', () => ({ getHomeFinancialTimeline: (...args: unknown[]) => mockTimeline(...args) }));
jest.mock('../../lib/services/recurringFixedExpenses', () => ({
  getEffectiveExpenseRows: jest.fn(async () => []), getRecurringFixedExpenses: jest.fn(async () => ({ rules: [] })),
}));
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }),
}));

const NOW = new Date('2026-01-20T12:00:00+09:00');
function detail(amount: number, overrides: Record<string, unknown> = {}) {
  return {
    yearMonth: '2026-01', revenue: amount, cardRevenue: amount, cashRevenue: 0, grossProfit: amount, purchaseCost: 0,
    purchaseByCategory: {}, fixedExpense: 0, variableExpense: 0, utilitiesExpense: 0, maintenanceExpense: 0, marketingExpense: 0, otherExpense: 0,
    cardFeeExpense: 0, regularGross: 0, regularWithholding: 0, partTimeGross: 0, partTimeWithholding: 0, dailyLaborGross: 0,
    operatingProfit: amount, laborCost: 0, employerInsurance: 0, taxReserve: 0, netProfit: amount,
    hasRevenueRecords: true, manualRevenue: { cardRevenue: 0, cashRevenue: 0, total: 0 }, purchaseByCategorySupplier: {},
    regularHeadcount: 0, partTimeHeadcount: 0, ...overrides,
  };
}
const annual = (amount: number, overrides: Record<string, unknown> = {}) => [{ month: 1, data: detail(amount, overrides) }];

beforeEach(async () => {
  jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  await act(async () => { await clearQueryData(); });
  jest.clearAllMocks();
  mockRole = 'admin'; mockManagementCapability = null; mockParams = {};
  mockStore = { id: 'a', name: '연남점', closing_time: '23:00', created_at: '2025-01-01T00:00:00Z' };
  mockTimeline.mockResolvedValue({ current: [], previous: [] });
});
afterEach(async () => { await act(async () => { await clearQueryData(); }); jest.useRealTimers(); });

it('일반 직원에게 전체 손익을 조회하지 않는다', () => {
  mockRole = 'member';
  render(<ProfitLossScreen />);
  expect(screen.getByText('관리자만 확인할 수 있어요.')).toBeTruthy();
  expect(mockLoad).not.toHaveBeenCalled();
});

it('이전 역할 값이 관리자여도 현재 관리 권한이 없으면 손익을 조회하지 않는다', () => {
  mockManagementCapability = false;
  render(<ProfitLossScreen />);
  expect(screen.getByText('관리자만 확인할 수 있어요.')).toBeTruthy();
  expect(mockLoad).not.toHaveBeenCalled();
});

it('조회 실패를 처리하고 내부 오류 대신 재시도 안내를 제공한다', async () => {
  mockLoad.mockRejectedValueOnce(new Error('Gateway Timeout')).mockResolvedValueOnce(annual(123456));
  render(<ProfitLossScreen />);
  await waitFor(() => expect(screen.getByText('손익을 불러오지 못했어요.')).toBeTruthy());
  expect(screen.queryByText('Gateway Timeout')).toBeNull();
  fireEvent.press(screen.getByText('다시 시도'));
  await waitFor(() => expect(screen.getByText('이익 계산')).toBeTruthy());
  expect(mockLoad).toHaveBeenCalledTimes(2);
});

it('매장이 바뀐 후에는 이전 매장의 늦은 조회 결과를 표시하지 않는다', async () => {
  let done!: (value: unknown) => void;
  mockLoad.mockImplementationOnce(() => new Promise(resolve => { done = resolve; })).mockResolvedValueOnce(annual(222222));
  const { rerender } = render(<ProfitLossScreen />);
  mockStore = { ...mockStore, id: 'b' };
  rerender(<ProfitLossScreen />);
  await waitFor(() => expect(screen.getAllByText('222,222원').length).toBeGreaterThan(0));
  await act(async () => { done(annual(111111)); });
  expect(screen.queryByText('111,111원')).toBeNull();
});

it('같은 매장에 다시 진입하면 신선한 상세 손익 캐시를 사용한다', async () => {
  mockLoad.mockResolvedValue(annual(333333));
  const first = render(<ProfitLossScreen />);
  await waitFor(() => expect(screen.getAllByText('333,333원').length).toBeGreaterThan(0));
  first.unmount();
  render(<ProfitLossScreen />);
  expect(screen.getAllByText('333,333원').length).toBeGreaterThan(0);
  expect(mockLoad).toHaveBeenCalledTimes(1);
});

it('인건비를 모르는 달은 이익을 0원이나 정상 금액으로 보이지 않고 인건비 확인으로 보낸다', async () => {
  mockLoad.mockResolvedValue(annual(123456, { operatingProfit: null, laborCost: null, missingWageEmployeeIds: ['e1'] }));
  render(<ProfitLossScreen />);
  await waitFor(() => expect(screen.getAllByText('확인 필요').length).toBeGreaterThan(0));
  expect(screen.getByText('급여 명세나 조건이 없는 직원이 1명 있어 인건비와 이익을 아직 몰라요')).toBeTruthy();
  fireEvent.press(screen.getByText('확인하기'));
  expect(mockOpenSection).toHaveBeenCalledWith('payroll', '2026-01');
});

it('매출 기록이 없는 달은 매출 기록 없음과 매출 적기를 보인다', async () => {
  mockLoad.mockResolvedValue(annual(0, { hasRevenueRecords: false, operatingProfit: -50000 }));
  render(<ProfitLossScreen />);
  await waitFor(() => expect(screen.getAllByText('매출 기록 없음').length).toBeGreaterThan(0));
  expect(screen.queryByText('−50,000원')).toBeNull();
  fireEvent.press(screen.getByText('매출 적기'));
  expect(mockOpenSection).toHaveBeenCalledWith('sales', '2026-01');
});

it('영업이익·인건비 탭은 월로만 보고, 매출 탭은 일 단위로 바꿀 수 있다', async () => {
  mockLoad.mockResolvedValue(annual(100000));
  render(<ProfitLossScreen />);
  await waitFor(() => expect(screen.getByText('이익 계산')).toBeTruthy());
  expect(screen.getByRole('tab', { name: '일, 영업이익은 월로만 봐요' })).toBeDisabled();
  fireEvent.press(screen.getByRole('tab', { name: '매출' }));
  expect(screen.getByText('매출 나눠 보기')).toBeTruthy();
  fireEvent.press(screen.getByRole('tab', { name: '일' }));
  await waitFor(() => expect(mockTimeline).toHaveBeenCalledTimes(2));
});

it('손익계산서 시트를 열고 ?yearMonth로 들어오면 그 달 시트를 한 번 연다', async () => {
  mockParams = { yearMonth: '2026-01' };
  mockLoad.mockResolvedValue(annual(123456));
  render(<ProfitLossScreen />);
  await waitFor(() => expect(screen.getByText('5. 영업이익')).toBeTruthy());
  fireEvent.press(screen.getAllByRole('button', { name: '닫기' })[0]);
  await waitFor(() => expect(screen.queryByText('5. 영업이익')).toBeNull());
  fireEvent.press(screen.getByRole('button', { name: '1월 손익계산서 보기' }));
  expect(screen.getByText('5. 영업이익')).toBeTruthy();
});

it('손익계산서 4. 비용에 기타가 합계 한 줄로 보인다(이름별로 풀지 않는다)', async () => {
  mockParams = { yearMonth: '2026-01' };
  mockLoad.mockResolvedValue(annual(5_000_000, { otherExpense: 634_000, variableExpense: 634_000, operatingProfit: 4_366_000, netProfit: 4_366_000 }));
  render(<ProfitLossScreen />);
  await waitFor(() => expect(screen.getByText('5. 영업이익')).toBeTruthy());
  expect(screen.getByLabelText('기타 634,000원')).toBeTruthy();
  expect(screen.getByLabelText('비용 634,000원')).toBeTruthy();
});

it('카드 영역을 왼쪽으로 충분히 밀면 다음 항목 탭으로 바뀌고, 짧게 밀면 그대로다', async () => {
  mockLoad.mockResolvedValue(annual(100000));
  render(<ProfitLossScreen />);
  await waitFor(() => expect(screen.getByText('이익 계산')).toBeTruthy());
  act(() => mockSwipeEnd?.({ translationX: -30 }));
  expect(screen.getByText('이익 계산')).toBeTruthy();
  act(() => mockSwipeEnd?.({ translationX: -80 }));
  expect(screen.getByText('매출 나눠 보기')).toBeTruthy();
  act(() => mockSwipeEnd?.({ translationX: 80 }));
  expect(screen.getByText('이익 계산')).toBeTruthy();
});

it('일별 자료를 못 받으면 막대 칸이 계속 불러오는 중으로 남지 않고 안내한다', async () => {
  mockLoad.mockResolvedValue(annual(100000));
  mockTimeline.mockRejectedValue(new Error('timeout'));
  render(<ProfitLossScreen />);
  await waitFor(() => expect(screen.getByText('이익 계산')).toBeTruthy());
  fireEvent.press(screen.getByRole('tab', { name: '매출' }));
  fireEvent.press(screen.getByRole('tab', { name: '일' }));
  await waitFor(() => expect(screen.getByTestId('pl-hero-empty')).toHaveTextContent('막대를 그릴 자료가 없어요'));
  expect(screen.getByText('일별 자료를 불러오지 못했어요')).toBeTruthy();
});

it('?yearMonth 달의 자료가 오기 전에 다른 달로 옮기면 손익계산서를 나중에 저절로 열지 않는다', async () => {
  mockParams = { yearMonth: '2026-01' };
  const pending = new Map<number, (value: unknown) => void>();
  mockLoad.mockImplementation((_store: string, year: number) => new Promise(resolve => { pending.set(year, resolve); }));
  render(<ProfitLossScreen />);
  await waitFor(() => expect(pending.has(2026)).toBe(true));
  fireEvent.press(screen.getByRole('button', { name: '이전 달' }));
  await waitFor(() => expect(pending.has(2025)).toBe(true));
  await act(async () => { pending.get(2025)!([{ month: 12, data: detail(1000, { yearMonth: '2025-12' }) }]); });
  fireEvent.press(screen.getByRole('button', { name: '다음 달' }));
  await act(async () => { pending.get(2026)!(annual(123456)); });
  await waitFor(() => expect(screen.getByText('이익 계산')).toBeTruthy());
  expect(screen.queryByText('5. 영업이익')).toBeNull();
});
