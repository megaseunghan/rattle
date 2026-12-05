import { router, useFocusEffect } from 'expo-router';
import { ScrollView } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { PurchasesScreen } from '../../app/purchases/index';
import { queryClient } from '../../lib/query';

// 매입 달력(S06 v2) 화면 단위: 달력 날짜 → 하루 시트 → 매입 추가, 요약·세 달 막대, 카테고리 거르기(그 카테고리 금액만), 거래처 거르기·자동 해제.
let mockManager = true;
let mockStoreRole = 'owner';
let mockReady = true;
let mockPreview = 'self';
const mockPurchaseCalls: { month: string; active: boolean | undefined }[] = [];
const mockNameRows = jest.fn();
let mockByMonth: Record<string, any[]> = {};
let mockErrorMonth: string | null = null;
let mockViewState: Record<string, string> = {};
let mockMonth = '2026-10';
const mockSetMonth = jest.fn();
const mockRefetch = jest.fn().mockResolvedValue(undefined);
const mockCategory = { categories: ['식자재', '주류', '비품'], loading: false, error: null, refetch: mockRefetch, add: jest.fn(), rename: jest.fn(), remove: jest.fn() };
const mockRefreshOnReturn = jest.fn();
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, useFocusEffect: jest.fn() }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u' }, store: { id: 'store' }, storeRole: mockStoreRole, permissionsReady: mockReady, canReadFinancials: true, devPreviewMode: mockPreview, canManageStore: mockManager }) }));
jest.mock('../../lib/services/purchaseNames', () => ({ getPurchaseNameRows: (...a: unknown[]) => mockNameRows(...a) }));
jest.mock('../../lib/contexts/TabPagerContext', () => ({ useTabPager: () => {
  const [viewState, setView] = require('react').useState(mockViewState);
  return { selectedMonth: mockMonth, setSelectedMonth: mockSetMonth, viewState,
    setViewState: (key: string, value: string) => setView((prev: Record<string, string>) => ({ ...prev, [key]: value })) };
} }));
jest.mock('../../lib/hooks/usePurchases', () => ({ usePurchases: (month: string, active?: boolean) => (mockPurchaseCalls.push({ month, active }), {
  purchases: mockErrorMonth === month ? [] : mockByMonth[month] ?? [], loaded: mockErrorMonth !== month, loading: false,
  error: mockErrorMonth === month ? '실패' : null, refetch: mockRefetch,
}) }));
jest.mock('../../lib/hooks/usePurchaseCategories', () => ({ usePurchaseCategories: () => mockCategory }));
jest.mock('../../lib/query/useRefreshOnReturn', () => ({ useRefreshOnReturn: (target: unknown) => mockRefreshOnReturn(target) }));
jest.mock('../../lib/components/CategoryManageModal', () => ({ CategoryManageModal: ({ visible }: any) => {
  const { Text } = require('react-native');
  return visible ? <Text>카테고리 관리 열림</Text> : null;
} }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: ({ children }: any) => children, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
let mockTempCount = 0;
const mockTempReload = jest.fn();
jest.mock('../../lib/hooks/usePurchaseTempDrafts', () => ({ usePurchaseTempDrafts: () => ({
  drafts: Array.from({ length: mockTempCount }, (_, i) => ({ id: `t${i}` })), loaded: true, reload: mockTempReload, save: jest.fn(), remove: jest.fn() }) }));
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../../lib/components/ui/TitledSheet', () => ({ TitledSheet: ({ visible, title, children }: any) => {
  const { Text, View } = require('react-native');
  return visible ? <View testID={`sheet-${title}`}><Text>{title}</Text>{children}</View> : null;
} }));

const p = (id: string, date: string, amount: number, extra: Record<string, unknown> = {}) =>
  ({ id, store_id: 'store', supplier: '동네상회', type: '수기', category: '식자재', date, amount, note: null, created_at: '', ...extra });

beforeEach(() => {
  jest.clearAllMocks();
  mockManager = true; mockStoreRole = 'owner'; mockErrorMonth = null; mockViewState = {}; mockMonth = '2026-10';
  mockByMonth = {}; mockTempCount = 0; mockReady = true; mockPreview = 'self';
  mockPurchaseCalls.length = 0;
  mockNameRows.mockReset().mockResolvedValue([]);
  queryClient.clear();
});

async function renderScreen() {
  render(<PurchasesScreen />);
  await act(async () => {});
}

it('달력에서 날짜를 누르면 하루 시트가 열리고, 매입 추가는 그 날짜로 등록 화면을 연다', async () => {
  await renderScreen();
  expect(screen.getByText('날짜를 눌러 매입을 추가해요')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('10월 9일 기록 없음'));
  expect(screen.getByText('10월 9일(금)')).toBeTruthy();
  expect(screen.getByText('이 날 적은 매입이 없어요.')).toBeTruthy();
  fireEvent.press(screen.getByText('매입 추가하기'));
  expect(router.push).toHaveBeenCalledWith({ pathname: '/purchases/new', params: { date: '2026-10-09' } });
  expect(mockRefreshOnReturn).toHaveBeenLastCalledWith(expect.objectContaining({ active: true, storeId: 'store', domains: expect.arrayContaining(['purchases', 'expenses']) }));
});

it('요약은 지난 달이면 달 전체로 비교하고 세 달 막대를 누르면 그 달로 간다', async () => {
  mockByMonth = { '2026-10': [p('a', '2026-10-02', 520_000)], '2026-09': [p('b', '2026-09-30', 100_000)], '2026-08': [p('c', '2026-08-01', 50_000)] };
  await renderScreen();
  expect(screen.getByText('10월 매입')).toBeTruthy();
  expect(screen.getByText('42만원 더 썼어요')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('8월 50,000원, 이 달 보기'));
  expect(mockSetMonth).toHaveBeenCalledWith('2026-08');
  expect(screen.getByLabelText('10월 520,000원').props.accessibilityState.selected).toBe(true);
});

it('지난달을 못 받으면 비교 글을 만들지 않고 막대는 모름으로 둔다', async () => {
  mockByMonth = { '2026-10': [p('a', '2026-10-02', 1_000)] };
  mockErrorMonth = '2026-09';
  await renderScreen();
  expect(screen.queryByText(/썼어요/)).toBeNull();
  expect(screen.getByLabelText('9월 모름, 이 달 보기')).toBeTruthy();
});

it('이번 달을 못 받으면 0원 대신 다시 불러오기를 보인다', async () => {
  mockErrorMonth = '2026-10';
  await renderScreen();
  expect(screen.getByText('매입을 불러오지 못했어요')).toBeTruthy();
  expect(screen.queryByText('0원')).toBeNull();
  expect(screen.queryByTestId('purchase-category-card')).toBeNull();
});

it('카테고리 줄을 누르면 목록 탭에서 그 카테고리 금액만 보고, 풀기로 전체로 돌아간다', async () => {
  mockByMonth = { '2026-10': [p('mixed', '2026-10-01', 3_500, { category_amounts: { 식자재: 2_000, 비품: 1_500 }, supplier: '가상 상점' })] };
  await renderScreen();
  fireEvent.press(screen.getByRole('button', { name: /^비품 1,500원/ }));
  expect(screen.getByText('비품만 보고 있어요')).toBeTruthy();
  const list = screen.getByTestId('ledger-grouped-list');
  expect(within(list).getAllByText('1,500원').length).toBeGreaterThan(0);
  expect(within(list).queryByText('3,500원')).toBeNull();
  expect(within(list).getByText('비품')).toBeTruthy();
  fireEvent.press(screen.getByText('풀기'));
  expect(screen.queryByText('비품만 보고 있어요')).toBeNull();
  expect(within(screen.getByTestId('ledger-grouped-list')).getAllByText('3,500원').length).toBeGreaterThan(0);
});

it('목록 줄은 품목 수를 보이고, 누르면 매입 상세로 간다(휴지통 없음)', async () => {
  mockViewState = { 'purchase.view': 'list' };
  mockByMonth = { '2026-10': [p('a', '2026-10-01', 100, { item_count: 3 }), p('b', '2026-10-02', 200, { item_count: 0, supplier: '새벽시장' })] };
  await renderScreen();
  expect(screen.getByText('식자재 · 품목 3개')).toBeTruthy();
  expect(screen.queryByText(/품목 0개/)).toBeNull();
  expect(screen.queryByLabelText(/삭제/)).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: /^동네상회/ }));
  expect(router.push).toHaveBeenCalledWith('/purchases/a');
});

it('거래처 시트로 거르고, 고른 거래처가 이 달에 없으면 거르기를 풀고 알린다', async () => {
  mockViewState = { 'purchase.view': 'list' };
  mockByMonth = { '2026-10': [p('a', '2026-10-01', 100), p('b', '2026-10-02', 200, { supplier: '새벽시장' })] };
  await renderScreen();
  fireEvent.press(screen.getByLabelText('거래처 거르기, 지금 전체'));
  fireEvent.press(screen.getByLabelText('거래처 새벽시장'));
  expect(screen.getByText('새벽시장만 보고 있어요')).toBeTruthy();
  expect(within(screen.getByTestId('ledger-grouped-list')).queryByText('동네상회')).toBeNull();
});

it('저장된 거래처가 이 달 매입에 없으면 거르기를 풀고 알린다', async () => {
  mockViewState = { 'purchase.view': 'list', 'purchase.supplier': '없는상회' };
  mockByMonth = { '2026-10': [p('a', '2026-10-01', 100)] };
  await renderScreen();
  expect(screen.getByText('고른 거래처의 매입이 이 달에 없어 거래처 거르기를 풀었어요.')).toBeTruthy();
  expect(screen.queryByText('없는상회만 보고 있어요')).toBeNull();
});

it('카테고리 관리는 관리 권한이 있을 때만 보인다', async () => {
  await renderScreen();
  fireEvent.press(screen.getByLabelText('매입 카테고리 관리'));
  expect(screen.getByText('카테고리 관리 열림')).toBeTruthy();
});

it('관리 권한이 없으면 카테고리 관리를 숨긴다', async () => {
  mockManager = false;
  await renderScreen();
  expect(screen.queryByLabelText('매입 카테고리 관리')).toBeNull();
});

it('이미 받아 둔 지난달로 바꿀 때 고른 거래처가 없으면 거르기를 풀고 알림을 남긴다', async () => {
  mockViewState = { 'purchase.view': 'list', 'purchase.supplier': '새벽시장' };
  mockByMonth = { '2026-10': [p('a', '2026-10-01', 100, { supplier: '새벽시장' })], '2026-09': [p('b', '2026-09-02', 200)] };
  const view = render(<PurchasesScreen />);
  await act(async () => {});
  expect(screen.getByText('새벽시장만 보고 있어요')).toBeTruthy();
  mockMonth = '2026-09';
  await act(async () => { view.rerender(<PurchasesScreen />); });
  expect(screen.getByText('고른 거래처의 매입이 이 달에 없어 거래처 거르기를 풀었어요.')).toBeTruthy();
  expect(screen.queryByText('새벽시장만 보고 있어요')).toBeNull();
});

it('거른 상태의 하루 시트는 달력 칸과 같은 금액(고른 카테고리 금액)만 보인다', async () => {
  mockByMonth = { '2026-10': [p('mixed', '2026-10-01', 3_500, { category_amounts: { 식자재: 2_000, 비품: 1_500 } })] };
  await renderScreen();
  fireEvent.press(screen.getByRole('button', { name: /^비품 1,500원/ }));
  fireEvent.press(screen.getByRole('tab', { name: '달력' }));
  fireEvent.press(screen.getByLabelText('10월 1일 매입 1,500'));
  const sheet = screen.getByTestId('sheet-10월 1일(목)');
  expect(within(sheet).getAllByText('1,500원').length).toBeGreaterThan(0);
  expect(within(sheet).queryByText('3,500원')).toBeNull();
});

it('지난 달의 빈 카테고리는 "이번 달 아직 없어요" 대신 그 달에 없었다고 쓴다', async () => {
  mockByMonth = { '2026-10': [p('a', '2026-10-02', 1_000)] };
  await renderScreen();
  expect(screen.getAllByText('10월엔 없었어요').length).toBeGreaterThan(0);
  expect(screen.queryByText('이번 달 아직 없어요')).toBeNull();
});

it('카테고리 줄을 누르면 거르기 안내가 보이게 맨 위로 올린다', async () => {
  const scrollTo = jest.spyOn(ScrollView.prototype as any, 'scrollTo').mockImplementation(() => {});
  mockByMonth = { '2026-10': [p('a', '2026-10-02', 1_000)] };
  await renderScreen();
  fireEvent.press(screen.getByRole('button', { name: /^식자재 1,000원/ }));
  expect(scrollTo).toHaveBeenCalledWith({ y: 0, animated: true });
  scrollTo.mockRestore();
});

it('임시 저장한 매입이 있으면 회색 안내로 알리고 이어서 적기는 등록 화면을 연다(날짜 없이)', async () => {
  mockTempCount = 2;
  await renderScreen();
  expect(screen.getByText('임시 저장한 매입이 2건 있어요')).toBeTruthy();
  fireEvent.press(screen.getByText('이어서 적기'));
  expect(router.push).toHaveBeenCalledWith('/purchases/new');
  // 돌아올 때 다시 읽도록 화면 포커스에 걸어 둔다.
  const focus = jest.mocked(useFocusEffect).mock.calls.at(-1)?.[0] as (() => void);
  focus();
  expect(mockTempReload).toHaveBeenCalled();
});

it('임시 저장이 없으면 안내를 보이지 않는다', async () => {
  await renderScreen();
  expect(screen.queryByText(/임시 저장한 매입이/)).toBeNull();
});

const NAMES_NOTE = '매입은 사장·점장·직원이 적어요. 여기서는 품목 이름만 보여요.';
const nameRow = (id: string, date: string, extra: Record<string, unknown> = {}) =>
  ({ purchase_id: id, purchase_date: date, supplier: '동네상회', item_names: ['우유', '달걀'], category_names: [], ...extra });

describe('파트타이머는 매입에서 품목 이름만 본다(PN2 2026-12-05)', () => {
  beforeEach(() => { mockManager = false; mockStoreRole = 'part_timer'; });

  it('금액 조회를 부르지 않고 날짜별로 거래처와 품목 이름만 그린다', async () => {
    // Arrange
    mockByMonth = { '2026-10': [p('a', '2026-10-02', 520_000)] };
    mockNameRows.mockResolvedValue([
      nameRow('a', '2026-10-02'),
      nameRow('b', '2026-10-02', { supplier: null, item_names: [], category_names: ['식자재', '비품'] }),
      nameRow('c', '2026-10-01', { supplier: '새벽시장', item_names: ['대파'] }),
    ]);
    mockTempCount = 2;
    // Act
    await renderScreen();
    // Assert
    expect(mockPurchaseCalls).toHaveLength(0);
    expect(await screen.findByText('10월 2일 금요일')).toBeTruthy();
    expect(mockNameRows).toHaveBeenCalledWith('store', '2026-10');
    expect(screen.getByText(NAMES_NOTE)).toBeTruthy();
    expect(screen.getByText('10월 1일 목요일')).toBeTruthy();
    expect(screen.getByText('우유, 달걀')).toBeTruthy();
    expect(screen.getByText('거래처 없음')).toBeTruthy();
    expect(screen.getByText('식자재, 비품')).toBeTruthy();
    expect(screen.getByLabelText('새벽시장, 대파')).toBeTruthy();
    // 금액 표기('520,000원'·'52만원')가 어디에도 없다('직원'의 '원'은 금액이 아니다).
    expect(screen.queryByText(/(\d|만)원/)).toBeNull();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.queryByText('이어서 적기')).toBeNull();
    expect(screen.queryAllByRole('button').map(b => b.props.accessibilityLabel)).toEqual(['이전 달', '다음 달']);
  });

  it('관리자의 파트타이머 미리보기도 같은 이름 목록을 본다', async () => {
    // Arrange
    mockPreview = 'part_time';
    // Act
    await renderScreen();
    // Assert
    expect(mockPurchaseCalls).toHaveLength(0);
    expect(screen.getByText(NAMES_NOTE)).toBeTruthy();
  });

  it('적은 매입이 없는 달은 빈 달 안내를 보인다', async () => {
    // Act
    await renderScreen();
    // Assert
    expect(await screen.findByText('10월에 적은 매입이 아직 없어요')).toBeTruthy();
    expect(screen.queryByTestId('purchase-name-groups')).toBeNull();
  });

  it('처음 받기에 실패하면 원문 없이 다시 시도를 보이고, 다시 시도로 목록을 받는다', async () => {
    // Arrange
    mockNameRows.mockRejectedValueOnce(new Error('permission denied for table purchases'));
    await renderScreen();
    expect(await screen.findByText('매입을 불러오지 못했어요.')).toBeTruthy();
    expect(screen.queryByText(/permission denied/)).toBeNull();
    mockNameRows.mockResolvedValue([nameRow('a', '2026-10-02')]);
    // Act
    await act(async () => { fireEvent.press(screen.getByText('다시 시도')); });
    // Assert
    expect(await screen.findByText('우유, 달걀')).toBeTruthy();
    expect(screen.queryByText('매입을 불러오지 못했어요.')).toBeNull();
  });

  it('‹ 를 누르면 지난 달로 바꾼다(탭 화면과 같은 달 상태)', async () => {
    // Arrange
    await renderScreen();
    // Act
    fireEvent.press(screen.getByLabelText('이전 달'));
    // Assert
    expect(mockSetMonth).toHaveBeenCalledWith('2026-09');
  });
});

it('권한을 확인하는 동안에는 금액 조회도 이름 조회도 시작하지 않는다', async () => {
  // Arrange
  mockReady = false; mockManager = false; mockStoreRole = 'part_timer';
  // Act
  await renderScreen();
  // Assert
  expect(mockPurchaseCalls.length).toBeGreaterThan(0);
  expect(mockPurchaseCalls.every(call => call.active === false)).toBe(true);
  expect(mockNameRows).not.toHaveBeenCalled();
  expect(screen.queryByText(NAMES_NOTE)).toBeNull();
});

it('사장·정규직 화면은 권한이 준비되면 세 달 금액 조회를 켠다', async () => {
  // Act
  await renderScreen();
  // Assert
  expect(mockPurchaseCalls.some(call => call.month === '2026-10' && call.active === true)).toBe(true);
  expect(mockNameRows).not.toHaveBeenCalled();
});

it('손익을 공유받은 정규직은 날짜를 눌러 매입을 추가할 수 있다', async () => {
  mockManager = false; mockStoreRole = 'employee';
  await renderScreen();
  fireEvent.press(screen.getByLabelText('10월 9일 기록 없음'));
  fireEvent.press(screen.getByText('매입 추가하기'));
  expect(router.push).toHaveBeenCalledWith({ pathname: '/purchases/new', params: { date: '2026-10-09' } });
});
