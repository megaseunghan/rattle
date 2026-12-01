import { act, render, screen, waitFor, fireEvent, renderHook } from '@testing-library/react-native';
import { queryClient, queryKeys, useQueryScope } from '../../lib/query';
import { PosScreen } from '../../app/pos';
import { kstDate } from '../../lib/work/dates';
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
const mockFetch = jest.fn().mockResolvedValue(undefined);
const mockToday = jest.fn().mockResolvedValue(undefined);
const mockSync = jest.fn();
const mockStore = { id: 'store', closing_time: '23:00' };
let mockLoading = true;
let mockRole = 'admin';
let mockAutoSyncing = true;
const mockDay = `${kstDate().slice(0, 7)}-01`;
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, useFocusEffect: jest.fn() }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ store: mockStore, currentRole: mockRole }) }));
jest.mock('../../lib/contexts/TabPagerContext', () => ({ TabPagerContext: require('react').createContext(null) }));
jest.mock('../../lib/hooks/useTossSync', () => ({ useTossSync: () => ({ lastSyncAt: null, todaySales: 500, todayOrderCount: 1, loadTodaySales: mockToday, syncByMonth: mockSync, autoSyncing: mockAutoSyncing, autoSyncRecent: mockSync }) }));
jest.mock('../../lib/hooks/usePosAnalytics', () => ({ usePosAnalytics: () => ({ summaries: [{ date: mockDay, totalAmount: 500, orderCount: 1, dateFrom: 'f', dateTo: 't' }], loadingSummaries: mockLoading, fetchSummariesByRange: mockFetch }) }));
jest.mock('../../lib/hooks/useManualSales', () => ({ useManualSales: () => ({ sales: [], refetch: mockToday, total: 0 }) }));
jest.mock('../../lib/services/stores', () => ({ getStoreDetails: jest.fn().mockResolvedValue({ toss_merchant_id: 'merchant', closing_time: '23:00' }) }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: ({ children }: any) => children, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
beforeEach(() => { queryClient.clear(); jest.clearAllMocks(); mockLoading = true; mockRole = 'admin'; mockAutoSyncing = true; });
it('POS 동기화가 끝나지 않아도 저장된 매출과 달력을 표시한다', async () => {
  let finish!: () => void;
  mockSync.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
  render(<PosScreen />);
  await waitFor(() => expect(mockSync).toHaveBeenCalled());
  expect(mockFetch).toHaveBeenCalled();
  expect(screen.getByTestId('pos-sales')).toBeTruthy();
  expect(screen.getByText('500원')).toBeTruthy();
  expect(screen.getByText('월')).toBeTruthy();
  expect(screen.getByText('POS에서 매출을 받는 중이에요. 받는 동안 기존 매출을 보여 드려요.')).toBeTruthy();
  expect(screen.queryByText(/받은 매출이 없어요/)).toBeNull();
  await act(async () => { finish(); });
});

it('직원은 POS 쓰기 동기화 없이 저장된 매출을 다시 조회할 수 있다', async () => {
  mockRole = 'member'; mockAutoSyncing = false; mockLoading = false; mockSync.mockResolvedValue(undefined);
  render(<PosScreen />);
  await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
  const syncCalls = mockSync.mock.calls.length;
  fireEvent.press(screen.getByText('새로 받기'));
  await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(3));
  expect(mockSync).toHaveBeenCalledTimes(syncCalls);
});

it('같은 범위의 연결 캐시가 있으면 재마운트부터 저장 매출을 표시한다', async () => {
 const scope = renderHook(useQueryScope);
 queryClient.setQueryData(queryKeys.store(scope.result.current, 'store', 'pos', 'connection', '23:00:'), { toss_merchant_id: 'merchant', closing_time: '23:00' });
 const view = render(<PosScreen />);
 expect(view.getByTestId('pos-sales')).toBeTruthy();
 await act(async () => {});
});
