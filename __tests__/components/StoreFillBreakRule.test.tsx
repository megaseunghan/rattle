import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { notifyManager } from '@tanstack/react-query';
import { queryClient as mockSharedQueryClient } from '../../lib/query/client';
import { StoreFillScreen } from '../../lib/components/store-fill/StoreFillScreen';
import { BreakRuleSheet } from '../../lib/components/store-fill/BreakRuleSheet';
import {
  breakRuleInput, BREAK_MINUTE_OPTIONS, breakStartNote, initialBreakDraft, isBreakDraftChanged, isBreakMinutesValid,
} from '../../lib/components/store-fill/breakRuleValues';
import type { StoreBreakRule } from '../../types';

notifyManager.setScheduler(callback => callback());

jest.mock('react-native-safe-area-context', () => {
  const { View } = jest.requireActual('react-native');
  return { useSafeAreaInsets: () => ({ top: 0, left: 0, right: 0, bottom: 34 }), SafeAreaView: View };
});
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../../lib/components/ui/SheetModal', () => ({ SheetModal: ({ visible, children }: { visible: boolean; children: unknown }) => (visible ? children : null) }));
const mockConfirmDiscard = jest.fn();
jest.mock('../../lib/utils/confirmDiscard', () => ({ confirmDiscard: (...args: unknown[]) => mockConfirmDiscard(...args) }));
jest.mock('expo-router', () => ({ router: { canGoBack: () => true, back: jest.fn(), replace: jest.fn() } }));

const FILLED = {
  id: 'store', payroll_close_day: 0, payday_month_offset: 1, payday_day: 10, payday_holiday_rule: 'before',
  headcount_class: 'under5', business_entity_type: 'individual', vat_type: 'general', business_number: null,
  social_insurance_enrolled: false, industrial_accident_industry: null,
};
let mockAuth: Record<string, unknown>;
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => mockAuth }));
jest.mock('../../lib/services/stores', () => ({ getStoreFill: async () => FILLED, updateStoreFill: jest.fn() }));
jest.mock('../../lib/services/industrialAccident', () => ({ getIndustrialAccidentIndustries: async () => [] }));
jest.mock('../../lib/services/attendance', () => ({ getAttendancePunches: async () => ({ status: 'success', data: { rows: [], nextOffset: null } }) }));

let mockRules: StoreBreakRule[] | null = [];
let mockRuleError: Error | null = null;
const mockSetRule = jest.fn();
const mockRefetchRules = jest.fn();
jest.mock('../../lib/hooks/useBreakRules', () => ({
  useBreakRules: () => ({ rules: mockRules, loading: false, error: mockRuleError, refetch: mockRefetchRules, saving: false,
    setRule: (...args: unknown[]) => mockSetRule(...args), setWaived: jest.fn(), ruleFor: () => null }),
}));

const HOURLY: StoreBreakRule = { pay_type: 'hourly', enabled: true, min4_minutes: 30, min8_minutes: 60, effective_from: '2026-12-01' };

beforeEach(() => {
  mockSharedQueryClient.clear();
  mockAuth = { user: { id: 'owner' }, store: { id: 'store', owner_id: 'owner' }, currentRole: 'admin', refreshStore: jest.fn(async () => {}) };
  mockRules = [];
  mockRuleError = null;
  mockSetRule.mockReset().mockResolvedValue({ data: null, refreshRequired: false });
  mockRefetchRules.mockReset().mockResolvedValue({ error: null });
  mockConfirmDiscard.mockReset();
});

describe('휴게 시간 값(순수 함수)', () => {
  test('고를 수 있는 분은 모두 서버 허용 범위 0~180분 안이다', () => {
    expect(BREAK_MINUTE_OPTIONS.every(isBreakMinutesValid)).toBe(true);
    expect(isBreakMinutesValid(181)).toBe(false);
    expect(isBreakMinutesValid(-1)).toBe(false);
    expect(isBreakMinutesValid(12.5)).toBe(false);
  });
  test('끄면 분을 보내지 않고, 켜면 두 분을 함께 보낸다', () => {
    expect(breakRuleInput('hourly', { enabled: false, min4: 30, min8: 60 })).toEqual({ payType: 'hourly', enabled: false, min4: null, min8: null });
    expect(breakRuleInput('monthly', { enabled: true, min4: 15, min8: 45 })).toEqual({ payType: 'monthly', enabled: true, min4: 15, min8: 45 });
  });
  test('정한 적이 없으면 기본값(30분·1시간)으로 열고 바로 저장할 수 있다', () => {
    expect(initialBreakDraft(null)).toEqual({ enabled: true, min4: 30, min8: 60 });
    expect(isBreakDraftChanged(null, initialBreakDraft(null))).toBe(true);
    expect(isBreakDraftChanged(HOURLY, initialBreakDraft(HOURLY))).toBe(false);
    expect(isBreakDraftChanged(HOURLY, { enabled: true, min4: 45, min8: 60 })).toBe(true);
  });
  test('적용 안내에 오늘 날짜를 넣는다', () => {
    expect(breakStartNote('2026-12-14')).toBe('오늘(12월 14일) 근무부터 적용해요. 지난 기록은 바뀌지 않아요.');
  });
});

test('사장님: 시급제 휴게 줄을 눌러 스위치·분을 고르고 저장한다', async () => {
  render(<StoreFillScreen />);
  const hourly = await screen.findByRole('button', { name: /^시급제/ });
  fireEvent.press(hourly);
  expect(screen.getByText('시급제 휴게 시간')).toBeTruthy();
  expect(screen.getByText(/휴게를 못 준 날은 그날 근무에서/)).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: '4시간 이상 일하면, 30분' }));
  fireEvent.press(screen.getByText('45분'));
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: '저장하기' })); });
  expect(mockSetRule).toHaveBeenCalledWith({ payType: 'hourly', enabled: true, min4: 45, min8: 60 });
  await waitFor(() => expect(screen.queryByText('시급제 휴게 시간')).toBeNull());
});

test('사장님: 켜 둔 기준을 끄면 분 없이 저장한다', async () => {
  mockRules = [HOURLY];
  render(<StoreFillScreen />);
  fireEvent.press(await screen.findByRole('button', { name: /^시급제/ }));
  fireEvent(screen.getByLabelText('휴게 시간 빼기'), 'valueChange', false);
  expect(screen.queryByText('4시간 이상 일하면')).toBeNull();
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: '저장하기' })); });
  expect(mockSetRule).toHaveBeenCalledWith({ payType: 'hourly', enabled: false, min4: null, min8: null });
});

test('바뀐 게 없으면 저장하기를 누를 수 없다', async () => {
  mockRules = [HOURLY];
  render(<StoreFillScreen />);
  fireEvent.press(await screen.findByRole('button', { name: /^시급제/ }));
  expect(screen.getByRole('button', { name: '저장하기' })).toBeDisabled();
});

test('점장은 휴게 값만 보고 시트를 열 수 없다', async () => {
  mockAuth = { ...mockAuth, user: { id: 'manager' } };
  mockRules = [HOURLY];
  render(<StoreFillScreen />);
  const row = await screen.findByLabelText(/^시급제/);
  fireEvent.press(row);
  expect(screen.queryByText('시급제 휴게 시간')).toBeNull();
  expect(mockSetRule).not.toHaveBeenCalled();
});

test('저장은 됐는데 다시 불러오지 못하면 저장됐다고 알리고 다시 저장하게 하지 않는다', async () => {
  mockSetRule.mockResolvedValue({ data: null, refreshRequired: true });
  render(<StoreFillScreen />);
  fireEvent.press(await screen.findByRole('button', { name: /^월급제/ }));
  expect(screen.getByText('월급제 휴게 시간')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: '저장하기' })); });
  expect(await screen.findByText('저장했어요. 바뀐 내용을 불러오지 못했어요.')).toBeTruthy();
  fireEvent.press(screen.getByLabelText(/^월급제/));
  expect(screen.queryByText('월급제 휴게 시간')).toBeNull();
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: /저장했어요. 바뀐 내용을 불러오지 못했어요./ })); });
  expect(mockRefetchRules).toHaveBeenCalled();
});

test('서버가 거절하면 시트 안에 안내하고 닫지 않는다', async () => {
  const { UserFacingError } = jest.requireActual('../../lib/utils/error');
  mockSetRule.mockRejectedValue(new UserFacingError('휴게 기준은 사장님이 정해요. 사장님에게 요청해 주세요.'));
  render(<StoreFillScreen />);
  fireEvent.press(await screen.findByRole('button', { name: /^시급제/ }));
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: '저장하기' })); });
  expect(screen.getByText('휴게 기준은 사장님이 정해요. 사장님에게 요청해 주세요.')).toBeTruthy();
  expect(screen.getByText('시급제 휴게 시간')).toBeTruthy();
});

test('휴게 기준을 불러오지 못하면 없음으로 보이지 않고 다시 불러오기를 둔다', async () => {
  mockRules = null; mockRuleError = new Error('x');
  render(<StoreFillScreen />);
  expect(await screen.findByText('휴게 시간을 불러오지 못했어요')).toBeTruthy();
  expect(screen.queryByLabelText(/^시급제/)).toBeNull();
});

test('처음 정할 때도 값을 바꾸고 닫으면 버릴지 묻는다', async () => {
  render(<StoreFillScreen />);
  fireEvent.press(await screen.findByRole('button', { name: /^시급제/ }));
  fireEvent.press(screen.getByRole('button', { name: '4시간 이상 일하면, 30분' }));
  fireEvent.press(screen.getByText('45분'));
  fireEvent.press(screen.getByRole('button', { name: '닫기' }));
  expect(mockConfirmDiscard).toHaveBeenCalledTimes(1);
  expect(screen.getByText('시급제 휴게 시간')).toBeTruthy();
});

test('처음 정할 때 아무것도 바꾸지 않았으면 묻지 않고 닫는다', async () => {
  render(<StoreFillScreen />);
  fireEvent.press(await screen.findByRole('button', { name: /^시급제/ }));
  fireEvent.press(screen.getByRole('button', { name: '닫기' }));
  expect(mockConfirmDiscard).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.queryByText('시급제 휴게 시간')).toBeNull());
});

test('저장 중에는 펼쳐 둔 분 선택지도 누를 수 없다', () => {
  const props = { visible: true, payType: 'hourly' as const, rule: HOURLY, today: '2026-12-05', error: null, onClose: jest.fn(), onSave: jest.fn() };
  const view = render(<BreakRuleSheet {...props} saving={false} />);
  fireEvent.press(screen.getByRole('button', { name: '4시간 이상 일하면, 30분' }));
  view.rerender(<BreakRuleSheet {...props} saving />);
  const option = screen.getByRole('radio', { name: '45분' });
  expect(option).toBeDisabled();
  fireEvent.press(option);
  expect(screen.getByRole('radio', { name: '30분' })).toHaveProp('accessibilityState', expect.objectContaining({ checked: true }));
});
