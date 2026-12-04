const mockRpc = jest.fn();
jest.mock('../../lib/supabase', () => ({ supabase: { rpc: (...a: unknown[]) => mockRpc(...a) } }));
jest.mock('../../lib/services/cacheInvalidation', () => ({ invalidateCachedStore: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../../lib/services/evidence', () => ({ discardParentEvidence: jest.fn() }));
import { getPurchaseItemLines } from '../../lib/services/purchases';

beforeEach(() => { mockRpc.mockReset(); });

test('파트타이머 품목 줄은 단가 없는 RPC로 받고 수량을 숫자로 바꾼다', async () => {
  mockRpc.mockResolvedValue({ data: [{ id: 'i', name: '우유', quantity: '2.5', unit: '개' }], error: null });
  await expect(getPurchaseItemLines('p')).resolves.toEqual([{ id: 'i', name: '우유', quantity: 2.5, unit: '개' }]);
  expect(mockRpc).toHaveBeenCalledWith('get_purchase_item_lines', { p_purchase_id: 'p' });
});

test('서버에 함수가 아직 없으면(PGRST202) 빈 품목으로 꾸미지 않고 실패로 알린다', async () => {
  mockRpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
  await expect(getPurchaseItemLines('p')).rejects.toThrow();
});

test('그 밖의 서버 오류는 그대로 실패로 알린다', async () => {
  mockRpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'forbidden' } });
  await expect(getPurchaseItemLines('p')).rejects.toThrow('forbidden');
});
