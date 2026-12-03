import { act, renderHook } from '@testing-library/react-native';
import { usePurchaseRecurringExpense } from '../../lib/hooks/usePurchaseRecurringExpense';
import { defaultRepeatDay, purchaseRecurringStartMonth, repeatDayLabel } from '../../lib/utils/purchaseRecurring';
import { saveRecurringFixedExpense } from '../../lib/services/recurringFixedExpenses';

let mockAuth: Record<string, unknown>;
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => mockAuth }));
jest.mock('../../lib/services/recurringFixedExpenses', () => ({ saveRecurringFixedExpense: jest.fn() }));
const save = saveRecurringFixedExpense as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  mockAuth = { user: { id: 'u' }, store: { id: 'store' }, storeRole: 'owner', permissionsReady: true, canManageStore: true, canReadFinancials: true, devPreviewMode: 'self' };
  save.mockResolvedValue('rule');
});

describe('고정 지출 날짜·시작 월', () => {
  it('매입한 달의 다음 달부터 넣고, 지난 달이 이미 지났으면 이번 달부터 넣는다(서버는 지난 달 시작을 거절)', () => {
    const now = new Date('2026-12-02T03:00:00Z'); // 한국 12월 2일
    expect(purchaseRecurringStartMonth('2026-12-01', now)).toBe('2027-01');
    expect(purchaseRecurringStartMonth('2026-11-28', now)).toBe('2026-12');
    expect(purchaseRecurringStartMonth('2026-09-10', now)).toBe('2026-12');
  });
  it('한국 시각으로 달을 판단한다', () => {
    // UTC 11월 30일 16시 = 한국 12월 1일 01시
    expect(purchaseRecurringStartMonth('2026-11-15', new Date('2026-11-30T16:00:00Z'))).toBe('2026-12');
  });
  it('30·31일에 산 매입은 말일(31)로, 나머지는 그 날로 미리 고른다', () => {
    expect(defaultRepeatDay('2026-11-30')).toBe(31);
    expect(defaultRepeatDay('2026-10-31')).toBe(31);
    expect(defaultRepeatDay('2026-12-25')).toBe(25);
    expect(repeatDayLabel(31)).toBe('말일');
    expect(repeatDayLabel(5)).toBe('5일');
  });
});

describe('usePurchaseRecurringExpense', () => {
  it('사장·점장만 넣을 수 있고 같은 규칙 ID로 다음 달부터 매달 비용 고정비를 만든다', async () => {
    const { result } = renderHook(() => usePurchaseRecurringExpense());
    expect(result.current.canAdd).toBe(true);
    await act(async () => {
      await result.current.add({ ruleId: 'rule-1', purchaseDate: '2026-12-01', supplier: ' 가상 우유 ', amount: 91800, day: 31, now: new Date('2026-12-02T03:00:00Z') });
    });
    expect(save).toHaveBeenCalledWith({
      rule_id: 'rule-1', store_id: 'store', effective_month: '2027-01', name: '가상 우유', amount: 91800, payment_day: 31,
      active: true, end_month: null, source_expense_id: null, expected_revision: null,
    });
  });

  it('손익을 공유받은 정규직도 넣을 수 있다(권한 표 ③ 2026-12-03)', async () => {
    mockAuth = { ...mockAuth, storeRole: 'employee', canManageStore: false };
    const { result } = renderHook(() => usePurchaseRecurringExpense());
    expect(result.current.canAdd).toBe(true);
  });

  it('파트타이머·미리보기·손익 권한 없음·권한 확인 전이면 넣지 않고 거절한다', async () => {
    const base = { storeRole: 'owner', canManageStore: true, canReadFinancials: true, devPreviewMode: 'self', permissionsReady: true };
    for (const patch of [{ storeRole: 'part_timer', canManageStore: false }, { devPreviewMode: 'employee' }, { canReadFinancials: false }, { permissionsReady: false }]) {
      mockAuth = { ...mockAuth, ...base, ...patch };
      const { result, unmount } = renderHook(() => usePurchaseRecurringExpense());
      expect(result.current.canAdd).toBe(false);
      await expect(result.current.add({ ruleId: 'r', purchaseDate: '2026-12-01', supplier: '가', amount: 1, day: 1 })).rejects.toThrow();
      unmount();
    }
    expect(save).not.toHaveBeenCalled();
  });

  it('1~29일과 말일(31) 밖의 날짜는 보내지 않는다', async () => {
    const { result } = renderHook(() => usePurchaseRecurringExpense());
    await expect(result.current.add({ ruleId: 'r', purchaseDate: '2026-12-01', supplier: '가', amount: 1, day: 30 })).rejects.toThrow();
    expect(save).not.toHaveBeenCalled();
  });
});
