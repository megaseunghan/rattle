const mockRpc = jest.fn();
const mockRange = jest.fn();
jest.mock('../../lib/supabase', () => ({ supabase: { rpc: (...a: unknown[]) => mockRpc(...a) } }));
import { getPurchaseNameRows } from '../../lib/services/purchaseNames';
import { READ_ALL_ROWS_PAGE_SIZE } from '../../lib/services/readAllRows';

const row = { purchase_id: 'p1', purchase_date: '2026-12-05', supplier: '가상 상회', item_names: ['우유', '달걀'], category_names: [] };

beforeEach(() => {
  mockRange.mockReset().mockResolvedValue({ data: [row], error: null });
  mockRpc.mockReset().mockReturnValue({ range: (...a: unknown[]) => mockRange(...a) });
});

test('한 달의 첫날~말일로 이름 전용 RPC를 부르고 페이지 범위를 건다', async () => {
  // Act
  const rows = await getPurchaseNameRows('store', '2026-02');
  // Assert
  expect(mockRpc).toHaveBeenCalledWith('get_purchase_name_rows', { p_store_id: 'store', p_from: '2026-02-01', p_to: '2026-02-28' });
  expect(mockRange).toHaveBeenCalledWith(0, READ_ALL_ROWS_PAGE_SIZE - 1);
  expect(rows).toEqual([row]);
});

test('응답에 금액·수량 칸이 섞여 와도 날짜·거래처·이름만 넘긴다', async () => {
  // Arrange
  mockRange.mockResolvedValue({ data: [{ ...row, amount: 12000, quantity: 3, supplier: null, item_names: null, category_names: ['식자재'] }], error: null });
  // Act
  const [only] = await getPurchaseNameRows('store', '2026-12');
  // Assert
  expect(only).toEqual({ purchase_id: 'p1', purchase_date: '2026-12-05', supplier: null, item_names: [], category_names: ['식자재'] });
  expect(Object.keys(only)).not.toContain('amount');
  expect(Object.keys(only)).not.toContain('quantity');
});

test('모양이 맞지 않는 줄이 있으면 빈 목록으로 꾸미지 않고 실패로 알린다', async () => {
  // Arrange
  mockRange.mockResolvedValue({ data: [row, { ...row, purchase_id: 'p2', item_names: [1] }], error: null });
  // Act / Assert
  await expect(getPurchaseNameRows('store', '2026-12')).rejects.toThrow('PURCHASE_NAMES_INVALID_RESPONSE');
});

test('서버 거절(권한·함수 없음)은 그대로 실패로 알린다', async () => {
  // Arrange
  mockRange.mockResolvedValue({ data: null, error: { code: '42501', message: 'PURCHASE_NAMES_FORBIDDEN' } });
  // Act / Assert
  await expect(getPurchaseNameRows('store', '2026-12')).rejects.toEqual({ code: '42501', message: 'PURCHASE_NAMES_FORBIDDEN' });
});

test('달 형식이 틀리거나 매장이 없으면 서버를 부르지 않는다', async () => {
  // Act / Assert
  await expect(getPurchaseNameRows('store', '2026-13')).rejects.toThrow('PURCHASE_NAMES_MONTH_INVALID');
  await expect(getPurchaseNameRows('', '2026-12')).rejects.toThrow('PURCHASE_NAMES_STORE_REQUIRED');
  expect(mockRpc).not.toHaveBeenCalled();
});
