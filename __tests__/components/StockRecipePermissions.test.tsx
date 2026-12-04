import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, fireEventAsync, render, renderAsync, screen } from '@testing-library/react-native';
import StockDetail from '../../app/stock/[id]';
import StockNew from '../../app/stock/new';
import RecipeNew from '../../app/recipes/new';
import { RecipesScreen as Recipes } from '../../app/recipes';
import { StockScreen } from '../../app/stock/index';

let mockManage = false;
let mockMode = 'self';
let mockRecipeIngredients: any[] = [];
let mockPickerIngredients: any[] = [];
let mockAdmin = false;
let mockReady = true;
let mockParams: { id?: string } = { id: 'i' };
let mockPrice: number | null = 3;
let mockRecipeCost: number | null = 0;
let mockItemStore = 's';
let mockRecipesPopulated = false;
const mockUpdate = jest.fn(), mockCreate = jest.fn(), mockRemove = jest.fn(), mockPush = jest.fn();
const mockRefetch = jest.fn();
const mockIngredient = () => ({ id: 'i', store_id: mockItemStore, name: '우유', category: '유제품', unit: 'mL', current_stock: 10, min_stock: 2, last_price: mockPrice });
const mockRecipe = () => ({ id: 'r', store_id: mockItemStore, name: '라떼', category: '음료', selling_price: 5000, cost: mockRecipeCost, margin_rate: mockRecipeCost === null ? null : 100, recipe_ingredients: mockRecipeIngredients });
jest.mock('expo-router', () => ({ router: { back: jest.fn(), push: (...args: unknown[]) => mockPush(...args) }, useLocalSearchParams: () => mockParams, useFocusEffect: (callback: () => unknown) => {
  const React = require('react'); React.useEffect(callback, [callback]);
} }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u' }, store: { id: 's' }, devPreviewMode: mockMode, currentRole: mockAdmin ? 'admin' : 'member' }) }));
jest.mock('../../lib/hooks/useStorePermissions', () => ({ useStorePermissions: () => ({ canReadRecipes: true, canManageRecipes: mockManage, canManageStock: mockManage, canAdjustStock: mockReady, isPartTime: !mockManage, isAdmin: mockAdmin, canSeeCost: mockManage, permissionsReady: mockReady }) }));
let mockIngHasMore = false;
let mockIngError: string | null = null;
let mockIngFetching = false;
const mockIngLoadMore = jest.fn();
jest.mock('../../lib/hooks/useIngredients', () => ({ useIngredients: () => ({ data: mockPickerIngredients, loading: false, hasMore: mockIngHasMore, loadingMore: false, fetching: mockIngFetching, error: mockIngError, loadMore: mockIngLoadMore, refetch: mockRefetch, update: mockUpdate, create: mockCreate }) }));
let mockHasMore = false;
let mockLoadMoreFailed = false;
const mockLoadMore = jest.fn();
jest.mock('../../lib/hooks/useRecipes', () => ({ useRecipes: () => ({ data: mockRecipesPopulated ? [mockRecipe()] : [], loading: false, hasMore: mockHasMore, loadingMore: false, fetching: false, loadMoreFailed: mockLoadMoreFailed, loadMore: mockLoadMore, refetch: mockRefetch, remove: mockRemove, create: mockCreate, bulkUpdateCategory: jest.fn() }) }));
jest.mock('../../lib/hooks/useCategories', () => ({ useCategories: () => ({ categories: ['유제품'], refetch: mockRefetch }) }));
jest.mock('../../lib/hooks/useTossSync', () => ({ useTossSync: () => ({ syncCatalog: jest.fn() }) }));
jest.mock('../../lib/hooks/useConfirmLeave', () => ({ useConfirmLeave: () => jest.fn() }));
jest.mock('../../lib/services/ingredients', () => ({ getIngredientById: jest.fn(async () => mockIngredient()), updateIngredient: jest.fn(), createIngredient: jest.fn(),
  applyIngredientPrices: (item: any, prices: Map<string, number | null>) => prices.has(item.id) ? { ...item, last_price: prices.get(item.id) ?? null } : item }));
// 단가는 사장·점장만 받는다(서버 함수). 화면 목록의 재료에는 단가가 없다(null).
const mockPriceHook = jest.fn();
jest.mock('../../lib/hooks/useIngredientPrices', () => ({ useIngredientPrices: (enabled: boolean) => mockPriceHook(enabled) }));
jest.mock('../../lib/services/recipes', () => ({ getRecipeById: jest.fn(async () => mockRecipe()), deleteRecipe: (...args: unknown[]) => mockRemove(...args), getRecipesByCategory: jest.fn(async () => []), upsertRecipesFromCatalog: jest.fn(), updateRecipeFull: jest.fn() }));
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }), SafeAreaView: ({ children }: any) => children }));
jest.mock('../../lib/hooks/useRecipePhotoUrls', () => ({ useRecipePhotoUrls: () => ({ urls: {}, failed: false }) }));
let mockStockItems: any[] = [];
jest.mock('../../lib/hooks/useStockOverview', () => ({ useStockOverview: () => ({ items: mockStockItems, checks: new Map(), categoryOrder: ['유제품'],
  categoryManager: { categories: ['유제품'], loading: false, add: jest.fn(), rename: jest.fn(), remove: jest.fn(), refetch: jest.fn() },
  loading: false, error: null, checksFailed: false, checksLoading: false, refetch: jest.fn(), confirm: jest.fn() }) }));
jest.mock('../../lib/query/useRefreshOnReturn', () => ({ useRefreshOnReturn: () => undefined }));
jest.mock('../../lib/components/GlassBackdrop', () => ({ GlassBackdrop: () => null }));
jest.mock('../../lib/components/CategoryManageModal', () => ({ CategoryManageModal: () => null }));
jest.mock('../../lib/components/CatalogImportModal', () => ({ CatalogImportModal: () => null }));
jest.mock('../../lib/components/BulkCategoryModal', () => ({ BulkCategoryModal: () => null }));
jest.mock('../../lib/components/ui/SheetModal', () => ({ SheetModal: ({ visible, children }: any) => visible ? children : null }));
beforeEach(() => { jest.clearAllMocks(); mockIngHasMore = false; mockIngError = null; mockIngFetching = false; mockPriceHook.mockImplementation((enabled: boolean) => ({ prices: enabled ? new Map([['i', mockPrice]]) : new Map(), failed: false, ready: enabled })); mockRecipeCost = 0; mockPrice = 3; mockManage = false; mockMode='self'; mockRecipeIngredients=[];mockPickerIngredients=[]; mockAdmin = false; mockReady = true; mockParams = { id: 'i' }; mockItemStore = 's'; mockRecipesPopulated = false; mockStockItems = []; mockHasMore = false; mockLoadMoreFailed = false; mockLoadMore.mockResolvedValue(true); mockUpdate.mockResolvedValue(undefined); mockRemove.mockResolvedValue(true); });
it('PT 재고 상세는 수량만 편집하고 저장 payload도 한 필드뿐이다', async () => {
  await renderAsync(<StockDetail />);
  // S40 파트타이머: '남은 양 고치기' 카드 하나. 이름·분류·단위·기준은 글자로만 보인다.
  expect(screen.getByText('남은 양 고치기')).toBeTruthy();
  expect(screen.getByText('유제품 · mL')).toBeTruthy();
  expect(screen.getByText('적어요 기준 2mL')).toBeTruthy();
  expect(screen.getByText('이름·단위·기준은 사장·점장·직원이 고쳐요.')).toBeTruthy();
  for (const label of ['품목 이름', '적어요 기준']) expect(screen.queryByLabelText(label)).toBeNull();
  // 파트타이머는 단가를 받지도 보지도 않는다
  expect(screen.queryByLabelText('단가')).toBeNull();
  expect(require('../../lib/services/ingredients').getIngredientById).toHaveBeenCalledWith('i', { withPrice: false });
  expect(screen.queryByRole('radio', { name: 'kg' })).toBeNull();
  fireEvent.changeText(screen.getByLabelText('지금 남은 양'), '25');
  await fireEventAsync.press(screen.getByText('저장하기'));
  expect(mockUpdate).toHaveBeenCalledWith('i', { current_stock: 25 });
  expect(mockUpdate).toHaveBeenCalledTimes(1);
});
it('확인된 관리자는 기존 재고 전체 필드 저장을 유지한다', async () => {
  mockManage = true; mockAdmin = true;
  await renderAsync(<StockDetail />);
  expect(screen.getByLabelText('품목 이름')).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText('품목 이름'), '새 우유');
  await fireEventAsync.press(screen.getByText('저장하기'));
  expect(mockUpdate).toHaveBeenCalledWith('i', expect.objectContaining({ name: '새 우유', category: '유제품', unit: 'mL', min_stock: 2 }));
});
it.each([['정규직', false], ['사장·점장', true]] as const)('%s 재고 상세는 단가를 받아 보이고 고친 단가를 저장한다(권한 표 2026-12-03)', async (_label, admin) => {
  mockManage = true; mockAdmin = admin;
  await renderAsync(<StockDetail />);
  expect(require('../../lib/services/ingredients').getIngredientById).toHaveBeenCalledWith('i', { withPrice: true });
  expect(screen.getByLabelText('단가').props.value).toBe('3');
  fireEvent.changeText(screen.getByLabelText('단가'), '4');
  await fireEventAsync.press(screen.getByText('저장하기'));
  expect(mockUpdate.mock.calls[0][1]).toMatchObject({ last_price: 4 });
});
it('미확인 단가는 빈칸으로 읽고 이름만 수정하면 단가를 보내지 않는다', async () => {
  mockManage = true; mockAdmin = true; mockPrice = null;
  await renderAsync(<StockDetail />);
  expect(screen.getByLabelText('단가').props.value).toBe('');
  fireEvent.changeText(screen.getByLabelText('품목 이름'), '새 우유');
  await fireEventAsync.press(screen.getByText('저장하기'));
  expect(mockUpdate).toHaveBeenCalledTimes(1);
  expect(mockUpdate.mock.calls[0][1]).not.toHaveProperty('last_price');
});
it('타매장 품목은 편집 폼과 저장을 열지 않는다', async () => {
  mockItemStore = 'other';
  await renderAsync(<StockDetail />);
  expect(screen.getByText('현재 매장의 식자재가 아니에요.')).toBeTruthy();
  expect(screen.queryByText('저장하기')).toBeNull();
  expect(mockUpdate).not.toHaveBeenCalled();
});
it('PT의 직접 재고 신규 경로를 차단한다', () => {
  render(<StockNew />);
  expect(screen.getByText('식자재 등록 권한이 없어요.')).toBeTruthy();
  expect(screen.queryByPlaceholderText('예) 원두, 우유, 설탕')).toBeNull();
  expect(mockCreate).not.toHaveBeenCalled();
});
it.each([false, true])('재고 추가: 정규직과 사장·점장(관리자 %s)은 단가를 적어 보낸다', async admin => {
  mockManage = true; mockAdmin = admin;
  render(<StockNew />);
  expect(screen.getByText('원 / 1kg')).toBeTruthy();
  fireEvent.changeText(screen.getByPlaceholderText('예) 원두, 우유, 설탕'), '가상 품목');
  fireEvent.changeText(screen.getByLabelText('단가'), '5');
  await fireEventAsync.press(screen.getByText('품목 추가하기'));
  expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ name: '가상 품목', last_price: 5 }));
});
it.each([undefined, 'r'])('PT 직접 레시피 신규/수정 경로를 차단한다: %s', id => {
  mockParams = { id }; render(<RecipeNew />);
  expect(screen.getByText('레시피는 조회만 할 수 있어요. 등록·수정은 관리자나 담당 직원에게 요청해 주세요.')).toBeTruthy();
  expect(screen.queryByText('재료 추가')).toBeNull();
  expect(mockCreate).not.toHaveBeenCalled();
});
it('PT 레시피 목록·빈 화면에는 추가·포스 가져오기 입구가 없다', () => {
  render(<Recipes />);
  expect(screen.getByText('아직 등록한 레시피가 없어요')).toBeTruthy();
  expect(screen.queryByText('레시피 추가하기')).toBeNull();
  expect(screen.queryByText('포스 메뉴 가져오기')).toBeNull();
});
it('PT 재고 빈 화면에는 품목 추가 입구가 없고, 레시피 탭도 섞이지 않는다', () => {
  render(<StockScreen />);
  expect(screen.getByText('등록된 재고가 없어요')).toBeTruthy();
  expect(screen.queryByText('품목 추가하기')).toBeNull();
  expect(screen.queryByRole('tab', { name: '레시피' })).toBeNull();
});
it('PT 레시피 시트는 만드는 법만 보이고 원가·고치기·지우기는 없다', () => {
  mockRecipesPopulated = true; render(<Recipes />);
  fireEvent.press(screen.getByLabelText('라떼 레시피 보기'));
  expect(screen.getByText('만드는 법')).toBeTruthy();
  for (const text of ['파트타이머에게는 안 보여요', '판매가', '레시피 고치기', '레시피 지우기']) expect(screen.queryByText(text)).toBeNull();
});
it('정규직은 레시피 시트에서 원가와 고치기·지우기를 본다(권한 표 2026-12-03)', () => {
  mockManage = true; mockRecipesPopulated = true; render(<Recipes />);
  fireEvent.press(screen.getByLabelText('라떼 레시피 보기'));
  expect(screen.getByText('레시피 고치기')).toBeTruthy();
  expect(screen.getByText('레시피 지우기')).toBeTruthy();
  expect(screen.getByText('파트타이머에게는 안 보여요')).toBeTruthy();
});
it('사장·점장은 판매가·원가·마진율과 지우기를 본다', async () => {
  mockManage = true; mockAdmin = true; mockRecipesPopulated = true;
  mockRecipeIngredients = [{ id: 'line', ingredient: mockIngredient(), quantity: 1, unit: 'mL' }];
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  render(<Recipes />);
  fireEvent.press(screen.getByLabelText('라떼 레시피 보기'));
  expect(screen.getByText('파트타이머에게는 안 보여요')).toBeTruthy();
  expect(screen.getByText('5,000원')).toBeTruthy();
  fireEvent.press(screen.getByText('레시피 지우기'));
  expect(alert.mock.calls[0][0]).toBe('라떼 레시피를 지울까요?');
  await alert.mock.calls[0][2]!.find(button => button.text === '지우기')!.onPress!();
  expect(mockRemove).toHaveBeenCalledWith('r', undefined);
  alert.mockRestore();
});
it('원가를 모르면 사장·점장 시트에 확인 필요를 보인다(0원 아님)', () => {
  mockManage = true; mockAdmin = true; mockRecipesPopulated = true; mockRecipeCost = null;
  mockRecipeIngredients = [{ id: 'line', ingredient: mockIngredient(), quantity: 1, unit: 'mL' }];
  render(<Recipes />);
  fireEvent.press(screen.getByLabelText('라떼 레시피 보기'));
  expect(screen.getAllByText('확인 필요')).toHaveLength(2);
  expect(screen.queryByText('0원')).toBeNull();
});

it('삭제 확인창을 연 뒤 PT 권한으로 바뀌면 이전 확인 콜백도 쓰지 않는다', () => {
  mockManage = true; mockAdmin = true; mockRecipesPopulated = true;
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const view = render(<Recipes />);
  fireEvent.press(screen.getByLabelText('라떼 레시피 보기'));
  fireEvent.press(screen.getByText('레시피 지우기'));
  const confirm = alert.mock.calls[0][2]!.find(button => button.text === '지우기')!.onPress!;
  mockManage = false; mockAdmin = false; view.rerender(<Recipes />);
  confirm();
  expect(mockRemove).not.toHaveBeenCalled();
  alert.mockRestore();
});
it('PT 미확인 상태에서는 재고 수량 저장도 막는다', async () => {
  mockReady = false;
  await renderAsync(<StockDetail />);
  expect(screen.getByLabelText('지금 남은 양')).toBeTruthy();
  expect(screen.getByLabelText('지금 남은 양').props.editable).toBe(false);
  await fireEventAsync.press(screen.getByText('저장하기'));
  expect(mockUpdate).not.toHaveBeenCalled();
});
it('재고 상세는 첫 조회 실패를 읽기 재시도만으로 복구한다', async () => {
 const read=require('../../lib/services/ingredients').getIngredientById as jest.Mock;
 read.mockRejectedValueOnce(new Error('offline'));
  await renderAsync(<StockDetail />);
  expect(screen.getByText('다시 시도')).toBeTruthy();
  await fireEventAsync.press(screen.getByText('다시 시도'));
  expect(screen.getByLabelText('지금 남은 양')).toBeTruthy();
  expect(mockUpdate).not.toHaveBeenCalled();
});
it('재고 저장 뒤 캐시 갱신 실패는 재저장을 막고 읽기로 복구한다', async () => {
 mockUpdate.mockResolvedValueOnce({...mockIngredient(),cacheRefreshFailed:true});
  await renderAsync(<StockDetail />);
  expect(screen.getByLabelText('지금 남은 양')).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText('지금 남은 양'),'25');
  await fireEventAsync.press(screen.getByText('저장하기'));
  expect(screen.getByText('다시 불러오기')).toBeTruthy();
  await fireEventAsync.press(screen.getByText('저장하기'));
  expect(mockUpdate).toHaveBeenCalledTimes(1);
  await fireEventAsync.press(screen.getByText('다시 불러오기'));
  expect(screen.queryByText('다시 불러오기')).toBeNull();
  expect(mockUpdate).toHaveBeenCalledTimes(1);
});

it('역할 표시가 관리 가능해도 미리보기의 레시피 수정은 서버를 호출하지 않는다', async () => {
 mockManage=true;mockAdmin=true;mockMode='regular';mockParams={id:'r'};
 mockRecipeIngredients=[{ingredient:mockIngredient(),quantity:1,unit:'mL'}];
  await renderAsync(<RecipeNew />);
  expect(screen.getByPlaceholderText('예) 아메리카노').props.value).toBe('라떼');
  fireEvent.changeText(screen.getByPlaceholderText('예) 아메리카노'),'수정한 이름');
  await fireEventAsync.press(screen.getByText('저장하기'));
  expect(require('../../lib/services/recipes').updateRecipeFull).not.toHaveBeenCalled();
});

it('레시피 미리보기에서 식자재를 빠르게 등록하지 않는다', async () => {
 mockManage=true;mockAdmin=true;mockMode='regular';mockParams={};
  await renderAsync(<RecipeNew />);
  fireEvent.changeText(screen.getByLabelText('재료 검색'),'가상 재료');
  fireEvent.press(screen.getByLabelText('가상 재료 새 재료로 추가'));
  fireEvent.press(screen.getByLabelText('새 재료 단위 g'));
  await fireEventAsync.press(screen.getByLabelText('새 재료 등록하고 넣기'));
  expect(require('../../lib/services/ingredients').createIngredient).not.toHaveBeenCalled();
  expect(mockCreate).not.toHaveBeenCalled();
});
it('레시피 미리보기에서 개당 용량을 저장하지 않는다', async () => {
 mockManage=true;mockAdmin=true;mockMode='regular';mockParams={};mockPickerIngredients=[{...mockIngredient(),unit:'개'}];
  await renderAsync(<RecipeNew />);
  fireEvent.changeText(screen.getByLabelText('재료 검색'), '우유');
  fireEvent.press(screen.getByLabelText('우유, 개, 추가'));
  fireEvent.changeText(screen.getByPlaceholderText('예: 500'),'500');
  await fireEventAsync.press(screen.getByLabelText('개당 용량 저장'));
  expect(require('../../lib/services/ingredients').updateIngredient).not.toHaveBeenCalled();
});

it.each([['정규직', false], ['사장·점장', true]] as const)('%s 레시피 고치기 화면은 예상 원가를 보인다(단가는 따로 받아 붙임)', async (_label, admin) => {
  mockManage = true; mockAdmin = admin; mockParams = { id: 'r' };
  // 레시피 조회에는 단가가 없다(null) → 단가 함수 값(3원)으로 원가를 계산해야 한다
  mockRecipeIngredients = [{ ingredient: { ...mockIngredient(), last_price: null }, quantity: 10, unit: 'mL' }];
  await renderAsync(<RecipeNew />);
  expect(mockPriceHook).toHaveBeenCalledWith(true);
  expect(screen.getByText('예상 원가')).toBeTruthy();
  expect(screen.getByText('30원')).toBeTruthy();
  expect(screen.getByText('1mL당 3원')).toBeTruthy();
});
it('S32 빈 칸으로 추가하면 창 대신 칸마다 아래에 알리고 저장하지 않는다', async () => {
  mockManage = true; mockParams = {};
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  await renderAsync(<RecipeNew />);
  expect(screen.getByText('레시피 추가')).toBeTruthy();
  await fireEventAsync.press(screen.getByText('레시피 추가하기'));
  for (const message of ['레시피 이름을 적어 주세요.', '판매가를 적어 주세요.', '재료를 하나 이상 넣어 주세요.']) expect(screen.getByText(message)).toBeTruthy();
  expect(alert).not.toHaveBeenCalled();
  expect(mockCreate).not.toHaveBeenCalled();
  fireEvent.changeText(screen.getByLabelText('레시피 이름'), '가상 라떼');
  fireEvent.changeText(screen.getByLabelText('판매가'), '5,000');
  expect(screen.queryByText('레시피 이름을 적어 주세요.')).toBeNull();
  expect(screen.queryByText('판매가를 적어 주세요.')).toBeNull();
  alert.mockRestore();
});
it('S40 매입을 지워 남은 양이 음수여도 이름만 고치면 그대로 저장한다', async () => {
  mockManage = true; mockAdmin = true;
  const read = require('../../lib/services/ingredients').getIngredientById as jest.Mock;
  read.mockResolvedValueOnce({ ...mockIngredient(), current_stock: -3 });
  await renderAsync(<StockDetail />);
  fireEvent.changeText(screen.getByLabelText('품목 이름'), '새 우유');
  await fireEventAsync.press(screen.getByText('저장하기'));
  expect(screen.queryByText('0 이상 숫자로 적어 주세요.')).toBeNull();
  expect(mockUpdate).toHaveBeenCalledWith('i', expect.objectContaining({ name: '새 우유', current_stock: -3 }));
});
it('S41 저장 중에 두 번 눌러도 한 번만 추가한다', async () => {
  mockManage = true;
  mockCreate.mockReturnValueOnce(new Promise(() => undefined));
  render(<StockNew />);
  fireEvent.changeText(screen.getByLabelText('품목 이름'), '가상 품목');
  fireEvent.press(screen.getByLabelText('품목 추가하기'));
  fireEvent.press(screen.getByLabelText('품목 추가하기'));
  expect(mockCreate).toHaveBeenCalledTimes(1);
});
describe('S40 묶음 품목(RQ-43 A)', () => {
  const packItem = () => ({ ...mockIngredient(), unit: 'g', current_stock: 10200, min_stock: 2000, pack_size: 1000, pack_label: '봉지' });
  const read = () => require('../../lib/services/ingredients').getIngredientById as jest.Mock;
  it('남은 양·기준을 봉지 수로 보이고, 손대지 않으면 저장된 g을 그대로 보낸다', async () => {
    mockManage = true; mockAdmin = true;
    read().mockResolvedValueOnce(packItem());
    await renderAsync(<StockDetail />);
    expect(screen.getByLabelText('지금 남은 양').props.value).toBe('10');
    expect(screen.getByLabelText('적어요 기준').props.value).toBe('2');
    expect(screen.getByText('한 봉지 1,000g')).toBeTruthy();
    expect(screen.getByText('= 10,200g')).toBeTruthy();
    expect(screen.getByText('뜯은 봉지는 이미 쓴 것으로 쳐요(재고 세기와 같아요).')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('품목 이름'), '새 원두');
    await fireEventAsync.press(screen.getByText('저장하기'));
    expect(mockUpdate).toHaveBeenCalledWith('i', expect.objectContaining({ name: '새 원두', current_stock: 10200, min_stock: 2000 }));
  });
  it('봉지 수를 고치면 봉지 수 × 한 봉지 양으로 저장한다', async () => {
    mockManage = true; mockAdmin = true;
    read().mockResolvedValueOnce(packItem());
    await renderAsync(<StockDetail />);
    fireEvent.changeText(screen.getByLabelText('지금 남은 양'), '12');
    fireEvent.changeText(screen.getByLabelText('적어요 기준'), '3');
    expect(screen.getByText('= 12,000g')).toBeTruthy();
    expect(screen.getByText('= 3,000g')).toBeTruthy();
    await fireEventAsync.press(screen.getByText('저장하기'));
    expect(mockUpdate).toHaveBeenCalledWith('i', expect.objectContaining({ current_stock: 12000, min_stock: 3000 }));
  });
  it('같은 봉지 수를 다시 적으면 뜯은 봉지를 빼고 봉지 수 그대로 맞춘다(재고 세기와 같게)', async () => {
    mockManage = true; mockAdmin = true;
    read().mockResolvedValueOnce(packItem());
    await renderAsync(<StockDetail />);
    fireEvent.changeText(screen.getByLabelText('지금 남은 양'), '10');
    expect(screen.getByText('= 10,000g')).toBeTruthy();
    await fireEventAsync.press(screen.getByText('저장하기'));
    expect(mockUpdate).toHaveBeenCalledWith('i', expect.objectContaining({ current_stock: 10000, min_stock: 2000 }));
  });
  it('봉지 수가 정수가 아니면 칸 아래에 알리고 저장하지 않는다', async () => {
    mockManage = true; mockAdmin = true;
    read().mockResolvedValueOnce(packItem());
    await renderAsync(<StockDetail />);
    fireEvent.changeText(screen.getByLabelText('지금 남은 양'), '2.5');
    await fireEventAsync.press(screen.getByText('저장하기'));
    expect(screen.getByText('봉지 수를 0 이상 정수로 적어 주세요.')).toBeTruthy();
    expect(mockUpdate).not.toHaveBeenCalled();
  });
  it('묶음 크기를 바꾸는 중에는 저장된 묶음으로 적는다고 알린다', async () => {
    mockManage = true; mockAdmin = true;
    read().mockResolvedValueOnce(packItem());
    await renderAsync(<StockDetail />);
    fireEvent.changeText(screen.getByLabelText('한 봉지에 든 양, g'), '500');
    expect(screen.getByText('남은 양은 저장된 묶음(한 봉지 1,000g)으로 적어요. 바꾼 묶음은 저장한 뒤부터 써요.')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('지금 남은 양'), '4');
    await fireEventAsync.press(screen.getByText('저장하기'));
    expect(mockUpdate).toHaveBeenCalledWith('i', expect.objectContaining({ current_stock: 4000, pack_size: 500, pack_label: '봉지' }));
  });
  it('파트타이머도 봉지 수로 적고 남은 양만 보낸다', async () => {
    read().mockResolvedValueOnce(packItem());
    await renderAsync(<StockDetail />);
    expect(screen.getByText('유제품 · 한 봉지 1,000g')).toBeTruthy();
    expect(screen.getByText('= 10,200g · 적어요 기준 2봉지')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('지금 남은 양'), '7');
    expect(screen.getByText('= 7,000g · 적어요 기준 2봉지')).toBeTruthy();
    await fireEventAsync.press(screen.getByText('저장하기'));
    expect(mockUpdate).toHaveBeenCalledWith('i', { current_stock: 7000 });
  });
});
it('재고 추가에서 단가 칸을 그대로 두면 0원이 아니라 모름(null)으로 저장한다', async () => {
  mockManage = true;
  render(<StockNew />);
  // 숫자 칸은 빈칸에서 시작하고 빈칸은 0으로 저장한다
  expect(screen.getByLabelText('지금 남은 양').props.value).toBe('');
  fireEvent.changeText(screen.getByPlaceholderText('예) 원두, 우유, 설탕'), '가상 품목');
  await fireEventAsync.press(screen.getByText('품목 추가하기'));
  expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ last_price: null, current_stock: 0, min_stock: 0 }));
});
it('S41 이름 없이 추가하면 창 대신 이름 칸 아래에 알리고 저장하지 않는다', async () => {
  mockManage = true;
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  render(<StockNew />);
  await fireEventAsync.press(screen.getByText('품목 추가하기'));
  expect(screen.getByText('품목 이름을 적어 주세요.')).toBeTruthy();
  expect(alert).not.toHaveBeenCalled();
  expect(mockCreate).not.toHaveBeenCalled();
  fireEvent.changeText(screen.getByLabelText('품목 이름'), '가상 품목');
  expect(screen.queryByText('품목 이름을 적어 주세요.')).toBeNull();
  alert.mockRestore();
});
it('S41 숫자가 아닌 남은 양·단가는 칸 아래에 알리고 0으로 바꿔 저장하지 않는다', async () => {
  mockManage = true;
  render(<StockNew />);
  fireEvent.changeText(screen.getByLabelText('품목 이름'), '가상 품목');
  fireEvent.changeText(screen.getByLabelText('지금 남은 양'), '1.2.3');
  fireEvent.changeText(screen.getByLabelText('단가'), '-5');
  await fireEventAsync.press(screen.getByText('품목 추가하기'));
  expect(screen.getByText('0 이상 숫자로 적어 주세요.')).toBeTruthy();
  expect(screen.getByText('0원 이상 숫자로 적어 주세요.')).toBeTruthy();
  expect(mockCreate).not.toHaveBeenCalled();
  fireEvent.changeText(screen.getByLabelText('지금 남은 양'), '1,200');
  fireEvent.changeText(screen.getByLabelText('단가'), '');
  await fireEventAsync.press(screen.getByText('품목 추가하기'));
  expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ current_stock: 1200, last_price: null }));
});
it('S40 단위를 바꾸면 숫자는 그대로 두고 안내 한 줄을 보인다', async () => {
  mockManage = true; mockAdmin = true;
  await renderAsync(<StockDetail />);
  expect(screen.getByText('품목 정보')).toBeTruthy();
  fireEvent.press(screen.getByRole('radio', { name: 'kg' }));
  expect(screen.getByText('단위를 mL에서 kg로 바꿨어요. 숫자는 그대로예요 — 새 단위에 맞는지 봐 주세요.')).toBeTruthy();
  expect(screen.getByLabelText('지금 남은 양').props.value).toBe('10');
  await fireEventAsync.press(screen.getByText('저장하기'));
  expect(mockUpdate).toHaveBeenCalledWith('i', expect.objectContaining({ unit: 'kg', current_stock: 10, min_stock: 2 }));
});
it('정규직도 빠른 재료 등록에서 단가를 적어 보낸다', async () => {
  mockManage = true; mockParams = {};
  mockCreate.mockResolvedValue({ ...mockIngredient(), id: 'new', last_price: 700 });
  await renderAsync(<RecipeNew />);
  expect(mockPriceHook).toHaveBeenCalledWith(true);
  fireEvent.changeText(screen.getByLabelText('재료 검색'), '가상 재료');
  fireEvent.press(screen.getByLabelText('가상 재료 새 재료로 추가'));
  fireEvent.press(screen.getByLabelText('새 재료 단위 g'));
  fireEvent.changeText(screen.getByLabelText('새 재료 단가'), '700');
  await fireEventAsync.press(screen.getByLabelText('새 재료 등록하고 넣기'));
  expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ name: '가상 재료', unit: 'g', last_price: 700, current_stock: 0, category: '기타' }));
});
describe('레시피 재료 검색 칸(RQ-29, + 추가 시트 대신)', () => {
  const mockMilk = () => ({ ...mockIngredient(), id: 'milk', name: '우유', unit: 'mL' });
  const mockCream = () => ({ ...mockIngredient(), id: 'cream', name: '우유 크림', unit: 'g' });
  it('검색어로 매장 재료를 거르고, 누르면 줄로 붙고 결과는 닫힌다. 넣은 재료는 추가됨으로 흐리게 둔다', async () => {
    mockManage = true; mockParams = {}; mockPickerIngredients = [mockMilk(), mockCream(), { ...mockIngredient(), id: 'tea', name: '홍차' }];
    await renderAsync(<RecipeNew />);
    expect(screen.queryByText('+ 추가')).toBeNull();
    fireEvent.changeText(screen.getByLabelText('재료 검색'), '우유');
    expect(screen.getByLabelText('우유, mL, 추가')).toBeTruthy();
    expect(screen.getByLabelText('우유 크림, g, 추가')).toBeTruthy();
    expect(screen.queryByLabelText('홍차, mL, 추가')).toBeNull();
    // 같은 이름이 있으면 새 재료 줄은 없다
    expect(screen.queryByLabelText('우유 새 재료로 추가')).toBeNull();
    fireEvent.press(screen.getByLabelText('우유, mL, 추가'));
    expect(screen.getByLabelText('우유 사용량, mL')).toBeTruthy();
    expect(screen.getByLabelText('재료 검색').props.value).toBe('');
    fireEvent.changeText(screen.getByLabelText('재료 검색'), '우유');
    const added = screen.getByLabelText('우유, mL, 이미 추가됨');
    expect(added.props.accessibilityState).toEqual(expect.objectContaining({ disabled: true }));
    expect(screen.getByText('추가됨')).toBeTruthy();
  });
  it('맞는 재료가 없으면 새 재료로 추가 → 단위를 골라야 등록되고, 단가를 비우면 0원이 아니라 모름(null)', async () => {
    mockManage = true; mockParams = {}; mockPickerIngredients = [mockMilk()];
    mockCreate.mockResolvedValue({ ...mockIngredient(), id: 'oat', name: '귀리 우유', unit: 'ml', last_price: null });
    await renderAsync(<RecipeNew />);
    fireEvent.changeText(screen.getByLabelText('재료 검색'), '귀리 우유');
    fireEvent.press(screen.getByLabelText('귀리 우유 새 재료로 추가'));
    await fireEventAsync.press(screen.getByLabelText('새 재료 등록하고 넣기'));
    expect(mockCreate).not.toHaveBeenCalled();
    fireEvent.press(screen.getByLabelText('새 재료 단위 ml'));
    await fireEventAsync.press(screen.getByLabelText('새 재료 등록하고 넣기'));
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ name: '귀리 우유', unit: 'ml', last_price: null, current_stock: 0 }));
    expect(screen.getByLabelText('귀리 우유 사용량, ml')).toBeTruthy();
    expect(screen.getByLabelText('재료 검색').props.value).toBe('');
  });
  it('재료 목록을 끝까지 받기 전에는 새 재료 줄을 숨기고 나머지를 마저 받는다(같은 재료 중복 등록 방지)', async () => {
    mockManage = true; mockParams = {}; mockIngHasMore = true; mockPickerIngredients = [mockMilk()];
    await renderAsync(<RecipeNew />);
    expect(mockIngLoadMore).toHaveBeenCalled();
    fireEvent.changeText(screen.getByLabelText('재료 검색'), '홍차');
    expect(screen.queryByLabelText('홍차 새 재료로 추가')).toBeNull();
    expect(screen.getByText('재료 목록을 마저 불러오고 있어요')).toBeTruthy();
  });
  it('뒤에서 새로 받는 중이라 이어 받지 못했으면, 받기가 끝난 뒤 다시 이어 받는다', async () => {
    mockManage = true; mockParams = {}; mockIngHasMore = true; mockIngFetching = true;
    await renderAsync(<RecipeNew />);
    expect(mockIngLoadMore).not.toHaveBeenCalled();
    mockIngFetching = false;
    await screen.rerenderAsync(<RecipeNew />);
    expect(mockIngLoadMore).toHaveBeenCalledTimes(1);
  });
  it('다 받은 목록은 뒤에서 새로 받기만 실패해도 새 재료 줄을 그대로 보인다', async () => {
    mockManage = true; mockParams = {}; mockIngError = '네트워크'; mockPickerIngredients = [mockMilk()];
    await renderAsync(<RecipeNew />);
    fireEvent.changeText(screen.getByLabelText('재료 검색'), '홍차');
    expect(screen.getByLabelText('홍차 새 재료로 추가')).toBeTruthy();
  });
  it('재료 목록을 못 받았으면 새 재료 줄 대신 다시 불러오기를 보인다', async () => {
    mockManage = true; mockParams = {}; mockIngError = '네트워크';
    await renderAsync(<RecipeNew />);
    expect(mockIngLoadMore).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByLabelText('재료 검색'), '홍차');
    expect(screen.queryByLabelText('홍차 새 재료로 추가')).toBeNull();
    fireEvent.press(screen.getByLabelText('재료 목록을 못 불러왔어요. 다시 불러오기'));
    expect(mockRefetch).toHaveBeenCalled();
  });
  it('새 재료를 등록하는 동안에는 레시피 등록 버튼을 막는다', async () => {
    mockManage = true; mockParams = {};
    mockCreate.mockReturnValue(new Promise(() => undefined));
    await renderAsync(<RecipeNew />);
    fireEvent.changeText(screen.getByLabelText('재료 검색'), '가상 재료');
    fireEvent.press(screen.getByLabelText('가상 재료 새 재료로 추가'));
    fireEvent.press(screen.getByLabelText('새 재료 단위 g'));
    await fireEventAsync.press(screen.getByLabelText('새 재료 등록하고 넣기'));
    expect(screen.getByText('레시피 추가하기')).toBeDisabled();
    await fireEventAsync.press(screen.getByLabelText('새 재료 등록하고 넣기'));
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });
  it('새 재료 등록이 실패하면 입력을 그대로 둔다', async () => {
    mockManage = true; mockParams = {};
    mockCreate.mockRejectedValue(new Error('네트워크'));
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await renderAsync(<RecipeNew />);
    fireEvent.changeText(screen.getByLabelText('재료 검색'), '가상 재료');
    fireEvent.press(screen.getByLabelText('가상 재료 새 재료로 추가'));
    fireEvent.press(screen.getByLabelText('새 재료 단위 개'));
    await fireEventAsync.press(screen.getByLabelText('새 재료 등록하고 넣기'));
    expect(alert).toHaveBeenCalled();
    expect(screen.getByLabelText('재료 검색').props.value).toBe('가상 재료');
    expect(screen.getByLabelText('새 재료 단위 개').props.accessibilityState).toEqual(expect.objectContaining({ checked: true }));
    alert.mockRestore();
  });
});
it('사장·점장 화면에서 단가를 못 받았으면 단가 미설정이 아니라 못 불러왔다고 보인다', async () => {
  mockManage = true; mockAdmin = true; mockParams = { id: 'r' };
  mockPriceHook.mockImplementation(() => ({ prices: new Map(), failed: true, ready: false }));
  mockRecipeIngredients = [{ ingredient: { ...mockIngredient(), last_price: null }, quantity: 10, unit: 'mL' }];
  await renderAsync(<RecipeNew />);
  expect(screen.getByText('단가를 못 불러왔어요')).toBeTruthy();
  expect(screen.queryByText('단가 미설정')).toBeNull();
});
it('정규직은 레시피 목록 시트에서 삭제 버튼을 보고 지울 수 있다(권한 표 2026-12-03)', async () => {
  mockManage = true; mockParams = { id: 'r' };
  mockRecipesPopulated = true;
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  render(<Recipes />);
  fireEvent.press(screen.getByLabelText('라떼 레시피 보기'));
  fireEvent.press(screen.getByText('레시피 지우기'));
  await act(async () => { await alert.mock.calls.at(-1)![2]!.find(button => button.text === '지우기')!.onPress!(); });
  expect(mockRemove).toHaveBeenCalled();
  alert.mockRestore();
});

it('레시피 다음 쪽 받기가 실패하면 계속 다시 부르지 않고 다시 불러오기를 보인다', async () => {
  mockRecipesPopulated = true; mockHasMore = true; mockLoadMoreFailed = true;
  const view = await renderAsync(<Recipes />);
  await view.rerenderAsync(<Recipes />); await view.rerenderAsync(<Recipes />);
  expect(mockLoadMore).toHaveBeenCalledTimes(1);
  await fireEventAsync.press(screen.getByText('다시 불러오기'));
  expect(mockLoadMore).toHaveBeenCalledTimes(2);
});

describe('S32 레시피 등록 실패 안내(UX 검토 6번)', () => {
  const services = () => require('../../lib/services/recipes');
  const { router } = require('expo-router');
  afterEach(() => jest.restoreAllMocks());

  it('고칠 레시피를 못 불러오면 화면을 닫지 않고 다음 행동과 다시 시도를 보인다', async () => {
    mockManage = true; mockAdmin = true; mockParams = { id: 'r' };
    mockRecipeIngredients = [{ ingredient: mockIngredient(), quantity: 1, unit: 'mL' }];
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    services().getRecipeById.mockRejectedValueOnce(new Error('network'));
    await renderAsync(<RecipeNew />);
    expect(screen.getByText('레시피를 불러오지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.')).toBeTruthy();
    expect(router.back).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
    await fireEventAsync.press(screen.getByText('다시 시도'));
    expect(screen.getByPlaceholderText('예) 아메리카노').props.value).toBe('라떼');
  });

  it('다른 매장의 레시피면 원문 대신 무엇을 하면 되는지 보인다', async () => {
    mockManage = true; mockAdmin = true; mockParams = { id: 'r' }; mockItemStore = 'other';
    await renderAsync(<RecipeNew />);
    expect(screen.getByText('지금 매장의 레시피가 아니에요. 레시피 목록에서 다시 골라 주세요.')).toBeTruthy();
    expect(router.back).not.toHaveBeenCalled();
    // 다시 불러와도 같으니 다시 시도 버튼을 두지 않는다
    expect(screen.queryByText('다시 시도')).toBeNull();
  });

  it('저장에 실패하면 화면을 닫지 않고 적은 내용을 지키며 다음 행동을 알린다', async () => {
    mockManage = true; mockAdmin = true; mockParams = { id: 'r' };
    mockRecipeIngredients = [{ ingredient: mockIngredient(), quantity: 1, unit: 'mL' }];
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    services().updateRecipeFull.mockRejectedValueOnce(new Error('network'));
    await renderAsync(<RecipeNew />);
    fireEvent.changeText(screen.getByPlaceholderText('예) 아메리카노'), '고친 라떼');
    await fireEventAsync.press(screen.getByText('저장하기'));
    expect(services().updateRecipeFull).toHaveBeenCalled();
    expect(alert).toHaveBeenCalledWith('레시피를 저장하지 못했어요', '적은 내용은 그대로 있어요. 인터넷 연결을 확인하고 다시 저장해 주세요.');
    expect(router.back).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText('예) 아메리카노').props.value).toBe('고친 라떼');
  });
});
