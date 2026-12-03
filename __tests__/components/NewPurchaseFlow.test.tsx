import 'react-native-gesture-handler/jestSetup';
import * as Reanimated from 'react-native-reanimated';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
Object.assign(Reanimated, { useEvent: () => undefined, useReducedMotion: () => true });
import { router } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { Alert, Keyboard, Modal, Text } from 'react-native';
import { useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
jest.mock('@react-native-async-storage/async-storage', () => ({ getItem: jest.fn().mockResolvedValue(null), setItem: jest.fn().mockResolvedValue(undefined) }));
afterEach(() => jest.restoreAllMocks());
import type { ReactNode } from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import NewPurchaseScreen from '../../app/purchases/new';
import { PurchaseWriteError } from '../../lib/services/purchases';
const mockQuickCreate = jest.fn();
let mockMode = 'self';
let mockRevision = '1';
const mockWrite = jest.fn(), mockReserveEvidence = jest.fn(), mockUploadEvidence = jest.fn(), mockCacheDelete = jest.fn(), mockRefetch = jest.fn(), mockReloadFresh = jest.fn(), mockLibrary = jest.fn(), mockCamera = jest.fn();
let mockStoreId = 'store';
let mockLedger: { id: string; date: string; supplier: string; amount: number }[] = [];
jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: async () => ({ granted: true }),
  launchCameraAsync: (...a: unknown[]) => mockCamera(...a),
  getMediaLibraryPermissionsAsync: async () => ({ status: 'granted', accessPrivileges: 'all' }),
  UIImagePickerPreferredAssetRepresentationMode: { Current: 'current' },
  launchImageLibraryAsync: (...a: unknown[]) => mockLibrary(...a),
}));
let mockUuid = 0;
jest.mock('expo-crypto', () => ({ randomUUID: () => `uuid-${++mockUuid}` }));
jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('expo-file-system', () => ({ Paths: { cache: { uri: 'file:///cache' } }, File: jest.fn().mockImplementation(() => ({ delete: mockCacheDelete, size: 100 })) }));
jest.mock('../../lib/hooks/useStorePermissions', () => ({ useStorePermissions: () => ({ canManageStock: true, canWriteLedger: true }) }));
jest.mock('../../lib/services/evidence', () => ({ listEvidence: jest.fn().mockResolvedValue([]), reserveEvidence: (...a: unknown[]) => mockReserveEvidence(...a), signEvidence: jest.fn(), discardEvidence: jest.fn(), discardPendingEvidence: jest.fn() }));
jest.mock('../../lib/media/evidenceUpload', () => ({ uploadEvidence: (...a: unknown[]) => mockUploadEvidence(...a) }));
const mockIngredient = { id: 'rice', name: '쌀', category: '식자재', unit: 'kg', last_price: 0 };
const mockIngredients = [mockIngredient];
jest.mock('expo-router', () => ({ router: { back: jest.fn(), push: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => true) }, useLocalSearchParams: () => ({ date: '2026-10-01' }) }));
jest.mock('@react-native-community/datetimepicker', () => 'DateTimePicker');
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user' }, store: { id: mockStoreId, name: '검증 매장' }, currentRole: 'admin', canReadFinancials: true, canManageStore: true, storeRole: 'owner', permissionRevision: mockRevision, devPreviewMode: mockMode }) }));
jest.mock('../../lib/hooks/usePurchases', () => ({ usePurchases: () => ({ purchases: mockLedger, addWithItems: mockWrite, refetch: mockRefetch, reloadFresh: mockReloadFresh, loading: false, error: null }) }));
jest.mock('../../lib/hooks/useIngredients', () => ({ useIngredients: () => ({ data: mockIngredients, create: jest.fn(), refetch: jest.fn(), loading: false }) }));
const mockCategoryRefetch = jest.fn();
let mockCategories: { categories: string[]; loading: boolean; error?: string | null; refetch: jest.Mock } = { categories: ['식자재', '비품', '소모품'], loading: false, refetch: mockCategoryRefetch };
jest.mock('../../lib/hooks/usePurchaseCategories', () => ({ usePurchaseCategories: () => mockCategories }));
jest.mock('../../lib/hooks/usePurchaseTypes', () => ({ usePurchaseTypes: () => ({ types: ['수기'], loading: false, refetch: jest.fn() }) }));
jest.mock('../../lib/hooks/useCategories', () => ({ useCategories: () => ({ categories: ['식자재'] }) }));
jest.mock('../../lib/services/ingredients', () => ({ createIngredient: (...a: unknown[]) => mockQuickCreate(...a) }));
let mockLeaveOptions: { onConfirm?: (leave: () => void) => void; blockLeave?: boolean } | undefined;
let mockShouldWarn = false;
const mockBypass = jest.fn();
jest.mock('../../lib/hooks/useConfirmLeave', () => ({ useConfirmLeave: (warn: boolean, options: typeof mockLeaveOptions) => { mockShouldWarn = warn; mockLeaveOptions = options; return mockBypass; } }));
jest.mock('react-native-safe-area-context', () => ({ ...jest.requireActual('react-native-safe-area-context'), useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
let mockTempDrafts: unknown[] = [];
const mockTempSave = jest.fn(), mockTempRemove = jest.fn(), mockCheckIngredients = jest.fn();
jest.mock('../../lib/hooks/usePurchaseTempDrafts', () => ({ usePurchaseTempDrafts: () => ({ drafts: mockTempDrafts, loaded: true, reload: jest.fn(), save: mockTempSave, remove: mockTempRemove, checkIngredients: mockCheckIngredients }) }));
let mockCanAddRecurring = true;
const mockRecurringAdd = jest.fn();
jest.mock('../../lib/hooks/usePurchaseRecurringExpense', () => ({ usePurchaseRecurringExpense: () => ({ canAdd: mockCanAddRecurring, add: mockRecurringAdd }) }));
// 시트 애니메이션 없이 렌더하고, 닫힐 때 네이티브처럼 onDismiss를 부른다.
jest.mock('../../lib/components/ui/SheetModal', () => ({
  SheetModal: ({ visible, children, onDismiss }: { visible: boolean; children: ReactNode; onDismiss?: () => void }) => {
    const { useEffect: useMockEffect, useRef: useMockRef } = jest.requireActual('react');
    const shown = useMockRef(false);
    useMockEffect(() => { if (visible) shown.current = true; else if (shown.current) { shown.current = false; onDismiss?.(); } }, [visible]);
    return visible ? children : null;
  },
}));
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../../lib/services/purchases', () => ({ getPurchaseSuppliers: jest.fn().mockResolvedValue(['지난달 거래처']), PurchaseWriteError: class extends Error {
  outcome: 'rejected' | 'unknown';
  constructor(outcome: 'rejected' | 'unknown', original: unknown) { super(String(original)); this.outcome = outcome; }
} }));

const photo = { uri: 'file:///cache/receipt.jpg', fileName: '영수증.jpg', fileSize: 100, mimeType: 'image/jpeg' };
let alertSpy: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks(); jest.mocked(router.canGoBack).mockReturnValue(true); mockMode = 'self';
  mockTempDrafts = []; mockTempSave.mockResolvedValue(undefined); mockTempRemove.mockResolvedValue(undefined); mockCheckIngredients.mockImplementation(async (ids: string[]) => new Set(ids)); mockCanAddRecurring = true; mockRecurringAdd.mockResolvedValue('rule');
  mockLeaveOptions = undefined; mockShouldWarn = false;
  mockCategories = { categories: ['식자재', '비품', '소모품'], loading: false, refetch: mockCategoryRefetch }; mockQuickCreate.mockReset(); mockStoreId = 'store'; mockWrite.mockReset(); mockLedger = []; 
  mockLibrary.mockResolvedValue({ canceled: false, assets: [photo] });
  mockCamera.mockResolvedValue({ canceled: true, assets: [] });
  mockReserveEvidence.mockResolvedValue({ id: 'draft-id', status: 'pending', mime_type: 'image/jpeg' });
  mockUploadEvidence.mockResolvedValue(undefined);
  alertSpy = jest.spyOn(Alert, 'alert');
});

type View = ReturnType<typeof render>;
/** 마지막으로 뜬 팝업에서 버튼을 누른다. */
function pressAlert(title: string, button: string) {
  const call = [...alertSpy.mock.calls].reverse().find(([t]) => t === title);
  expect(call).toBeTruthy();
  const action = (call![2] as { text: string; onPress?: () => void }[]).find(b => b.text === button);
  expect(action).toBeTruthy();
  act(() => { action!.onPress?.(); });
}
async function pickSupplier(view: View, name: string) {
  fireEvent.press(view.getByLabelText(/^거래처 /));
  const existing = await view.findByText(name).catch(() => null);
  if (existing) { fireEvent.press(existing); return; }
  fireEvent.changeText(view.getByLabelText('거래처 검색'), name);
  fireEvent.press(view.getByText(`+ '${name}' 새 거래처로 추가`));
}
// 실제처럼 금액 칸을 눌러(포커스) 다른 펼침을 닫고 그 자리에서 입력한다.
function setAmount(view: View, label: string, amount: string) {
  const input = view.getByLabelText(`${label} 금액`);
  fireEvent(input, 'focus', { nativeEvent: { target: 1 } });
  fireEvent.changeText(input, amount);
}
function setQuantity(view: View, label: string, quantity: string) {
  fireEvent.press(view.getByLabelText(new RegExp(`^${label} 수량 `)));
  fireEvent.changeText(view.getByLabelText(`${label} 수량`), quantity);
}
async function filledPurchase() {
  const view = render(<NewPurchaseScreen />);
  await pickSupplier(view, '가상 거래처');
  fireEvent.changeText(view.getByLabelText('1번째 품목 항목명'), '쌀');
  fireEvent.press(await view.findByText('쌀 · kg'));
  setQuantity(view, '쌀', '2');
  setAmount(view, '쌀', '20000');
  return view;
}
async function stageReceipt(view: View) {
  fireEvent.press(view.getByLabelText('사진 추가'));
  await act(async () => { fireEvent.press(view.getByText('앨범에서 선택')); });
  await waitFor(() => expect(view.getByLabelText('영수증.jpg 미리보기')).toBeTruthy());
}
const save = (view: View) => act(async () => { fireEvent.press(view.getByLabelText('매입 저장')); });
const LEAVE = { timeout: 2000 };

it('맨 위 합계 → 매입일·거래처 → 적은 내용 → 증빙 사진 → 고정 지출 순서로 보여주고 품목을 저장한다', async () => {
  const view = render(<NewPurchaseScreen />);
  const json = JSON.stringify(view.toJSON());
  const positions = ['합계 0원', '매입일과 거래처', '매입 입력', '증빙 사진', '고정 지출에 추가'].map(label => json.indexOf(`"accessibilityLabel":"${label}"`));
  expect(positions.every(p => p >= 0)).toBe(true);
  expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  expect(view.getByText('아직 적은 게 없어요')).toBeTruthy();
  expect(view.getByLabelText('검증 매장, 매입 등록')).toBeTruthy();
  expect(view.queryByText('파일 선택')).toBeNull();
  await pickSupplier(view, '지난달 거래처');
  fireEvent.changeText(view.getByLabelText('1번째 품목 항목명'), '가상 장갑');
  fireEvent.press(view.getByLabelText('가상 장갑 카테고리 식자재'));
  fireEvent.press(view.getByLabelText('가상 장갑 카테고리 소모품'));
  setAmount(view, '가상 장갑', '1000');
  setQuantity(view, '가상 장갑', '3');
  expect(view.getByText('단가 333원')).toBeTruthy();
  fireEvent.changeText(view.getByLabelText('2번째 품목 항목명'), '가상 봉투');
  setAmount(view, '가상 봉투', '250');
  expect(view.getByLabelText('합계 1,250원')).toBeTruthy();
  expect(view.getByText('품목 2개')).toBeTruthy();
  mockWrite.mockResolvedValue({ purchaseId: 'saved' });
  await save(view);
  expect(mockWrite).toHaveBeenCalledWith(expect.objectContaining({ date: '2026-10-01', supplier: '지난달 거래처', mode: 'items', rows: [
    expect.objectContaining({ category: '소모품', quantity: 3, amount: 1000 }), expect.objectContaining({ category: '식자재', quantity: 1, amount: 250 })] }));
  await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1), LEAVE);
});

it('거래처·금액이 없으면 저장을 끄고 이유를 알리고, 금액 빠진 품목은 그 줄 아래에 알려준다', async () => {
  const view = render(<NewPurchaseScreen />);
  fireEvent.changeText(view.getByLabelText('1번째 품목 항목명'), '양파');
  expect(view.getByLabelText('매입 저장').props.accessibilityState).toMatchObject({ disabled: true });
  expect(view.getByText('거래처를 고르면 저장할 수 있어요')).toBeTruthy();
  await pickSupplier(view, '가상 거래처');
  expect(view.getByText('금액을 적으면 저장할 수 있어요')).toBeTruthy();
  fireEvent.changeText(view.getByLabelText('2번째 품목 항목명'), '대파');
  setAmount(view, '대파', '1000');
  await save(view);
  expect(mockWrite).not.toHaveBeenCalled();
  expect(view.getByText('금액을 입력해 주세요.')).toBeTruthy();
});

it('단위는 격자에서 고르고 수량을 바꿔도 금액은 그대로다', async () => {
  const view = render(<NewPurchaseScreen />);
  await pickSupplier(view, '가상 거래처');
  fireEvent.changeText(view.getByLabelText('1번째 품목 항목명'), '휴지');
  setAmount(view, '휴지', '9900');
  setQuantity(view, '휴지', '2');
  fireEvent.press(view.getByLabelText('휴지 단위 없음'));
  fireEvent.press(view.getByText('롤'));
  expect(view.getByLabelText('휴지 수량 2롤')).toBeTruthy();
  expect(view.getByLabelText('합계 9,900원')).toBeTruthy();
  mockWrite.mockResolvedValue({ purchaseId: 'saved' });
  await save(view);
  expect(mockWrite).toHaveBeenCalledWith(expect.objectContaining({ rows: [expect.objectContaining({ name: '휴지', quantity: 2, unit: '롤', amount: 9900 })] }));
});

it('재고 품목은 단위를 바꿀 수 없다', async () => {
  const view = await filledPurchase();
  fireEvent.press(view.getByLabelText(/^쌀 수량 /));
  expect(view.getByLabelText('쌀 단위 kg, 재고 품목이라 고정').props.accessibilityState).toMatchObject({ disabled: true });
});

it('저장 실패는 입력을 그대로 두고 [다시 저장]으로만 다시 보낸다', async () => {
  mockWrite.mockRejectedValueOnce(new PurchaseWriteError('rejected', 'validation')).mockResolvedValueOnce({ refreshFailed: false });
  const view = await filledPurchase();
  await save(view);
  expect(mockWrite).toHaveBeenCalledTimes(1);
  expect(view.getByLabelText('합계 20,000원')).toBeTruthy();
  await act(async () => { pressAlert('저장하지 못했어요', '다시 저장'); });
  await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1), LEAVE);
});

it('저장 결과를 모르면 잠그고 내역을 확인한 뒤 없었으면 다시 저장한다', async () => {
  mockWrite.mockRejectedValueOnce(new PurchaseWriteError('unknown', 'response lost')).mockResolvedValueOnce({ purchaseId: 'saved' });
  mockLedger = [{ id: 'p1', date: '2026-10-01', supplier: '다른 거래처', amount: 5000 }];
  const view = await filledPurchase();
  await save(view);
  pressAlert('저장됐는지 확인이 필요해요', '닫기');
  expect(view.getByText('저장됐는지 먼저 확인해 주세요.')).toBeTruthy();
  await save(view);
  expect(mockWrite).toHaveBeenCalledTimes(1);
  fireEvent.press(view.getByText('내역 확인'));
  expect(mockReloadFresh).toHaveBeenCalled();
  expect(view.getByText('다른 거래처')).toBeTruthy();
  const back = view.getAllByLabelText('뒤로');
  fireEvent.press(back[back.length - 1]);
  act(() => { view.UNSAFE_getByType(Modal).props.onDismiss?.(); });
  const ask = alertSpy.mock.calls.find(([title]) => title === '방금 매입이 목록에 있었나요?');
  expect(ask?.[1]).toBe('10월 1일 (목) · 가상 거래처 · 20,000원');
  pressAlert('방금 매입이 목록에 있었나요?', '없었어요');
  expect(view.queryByText('저장됐는지 먼저 확인해 주세요.')).toBeNull();
  await act(async () => { fireEvent.press(view.getByLabelText('매입 다시 저장')); });
  expect(mockWrite).toHaveBeenCalledTimes(2);
});

it('확인해 보니 이미 있었으면 다시 저장하지 않고 목록으로 돌아간다', async () => {
  mockWrite.mockRejectedValueOnce(new PurchaseWriteError('unknown', 'response lost'));
  const view = await filledPurchase();
  await save(view);
  pressAlert('저장됐는지 확인이 필요해요', '내역 확인');
  const back = view.getAllByLabelText('뒤로');
  fireEvent.press(back[back.length - 1]);
  act(() => { view.UNSAFE_getByType(Modal).props.onDismiss?.(); });
  pressAlert('방금 매입이 목록에 있었나요?', '있었어요');
  expect(await view.findByText('이미 저장된 매입이에요. 목록으로 돌아가요.')).toBeTruthy();
  await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1), LEAVE);
  expect(mockWrite).toHaveBeenCalledTimes(1);
});

it('저장 후 목록 갱신 실패도 저장 완료로 보고 다시 보내지 않는다', async () => {
  mockWrite.mockResolvedValue({ refreshFailed: true });
  const view = await filledPurchase();
  await save(view);
  expect(view.getByText('매입을 저장했어요.')).toBeTruthy();
  await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1), LEAVE);
  expect(mockWrite).toHaveBeenCalledTimes(1);
});

it('금액별은 입력한 분류만 저장하고 품목별 초안은 전환 중 보존한다', async () => {
  const view = render(<NewPurchaseScreen />);
  fireEvent.changeText(view.getByLabelText('1번째 품목 항목명'), '쌀');
  fireEvent.press(view.getByText('금액별'));
  await pickSupplier(view, '가상 상점');
  fireEvent.changeText(view.getByLabelText('식자재 금액'), '0');
  expect(view.getByLabelText('매입 저장').props.accessibilityState).toMatchObject({ disabled: true });
  expect(view.getByText('금액을 적으면 저장할 수 있어요')).toBeTruthy();
  expect(view.getByText('아직 적은 게 없어요')).toBeTruthy();
  fireEvent.changeText(view.getByLabelText('비품 금액'), '1,200');
  expect(view.getByText('카테고리 1개')).toBeTruthy();
  fireEvent.press(view.getByText('품목별'));
  expect(view.getByLabelText('쌀 항목명').props.value).toBe('쌀');
  fireEvent.press(view.getByText('금액별'));
  expect(view.getByLabelText('비품 금액').props.value).toBe('1,200');
  mockWrite.mockResolvedValue({ purchaseId: 'saved' });
  await save(view);
  expect(mockWrite).toHaveBeenCalledWith(expect.objectContaining({ mode: 'amounts', rows: [{ category: '비품', amount: 1200 }] }));
  expect(AsyncStorage.setItem).toHaveBeenCalledWith('purchase-entry-mode:user', 'amounts');
  await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1), LEAVE);
  expect(router.replace).not.toHaveBeenCalled();
});

it('직접 들어온 경우 저장 뒤 해당 월의 매입 화면을 연다', async () => {
  jest.mocked(router.canGoBack).mockReturnValue(false);
  mockWrite.mockResolvedValue({ purchaseId: 'saved', refreshFailed: false });
  const view = await filledPurchase();
  await save(view);
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith({
    pathname: '/purchases', params: { month: '2026-10' },
  }), LEAVE);
  expect(router.back).not.toHaveBeenCalled();
});

it('저장은 실제 스택을 한 단계만 닫고 이전 화면의 선택을 보존한다', async () => {
  const actual = jest.requireActual<typeof import('expo-router')>('expo-router');
  jest.mocked(router.back).mockImplementationOnce(actual.router.back);
  jest.mocked(router.canGoBack).mockImplementationOnce(actual.router.canGoBack);
  mockWrite.mockResolvedValue({ purchaseId: 'saved', refreshFailed: false });
  function Origin() {
    const [selectedDay, selectDay] = useState(1);
    return <>
      <Text onPress={() => selectDay(9)}>선택일 {selectedDay}</Text>
      <Text onPress={() => actual.router.push('/purchases/new')}>등록 열기</Text>
    </>;
  }
  const view = renderRouter({ _layout: () => <actual.Stack screenOptions={{ animation: 'none', headerShown: false }} />, index: Origin, 'purchases/new': NewPurchaseScreen });
  fireEvent.press(view.getByText('선택일 1'));
  fireEvent.press(view.getByText('등록 열기'));
  await pickSupplier(view as unknown as View, '가상 거래처');
  fireEvent.press(view.getByText('금액별'));
  fireEvent.changeText(view.getByLabelText('식자재 금액'), '3700');
  await act(async () => fireEvent.press(view.getByLabelText('매입 저장')));
  expect(await view.findByText('선택일 9', {}, LEAVE)).toBeTruthy();
  expect(mockWrite).toHaveBeenCalledTimes(1);
  expect(router.replace).not.toHaveBeenCalled();
});

it('증빙이 있으면 매입을 한 번 저장하고 사진을 다 올린 뒤 돌아간다', async () => {
  let finish!: () => void;
  mockUploadEvidence.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  mockWrite.mockResolvedValue({ purchaseId: 'saved-purchase', refreshFailed: false });
  const view = await filledPurchase(); await stageReceipt(view);
  expect(view.getByText('1')).toBeTruthy();
  expect(mockReserveEvidence).not.toHaveBeenCalled();
  await save(view);
  await waitFor(() => expect(mockUploadEvidence).toHaveBeenCalledTimes(1));
  expect(view.getByText('사진 올리는 중 1/1')).toBeTruthy();
  expect(mockReserveEvidence).toHaveBeenCalledWith({ kind: 'purchase', id: 'saved-purchase', storeId: 'store' }, expect.objectContaining({ id: expect.stringMatching(/^uuid-/) }));
  expect(router.back).not.toHaveBeenCalled();
  await act(async () => finish());
  await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1), LEAVE);
  expect(mockWrite).toHaveBeenCalledTimes(1);
});

it('저장 실패 뒤에도 고른 사진은 남고 업로드하지 않는다', async () => {
  mockWrite.mockRejectedValueOnce(new PurchaseWriteError('rejected', 'bad input'));
  const view = await filledPurchase(); await stageReceipt(view);
  await save(view);
  expect(view.getByLabelText('영수증.jpg 미리보기')).toBeTruthy();
  expect(mockReserveEvidence).not.toHaveBeenCalled();
});

it('결과를 모를 때는 사진을 올리지 않고 자동으로 다시 저장하지 않는다', async () => {
  mockWrite.mockRejectedValueOnce(new PurchaseWriteError('unknown', 'response lost'));
  const view = await filledPurchase(); await stageReceipt(view);
  await save(view);
  expect(view.getByLabelText('영수증.jpg 미리보기')).toBeTruthy();
  expect(mockUploadEvidence).not.toHaveBeenCalled();
  expect(mockReserveEvidence).not.toHaveBeenCalled();
  expect(mockWrite).toHaveBeenCalledTimes(1);
});

it('사진만 못 올리면 [다시 올리기]로 사진만 다시 올린다', async () => {
  mockWrite.mockResolvedValue({ purchaseId: 'saved-purchase', refreshFailed: false });
  mockUploadEvidence.mockRejectedValueOnce(Error('offline')).mockResolvedValue(undefined);
  const view = await filledPurchase(); await stageReceipt(view);
  await save(view);
  await waitFor(() => expect(alertSpy.mock.calls.some(([title]) => title === '매입은 저장했어요')).toBe(true));
  expect(alertSpy.mock.calls.find(([title]) => title === '매입은 저장했어요')?.[1]).toBe('사진 1장을 올리지 못했어요. 지금 나가면 이 사진은 다시 골라야 해요.');
  expect(router.back).not.toHaveBeenCalled();
  await act(async () => { pressAlert('매입은 저장했어요', '다시 올리기'); });
  await waitFor(() => expect(mockUploadEvidence).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1), LEAVE);
  expect(mockWrite).toHaveBeenCalledTimes(1);
});

it('사진 목록을 못 불러와 업로드를 시작하지 못해도 잠기지 않고 [다시 올리기]를 묻는다', async () => {
  const evidence = jest.requireMock('../../lib/services/evidence') as { listEvidence: jest.Mock };
  evidence.listEvidence.mockRejectedValueOnce(Error('offline'));
  mockWrite.mockResolvedValue({ purchaseId: 'saved-purchase', refreshFailed: false });
  const view = await filledPurchase(); await stageReceipt(view);
  await save(view);
  await waitFor(() => expect(alertSpy.mock.calls.some(([title]) => title === '매입은 저장했어요')).toBe(true));
  expect(mockUploadEvidence).not.toHaveBeenCalled();
  await act(async () => { pressAlert('매입은 저장했어요', '다시 올리기'); });
  await waitFor(() => expect(mockUploadEvidence).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1), LEAVE);
  expect(mockWrite).toHaveBeenCalledTimes(1);
});

it('매장을 바꾸면 초안을 바로 비우고 늦게 온 저장 결과로 사진을 올리지 않는다', async () => {
  let resolve!: (value: unknown) => void; mockWrite.mockImplementation(() => new Promise(r => { resolve = r; }));
  const view = await filledPurchase(); await stageReceipt(view);
  fireEvent.press(view.getByLabelText('매입 저장'));
  await act(async () => { mockStoreId = 'other'; view.rerender(<NewPurchaseScreen />); });
  expect(view.queryByLabelText('영수증.jpg 미리보기')).toBeNull(); expect(mockCacheDelete).toHaveBeenCalled();
  await act(async () => { resolve({ purchaseId: 'old-purchase', refreshFailed: false }); });
  expect(mockReserveEvidence).not.toHaveBeenCalled(); expect(mockUploadEvidence).not.toHaveBeenCalled();
});

it('사진을 빼거나 화면을 떠나면 기기 임시 사본을 지운다', async () => {
  const view = await filledPurchase(); await stageReceipt(view);
  fireEvent.press(view.getByLabelText('영수증.jpg 빼기'));
  expect(view.queryByLabelText('영수증.jpg 미리보기')).toBeNull(); expect(mockCacheDelete).toHaveBeenCalledTimes(1);
  await stageReceipt(view); view.unmount(); expect(mockCacheDelete).toHaveBeenCalledTimes(2);
});

it('검색 결과가 없으면 그 이름으로 새 재고 품목 등록을 연다', async () => {
  const view = render(<NewPurchaseScreen />);
  fireEvent.changeText(view.getByLabelText('1번째 품목 항목명'), '가상 현미');
  fireEvent.press(await view.findByText("+ '가상 현미' 새 품목으로 추가"));
  expect(view.getByPlaceholderText('예: 삼겹살').props.value).toBe('가상 현미');
  expect(mockWrite).not.toHaveBeenCalled();
});

it('품목은 왼쪽으로 끝까지 밀면 빠지고, 되돌리기로 다시 살린다', async () => {
  const view = render(<NewPurchaseScreen />);
  fireEvent.changeText(view.getByLabelText('1번째 품목 항목명'), '가상 양파');
  setAmount(view, '가상 양파', '3000');
  expect(view.queryByText('이 품목 빼기')).toBeNull();
  act(() => fireGestureHandler(getByGestureTestId('purchase-row-swipe-manual-1'), [
    { state: State.BEGAN, x: 300, y: 20 }, { state: State.ACTIVE, translationX: -300, x: 0, y: 20 }, { state: State.END, translationX: -300, velocityX: 0, x: 0, y: 20 },
  ]));
  expect(view.queryByLabelText('가상 양파 금액')).toBeNull();
  expect(view.getByLabelText('합계 0원')).toBeTruthy();
  expect(view.getByText("'가상 양파' 품목을 뺐어요")).toBeTruthy();
  fireEvent.press(view.getByText('되돌리기'));
  expect(view.getByLabelText('가상 양파 금액').props.value).toBe('3,000');
  expect(view.getByLabelText('합계 3,000원')).toBeTruthy();
});

it('조금만 밀면 빼기 버튼이 열리고, 눌러야 빠진다', async () => {
  const view = render(<NewPurchaseScreen />);
  fireEvent.changeText(view.getByLabelText('1번째 품목 항목명'), '가상 대파');
  act(() => fireGestureHandler(getByGestureTestId('purchase-row-swipe-manual-1'), [
    { state: State.BEGAN, x: 300, y: 20 }, { state: State.ACTIVE, translationX: -90, x: 210, y: 20 }, { state: State.END, translationX: -90, velocityX: 0, x: 210, y: 20 },
  ]));
  expect(view.getByLabelText('가상 대파 금액')).toBeTruthy();
  fireEvent.press(view.getByLabelText('가상 대파 빼기'));
  expect(view.queryByLabelText('가상 대파 금액')).toBeNull();
  expect(view.getByText("'가상 대파' 품목을 뺐어요")).toBeTruthy();
});

it('적었다가 다 지운 줄을 빼면 빈 품목이라고 알려준다', () => {
  const view = render(<NewPurchaseScreen />);
  fireEvent.changeText(view.getByLabelText('1번째 품목 항목명'), '가상 무');
  fireEvent.changeText(view.getByLabelText('2번째 품목 항목명'), '가상 배추');
  fireEvent.changeText(view.getByLabelText('가상 무 항목명'), '');
  fireEvent.press(view.getByLabelText('1번째 품목 빼기'));
  expect(view.getByText('빈 품목을 뺐어요')).toBeTruthy();
});

describe('맨 아래 빈 줄(+ 품목 추가 없앰)', () => {
  it('처음엔 빈 줄 하나만 있고, 적기 시작하면 아래에 빈 줄이 하나 더 생긴다', () => {
    const view = render(<NewPurchaseScreen />);
    expect(view.queryByText('+ 품목 추가')).toBeNull();
    expect(view.getByLabelText('1번째 품목 항목명')).toBeTruthy();
    expect(view.queryByLabelText('2번째 품목 항목명')).toBeNull();
    // 빈 줄에는 칩과 빼기가 없다.
    expect(view.queryByLabelText(/^1번째 품목 카테고리/)).toBeNull();
    expect(view.queryByLabelText('1번째 품목 빼기')).toBeNull();
    fireEvent.changeText(view.getByLabelText('1번째 품목 항목명'), '가상 감자');
    expect(view.getByLabelText('가상 감자 항목명').props.value).toBe('가상 감자');
    expect(view.getByLabelText('가상 감자 카테고리 식자재')).toBeTruthy();
    expect(view.getByLabelText('2번째 품목 항목명').props.placeholder).toBe('다음 품목 적기');
    expect(view.queryByLabelText('3번째 품목 항목명')).toBeNull();
    expect(view.getByText('품목 1개')).toBeTruthy();
  });

  it('금액부터 적어도 줄이 이어지고, 빈 줄과 다 지운 줄은 저장·검증에서 빠진다', async () => {
    const view = render(<NewPurchaseScreen />);
    await pickSupplier(view, '가상 거래처');
    setAmount(view, '1번째 품목', '500');
    expect(view.getByLabelText('2번째 품목 항목명')).toBeTruthy();
    fireEvent.changeText(view.getByLabelText('1번째 품목 항목명'), '가상 소금');
    fireEvent.changeText(view.getByLabelText('2번째 품목 항목명'), '지울 줄');
    fireEvent.changeText(view.getByLabelText('지울 줄 항목명'), '');
    expect(view.getByText('품목 1개')).toBeTruthy();
    mockWrite.mockResolvedValue({ purchaseId: 'saved' });
    await save(view);
    expect(mockWrite).toHaveBeenCalledWith(expect.objectContaining({ rows: [expect.objectContaining({ name: '가상 소금', amount: 500 })] }));
  });

  it('적었다가 다 지워 빈 줄만 남은 새 화면은 나갈 때 묻지 않는다', () => {
    const view = render(<NewPurchaseScreen />);
    fireEvent.changeText(view.getByLabelText('1번째 품목 항목명'), '가상 김');
    expect(mockShouldWarn).toBe(true);
    fireEvent.changeText(view.getByLabelText('가상 김 항목명'), '');
    expect(mockShouldWarn).toBe(false);
    expect(view.getByLabelText('합계 0원')).toBeTruthy();
  });
});

it('키보드가 올라오면 하단 바는 홈 막대 여백을 두지 않는다', () => {
  type KeyboardListener = (event?: { endCoordinates: { height: number } }) => void;
  const listeners: Record<string, KeyboardListener> = {};
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((event: string, listener: KeyboardListener) => {
    listeners[event] = listener;
    return { remove: jest.fn() };
  }) as never);
  const view = render(<NewPurchaseScreen />);
  // 하단 바(SafeAreaView)의 아래쪽 안전영역 여백 사용 여부
  const bottomInset = () => view.getByTestId('purchase-save-bar').props.edges?.bottom;
  expect(bottomInset()).toBe('additive');
  act(() => listeners.keyboardWillShow({ endCoordinates: { height: 336 } }));
  expect(bottomInset()).toBe('off');
  act(() => listeners.keyboardWillHide());
  expect(bottomInset()).toBe('additive');
  // 떠 있는 키보드·하드웨어 키보드 도구막대는 화면 아래를 가리지 않으므로 여백을 유지한다
  act(() => listeners.keyboardWillShow({ endCoordinates: { height: 0 } }));
  expect(bottomInset()).toBe('additive');
});

it('행에서 고른 단위로 새 재고 품목 등록 시트를 연다', async () => {
  const view = render(<NewPurchaseScreen />);
  fireEvent.changeText(view.getByLabelText('1번째 품목 항목명'), '가상 휴지');
  setQuantity(view, '가상 휴지', '2');
  fireEvent.press(view.getByLabelText('가상 휴지 단위 없음'));
  fireEvent.press(view.getByText('롤'));
  fireEvent.press(await view.findByText("+ '가상 휴지' 새 품목으로 추가"));
  expect(view.getByRole('radio', { name: '롤', checked: true })).toBeTruthy();
});

it('촬영을 취소하면 입력 화면에 머물고 증빙이나 매입을 만들지 않는다', async () => {
  const view = render(<NewPurchaseScreen />);
  fireEvent.press(view.getByLabelText('사진 추가'));
  await act(async () => { fireEvent.press(view.getByText('카메라 촬영')); });
  await waitFor(() => expect(mockCamera).toHaveBeenCalled());
  expect(view.getByText('품목별')).toBeTruthy();
  expect(view.getByLabelText('매입 저장')).toBeTruthy();
  expect(mockUploadEvidence).not.toHaveBeenCalled();
  expect(mockWrite).not.toHaveBeenCalled();
});

it('같은 매장의 권한 버전 갱신은 매입 초안을 보존하고 매장 전환은 비운다', async () => {
  const view = await filledPurchase();
  mockRevision = '2';
  view.rerender(<NewPurchaseScreen />);
  expect(view.getByLabelText('거래처 가상 거래처')).toBeTruthy();
  expect(view.getByLabelText('합계 20,000원')).toBeTruthy();
  mockStoreId = 'other';
  view.rerender(<NewPurchaseScreen />);
  expect(view.getByLabelText('거래처 골라 주세요')).toBeTruthy();
});


describe('S29 v2 확정 시안', () => {
  const tempDraft = (patch: Record<string, unknown> = {}) => ({
    id: 'temp-1', savedAt: new Date(2026, 9, 2, 9, 12).toISOString(), date: '2026-09-28', supplier: '이어 적던 거래처', mode: 'items', type: '수기',
    rows: [{ name: '', inputName: '쌀', amount: '30000', quantity: '3', ingredient: { id: 'rice', name: '쌀', unit: 'kg' } }], amounts: {}, repeatDay: null, ...patch,
  });
  /** 뒤로 가기를 눌렀을 때 공통 훅이 화면에 묻는 것과 같다. */
  function tryLeave() {
    const leave = jest.fn();
    expect(mockShouldWarn).toBe(true);
    act(() => mockLeaveOptions?.onConfirm?.(leave));
    return leave;
  }

  it('달력에서 누른 날은 그 날로 채우고 알리며, 날짜 시트의 오늘로·완료로 오늘로 바꾼다', async () => {
    const view = render(<NewPurchaseScreen />);
    expect(view.getByText('매입 달력에서 누른 날이에요')).toBeTruthy();
    fireEvent.press(view.getByLabelText(/^매입일 /));
    fireEvent.press(view.getByText('오늘로'));
    fireEvent.press(view.getByLabelText('매입일 고르기 완료'));
    expect(view.getByLabelText(/^매입일 오늘 /)).toBeTruthy();
    expect(view.queryByText('매입 달력에서 누른 날이에요')).toBeNull();
  });

  it('적던 내용이 있으면 뒤로 갈 때 임시 저장 시트를 띄우고, 임시 저장하고 나가면 사진 없이 남긴 뒤 나간다', async () => {
    const view = await filledPurchase();
    await stageReceipt(view);
    const leave = tryLeave();
    expect(view.getByText('적던 매입을 임시 저장할까요?')).toBeTruthy();
    expect(view.getByText(/고른 사진은 남지 않아요/)).toBeTruthy();
    await act(async () => { fireEvent.press(view.getByText('임시 저장하고 나가기')); });
    expect(mockTempSave).toHaveBeenCalledWith(expect.objectContaining({
      id: expect.stringMatching(/^uuid-/), date: '2026-10-01', supplier: '가상 거래처', mode: 'items', repeatDay: null,
      rows: [expect.objectContaining({ amount: '20000', quantity: '2', ingredient: { id: 'rice', name: '쌀', unit: 'kg' } })],
    }));
    expect(JSON.stringify(mockTempSave.mock.calls[0][0])).not.toContain('receipt.jpg');
    expect(mockBypass).toHaveBeenCalled();
    expect(leave).toHaveBeenCalledTimes(1);
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it('저장하지 않고 나가기는 남기지 않고 나가고, 계속 적기는 머문다', async () => {
    const view = await filledPurchase();
    let leave = tryLeave();
    fireEvent.press(view.getByText('계속 적기'));
    expect(leave).not.toHaveBeenCalled();
    expect(view.queryByText('적던 매입을 임시 저장할까요?')).toBeNull();
    leave = tryLeave();
    fireEvent.press(view.getByText('저장하지 않고 나가기'));
    expect(leave).toHaveBeenCalledTimes(1);
    expect(mockTempSave).not.toHaveBeenCalled();
  });

  it('임시 저장에 실패하면 알리고 화면에 남는다', async () => {
    mockTempSave.mockRejectedValueOnce(new Error('disk full'));
    const view = await filledPurchase();
    const leave = tryLeave();
    await act(async () => { fireEvent.press(view.getByText('임시 저장하고 나가기')); });
    expect(alertSpy).toHaveBeenCalledWith('임시 저장하지 못했어요', expect.any(String));
    expect(leave).not.toHaveBeenCalled();
    expect(view.getByText('적던 매입을 임시 저장할까요?')).toBeTruthy();
  });

  it('입력 방식만 바꾼 빈 화면은 나갈 때 묻지 않고, 저장 결과를 모르는 동안에는 임시 저장을 권하지 않는다', async () => {
    const view = render(<NewPurchaseScreen />);
    fireEvent.press(view.getByText('금액별'));
    expect(mockShouldWarn).toBe(false);
    view.unmount();
    mockWrite.mockRejectedValueOnce(new PurchaseWriteError('unknown', 'lost'));
    const filled = await filledPurchase();
    await save(filled);
    act(() => mockLeaveOptions?.onConfirm?.(jest.fn()));
    expect(filled.queryByText('적던 매입을 임시 저장할까요?')).toBeNull();
    expect(alertSpy).toHaveBeenLastCalledWith('저장됐는지 아직 몰라요', '매입 내역에서 먼저 확인해 주세요.', expect.any(Array));
  });

  it('열 때 적다 만 매입을 보여 주고, 이어서 적으면 그 내용으로 채운 뒤 저장하면 그 임시 저장을 지운다', async () => {
    mockTempDrafts = [tempDraft(), tempDraft({ id: 'temp-2', supplier: '금액 없는 거래처', rows: [{ name: '', inputName: '파', amount: '', quantity: '' }] })];
    const view = render(<NewPurchaseScreen />);
    expect(view.getByText('적다 만 매입이 있어요')).toBeTruthy();
    expect(view.getByText('금액 없음')).toBeTruthy();
    expect(view.getByText('품목 1개 · 10월 2일 오전 9:12')).toBeTruthy();
    fireEvent.press(view.getByLabelText('이어 적던 거래처 · 9월 28일 이어서 적기'));
    expect(view.queryByText('적다 만 매입이 있어요')).toBeNull();
    expect(view.getByLabelText('거래처 이어 적던 거래처')).toBeTruthy();
    expect(view.getByLabelText('합계 30,000원')).toBeTruthy();
    expect(view.queryByText('매입 달력에서 누른 날이에요')).toBeNull();
    // 이어서 열고 손대지 않았으면 나갈 때 다시 묻지 않는다(임시 저장이 그대로 있다).
    expect(mockShouldWarn).toBe(false);
    mockWrite.mockResolvedValue({ purchaseId: 'saved' });
    await save(view);
    expect(mockWrite).toHaveBeenCalledWith(expect.objectContaining({ date: '2026-09-28', supplier: '이어 적던 거래처',
      rows: [expect.objectContaining({ ingredient_id: 'rice', quantity: 3, amount: 30000 })] }));
    expect(mockTempRemove).toHaveBeenCalledWith('temp-1');
  });

  it('적다 만 매입은 지우기로 지우고, 새로 적기로 닫는다', () => {
    mockTempDrafts = [tempDraft()];
    const view = render(<NewPurchaseScreen />);
    fireEvent.press(view.getByLabelText('이어 적던 거래처 · 9월 28일 임시 저장 지우기'));
    expect(mockTempRemove).toHaveBeenCalledWith('temp-1');
    fireEvent.press(view.getByText('새로 적기'));
    expect(view.queryByText('적다 만 매입이 있어요')).toBeNull();
    expect(view.getByLabelText('거래처 골라 주세요')).toBeTruthy();
  });

  it('사장·점장은 고정 지출에 추가를 켜고 말일을 골라 매입 저장 뒤 같은 금액으로 넣는다', async () => {
    const firstUuid = `uuid-${mockUuid + 1}`;
    const view = await filledPurchase();
    fireEvent.press(view.getByRole('switch', { name: '고정 지출에 추가' }));
    expect(view.getByLabelText('매달 나가는 날 1일, 눌러서 바꾸기')).toBeTruthy();
    fireEvent.press(view.getByLabelText('매달 나가는 날 1일, 눌러서 바꾸기'));
    expect(view.getByLabelText('30일, 고를 수 없어요').props.accessibilityState).toMatchObject({ disabled: true });
    fireEvent.press(view.getByLabelText('말일'));
    fireEvent.press(view.getByLabelText('매달 나가는 날 고르기 완료'));
    expect(view.getByLabelText('매달 나가는 날 말일, 눌러서 바꾸기')).toBeTruthy();
    mockWrite.mockResolvedValue({ purchaseId: 'saved' });
    await save(view);
    expect(mockRecurringAdd).toHaveBeenCalledWith({ ruleId: expect.stringMatching(/^uuid-/), purchaseDate: '2026-10-01', supplier: '가상 거래처', amount: 20000, day: 31, now: expect.any(Date) });
    // 규칙 ID는 임시 저장 ID(이 화면의 첫 UUID)와 따로 만든다.
    expect(mockRecurringAdd.mock.calls[0][0].ruleId).not.toBe(firstUuid);
    expect(mockWrite.mock.invocationCallOrder[0]).toBeLessThan(mockRecurringAdd.mock.invocationCallOrder[0]);
    await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1), LEAVE);
  });

  it('고정 지출만 못 넣으면 매입은 저장됐다고 알리고, 다시 넣기는 같은 규칙 ID로 다시 보낸다', async () => {
    mockRecurringAdd.mockRejectedValueOnce(new Error('network'));
    const view = await filledPurchase();
    fireEvent.press(view.getByRole('switch', { name: '고정 지출에 추가' }));
    mockWrite.mockResolvedValue({ purchaseId: 'saved' });
    await save(view);
    expect(alertSpy).toHaveBeenCalledWith('매입은 저장했어요', '고정 지출에 넣었는지 확인하지 못했어요. 다시 넣을까요?', expect.any(Array), { cancelable: false });
    await act(async () => { pressAlert('매입은 저장했어요', '다시 넣기'); });
    await waitFor(() => expect(mockRecurringAdd).toHaveBeenCalledTimes(2));
    expect(mockRecurringAdd.mock.calls[1][0].ruleId).toBe(mockRecurringAdd.mock.calls[0][0].ruleId);
    // 다시 넣을 때도 처음 시각으로 시작 월을 정한다(그사이 달이 바뀌어도 같은 규칙).
    expect(mockRecurringAdd.mock.calls[1][0].now).toBe(mockRecurringAdd.mock.calls[0][0].now);
    expect(mockWrite).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1), LEAVE);
  });

  it('고정 지출을 넣을 수 없으면 회색 안내 한 줄만 보이고 넣지 않는다', async () => {
    mockCanAddRecurring = false;
    const view = await filledPurchase();
    expect(view.getByText('고정 지출은 사장·점장·직원이 넣을 수 있어요')).toBeTruthy();
    expect(view.queryByRole('switch')).toBeNull();
    mockWrite.mockResolvedValue({ purchaseId: 'saved' });
    await save(view);
    expect(mockRecurringAdd).not.toHaveBeenCalled();
  });

  it('저장 결과를 몰랐다가 이미 있었다고 확인하면 고정 지출은 그때 넣는다', async () => {
    mockWrite.mockRejectedValueOnce(new PurchaseWriteError('unknown', 'lost'));
    const view = await filledPurchase();
    fireEvent.press(view.getByRole('switch', { name: '고정 지출에 추가' }));
    await save(view);
    expect(mockRecurringAdd).not.toHaveBeenCalled();
    pressAlert('저장됐는지 확인이 필요해요', '내역 확인');
    const back = view.getAllByLabelText('뒤로');
    fireEvent.press(back[back.length - 1]);
    act(() => { view.UNSAFE_getByType(Modal).props.onDismiss?.(); });
    pressAlert('방금 매입이 목록에 있었나요?', '있었어요');
    await waitFor(() => expect(mockRecurringAdd).toHaveBeenCalledTimes(1));
    expect(mockWrite).toHaveBeenCalledTimes(1);
  });

  it('카테고리를 불러오는 중에는 그 자리만 스켈레톤, 실패하면 다시 불러오기를 보이고 저장을 끈다', async () => {
    mockCategories = { categories: [], loading: true, refetch: mockCategoryRefetch };
    const view = render(<NewPurchaseScreen />);
    expect(view.getByLabelText('매입 카테고리를 불러오고 있어요')).toBeTruthy();
    expect(view.getByLabelText('합계 0원')).toBeTruthy();
    expect(view.getByLabelText(/^매입일 /)).toBeTruthy();
    view.unmount();
    mockCategories = { categories: [], loading: false, error: 'failed', refetch: mockCategoryRefetch };
    const failed = render(<NewPurchaseScreen />);
    await pickSupplier(failed, '가상 거래처');
    fireEvent.press(failed.getByText('다시 불러오기'));
    expect(mockCategoryRefetch).toHaveBeenCalled();
    expect(failed.getByLabelText('매입 저장').props.accessibilityState).toMatchObject({ disabled: true });
  });
});

describe('S29 교차검증 후속', () => {
  const resumable = (patch: Record<string, unknown> = {}) => ({
    id: 'temp-1', savedAt: new Date(2026, 9, 2, 9, 12).toISOString(), date: '2026-09-28', supplier: '이어 적던 거래처', mode: 'items', type: '수기',
    rows: [{ name: '', inputName: '쌀', amount: '30000', quantity: '3', ingredient: { id: 'rice', name: '쌀', unit: 'kg' } }], amounts: {}, repeatDay: null, ...patch,
  });

  it('이어서 적은 재고 품목이 매장에서 지워졌으면 목록 크기와 상관없이 ID로 확인해 연결을 풀고 이름만 남긴다', async () => {
    mockCheckIngredients.mockResolvedValue(new Set());
    mockTempDrafts = [resumable()];
    const view = render(<NewPurchaseScreen />);
    fireEvent.press(view.getByLabelText('이어 적던 거래처 · 9월 28일 이어서 적기'));
    await waitFor(() => expect(mockCheckIngredients).toHaveBeenCalledWith(['rice']));
    mockWrite.mockResolvedValue({ purchaseId: 'saved' });
    await save(view);
    const row = mockWrite.mock.calls[0][0].rows[0];
    expect(row.ingredient_id ?? null).toBeNull();
    expect(row.name).toBe('쌀');
  });

  it('재고 확인에 실패하면 연결을 그대로 둔다(서버가 다시 확인한다)', async () => {
    mockCheckIngredients.mockRejectedValue(new Error('offline'));
    mockTempDrafts = [resumable()];
    const view = render(<NewPurchaseScreen />);
    fireEvent.press(view.getByLabelText('이어 적던 거래처 · 9월 28일 이어서 적기'));
    await waitFor(() => expect(mockCheckIngredients).toHaveBeenCalled());
    mockWrite.mockResolvedValue({ purchaseId: 'saved' });
    await save(view);
    expect(mockWrite.mock.calls[0][0].rows[0]).toEqual(expect.objectContaining({ ingredient_id: 'rice' }));
  });

  it('저장 결과를 모르는 동안 나가려 하면 저장 안 됨으로 단정하지 않고 내역 확인을 먼저 권한다', async () => {
    mockWrite.mockRejectedValueOnce(new PurchaseWriteError('unknown', 'lost'));
    mockTempDrafts = [resumable()];
    const view = render(<NewPurchaseScreen />);
    fireEvent.press(view.getByLabelText('이어 적던 거래처 · 9월 28일 이어서 적기'));
    await save(view);
    // 이어서 열고 고치지 않은 채 저장했어도, 결과를 모르면 나갈 때 반드시 묻는다.
    expect(mockShouldWarn).toBe(true);
    const leave = jest.fn();
    act(() => mockLeaveOptions?.onConfirm?.(leave));
    expect(alertSpy).toHaveBeenLastCalledWith('저장됐는지 아직 몰라요',
      '매입 내역에서 먼저 확인해 주세요. 이어서 적던 임시 저장은 남아 있어요. 내역에 있으면 임시 저장을 지워 주세요.', expect.any(Array));
    expect(view.queryByText('적던 매입을 임시 저장할까요?')).toBeNull();
    pressAlert('저장됐는지 아직 몰라요', '나가기');
    expect(leave).toHaveBeenCalledTimes(1);
    expect(mockBypass).toHaveBeenCalled();
  });

  it('사진만 고르고 적은 내용이 없으면 임시 저장 대신 기본 확인으로 묻는다', async () => {
    const view = render(<NewPurchaseScreen />);
    await stageReceipt(view);
    expect(mockShouldWarn).toBe(true);
    expect(mockLeaveOptions?.onConfirm).toBeUndefined();
  });

  it('서버가 고정 지출을 거절하면 다시 넣기 없이 이유만 알린다', async () => {
    const { UserFacingError } = jest.requireActual('../../lib/utils/error');
    mockRecurringAdd.mockRejectedValueOnce(new UserFacingError('같은 이름의 고정비가 있어요.'));
    const view = await filledPurchase();
    fireEvent.press(view.getByRole('switch', { name: '고정 지출에 추가' }));
    mockWrite.mockResolvedValue({ purchaseId: 'saved' });
    await save(view);
    await waitFor(() => expect(alertSpy).toHaveBeenCalledWith('매입은 저장했어요', '고정 지출에는 넣지 못했어요. 같은 이름의 고정비가 있어요.', expect.any(Array), { cancelable: false }));
    const buttons = alertSpy.mock.calls.find(([title, body]) => title === '매입은 저장했어요' && String(body).startsWith('고정 지출에는'))![2] as { text: string }[];
    expect(buttons.map(b => b.text)).toEqual(['확인']);
    await act(async () => { pressAlert('매입은 저장했어요', '확인'); });
    expect(mockRecurringAdd).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1), LEAVE);
  });
});
