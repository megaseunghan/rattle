import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { ExpensesScreen } from '../../lib/components/expenses/ExpensesScreen';

// 비용 달력(S06 v2) 화면 단위. 예전 비용 패널(ExpensesPanel)의 저장 규칙 — 날짜 필수, 예전 날짜 없는 기록 보존,
// 계정 전환 시 닫힘, 이월 고정비 전체 복사, 고정비는 반복 편집기 — 을 새 화면에서 다시 확인한다.
jest.mock('../../lib/components/EvidencePanel', () => ({ EvidencePanel: () => null }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: ({ children }: any) => children, useSafeAreaInsets: () => ({ top: 0, left: 0, right: 0, bottom: 34 }) }));
// 날짜 고르기: 누르면 mockPickDate를 고른 것으로 한다(iOS 휠 onChange(_, date) 모양).
let mockPickDate = new Date(2026, 10, 3, 12);
jest.mock('@react-native-community/datetimepicker', () => ({ onChange, testID }: any) => {
  const { Pressable } = require('react-native');
  return <Pressable testID={testID ?? 'date-picker'} onPress={() => onChange({ type: 'set' }, mockPickDate)} />;
});
jest.mock('expo-crypto', () => ({ randomUUID: () => 'fixed-rule' }));
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
// 실제 iOS처럼 시트가 닫힌 '뒤에' onDismiss를 부른다. mockHoldDismiss면 닫힘 애니메이션 중인 상태로 멈춰 둔다.
let mockHoldDismiss = false;
let mockPendingDismiss: (() => void) | null = null;
jest.mock('../../lib/components/ui/SheetModal', () => ({ SheetModal: ({ visible, onDismiss, children }: any) => {
  const React = require('react');
  const was = React.useRef(visible);
  React.useEffect(() => {
    if (was.current && !visible && onDismiss) { if (mockHoldDismiss) mockPendingDismiss = onDismiss; else onDismiss(); }
    was.current = visible;
  }, [visible, onDismiss]);
  return visible ? children : null;
} }));
jest.mock('../../lib/components/ui/TitledSheet', () => ({ TitledSheet: ({ visible, title, onClose, onDismiss, children }: any) => {
  const React = require('react');
  const { Text, View } = require('react-native');
  const was = React.useRef(visible);
  React.useEffect(() => {
    if (was.current && !visible && onDismiss) { if (mockHoldDismiss) mockPendingDismiss = onDismiss; else onDismiss(); }
    was.current = visible;
  }, [visible, onDismiss]);
  return visible ? <View testID="day-sheet"><Text>{title}</Text><Text onPress={onClose}>시트 닫기</Text>{children}</View> : null;
} }));
jest.mock('../../lib/query/useRefreshOnReturn', () => ({ useRefreshOnReturn: jest.fn() }));

let mockAuth: Record<string, unknown> = {};
let mockExpenses: Record<string, any[]> = {};
let mockCarried: Record<string, any[]> = {};
let mockSchedule: Record<string, any> = {};
let mockScheduleError: string | null = null;
const mockAdd = jest.fn(), mockUpdate = jest.fn(), mockRemove = jest.fn(), mockCopy = jest.fn();
const mockRefetch = jest.fn().mockResolvedValue(undefined);
const mockScheduleRefetch = jest.fn().mockResolvedValue(undefined);
const mockRecurringSave = jest.fn();
let mockRecurringData: any = { rules: [], occurrences: [], adoptedSourceIds: [] };
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => mockAuth }));
jest.mock('../../lib/contexts/TabPagerContext', () => ({ useTabPager: () => ({ selectedMonth: '2026-11', setSelectedMonth: jest.fn(), viewState: {}, setViewState: jest.fn() }) }));
jest.mock('../../lib/hooks/useExpenses', () => ({ useExpenses: (month: string) => ({
  expenses: mockExpenses[month] ?? [], carriedFixedExpenses: mockCarried[month] ?? [], loading: false, error: null,
  refetch: mockRefetch, add: mockAdd, update: mockUpdate, remove: mockRemove, copyCarriedFixedExpenses: mockCopy,
}) }));
jest.mock('../../lib/hooks/useFixedExpenseSchedule', () => ({ useFixedExpenseSchedule: (month: string) => ({
  data: mockScheduleError ? null : mockSchedule[month] ?? { occurrences: [], adoptedSourceIds: [] }, loading: false, error: mockScheduleError, refetch: mockScheduleRefetch,
}) }));
jest.mock('../../lib/hooks/useRecurringFixedExpenses', () => ({ useRecurringFixedExpenses: () => ({
  identity: 'u:s', data: mockRecurringData, loading: false, error: null, refetch: mockRefetch, save: mockRecurringSave,
}) }));

// 2026-11-29(일) 낮 12시(KST)
const NOW = Date.UTC(2026, 10, 29, 3);
const owner = { user: { id: 'u' }, store: { id: 's' }, storeRole: 'owner', canManageStore: true, canReadFinancials: true, permissionsReady: true, devPreviewMode: 'self' };
const employee = { user: { id: 'e' }, store: { id: 's' }, storeRole: 'employee', canManageStore: false, canReadFinancials: true, permissionsReady: true, devPreviewMode: 'self' };
const partTimer = { user: { id: 'p' }, store: { id: 's' }, storeRole: 'part_timer', canManageStore: false, canReadFinancials: true, permissionsReady: true, devPreviewMode: 'self' };
const expense = (id: string, category: string, amount: number, occurred_on: string | null, year_month = '2026-11') =>
  ({ id, store_id: 's', year_month, category, name: id, amount, occurred_on, created_at: '' });
const occurrence = (rule: string, date: string, amount: number) => ({ id: `recurring:${rule}:2026-11`, rule_id: rule, year_month: '2026-11', name: rule, amount,
  payment_day: Number(date.slice(8, 10)), occurred_on: date, status: date > '2026-11-29' ? 'scheduled' : 'due' });

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  mockHoldDismiss = false; mockPendingDismiss = null;
  mockAuth = owner; mockExpenses = {}; mockCarried = {}; mockSchedule = {}; mockScheduleError = null;
  mockRecurringData = { rules: [], occurrences: [], adoptedSourceIds: [] };
  mockRefetch.mockResolvedValue(undefined);
});
afterEach(() => jest.restoreAllMocks());

async function renderScreen() {
  const view = render(<ExpensesScreen />);
  await act(async () => {});
  return view;
}

function withFixedSchedule() {
  mockExpenses = { '2026-11': [expense('전기 요금', '공과금', 400_000, '2026-11-18')] };
  mockSchedule = { '2026-11': { occurrences: [occurrence('월세', '2026-11-25', 2_800_000), occurrence('정수기', '2026-11-30', 29_900)], adoptedSourceIds: [] } };
  mockRecurringData = { rules: [{ id: '월세', source_expense_id: null, latest_revision: 1, latest: { name: '월세', amount: 2_800_000, payment_day: 25, effective_month: '2026-01', end_month: null, active: true } }],
    occurrences: [occurrence('월세', '2026-11-25', 2_800_000)], adoptedSourceIds: [] };
}

it('이미 나간 비용만 합계에 넣고, 남은 고정비는 "더 나갈 예정"과 점선 칸으로 보인다', async () => {
  withFixedSchedule();
  await renderScreen();
  expect(screen.getByText('11월 비용 · 29일까지')).toBeTruthy();
  expect(screen.getByText('3,200,000원')).toBeTruthy();
  expect(screen.getByText(/29,900원 더 나갈 예정/)).toBeTruthy();
  expect(screen.getByText('매달 나가는 고정비 예정')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('11월 30일 비용 3만 예정'));
  const sheet = screen.getByTestId('day-sheet');
  expect(within(sheet).getByText(/나갈 예정/)).toBeTruthy();
  expect(within(sheet).getByText('아직 오지 않은 날이라 지금은 추가할 수 없어요.')).toBeTruthy();
  expect(within(sheet).queryByText('비용 추가하기')).toBeNull();
});

it('고정비 발생분을 못 받으면 부분 합계를 보이지 않고 다시 불러오기를 보인다', async () => {
  withFixedSchedule();
  mockScheduleError = '권한';
  await renderScreen();
  expect(screen.getByText('비용을 불러오지 못했어요')).toBeTruthy();
  expect(screen.queryByText('400,000원')).toBeNull();
});

it('정규직도 고정비를 고치고 적을 수 있다(권한 표 ③ 2026-12-03)', async () => {
  withFixedSchedule();
  mockAuth = employee;
  await renderScreen();
  expect(screen.getByText('3,200,000원')).toBeTruthy();
  const fixed = screen.getByTestId('expense-group-고정비');
  expect(within(fixed).queryByText(/사장·점장만/)).toBeNull();
  expect(within(fixed).getByRole('button', { name: /월세/ })).toBeTruthy();
  expect(screen.queryByText(/여기서는 보기만 해요/)).toBeNull();
  fireEvent.press(screen.getByLabelText('11월 5일 기록 없음'));
  fireEvent.press(screen.getByText('비용 추가하기'));
  expect(screen.getByRole('radio', { name: '고정비' }).props.accessibilityState.disabled).toBe(false);
});

it('손익을 공유받은 파트타이머는 합계를 보기만 하고 적기·고치기가 없다', async () => {
  withFixedSchedule();
  mockAuth = partTimer;
  await renderScreen();
  expect(screen.getByText('3,200,000원')).toBeTruthy();
  expect(screen.getAllByText('비용은 사장·점장·직원이 적어요. 여기서는 보기만 해요.').length).toBeGreaterThan(0);
  const fixed = screen.getByTestId('expense-group-고정비');
  expect(within(fixed).queryByRole('button', { name: /월세/ })).toBeNull();
  expect(screen.queryByLabelText(/적기$/)).toBeNull();
  fireEvent.press(screen.getByLabelText('11월 5일 기록 없음'));
  expect(screen.queryByText('비용 추가하기')).toBeNull();
});

it('날짜를 눌러 적으면 분류를 골라야 저장되고, 그 날짜로 저장한 뒤 증빙을 위해 열어 둔다', async () => {
  mockAdd.mockResolvedValue(expense('created', '공과금', 20, '2026-11-05'));
  await renderScreen();
  fireEvent.press(screen.getByLabelText('11월 5일 기록 없음'));
  fireEvent.press(screen.getByText('비용 추가하기'));
  expect(screen.getByText('11월 5일(목)')).toBeTruthy();
  fireEvent.changeText(screen.getByPlaceholderText('예: 인스타그램 광고, 전기 요금'), '전기');
  fireEvent.changeText(screen.getByPlaceholderText('0'), '20');
  fireEvent.press(screen.getByLabelText('비용 저장'));
  expect(screen.getByText('분류를 골라 주세요.')).toBeTruthy();
  expect(mockAdd).not.toHaveBeenCalled();
  fireEvent.press(screen.getByRole('radio', { name: '공과금' }));
  await act(async () => { fireEvent.press(screen.getByLabelText('비용 저장')); });
  expect(mockAdd).toHaveBeenCalledWith({ category: '공과금', name: '전기', amount: 20, occurred_on: '2026-11-05' });
  expect(screen.getByText('완료')).toBeTruthy();
});

it('기타를 고르면 무엇에 쓴 돈인지 이름 칸에 적게 안내하고, 이름 없이는 저장하지 않는다', async () => {
  mockAdd.mockResolvedValue(expense('created', '기타', 300000, '2026-11-05'));
  await renderScreen();
  fireEvent.press(screen.getByLabelText('11월 5일 기록 없음'));
  fireEvent.press(screen.getByText('비용 추가하기'));
  expect(['고정비', '공과금', '마케팅', '시설보수', '기타'].every(name => screen.getByRole('radio', { name }))).toBe(true);
  expect(screen.queryByText(/무엇에 쓴 돈인지/)).toBeNull();
  fireEvent.press(screen.getByRole('radio', { name: '기타' }));
  expect(screen.getByText('무엇에 쓴 돈인지 적어 주세요. 예: 명절 수당, 퇴직금 나눠 넣기, 직원 식대')).toBeTruthy();
  fireEvent.changeText(screen.getByPlaceholderText('0'), '300000');
  fireEvent.press(screen.getByLabelText('비용 저장'));
  expect(screen.getByText('이름을 적어 주세요.')).toBeTruthy();
  expect(mockAdd).not.toHaveBeenCalled();
  fireEvent.changeText(screen.getByPlaceholderText('예: 명절 수당'), '명절 수당');
  await act(async () => { fireEvent.press(screen.getByLabelText('비용 저장')); });
  expect(mockAdd).toHaveBeenCalledWith({ category: '기타', name: '명절 수당', amount: 300000, occurred_on: '2026-11-05' });
});

it('예전에 날짜 없이 적은 비용은 고칠 때도 날짜를 정하지 않으면 날짜 없이 남는다', async () => {
  mockExpenses = { '2026-11': [expense('전기', '공과금', 20, null)] };
  await renderScreen();
  fireEvent.press(screen.getByRole('button', { name: /^전기, 날짜 모름/ }));
  expect(screen.getByText(/날짜 없이 적은 비용이에요/)).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByLabelText('비용 저장')); });
  expect(mockUpdate).toHaveBeenCalledWith('전기', { name: '전기', amount: 20 });
});

it('고치기에서 지우면 먼저 확인을 받는다', async () => {
  mockExpenses = { '2026-11': [expense('광고', '마케팅', 150_000, '2026-11-03')] };
  await renderScreen();
  fireEvent.press(screen.getByRole('button', { name: /^광고, 11월 3일/ }));
  fireEvent.press(screen.getByLabelText('광고 지우기'));
  expect(Alert.alert).toHaveBeenCalledWith('이 비용을 지울까요?', '지우면 되돌릴 수 없어요.', expect.any(Array));
  expect(mockRemove).not.toHaveBeenCalled();
});

it('같은 매장에서 계정이 바뀌면 열린 시트를 닫는다', async () => {
  const view = await renderScreen();
  fireEvent.press(screen.getByLabelText('11월 5일 기록 없음'));
  fireEvent.press(screen.getByText('비용 추가하기'));
  expect(screen.getByTestId('expense-editor')).toBeTruthy();
  mockAuth = { ...owner, user: { id: 'other' } };
  await act(async () => { view.rerender(<ExpensesScreen />); });
  expect(screen.queryByTestId('expense-editor')).toBeNull();
});

it('예전 월 단위 고정비는 모두 날짜를 정해야 이번 달로 옮긴다', async () => {
  mockCarried = { '2026-11': [expense('임대료', '고정비', 100, null, '2026-10')] };
  await renderScreen();
  expect(screen.getAllByText('100원').length).toBeGreaterThan(0);
  expect(screen.getByText('지난달과 같음')).toBeTruthy();
  fireEvent.press(screen.getByText('지난달 고정비를 이번 달로 옮기기'));
  await act(async () => { fireEvent.press(screen.getByLabelText('비용 저장')); });
  expect(mockCopy).not.toHaveBeenCalled();
  expect(screen.getByText('모든 고정비의 날짜를 골라 주세요.')).toBeTruthy();
  expect(screen.queryByText(/YYYY|2026-11/)).toBeNull();
  fireEvent.press(screen.getByLabelText('임대료 날짜 고르기 전, 고르기'));
  fireEvent.press(screen.getByTestId('expense-date-wheel'));
  await act(async () => { fireEvent.press(screen.getByLabelText('비용 저장')); });
  expect(mockCopy).toHaveBeenCalledWith([{ id: '임대료', occurred_on: '2026-11-03' }]);
});

it('사장은 빈 고정비 분류의 적기에서 매달 반복 편집기를 연다', async () => {
  await renderScreen();
  fireEvent.press(screen.getByLabelText('고정비 적기'));
  expect(screen.getByLabelText('고정비 항목명')).toBeTruthy();
  expect(mockAdd).not.toHaveBeenCalled();
});

it('사장이 고정비 발생 줄을 누르면 그 반복 규칙을 고친다', async () => {
  withFixedSchedule();
  await renderScreen();
  fireEvent.press(within(screen.getByTestId('expense-group-고정비')).getByRole('button', { name: /^월세/ }));
  expect(screen.getByLabelText('고정비 항목명').props.value).toBe('월세');
});

it('당겨 새로고침은 세 달의 비용과 고정비 발생분을 함께 다시 받는다', async () => {
  const { RefreshControl } = require('react-native');
  const view = await renderScreen();
  await act(async () => { await view.UNSAFE_getByType(RefreshControl).props.onRefresh(); });
  expect(mockRefetch).toHaveBeenCalledTimes(4); // 세 달 비용 + 사장의 반복 규칙
  expect(mockScheduleRefetch).toHaveBeenCalledTimes(3);
});

it('이번 달 나가지 않는 반복 고정비 규칙도 사장은 고정비 카드에서 열어 다시 켤 수 있다', async () => {
  mockRecurringData = { rules: [{ id: 'stop', source_expense_id: null, latest_revision: 2,
    latest: { name: '렌탈', amount: 29_900, payment_day: 30, effective_month: '2026-10', end_month: null, active: false } }], occurrences: [], adoptedSourceIds: [] };
  await renderScreen();
  const fixed = screen.getByTestId('expense-group-고정비');
  expect(within(fixed).getByText('이번 달 나가지 않는 고정비')).toBeTruthy();
  expect(within(fixed).getByText('10월부터 나가지 않음')).toBeTruthy();
  expect(within(fixed).getByLabelText('고정비 적기')).toBeTruthy();
  fireEvent.press(within(fixed).getByRole('button', { name: /^렌탈/ }));
  expect(screen.getByLabelText('고정비 항목명').props.value).toBe('렌탈');
});

it('파트타이머에게는 나가지 않는 반복 고정비 줄을 보이지 않는다', async () => {
  mockAuth = partTimer;
  mockRecurringData = { rules: [{ id: 'stop', source_expense_id: null, latest_revision: 1,
    latest: { name: '렌탈', amount: 1, payment_day: 1, effective_month: '2026-10', end_month: null, active: false } }], occurrences: [], adoptedSourceIds: [] };
  await renderScreen();
  expect(screen.queryByText('이번 달 나가지 않는 고정비')).toBeNull();
});

it('이미 오늘 뒤 날짜로 적힌 비용은 날짜를 그대로 두고 금액만 고칠 수 있다', async () => {
  mockExpenses = { '2026-11': [expense('선결제', '마케팅', 50_000, '2026-11-30')] };
  await renderScreen();
  fireEvent.press(screen.getByRole('button', { name: /^선결제, 11월 30일/ }));
  fireEvent.changeText(screen.getByDisplayValue('50000'), '60000');
  await act(async () => { fireEvent.press(screen.getByLabelText('비용 저장')); });
  expect(mockUpdate).toHaveBeenCalledWith('선결제', { name: '선결제', amount: 60_000, occurred_on: '2026-11-30' });
  expect(screen.queryByText('오늘 이후 날짜에는 적을 수 없어요.')).toBeNull();
});

it('하루 시트의 비용 추가하기는 하루 시트가 다 닫힌 뒤에 적기 시트를 연다(iOS 모달 겹침 방지)', async () => {
  await renderScreen();
  mockHoldDismiss = true;
  fireEvent.press(screen.getByLabelText('11월 5일 기록 없음'));
  fireEvent.press(screen.getByText('비용 추가하기'));
  expect(screen.queryByTestId('day-sheet')).toBeNull();
  expect(screen.queryByTestId('expense-editor')).toBeNull();
  expect(mockPendingDismiss).not.toBeNull();
  act(() => { mockPendingDismiss?.(); });
  expect(screen.getByTestId('expense-editor')).toBeTruthy();
  expect(screen.getByText('11월 5일(목)')).toBeTruthy();
});

it('예약된 열기는 다음에 그냥 닫는 하루 시트로 새지 않는다', async () => {
  await renderScreen();
  mockHoldDismiss = true;
  fireEvent.press(screen.getByLabelText('11월 5일 기록 없음'));
  fireEvent.press(screen.getByText('비용 추가하기'));
  const stale = mockPendingDismiss;
  // 닫힘 신호가 오기 전에 다시 하루 시트를 열었다가 X로 닫으면, 예전 예약은 버린다.
  fireEvent.press(screen.getByLabelText('11월 6일 기록 없음'));
  fireEvent.press(screen.getByText('시트 닫기'));
  act(() => { stale?.(); mockPendingDismiss?.(); });
  expect(screen.queryByTestId('day-sheet')).toBeNull();
  expect(screen.queryByTestId('expense-editor')).toBeNull();
});

it('하루 시트의 줄을 누르면 하루 시트가 다 닫힌 뒤에 고치기 시트를 연다', async () => {
  mockExpenses = { '2026-11': [expense('광고', '마케팅', 150_000, '2026-11-03')] };
  await renderScreen();
  mockHoldDismiss = true;
  fireEvent.press(screen.getByLabelText(/^11월 3일 비용 /));
  fireEvent.press(within(screen.getByTestId('day-sheet')).getByRole('button', { name: /^광고, / }));
  expect(screen.queryByTestId('day-sheet')).toBeNull();
  expect(screen.queryByTestId('expense-editor')).toBeNull();
  act(() => { mockPendingDismiss?.(); });
  expect(screen.getByTestId('expense-editor')).toBeTruthy();
  expect(screen.getByLabelText('광고 지우기')).toBeTruthy();
});

it('하루 시트가 없을 때 분류 카드 줄은 바로 고치기 시트를 연다', async () => {
  mockExpenses = { '2026-11': [expense('광고', '마케팅', 150_000, '2026-11-03')] };
  await renderScreen();
  mockHoldDismiss = true;
  fireEvent.press(within(screen.getByTestId('expense-group-마케팅')).getByRole('button', { name: /^광고, / }));
  expect(screen.getByTestId('expense-editor')).toBeTruthy();
});

describe('적던 비용이 있으면 닫기 전에 묻는다(UX 검토 2번)', () => {
  type Button = { text: string; onPress?: () => void };
  async function openAdd() {
    await renderScreen();
    fireEvent.press(screen.getByLabelText('11월 5일 기록 없음'));
    fireEvent.press(screen.getByText('비용 추가하기'));
    expect(screen.getByTestId('expense-editor')).toBeTruthy();
  }

  async function openAddAndHoldFixed() {
    const view = render(<ExpensesScreen />);
    await act(async () => {});
    fireEvent.press(screen.getByLabelText('11월 5일 기록 없음'));
    fireEvent.press(screen.getByText('비용 추가하기'));
    mockHoldDismiss = true;
    fireEvent.press(screen.getByRole('radio', { name: '고정비' }));
    expect(screen.queryByTestId('expense-editor')).toBeNull();
    expect(mockPendingDismiss).not.toBeNull();
    return view;
  }

  it('아무것도 안 적었으면 묻지 않고 닫는다', async () => {
    await openAdd();
    fireEvent.press(screen.getByText('취소'));
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(screen.queryByTestId('expense-editor')).toBeNull();
  });

  it('금액을 적었으면 공통 문구로 묻고, 계속 적기면 적은 금액이 남는다', async () => {
    await openAdd();
    fireEvent.changeText(screen.getByPlaceholderText('0'), '20');
    fireEvent.press(screen.getByText('취소'));
    const [title, , buttons] = (Alert.alert as jest.Mock).mock.calls[0] as [string, string, Button[]];
    expect(title).toBe('적은 내용을 버릴까요?');
    expect(buttons.map(b => b.text)).toEqual(['계속 적기', '버리기']);
    act(() => { buttons[0].onPress?.(); });
    expect(screen.getByPlaceholderText('0').props.value).toBe('20');
    act(() => { buttons[1].onPress?.(); });
    expect(screen.queryByTestId('expense-editor')).toBeNull();
  });

  it('저장한 뒤(증빙 붙이기 단계)에는 묻지 않고 닫는다', async () => {
    mockAdd.mockResolvedValue(expense('created', '공과금', 20, '2026-11-05'));
    await openAdd();
    fireEvent.press(screen.getByRole('radio', { name: '공과금' }));
    fireEvent.changeText(screen.getByPlaceholderText('예: 인스타그램 광고, 전기 요금'), '전기');
    fireEvent.changeText(screen.getByPlaceholderText('0'), '20');
    await act(async () => { fireEvent.press(screen.getByLabelText('비용 저장')); });
    fireEvent.press(screen.getByText('취소'));
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(screen.queryByTestId('expense-editor')).toBeNull();
  });

  it('고치기로 연 비용은 그대로 닫으면 묻지 않는다', async () => {
    mockExpenses = { '2026-11': [expense('광고', '마케팅', 150_000, '2026-11-03')] };
    await renderScreen();
    fireEvent.press(screen.getByRole('button', { name: /^광고, 11월 3일/ }));
    fireEvent.press(screen.getByText('취소'));
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(screen.queryByTestId('expense-editor')).toBeNull();
  });

  it('고정비 분류를 누르면 비용 시트가 다 닫힌 뒤에 반복 편집기를 연다(iOS는 닫히는 중인 모달 위에 못 띄움)', async () => {
    await openAdd();
    mockHoldDismiss = true;
    fireEvent.press(screen.getByRole('radio', { name: '고정비' }));
    expect(screen.queryByTestId('expense-editor')).toBeNull();
    expect(screen.queryByLabelText('고정비 항목명')).toBeNull();
    expect(mockPendingDismiss).not.toBeNull();
    act(() => { mockPendingDismiss?.(); });
    expect(screen.getByLabelText('고정비 항목명')).toBeTruthy();
  });

  it('적던 내용을 버리고 고정비로 넘어가도 비용 시트가 닫힌 뒤에 연다', async () => {
    await openAdd();
    fireEvent.changeText(screen.getByPlaceholderText('0'), '20');
    mockHoldDismiss = true;
    fireEvent.press(screen.getByRole('radio', { name: '고정비' }));
    const buttons = (Alert.alert as jest.Mock).mock.calls[0][2] as Button[];
    act(() => { buttons[1].onPress?.(); });
    expect(screen.queryByTestId('expense-editor')).toBeNull();
    expect(screen.queryByLabelText('고정비 항목명')).toBeNull();
    act(() => { mockPendingDismiss?.(); });
    expect(screen.getByLabelText('고정비 항목명')).toBeTruthy();
  });

  it('닫히는 사이 매장이 바뀌면 고정비 편집기를 열지 않는다', async () => {
    const view = await openAddAndHoldFixed();
    mockAuth = { ...owner, store: { id: 's2' } };
    view.rerender(<ExpensesScreen />);
    act(() => { mockPendingDismiss?.(); });
    expect(screen.queryByLabelText('고정비 항목명')).toBeNull();
  });

  it('닫히는 사이 비용 시트를 다시 열면 고정비 예약을 버린다', async () => {
    await openAddAndHoldFixed();
    const pending = mockPendingDismiss;
    mockHoldDismiss = false;
    fireEvent.press(screen.getByLabelText('11월 6일 기록 없음'));
    fireEvent.press(screen.getByText('비용 추가하기'));
    expect(screen.getByTestId('expense-editor')).toBeTruthy();
    act(() => { pending?.(); });
    fireEvent.press(screen.getByText('취소'));
    expect(screen.queryByLabelText('고정비 항목명')).toBeNull();
  });

  it('그냥 닫은 비용 시트는 닫힌 뒤에도 고정비 편집기를 열지 않는다', async () => {
    await openAdd();
    fireEvent.press(screen.getByText('취소'));
    expect(screen.queryByTestId('expense-editor')).toBeNull();
    expect(screen.queryByLabelText('고정비 항목명')).toBeNull();
  });

  it('적던 중에 고정비 분류로 넘어가면 먼저 묻는다', async () => {
    await openAdd();
    fireEvent.changeText(screen.getByPlaceholderText('0'), '20');
    fireEvent.press(screen.getByRole('radio', { name: '고정비' }));
    expect((Alert.alert as jest.Mock).mock.calls[0][0]).toBe('적은 내용을 버릴까요?');
    expect(screen.getByTestId('expense-editor')).toBeTruthy();
  });
});

