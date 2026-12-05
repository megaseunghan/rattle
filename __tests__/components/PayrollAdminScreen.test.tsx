/**
 * 인건비 관리자 화면(S05 v2 A안) — 요약 카드·인건비율 권한·글자 탭·사람 시트·직원 안내.
 * 서버는 부르지 않는다(모든 자료 훅을 가짜로 바꾼다). 실제 화면 확인은 시뮬레이터에서 따로 한다.
 */
import { Modal } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { TabPagerContext } from '../../lib/contexts/TabPagerContext';
import type { Employee, Payroll } from '../../types';
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, useFocusEffect: jest.fn(), useNavigation: jest.fn() }));
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: Object.assign(() => null, { glyphMap: {} }) }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: jest.fn() }));
jest.mock('../../lib/hooks/useEmployees', () => ({ useEmployees: jest.fn() }));
jest.mock('../../lib/hooks/usePayroll', () => ({ usePayroll: jest.fn() }));
jest.mock('../../lib/hooks/useStoreWageHistory', () => ({ useStoreWageHistory: jest.fn() }));
jest.mock('../../lib/hooks/useAttendanceWorkFailures', () => ({ useAttendanceWorkFailures: jest.fn() }));
jest.mock('../../lib/hooks/usePayrollSubmissions', () => ({ usePayrollSubmissions: jest.fn() }));
jest.mock('../../lib/hooks/useHomeWeekSchedule', () => ({ useHomeWeekSchedule: jest.fn() }));
jest.mock('../../lib/hooks/useMonthRevenue', () => ({ useMonthRevenue: jest.fn() }));
jest.mock('../../lib/hooks/useConfirmLeave', () => ({ useConfirmLeave: jest.fn() }));
jest.mock('../../lib/query/useRefreshOnReturn', () => ({ useRefreshOnReturn: jest.fn() }));
jest.mock('../../lib/components/WorkMinutesForm', () => ({ WorkMinutesForm: ({ employee }: { employee: { name: string } }) => {
  const { Text } = require('react-native'); return <Text>{`근무시간 창: ${employee.name}`}</Text>;
} }));
const mockReview: { props: { onApply?: (employee: unknown, submission: unknown) => Promise<void> } } = { props: {} };
jest.mock('../../lib/components/PayrollSubmissionReview', () => ({ PayrollSubmissionReview: (props: never) => { mockReview.props = props; return null; } }));
jest.mock('../../lib/components/employee/EmployeeInfoContainer', () => ({ EmployeeInfoContainer: () => null }));
jest.mock('../../lib/components/section/SectionShell', () => ({ SectionShell: ({ children }: { children: unknown }) => children }));

import { PayrollScreen } from '../../app/payroll/index';

const mocked = (path: string, name: string) => require(path)[name] as jest.Mock;
const regular = { id: 'r', store_id: 's', user_id: 'u-r', name: '오민재', employment_type: 'regular', base_salary: 3_000_000, non_taxable: 0, hourly_wage: null,
  is_active: true, joined_at: '2026-01-01', created_at: '2026-01-01T00:00:00Z' } as unknown as Employee;
const part = { id: 'p', store_id: 's', user_id: 'u-p', name: '윤채원', employment_type: 'part_time', base_salary: 0, non_taxable: 0, hourly_wage: 10_000,
  is_active: true, joined_at: '2026-01-01', created_at: '2026-01-01T00:00:00Z' } as unknown as Employee;
const partPayroll = { id: 'pp', store_id: 's', employee_id: 'p', year_month: '2026-11', gross: 200_000, net_pay: 193_400, is_settled: false,
  worked_minutes: 1200, applied_hourly_wage: 10_000, daily_work_snapshot: [] } as unknown as Payroll;
const goToTab = jest.fn();

function auth(overrides: Record<string, unknown> = {}) {
  mocked('../../lib/contexts/AuthContext', 'useAuth').mockReturnValue({
    store: { id: 's', closing_time: '23:00' }, canManageStore: true, permissionsReady: true, canReadFinancials: true,
    access: { is_owner: true, employee_id: null }, user: { id: 'owner' }, permissionRevision: 1, ...overrides,
  });
}

function renderScreen() {
  return render(<TabPagerContext.Provider value={{ selectedMonth: '2026-11', setSelectedMonth: jest.fn(), goToTab } as never}>
    <PayrollScreen />
  </TabPagerContext.Provider>);
}

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-11-28T03:00:00Z'), doNotFake: ['setTimeout', 'setInterval', 'setImmediate', 'queueMicrotask', 'nextTick'] });
  goToTab.mockReset();
  auth();
  mocked('../../lib/hooks/useEmployees', 'useEmployees').mockReturnValue({ employees: [regular, part], loading: false, error: null, refetch: jest.fn(), update: jest.fn(), deactivate: jest.fn() });
  mocked('../../lib/hooks/usePayroll', 'usePayroll').mockReturnValue({ payrolls: [partPayroll], loading: false, error: null, calculating: null, savingDeductions: null,
    refetch: jest.fn(), calculate: jest.fn(), saveWork: jest.fn(), saveDeductions: jest.fn(), remove: jest.fn() });
  mocked('../../lib/hooks/useStoreWageHistory', 'useStoreWageHistory').mockReturnValue({ map: {}, loading: false, error: null, refetch: jest.fn() });
  mocked('../../lib/hooks/useAttendanceWorkFailures', 'useAttendanceWorkFailures').mockReturnValue({ rows: [], loading: false, error: '', refetch: jest.fn(), loadMore: jest.fn(), retry: jest.fn(), isRetryUnknown: () => false, hasMore: false, limitReached: false, retryingId: '', retryMessage: '' });
  mocked('../../lib/hooks/usePayrollSubmissions', 'usePayrollSubmissions').mockReturnValue({ rows: [], loading: false, error: null, refetch: jest.fn() });
  mocked('../../lib/hooks/useHomeWeekSchedule', 'useHomeWeekSchedule').mockReturnValue({ data: [] });
  mocked('../../lib/hooks/useMonthRevenue', 'useMonthRevenue').mockReturnValue({ allowed: true, value: 40_000_000, loading: false, error: false, refetch: jest.fn() });
});
afterEach(() => { jest.useRealTimers(); });

it('맨 위 금액은 오늘까지 세전 하나와 월말 예상, 매출 대비 비율을 보인다', () => {
  renderScreen();
  expect(screen.getByText('11월 인건비 · 오늘까지')).toBeTruthy();
  // 정규직 3,000,000 × 28/30 = 2,800,000 + 파트 200,000
  expect(screen.getByLabelText('11월 인건비 · 오늘까지 3,000,000원')).toBeTruthy();
  expect(screen.getByText('매출의 7.0%')).toBeTruthy();
  expect(screen.getByText('매출의 0.5%')).toBeTruthy();
  expect(screen.getByText(/이번 달을 다 채우면 약/)).toBeTruthy();
  // 예전 두 금액·노란 경고 문구는 없다
  expect(screen.queryByText('작성된 급여 지급액')).toBeNull();
  expect(screen.queryByText(/급여 미작성/)).toBeNull();
});

it('손익을 볼 수 없는 점장에게는 비율 대신 회색 안내만 보인다', () => {
  mocked('../../lib/hooks/useMonthRevenue', 'useMonthRevenue').mockReturnValue({ allowed: false, value: null, loading: false, error: false, refetch: jest.fn() });
  renderScreen();
  expect(screen.getByText('매출 대비 비율은 손익을 볼 수 있는 사람에게만 보여요.')).toBeTruthy();
  expect(screen.queryByText(/매출의/)).toBeNull();
});

it("'정산 전 확인할 것' 줄은 미작성 정규직을 세고, 누르면 시트에 이름과 행동을 보인다", () => {
  renderScreen();
  fireEvent.press(screen.getByLabelText('정산 전 확인할 것 1건'));
  expect(screen.getByText('급여를 아직 계산하지 않았어요')).toBeTruthy();
  expect(screen.getByLabelText('오민재, 급여를 아직 계산하지 않았어요, 계산하기')).toBeTruthy();
});

it("글자 탭은 목록만 거르고 요약은 늘 전체 기준이다", () => {
  renderScreen();
  expect(screen.getByText('전체 2명')).toBeTruthy();
  fireEvent.press(screen.getByRole('tab', { name: '파트타이머' }));
  // 요약 카드의 '파트타이머 1명' 줄과 목록 머리 두 곳
  expect(screen.getAllByText('파트타이머 1명')).toHaveLength(2);
  expect(screen.queryByText('전체 2명')).toBeNull();
  expect(screen.queryByLabelText(/^오민재,/)).toBeNull();
  expect(screen.getByLabelText('11월 인건비 · 오늘까지 3,000,000원')).toBeTruthy();
});

it('사람을 누르면 시트 메뉴가 열리고, 명세가 있으면 맨 아래에 급여 지우기가 있다', () => {
  renderScreen();
  fireEvent.press(screen.getByLabelText(/^윤채원,/));
  expect(screen.getByLabelText('11월 급여 명세, 검토 필요 · 예상 실수령 193,400원')).toBeTruthy();
  expect(screen.getByText('근무시간')).toBeTruthy();
  expect(screen.getByText('11월 급여 지우기')).toBeTruthy();
});

it('점장 본인 줄은 근무시간·지우기를 숨기고 사장님이 바꾼다고 알린다', () => {
  auth({ access: { is_owner: false, employee_id: 'p' }, user: { id: 'u-p' } });
  renderScreen();
  fireEvent.press(screen.getByLabelText(/^윤채원,/));
  expect(screen.getByText('본인 급여와 근무시간은 사장님이 작성하고 바꿔요.')).toBeTruthy();
  expect(screen.queryByText('근무시간')).toBeNull();
  expect(screen.queryByText('11월 급여 지우기')).toBeNull();
});

it('관리자가 아니면 내 근무 탭으로 안내한다', () => {
  auth({ canManageStore: false });
  mocked('../../lib/hooks/usePayroll', 'usePayroll').mockClear();
  renderScreen();
  expect(screen.getByText('내 급여는 내 근무 탭에서 볼 수 있어요')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('내 근무로 가기'));
  expect(goToTab).toHaveBeenCalledWith('work');
  expect(mocked('../../lib/hooks/usePayroll', 'usePayroll')).not.toHaveBeenCalled();
});

it('불러오기에 실패하면 0원 대신 다시 불러오기를 보인다', () => {
  mocked('../../lib/hooks/usePayroll', 'usePayroll').mockReturnValue({ payrolls: [], loading: false, error: '급여를 불러오지 못했어요.', calculating: null, savingDeductions: null,
    refetch: jest.fn(), calculate: jest.fn(), saveWork: jest.fn(), saveDeductions: jest.fn(), remove: jest.fn() });
  renderScreen();
  expect(screen.getByText('인건비를 불러오지 못했어요.')).toBeTruthy();
  expect(screen.queryByText('0원')).toBeNull();
  expect(within(screen.root).queryByLabelText(/정산 전 확인할 것/)).toBeNull();
});

/** iOS는 시트가 다 내려간 뒤 Modal onDismiss가 온다 — 테스트에서는 직접 부른다. */
function dismissSheets() {
  act(() => { screen.UNSAFE_queryAllByType(Modal).forEach(node => node.props.onDismiss?.()); });
}

it('사람 시트에서 급여 명세를 고르면 시트가 내려간 뒤 명세 화면이 열린다', () => {
  renderScreen();
  fireEvent.press(screen.getByLabelText(/^윤채원,/));
  fireEvent.press(screen.getByLabelText('11월 급여 명세, 검토 필요 · 예상 실수령 193,400원'));
  dismissSheets();
  expect(screen.getByText('윤채원 · 11월 급여 명세')).toBeTruthy();
});

it('급여 조건 이력만 실패하면 목록은 그대로 두고 정규직 금액만 확인 필요로 둔다', () => {
  mocked('../../lib/hooks/useStoreWageHistory', 'useStoreWageHistory').mockReturnValue({ map: {}, loading: false, error: 'failed', refetch: jest.fn() });
  renderScreen();
  expect(screen.getByText(/급여 조건 이력을 불러오지 못했어요/)).toBeTruthy();
  fireEvent.press(screen.getByText('다시 불러오기'));
  expect(mocked('../../lib/hooks/useStoreWageHistory', 'useStoreWageHistory').mock.results.at(-1)?.value.refetch).toHaveBeenCalled();
  expect(screen.queryByText('인건비를 불러오지 못했어요.')).toBeNull();
  expect(screen.getByLabelText(/^오민재, 정규직, 확인 필요/)).toBeTruthy();
  fireEvent.press(screen.getByLabelText(/^윤채원,/));
  expect(screen.getByText('근무시간')).toBeTruthy();
});

it('직원이 없어도 급여 마감·일용근로자 급여대장 입구는 남는다', () => {
  mocked('../../lib/hooks/useEmployees', 'useEmployees').mockReturnValue({ employees: [], loading: false, error: null, refetch: jest.fn(), update: jest.fn(), deactivate: jest.fn() });
  mocked('../../lib/hooks/usePayroll', 'usePayroll').mockReturnValue({ payrolls: [], loading: false, error: null, calculating: null, savingDeductions: null,
    refetch: jest.fn(), calculate: jest.fn(), saveWork: jest.fn(), saveDeductions: jest.fn(), remove: jest.fn() });
  renderScreen();
  expect(screen.getByText('아직 직원이 없어요')).toBeTruthy();
  expect(screen.getByText('일용근로자 급여대장')).toBeTruthy();
  expect(screen.getByText('11월 급여 마감')).toBeTruthy();
});

it('명세 없는 파트타이머가 있으면 요약의 파트 금액에 작성 전 인원을 알린다', () => {
  const second = { ...part, id: 'p2', name: '한도윤', user_id: 'u-p2' } as Employee;
  mocked('../../lib/hooks/useEmployees', 'useEmployees').mockReturnValue({ employees: [regular, part, second], loading: false, error: null, refetch: jest.fn(), update: jest.fn(), deactivate: jest.fn() });
  renderScreen();
  expect(screen.getByText('작성 전 1명 빼고')).toBeTruthy();
  expect(screen.getByText('파트타이머 1명은 명세 작성 전이라 빠져 있어요.')).toBeTruthy();
});

it('점장 본인 명세는 공제를 고칠 수 없고 급여 조건 바꾸기도 숨긴다', () => {
  auth({ access: { is_owner: false, employee_id: 'p' }, user: { id: 'u-p' } });
  renderScreen();
  fireEvent.press(screen.getByLabelText(/^윤채원,/));
  expect(screen.queryByText('급여 조건 바꾸기')).toBeNull();
  fireEvent.press(screen.getByLabelText('11월 급여 명세, 검토 필요 · 예상 실수령 193,400원'));
  dismissSheets();
  expect(screen.getByText('본인 급여와 공제는 사장님이 확인하고 바꿔요.')).toBeTruthy();
  expect(screen.queryByText('공제 저장')).toBeNull();
});

it('근무시간 제출 반영을 기다리는 동안 확인 시트를 닫으면 근무시간 창을 열지 않는다', async () => {
  let resolve!: () => void;
  const refetch = jest.fn(() => new Promise<void>(done => { resolve = done; }));
  mocked('../../lib/hooks/usePayroll', 'usePayroll').mockReturnValue({ payrolls: [partPayroll], loading: false, error: null, calculating: null, savingDeductions: null,
    refetch, calculate: jest.fn(), saveWork: jest.fn(), saveDeductions: jest.fn(), remove: jest.fn() });
  renderScreen();
  fireEvent.press(screen.getByLabelText('정산 전 확인할 것 1건'));
  let applying!: Promise<void>;
  act(() => { applying = mockReview.props.onApply!(part, { id: 'sub' }); });
  fireEvent.press(screen.getAllByLabelText('닫기')[0]);
  await act(async () => { resolve(); await applying; });
  dismissSheets();
  fireEvent.press(screen.getByLabelText(/^윤채원,/));
  fireEvent.press(screen.getAllByLabelText('닫기')[0]);
  dismissSheets();
  expect(screen.queryByText(/근무시간 창/)).toBeNull();
});

it('확인 시트가 열린 채로 반영하면 시트가 내려간 뒤 그 직원 근무시간 창이 열린다', async () => {
  renderScreen();
  fireEvent.press(screen.getByLabelText('정산 전 확인할 것 1건'));
  await act(async () => { await mockReview.props.onApply!(part, { id: 'sub' }); });
  dismissSheets();
  expect(screen.getByText('근무시간 창: 윤채원')).toBeTruthy();
});

it('점장 화면의 정산 전 확인할 것은 사장님이 처리할 점장 본인 명세·정정·출퇴근 문제를 세지 않는다', () => {
  mocked('../../lib/hooks/useAttendanceWorkFailures', 'useAttendanceWorkFailures').mockReturnValue({
    rows: [{ employee_id: 'r', employee_name: '정규', work_date: '2026-11-27', error_code: 'RECALC', retry_punch_id: null }],
    loading: false, error: '', refetch: jest.fn(), loadMore: jest.fn(), retry: jest.fn(), isRetryUnknown: () => false, hasMore: false, limitReached: false, retryingId: '', retryMessage: '' });
  mocked('../../lib/hooks/usePayrollSubmissions', 'usePayrollSubmissions').mockReturnValue({
    rows: [{ id: 'sub-r', employee_id: 'r', status: 'pending' }], loading: false, error: null, refetch: jest.fn() });
  const countOf = () => Number(/정산 전 확인할 것 (\d+)건/.exec(screen.getByRole('button', { name: /^정산 전 확인할 것/ }).props.accessibilityLabel)?.[1] ?? 0);
  const ownerView = renderScreen();
  const ownerCount = countOf();
  ownerView.unmount();
  // 사장 화면은 정규(r)의 미작성 명세·근무시간 제출·출퇴근 문제 3건. 정규(r)가 점장 본인이면 셋 다 빠져 줄이 사라진다.
  auth({ access: { is_owner: false, employee_id: 'r' }, user: { id: 'u-r' } });
  renderScreen();
  expect(ownerCount).toBe(3);
  expect(screen.queryByRole('button', { name: /^정산 전 확인할 것/ })).toBeNull();
});

describe('정규직 명세의 자동 계산값 다시', () => {
  const regularPayroll = { id: 'rp', store_id: 's', employee_id: 'r', year_month: '2026-11', gross: 3_000_000, taxable_base: 3_000_000,
    national_pension: 0, health_insurance: 0, long_term_care: 0, employment_insurance: 0, income_tax: 0, local_income_tax: 0, withholding_tax: 0,
    net_pay: 3_000_000, is_settled: false, revision: 3, regular_wage_snapshot: { version: 1 } } as unknown as Payroll;
  const setup = (payroll: Payroll) => {
    const calculate = jest.fn().mockResolvedValue(payroll), recalculate = jest.fn().mockResolvedValue(payroll);
    mocked('../../lib/hooks/usePayroll', 'usePayroll').mockReturnValue({ payrolls: [partPayroll, payroll], loading: false, error: null, calculating: null,
      savingDeductions: null, refetch: jest.fn(), calculate, recalculate, saveWork: jest.fn(), saveDeductions: jest.fn(), remove: jest.fn() });
    renderScreen();
    fireEvent.press(screen.getByLabelText(/^오민재,/));
    fireEvent.press(screen.getByLabelText(/^11월 급여 명세/));
    dismissSheets();
    return { calculate, recalculate };
  };

  it('명세가 있으면 새로 만들지 않고 그 명세를 다시 계산한다', async () => {
    const { calculate, recalculate } = setup(regularPayroll);
    await act(async () => { fireEvent.press(screen.getByText('자동 계산값 다시')); });
    expect(recalculate).toHaveBeenCalledWith(regular, regularPayroll);
    expect(calculate).not.toHaveBeenCalled();
  });

  it('정산된 명세는 정산이 풀린다고 묻고, 확인해야 다시 계산한다', async () => {
    const alert = jest.spyOn(require('react-native').Alert, 'alert').mockImplementation(() => {});
    const settled = { ...regularPayroll, is_settled: true } as Payroll;
    const { recalculate } = setup(settled);
    fireEvent.press(screen.getByText('자동 계산값 다시'));
    expect(recalculate).not.toHaveBeenCalled();
    const [title, , buttons] = alert.mock.calls.at(-1) as [string, string, { text: string; onPress?: () => void }[]];
    expect(title).toBe('다시 계산할까요?');
    await act(async () => { buttons.find(b => b.text === '다시 계산하기')?.onPress?.(); });
    expect(recalculate).toHaveBeenCalledWith(regular, settled);
    alert.mockRestore();
  });
});
