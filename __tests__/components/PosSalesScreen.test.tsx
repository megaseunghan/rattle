import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { ScrollView } from 'react-native';
import { PosScreen } from '../../app/pos';
import { queryClient } from '../../lib/query';
import { kstDate, shiftMonth } from '../../lib/work/dates';

// 매출 달력(S25 B안) 화면 단위: 역할 → 하루 시트 편집 여부, POS 첫 진입 불러오는 중, 달 바꾸기 요청 범위.
let mockAuth: Record<string, unknown> = {};
let mockMerchant: string | null = null;
let mockSummaries: unknown[] = [];
const mockFetch = jest.fn();
const mockSales = { sales: [], loading: false, ready: true, refreshing: false, error: null, actionError: null, removingId: null,
  refetch: jest.fn().mockResolvedValue(undefined), remove: jest.fn() };
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, useFocusEffect: jest.fn(),
  useNavigation: () => ({ addListener: () => () => {}, dispatch: jest.fn() }) }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => mockAuth }));
jest.mock('../../lib/contexts/TabPagerContext', () => ({ TabPagerContext: require('react').createContext(null) }));
jest.mock('../../lib/hooks/useManualSales', () => ({ useManualSales: () => mockSales }));
jest.mock('../../lib/hooks/useTossSync', () => ({ useTossSync: () => ({ lastSyncAt: null, loadTodaySales: jest.fn().mockResolvedValue(undefined),
  syncByMonth: jest.fn().mockResolvedValue(undefined), autoSyncing: false, autoSyncRecent: jest.fn().mockResolvedValue(undefined) }) }));
jest.mock('../../lib/hooks/usePosAnalytics', () => ({ usePosAnalytics: () => ({ summaries: mockSummaries, loadingSummaries: false, fetchSummariesByRange: mockFetch }) }));
jest.mock('../../lib/services/posAnalytics', () => ({ getDailySummariesByRange: jest.fn(),
  getBusinessDayRange: (date: string) => ({ from: `${date}T00:00:00.000Z`, to: `${date}T23:59:59.000Z` }),
  getAutoSyncRange: () => ({ from: '2026-11-17T14:00:00Z', to: '2026-11-18T14:00:00Z' }) }));
jest.mock('../../lib/services/stores', () => ({ getStoreDetails: async () => ({ toss_merchant_id: mockMerchant, closing_time: '23:00' }) }));
jest.mock('../../lib/components/GlassBackdrop', () => ({ GlassBackdrop: () => null }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: ({ children }: any) => children, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../../lib/components/ui/TitledSheet', () => ({ TitledSheet: ({ visible, title, children }: any) => {
  const { Text, View } = require('react-native');
  return visible ? <View testID="day-sheet"><Text>{title}</Text>{children}</View> : null;
} }));

const today = kstDate();
const month = today.slice(0, 7);

beforeEach(() => {
  queryClient.clear(); jest.clearAllMocks();
  mockMerchant = null; mockSummaries = [];
  mockFetch.mockResolvedValue(undefined);
  mockAuth = { store: { id: 'store', closing_time: '23:00', toss_merchant_id: null, created_at: '2020-01-01T00:00:00Z' }, devPreviewMode: 'self' };
});

async function openToday() {
  render(<PosScreen />);
  await waitFor(() => expect(screen.getByTestId('manual-sales')).toBeTruthy());
  fireEvent.press(screen.getByRole('button', { name: new RegExp(`${Number(month.slice(5, 7))}월 ${Number(today.slice(8, 10))}일 오늘`) }));
}

describe('역할별 하루 시트', () => {
  it('파트타이머는 보기만 한다', async () => {
    mockAuth = { ...mockAuth, canManageStore: false, storeRole: 'part_timer' };
    await openToday();
    expect(screen.getByText('아직 입력 전이에요')).toBeTruthy();
    expect(screen.queryByLabelText('카드 금액, 원')).toBeNull();
  });

  it('정규직 직원은 입력한다', async () => {
    mockAuth = { ...mockAuth, canManageStore: false, storeRole: 'employee' };
    await openToday();
    expect(screen.getByLabelText('카드 금액, 원')).toBeTruthy();
    expect(within(screen.getByTestId('day-sheet')).getByText('매출 입력하기')).toBeTruthy();
  });

  it('점장(관리 권한)은 입력한다', async () => {
    mockAuth = { ...mockAuth, canManageStore: true, storeRole: 'manager' };
    await openToday();
    expect(screen.getByLabelText('카드 금액, 원')).toBeTruthy();
  });

  it('하루 시트를 품은 화면 스크롤은 키보드가 떠 있어도 시트 안 첫 터치를 가로채지 않는다(실기기 2026-12-02)', async () => {
    mockAuth = { ...mockAuth, canManageStore: true, storeRole: 'owner' };
    await openToday();
    const holders = screen.UNSAFE_getAllByType(ScrollView).filter(view => within(view).queryByTestId('day-sheet'));
    expect(holders.length).toBeGreaterThan(0);
    for (const holder of holders) expect(holder.props.keyboardShouldPersistTaps).toBe('handled');
  });

  it('파트타이머에게는 빈 달 카드에 입력 버튼이 없다', async () => {
    mockAuth = { ...mockAuth, canManageStore: false, storeRole: 'part_timer' };
    render(<PosScreen />);
    await waitFor(() => expect(screen.getByText(/입력한 매출이 없어요/)).toBeTruthy());
    expect(screen.getByText('매장에서 입력하면 여기에 보여요.')).toBeTruthy();
    expect(screen.queryByText('매출 입력하기')).toBeNull();
  });
});

describe('POS 매장', () => {
  beforeEach(() => {
    mockMerchant = 'merchant';
    mockAuth = { ...mockAuth, canManageStore: true, storeRole: 'owner', store: { ...(mockAuth.store as object), toss_merchant_id: 'merchant' } };
  });

  it('이번 달을 아직 받지 못했으면 빈 달 대신 불러오는 중으로 둔다', async () => {
    let finish!: () => void;
    mockFetch.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
    render(<PosScreen />);
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    expect(screen.getByTestId('pos-sales')).toBeTruthy();
    expect(screen.queryByText(/받은 매출이 없어요/)).toBeNull();
    expect(screen.queryByText('새로 받기')).toBeNull();
    await act(async () => { finish(); });
    await waitFor(() => expect(screen.getByText(/받은 매출이 없어요/)).toBeTruthy());
  });

  it('달을 바꾸면 그 달의 지난달 1일부터 다음 달 1일 전까지 한 번에 받는다', async () => {
    render(<PosScreen />);
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    mockFetch.mockClear();
    await act(async () => { fireEvent.press(screen.getByRole('button', { name: '이전 달' })); });
    const target = shiftMonth(month, -1);
    const [from, to] = mockFetch.mock.calls[0] as [Date, Date];
    expect(from.toISOString()).toBe(`${shiftMonth(target, -1)}-01T00:00:00.000Z`);
    expect(to.toISOString()).toBe(`${month}-01T00:00:00.000Z`);
  });

  // 오늘 날짜와 상관없이 돌도록 지난달 자료로 본다(1일에는 이번 달에 지난 날이 없다).
  async function openPreviousMonth() {
    render(<PosScreen />);
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    await act(async () => { fireEvent.press(screen.getByRole('button', { name: '이전 달' })); });
  }
  const previous = shiftMonth(month, -1);
  const previousLabel = `${Number(previous.slice(5, 7))}월`;

  it('POS 매장도 이 달 최고 매출인 날을 짙은 파랑으로 표시한다', async () => {
    mockSummaries = [{ date: `${previous}-01`, dateFrom: 'f', dateTo: 't', totalAmount: 120000, orderCount: 7 },
      { date: `${previous}-02`, dateFrom: 'f', dateTo: 't', totalAmount: 90000, orderCount: 3 }];
    await openPreviousMonth();
    const top = await screen.findByRole('button', { name: `${previousLabel} 1일 매출 120,000원, 주문 7건, 이 달 최고 매출` });
    expect(top).toHaveStyle({ backgroundColor: '#173B70' });
    expect(screen.getByRole('button', { name: `${previousLabel} 2일 매출 90,000원, 주문 3건` })).not.toHaveStyle({ backgroundColor: '#173B70' });
    expect(screen.getByText('짙은 파랑은 이 달 매출이 가장 높은 날이에요')).toBeTruthy();
  });

  it('POS 매장 하루 시트는 합계·주문 수와 품목별로 보기를 보인다', async () => {
    mockSummaries = [{ date: `${previous}-01`, dateFrom: 'f', dateTo: 't', totalAmount: 120000, orderCount: 7 }];
    await openPreviousMonth();
    expect(await screen.findByText('주문 7건')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: `${previousLabel} 1일 매출 120,000원, 주문 7건` }));
    expect(screen.getByText('품목별로 보기')).toBeTruthy();
  });

  it("품목별로 보기는 서버 범위의 '+' 시간대를 주소에 넣지 않고 Z 형식으로 넘긴다(2026-12-04 S24 '+' 오류)", async () => {
    const { router } = require('expo-router');
    mockSummaries = [{ date: `${previous}-01`, dateFrom: `${previous}-01T00:00:00+09:00`, dateTo: `${previous}-02T00:00:00+09:00`, totalAmount: 120000, orderCount: 7 }];
    await openPreviousMonth();
    expect(await screen.findByText('주문 7건')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: `${previousLabel} 1일 매출 120,000원, 주문 7건` }));
    fireEvent.press(screen.getByText('품목별로 보기'));
    const from = new Date(`${previous}-01T00:00:00+09:00`).toISOString();
    const to = new Date(`${previous}-02T00:00:00+09:00`).toISOString();
    expect(router.push).toHaveBeenCalledWith(`/pos/${previous}-01?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    expect(String((router.push as jest.Mock).mock.calls.at(-1)?.[0])).not.toContain('%2B');
  });
});
