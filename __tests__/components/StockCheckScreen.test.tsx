import React from 'react';
import { Alert } from 'react-native';
import { fireEvent, fireEventAsync, render, screen } from '@testing-library/react-native';
import { StockScreen } from '../../app/stock/index';
import { StoreAppBar } from '../../lib/components/StoreAppBar';

const mockPush = jest.fn();
const mockConfirm = jest.fn();
let mockChecks = new Map<string, any>();
let mockChecksFailed = false;
let mockAdjust = true;
let mockManage = false;
const NOW = new Date(2026, 11, 2, 15, 0);
const item = (id: string, name: string, category: string, current: number, min: number, unit = '개') => ({ id, store_id: 's', name, category, unit, current_stock: current, min_stock: min, last_price: 100, is_low_stock: current <= min });
let mockItems: any[] = [];

jest.mock('expo-router', () => ({ router: { push: (...args: unknown[]) => mockPush(...args), back: jest.fn() } }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ store: { id: 's' } }) }));
jest.mock('../../lib/hooks/useStorePermissions', () => ({ useStorePermissions: () => ({ canAdjustStock: mockAdjust, canManageStock: mockManage, isAdmin: false }) }));
jest.mock('../../lib/query/useRefreshOnReturn', () => ({ useRefreshOnReturn: () => undefined }));
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../../lib/components/CategoryManageModal', () => ({ CategoryManageModal: () => null }));
jest.mock('../../lib/components/ui/SheetModal', () => ({ SheetModal: ({ visible, children }: any) => visible ? children : null }));
jest.mock('../../lib/hooks/useStockOverview', () => ({ useStockOverview: () => ({
  items: mockItems, checks: mockChecks, categoryOrder: ['식자재', '비품'],
  categoryManager: { categories: ['식자재', '비품'], loading: false, add: jest.fn(), rename: jest.fn(), remove: jest.fn(), refetch: jest.fn() },
  loading: false, error: null, checksFailed: mockChecksFailed, checksLoading: false, refetch: jest.fn(), confirm: mockConfirm,
}) }));

beforeEach(() => {
  jest.useFakeTimers({ now: NOW });
  jest.clearAllMocks();
  mockAdjust = true; mockManage = false; mockChecksFailed = false;
  mockItems = [
    item('a', '아보카도', '식자재', 9, 15), item('b', '우유', '식자재', 1200, 500, 'mL'), item('c', '원두', '식자재', 0, 2, 'kg'),
    item('d', '레몬', '식자재', 1200, 10), item('e', '설탕', '식자재', 5, 1, 'kg'),
    item('f', '휴지', '비품', 3, 6, '롤'),
  ];
  mockChecks = new Map([['비품', { category: '비품', checked_at: new Date(2026, 10, 20, 10, 0).toISOString(), checked_by_name: '이도윤' }]]);
  mockConfirm.mockResolvedValue({ category: '비품', checked_at: NOW.toISOString(), checked_by_name: '이도윤' });
});
afterEach(() => jest.useRealTimers());

it('분류 카드·요약·7일 안내를 시안대로 보인다', () => {
  render(<StockScreen />);
  expect(screen.getByLabelText('품목 6개, 적은 품목 3개')).toBeTruthy();
  expect(screen.getByText('비품은 12일 동안 확인하지 않았어요')).toBeTruthy();
  expect(screen.getByText('12일 전 확인')).toBeTruthy();
  // 기록 없는 분류는 '확인 기록 없어요'만(7일 안내 대상 아님)
  expect(screen.getByText('확인 기록 없어요')).toBeTruthy();
  // 처음 4줄 + 더 보기, 적은 품목이 먼저
  expect(screen.getByText('1개 더 보기')).toBeTruthy();
  expect(screen.getByLabelText('아보카도, 9개, 기준 15개보다 적어요')).toBeTruthy();
  expect(screen.getByLabelText('원두, 0kg, 다 떨어졌어요')).toBeTruthy();
  expect(screen.getByLabelText('레몬, 1,200개')).toBeTruthy();
});

it('품목 줄을 누르면 그 분류 확인 시트가 열리고, 고친 수량만 보내 확인을 남긴다', async () => {
  render(<StockScreen />);
  fireEvent.press(screen.getByLabelText('휴지, 3롤, 기준 6롤보다 적어요'));
  expect(screen.getByText('마지막 확인 12일 전 · 이도윤')).toBeTruthy();
  expect(screen.getByText('기준 6롤보다 적어요')).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText('휴지 남은 양, 롤'), '10');
  await fireEventAsync.press(screen.getAllByText('비품 다 확인했어요').at(-1)!);
  expect(mockConfirm).toHaveBeenCalledWith({ category: '비품', counts: [{ id: 'f', current_stock: 10 }], items: [expect.objectContaining({ id: 'f' })] });
  expect(screen.getByText('비품을 지금 확인했다고 남겼어요')).toBeTruthy();
});

it('잘못 적은 수량은 저장하지 않고 그 자리에서 알려 준다', async () => {
  render(<StockScreen />);
  fireEvent.press(screen.getAllByLabelText('비품 확인하기')[0]);
  fireEvent.changeText(screen.getByLabelText('휴지 남은 양, 롤'), '-1');
  await fireEventAsync.press(screen.getAllByText('비품 다 확인했어요').at(-1)!);
  expect(mockConfirm).not.toHaveBeenCalled();
  expect(screen.getByText('수량을 0 이상의 숫자로 적어 주세요.')).toBeTruthy();
});

it('저장 실패는 시트 안에 남기고 입력을 지킨다', async () => {
  mockConfirm.mockRejectedValue(new Error('offline'));
  render(<StockScreen />);
  fireEvent.press(screen.getAllByLabelText('비품 확인하기')[0]);
  fireEvent.changeText(screen.getByLabelText('휴지 남은 양, 롤'), '7');
  await fireEventAsync.press(screen.getAllByText('비품 다 확인했어요').at(-1)!);
  expect(screen.getByText('확인을 남기지 못했어요. 다시 눌러 주세요.')).toBeTruthy();
  expect(screen.getByLabelText('휴지 남은 양, 롤').props.value).toBe('7');
});

it('고친 수량이 있으면 닫기 전에 묻는다', () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  render(<StockScreen />);
  fireEvent.press(screen.getAllByLabelText('비품 확인하기')[0]);
  fireEvent.changeText(screen.getByLabelText('휴지 남은 양, 롤'), '7');
  fireEvent.press(screen.getAllByLabelText('닫기').at(-1)!);
  expect(alert).toHaveBeenCalledWith('저장하지 않고 닫을까요?', expect.any(String), expect.any(Array));
  alert.mockRestore();
});

it('확인 기록을 못 불러오면 0일·완료로 꾸미지 않는다', () => {
  mockChecks = new Map(); mockChecksFailed = true;
  render(<StockScreen />);
  expect(screen.getAllByText('확인 기록을 못 불러왔어요')).toHaveLength(2);
  expect(screen.queryByText(/동안 확인하지 않았어요/)).toBeNull();
  // 시트도 '아직 확인 기록이 없어요'로 꾸미지 않는다
  fireEvent.press(screen.getAllByLabelText('비품 확인하기')[0]);
  expect(screen.getAllByText('확인 기록을 못 불러왔어요')).toHaveLength(3);
  expect(screen.queryByText('아직 확인 기록이 없어요')).toBeNull();
});

it('파트타이머는 품목 추가·분류 고치기 없이 수량 확인만 한다', () => {
  render(<StockScreen />);
  fireEvent.press(screen.getAllByLabelText('비품 확인하기')[0]);
  expect(screen.queryByText('품목 추가하기')).toBeNull();
  expect(screen.queryByText('분류 고치기')).toBeNull();
});

it('정규직은 시트에서 그 분류로 품목 추가를 연다', () => {
  mockManage = true;
  render(<StockScreen />);
  fireEvent.press(screen.getAllByLabelText('비품 확인하기')[0]);
  expect(screen.getByText('품목 추가하기')).toBeTruthy();
  expect(screen.queryByText('분류 고치기')).toBeNull();
});

it('상단 바 + 는 넘긴 이름으로 읽히고 누르면 실행된다', () => {
  const onPress = jest.fn();
  render(<StoreAppBar name="래틀 연남점" title="재고" unreadCount={0} onNotifications={jest.fn()} action={{ label: '품목 추가하기', onPress }} />);
  fireEvent.press(screen.getByLabelText('품목 추가하기'));
  expect(onPress).toHaveBeenCalled();
});

describe('묶음 단위 (2026-12-03 RQ-25·26)', () => {
  beforeEach(() => {
    mockItems = [
      { ...item('m', '우유', '식자재', 18500, 4000, 'ml'), pack_size: 1000, pack_label: '팩' },
      { ...item('v', '바닐라 시럽', '식자재', 1500, 1500, 'ml'), pack_size: 750, pack_label: '병' },
      item('a', '아보카도', '식자재', 9, 0),
    ];
  });

  it("카드는 온전한 묶음 수와 실제 양을 함께 보인다('18팩 · 18,500ml')", () => {
    render(<StockScreen />);
    expect(screen.getByText(' · 18,500ml')).toBeTruthy();
    expect(screen.getByLabelText('우유, 18팩 · 18,500ml')).toBeTruthy();
    expect(screen.getByLabelText('바닐라 시럽, 2병 · 1,500ml, 기준 2병보다 적어요')).toBeTruthy();
    expect(screen.getByLabelText('아보카도, 9개')).toBeTruthy();
  });

  it('확인 시트는 정수 묶음 수로 받고 품목 단위로 바꿔 보낸다', async () => {
    render(<StockScreen />);
    fireEvent.press(screen.getAllByLabelText('식자재 확인하기')[0]);
    expect(screen.getByText('1팩 = 1,000ml')).toBeTruthy();
    expect(screen.getByText('뜯은 팩·병은 빼고 남은 것만 세어 주세요.')).toBeTruthy();
    const milkInput = screen.getByLabelText('우유 남은 양, 팩 수, 1팩은 1,000ml');
    expect(milkInput.props.value).toBe('18');
    fireEvent.changeText(milkInput, '17');
    await fireEventAsync.press(screen.getAllByText('식자재 다 확인했어요').at(-1)!);
    expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ counts: [{ id: 'm', current_stock: 17000 }] }));
  });

  it('묶음 수에 소수를 적으면 저장하지 않고 정수로 적게 한다', async () => {
    render(<StockScreen />);
    fireEvent.press(screen.getAllByLabelText('식자재 확인하기')[0]);
    fireEvent.changeText(screen.getByLabelText('우유 남은 양, 팩 수, 1팩은 1,000ml'), '17.5');
    await fireEventAsync.press(screen.getAllByText('식자재 다 확인했어요').at(-1)!);
    expect(mockConfirm).not.toHaveBeenCalled();
    expect(screen.getByText('묶음 수는 0 이상의 정수로 적어 주세요.')).toBeTruthy();
  });
});
