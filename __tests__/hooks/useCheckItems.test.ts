import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useCheckItems } from '../../lib/components/notifications/useCheckItems';

const mockPush = jest.fn(), mockLoad = jest.fn(), mockHomeAlerts = jest.fn();
let mockToss: { todaySales: number; error: string | null };
let mockManage = true, mockScheduleCount: number | null = 0;
let mockBoardSummary: { unread_count: number; must_confirm: { id: string; title: string; created_at: string }[] } | null = null;
const mockBoardRefetch = jest.fn().mockResolvedValue(undefined);
jest.mock('../../lib/hooks/useBoard', () => ({ useBoardSummary: () => ({ summary: mockBoardSummary, refetch: mockBoardRefetch }) }));
jest.mock('expo-router', () => ({ router: { push: (...args: unknown[]) => mockPush(...args) } }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ store: { id: 's1' }, canManageStore: mockManage, canReadFinancials: true }) }));
jest.mock('../../lib/hooks/useTossSync', () => ({ useTossSync: () => ({ ...mockToss, loadTodaySales: mockLoad }) }));
jest.mock('../../lib/hooks/useHomeAlerts', () => ({ useHomeAlerts: (...args: unknown[]) => mockHomeAlerts(...args) }));
jest.mock('../../lib/hooks/useStoreFillPrompt', () => ({ useStoreFillPrompt: () => ({ closeDayAlert: null, paydayAlert: null }) }));
jest.mock('../../lib/hooks/usePendingScheduleRequestCount', () => ({ usePendingScheduleRequestCount: () => ({ count: mockScheduleCount, refetch: jest.fn() }) }));
jest.mock('../../lib/components/home/alerts/HomeAlertStack', () => ({ TITLES: { stock: '재고', tossNotSynced: '매출' } }));

const stockAlert = { key: 'stock-1', kind: 'stock', message: '우유 · 2팩 남았어요', actionLabel: '재고 확인', route: '/stock', hidden: true };
beforeEach(() => {
  jest.clearAllMocks(); mockManage = true; mockScheduleCount = 0; mockBoardSummary = null; mockBoardRefetch.mockResolvedValue(undefined); mockToss = { todaySales: 120000, error: null };
  mockLoad.mockResolvedValue(undefined);
  mockHomeAlerts.mockReturnValue({ allAlerts: [stockAlert], initialLoading: false, error: null, refetch: jest.fn() });
});

it('홈 알림 자료를 그대로 쓰고 홈에서 숨긴 것도 표시한다', async () => {
  const { result } = renderHook(() => useCheckItems(true));
  await waitFor(() => expect(mockLoad).toHaveBeenCalled());
  expect(result.current.items).toEqual([expect.objectContaining({ key: 'stock-1', title: '우유 · 2팩 남았어요', description: '재고 · 재고 확인', hidden: true })]);
  act(() => result.current.items[0].onPress());
  expect(mockPush).toHaveBeenCalledWith('/stock');
});
it('오늘 매출을 읽기 전과 읽기 실패 때는 매출을 넘기지 않아 동기화 카드가 잘못 뜨지 않는다', async () => {
  let finish!: () => void; mockLoad.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  mockToss.todaySales = 0;
  const { rerender } = renderHook(() => useCheckItems(true));
  expect(mockHomeAlerts).toHaveBeenLastCalledWith(undefined, undefined, true, true);
  await act(async () => finish());
  expect(mockHomeAlerts).toHaveBeenLastCalledWith(0, undefined, true, true);
  mockToss.error = '조회 실패'; rerender({});
  expect(mockHomeAlerts).toHaveBeenLastCalledWith(undefined, undefined, true, true);
});
it('직원은 오늘 매출을 읽지 않고 신청 카드도 받지 않는다', () => {
  mockManage = false;
  renderHook(() => useCheckItems(true));
  expect(mockLoad).not.toHaveBeenCalled();
  expect(mockHomeAlerts).toHaveBeenLastCalledWith(undefined, undefined, false, true);
});
it('사장·점장은 스케줄 변경 신청 카드를 맨 앞에 받는다', async () => {
  mockScheduleCount = 2;
  const { result } = renderHook(() => useCheckItems(true));
  await waitFor(() => expect(mockLoad).toHaveBeenCalled());
  expect(result.current.items[0]).toEqual(expect.objectContaining({ key: 'schedule-requests', hidden: false }));
});
it('꼭 확인할 공지는 직원에게도 맨 앞 카드로 오고, 다시 읽을 때 함께 받는다', async () => {
  mockManage = false; mockScheduleCount = 2;
  mockBoardSummary = { unread_count: 1, must_confirm: [{ id: 'p1', title: '영업시간 변경', created_at: '2026-12-05T01:00:00Z' }] };
  const { result } = renderHook(() => useCheckItems(true));
  expect(result.current.items[0]).toEqual(expect.objectContaining({ key: 'board-must-p1', title: '꼭 확인할 공지가 있어요', hidden: false }));
  result.current.items[0].onPress();
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/board/[id]', params: { id: 'p1' } });
  await act(async () => { await result.current.refetch(); });
  expect(mockBoardRefetch).toHaveBeenCalledTimes(1);
});
it('화면이 비활성이면 오늘 매출을 읽지 않는다', () => {
  renderHook(() => useCheckItems(false));
  expect(mockLoad).not.toHaveBeenCalled();
});
