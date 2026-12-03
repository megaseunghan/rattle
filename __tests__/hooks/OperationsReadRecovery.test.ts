import { act, renderHook, waitFor } from '@testing-library/react-native';
import { notifyManager } from '@tanstack/react-query';
import { clearQueryData } from '../../lib/query/client';
import { useManualSales } from '../../lib/hooks/useManualSales';
const mockSales = jest.fn(), mockDelete = jest.fn();
let mockStore = 's';
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ store: { id: mockStore }, user: { id: 'u' }, realRole: 'admin', currentRole: 'admin', canManageStore: true, access: { is_owner: true, employee_id: 'self' }, devPreviewMode: 'self' }) }));
jest.mock('../../lib/services/manualSales', () => ({ getManualSalesByMonth: (...a:unknown[]) => mockSales(...a), deleteManualSale: (...a:unknown[]) => mockDelete(...a) }));
const sale = { id: 'sale', store_id: 's', date: '2026-10-01', cash_amount: 100, card_amount: 200 };
function deferred() { let resolve!:(v:any)=>void; const promise = new Promise<any>(yes=>{resolve=yes;}); return {promise,resolve}; }
beforeAll(() => notifyManager.setNotifyFunction(callback => { act(() => callback()); }));
afterAll(() => notifyManager.setNotifyFunction(callback => callback()));
beforeEach(async () => { await act(async () => { await clearQueryData(); }); mockStore = 's'; mockSales.mockReset().mockResolvedValue([sale]); mockDelete.mockReset().mockResolvedValue(undefined); });
afterEach(async () => { await act(async () => { await clearQueryData(); }); });
it('수기 매출 조회 실패는 합계 0원이나 빈 목록 성공과 구분하고 재시도로 복구한다', async () => {
 mockSales.mockRejectedValueOnce(new Error('offline')); const {result} = renderHook(()=>useManualSales('2026-10'));
 await act(async()=>{await result.current.refetch();}); await waitFor(()=>expect(result.current.error).toBeTruthy());
 expect(result.current.total).toBeNull(); expect(result.current.ready).toBe(false);
 await act(async()=>{await result.current.refetch();}); await waitFor(()=>expect(result.current.total).toBe(300)); expect(result.current.error).toBeNull();
});
it('갱신 실패에도 이전 수기 매출을 유지하되 합계를 확정하지 않고 삭제를 막는다', async () => {
 const {result}=renderHook(()=>useManualSales('2026-10')); await act(async()=>{await result.current.refetch();}); await waitFor(()=>expect(result.current.ready).toBe(true));
 mockSales.mockRejectedValueOnce(new Error('offline')); await act(async()=>{await result.current.refetch();}); await waitFor(()=>expect(result.current.error).toBeTruthy());
 expect(result.current.sales).toEqual([sale]); expect(result.current.total).toBeNull(); await act(async()=>{await result.current.remove(sale.id);}); expect(mockDelete).not.toHaveBeenCalled();
});
it('삭제 실패는 내역을 지우지 않고 재조회 전 반복 삭제를 막는다', async () => {
 const {result}=renderHook(()=>useManualSales('2026-10')); await act(async()=>{await result.current.refetch();}); await waitFor(()=>expect(result.current.ready).toBe(true));
 mockDelete.mockRejectedValueOnce(new Error('lost')); await act(async()=>{await result.current.remove(sale.id);});
 expect(result.current.sales).toEqual([sale]); expect(result.current.actionError).toBeTruthy(); expect(result.current.total).toBeNull(); await act(async()=>{await result.current.remove(sale.id);}); expect(mockDelete).toHaveBeenCalledTimes(1);
 mockSales.mockResolvedValueOnce([]); await act(async()=>{await result.current.refetch();}); await waitFor(()=>expect(result.current.sales).toEqual([])); expect(result.current.actionError).toBeNull();
});
it('월 변경 후 이전 수기 매출 응답이 현재 월에 섞이지 않는다', async () => {
 const old=deferred(); mockSales.mockReturnValueOnce(old.promise); const {result,rerender}=renderHook((p:{month:string})=>useManualSales(p.month),{initialProps:{month:'2026-10'}});
 let pending!:Promise<void>; act(()=>{pending=result.current.refetch();}); rerender({month:'2026-09'}); mockSales.mockResolvedValueOnce([]);
 await act(async()=>{await result.current.refetch();}); await act(async()=>{old.resolve([sale]);await pending;}); await waitFor(()=>expect(result.current.sales).toEqual([]));
});
