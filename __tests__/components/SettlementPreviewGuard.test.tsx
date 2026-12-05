import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import Settlement from '../../app/payroll/settlement';
import type { Employee, Payroll } from '../../types';

const mockStore = { id: 's', name: '가상 매장', owner_id: 'owner' };
let mockMode = 'self';
let mockRole: 'admin' | 'member' = 'admin';
let mockIsOwner = true;
let mockPayrolls: Payroll[] = [];
let mockEmployees: Employee[] = [];
const mockSettle = jest.fn(), mockRefetch = jest.fn(), mockSaveDeductions = jest.fn(), mockShare = jest.fn(), mockCalc = jest.fn();

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('expo-router', () => ({ router: { back: jest.fn(), push: jest.fn(), replace: jest.fn(), canGoBack: () => true }, useLocalSearchParams: () => ({ yearMonth: '2026-11' }) }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ store: mockStore, user: { id: 'owner' }, devPreviewMode: mockMode, currentRole: mockRole,
  access: { is_owner: mockIsOwner, employee_id: mockIsOwner ? null : 'mgr' } }) }));
jest.mock('../../lib/hooks/usePayroll', () => ({ usePayroll: () => ({ payrolls: mockPayrolls, loading: false, error: null, refetch: mockRefetch,
  calculate: jest.fn(), recalculate: jest.fn(), saveWork: jest.fn(), saveDeductions: (...a: unknown[]) => mockSaveDeductions(...a), savingDeductions: null }) }));
jest.mock('../../lib/hooks/useEmployees', () => ({ useEmployees: () => ({ employees: mockEmployees, loading: false, error: null, refetch: jest.fn(), update: jest.fn(), deactivate: jest.fn() }) }));
jest.mock('../../lib/hooks/useDailyLaborers', () => ({ useDailyLaborers: () => ({ entries: [], loading: false, error: null }) }));
jest.mock('../../lib/components/store-fill/useStoreFill', () => ({ useStoreFill: () => ({ query: { data: { payroll_close_day: 0, payday_month_offset: 1, payday_day: 10, payday_holiday_rule: 'before' } } }) }));
// 결원·주휴 서버 조회는 비어 있다(서버 적용 전과 같은 화면). 새 줄은 SettlementAbsence.test.tsx가 본다.
jest.mock('../../lib/hooks/usePayrollClose', () => ({
  usePayrollCloseGaps: () => ({ gaps: { open_punches: [], rest_days: [], store_closed_candidates: [], answered: [] }, loading: false, error: null,
    refetch: jest.fn(), saving: false, answer: jest.fn(), answerStoreClosed: jest.fn() }),
  useWeeklyRest: () => ({ estimates: [], loading: false, error: null, refetch: jest.fn(), saving: false, confirm: jest.fn(), confirmAll: jest.fn() }),
  usePayrollCloseNotices: () => ({ notices: null, loading: false, error: null, refetch: jest.fn() }),
}));
jest.mock('../../lib/services/payroll', () => {
  const actual = jest.requireActual('../../lib/services/payroll');
  return { PayrollRevisionConflictError: actual.PayrollRevisionConflictError, SettledRefreshError: actual.SettledRefreshError,
    settlePayrolls: (...a: unknown[]) => mockSettle(...a), calculatePayroll: (...a: unknown[]) => mockCalc(...a) };
});
jest.mock('../../lib/services/payrollExport', () => ({ sharePayrollCsv: (...a: unknown[]) => mockShare(...a) }));
jest.mock('../../lib/components/work/manual-attendance/ManualAttendanceSheet', () => ({ ManualAttendanceSheet: () => null }));
jest.mock('../../lib/services/accountNumbers', () => ({ maskedAccount: (v: string | null) => (v ? `•••• ${v}` : null), revealAccountNumber: jest.fn() }));

const DED = { national_pension: 45_000, health_insurance: 35_000, long_term_care: 4_000, employment_insurance: 9_000, income_tax: 10_000, local_income_tax: 1_000, withholding_tax: 0 };
const employee = (id: string, name: string, extra: Partial<Employee> = {}) =>
  ({ id, name, employment_type: 'regular', is_active: true, income_type: 'employee', weekly_minutes: 2400, base_salary: 1_000_000, non_taxable: 0, dependents: 1, ...extra }) as Employee;
const payroll = (employeeId: string, extra: Partial<Payroll> = {}) => ({ id: `p-${employeeId}`, store_id: 's', employee_id: employeeId, year_month: '2026-11',
  gross: 1_000_000, taxable_base: 1_000_000, ...DED, net_pay: 896_000, is_settled: false, settled_at: null, revision: 1, created_at: '', ...extra }) as Payroll;

beforeEach(() => {
  jest.clearAllMocks();
  mockMode = 'self'; mockRole = 'admin'; mockIsOwner = true;
  mockEmployees = [employee('a', '가상하나'), employee('b', '가상두리')];
  mockPayrolls = [payroll('a'), payroll('b')];
  mockCalc.mockResolvedValue({ gross: 1_000_000, ...DED, net_pay: 896_000 });
  mockSaveDeductions.mockResolvedValue(undefined);
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

async function goToStep3() {
  await waitFor(() => expect(screen.getByLabelText('다음')).toBeTruthy());
  fireEvent.press(screen.getByLabelText('다음'));
}

it('확인 시트를 연 뒤 미리보기로 바꾸면 실제 정산을 하지 않는다', async () => {
  const view = render(<Settlement />);
  await goToStep3();
  fireEvent.press(screen.getByLabelText('2명 정산 완료로 바꾸기'));
  expect(screen.getByText('2명을 정산 완료로 바꿀까요?')).toBeTruthy();
  mockMode = 'regular'; view.rerender(<Settlement />);
  await act(async () => { fireEvent.press(screen.getByLabelText('정산 완료로 바꾸기')); });
  expect(mockSettle).not.toHaveBeenCalled();
});

it('빠진 사람은 이름과 할 일로 보이고 2·3단계는 잠긴다', async () => {
  mockEmployees = [...mockEmployees, employee('c', '가상세나'), employee('d', '가상네오', { employment_type: 'part_time' })];
  render(<Settlement />);
  await waitFor(() => expect(screen.getByText('2건을 채우면 다음으로 넘어가요')).toBeTruthy());
  expect(screen.getByLabelText('가상세나 명세 작성하기')).toBeTruthy();
  expect(screen.getByLabelText('가상네오 근무시간 입력하기')).toBeTruthy();
  expect(screen.getByText('1단계를 마치면 정산할 수 있어요')).toBeTruthy();
  expect(screen.getByText(/작성한 2명 기준 · 2건 남음/)).toBeTruthy();
  expect(screen.queryByLabelText('다음')).toBeNull();
});

it('공제 금액을 눌러 고치면 그 칸만 바꿔 저장한다', async () => {
  render(<Settlement />);
  await waitFor(() => expect(screen.getByLabelText('가상하나 명세 펼치기')).toBeTruthy());
  fireEvent.press(screen.getByLabelText('가상하나 명세 펼치기'));
  await waitFor(() => expect(mockCalc).toHaveBeenCalled());
  fireEvent.press(screen.getByLabelText('소득세 10,000원, 고치기'));
  expect(screen.getByText('앱이 계산한 예상 10,000원')).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText('소득세 금액'), '31,200');
  await act(async () => { fireEvent.press(screen.getByLabelText('저장하기')); });
  expect(mockSaveDeductions).toHaveBeenCalledWith(expect.objectContaining({ id: 'p-a' }), { ...DED, income_tax: 31_200 });
});

it('예상값과 다른 칸은 고침으로 보이고, 세전보다 큰 공제는 저장하지 않는다', async () => {
  mockPayrolls = [payroll('a', { income_tax: 31_200, is_settled: true }), payroll('b')];
  render(<Settlement />);
  // 일부만 정산된 달은 3단계부터 열린다. 2단계는 '다시 보기'로 돌아간다.
  await waitFor(() => expect(screen.getByText('가상두리 님은 정산 전이에요. 나머지 1명은 그대로 정산 완료예요.')).toBeTruthy());
  fireEvent.press(screen.getByText('다시 보기'));
  await waitFor(() => expect(screen.getByLabelText('가상하나 명세 펼치기')).toBeTruthy());
  fireEvent.press(screen.getByLabelText('가상하나 명세 펼치기'));
  await waitFor(() => expect(screen.getByLabelText('소득세 31,200원, 고침, 고치기')).toBeTruthy());
  fireEvent.press(screen.getByLabelText('소득세 31,200원, 고침, 고치기'));
  expect(screen.getByText('저장하면 가상하나 님은 정산 완료가 풀려요')).toBeTruthy();
  expect(screen.getByText('예상값으로 되돌리기')).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText('소득세 금액'), '9,999,999');
  await act(async () => { fireEvent.press(screen.getByLabelText('저장하기')); });
  expect(mockSaveDeductions).not.toHaveBeenCalled();
  expect(screen.getByText(/공제 합계가 세전보다 커져요/)).toBeTruthy();
});

it('일부만 정산되면 못 바꾼 사람 이름을 보인다', async () => {
  mockSettle.mockImplementation(async () => {
    mockPayrolls = [payroll('a', { is_settled: true, settled_at: '2026-11-30T05:00:00Z' }), payroll('b')];
    throw new Error('일부 급여가 처리되지 않았어요.');
  });
  const view = render(<Settlement />);
  await goToStep3();
  fireEvent.press(screen.getByLabelText('2명 정산 완료로 바꾸기'));
  await act(async () => { fireEvent.press(screen.getByLabelText('정산 완료로 바꾸기')); });
  view.rerender(<Settlement />);
  expect(mockSettle).toHaveBeenCalledWith(['p-a', 'p-b']);
  await waitFor(() => expect(screen.getByText('가상두리 님은 정산 완료로 바꾸지 못했어요')).toBeTruthy());
  expect(screen.getByLabelText('1명 정산 완료로 바꾸기')).toBeTruthy();
});

it('점장에게는 CSV 줄이 없고 단계 이름이 정산 완료하기다', async () => {
  mockIsOwner = false;
  render(<Settlement />);
  await goToStep3();
  expect(screen.getByText('정산 완료하기')).toBeTruthy();
  expect(screen.queryByLabelText('CSV로 내려받기')).toBeNull();
});

it('점장 본인 명세는 일괄 정산에서 빼고 사장님이 정산한다고 알린다', async () => {
  mockIsOwner = false;
  mockEmployees = [employee('a', '가상하나'), employee('mgr', '가상점장')];
  mockPayrolls = [payroll('a'), payroll('mgr')];
  render(<Settlement />);
  await goToStep3();
  expect(screen.getByText('가상점장 님 명세는 사장님이 정산해요')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('1명 정산 완료로 바꾸기'));
  await act(async () => { fireEvent.press(screen.getByLabelText('정산 완료로 바꾸기')); });
  expect(mockSettle).toHaveBeenCalledWith(['p-a']);
});

it('점장 본인 명세만 남으면 정산 버튼 없이 안내만 보인다', async () => {
  mockIsOwner = false;
  mockEmployees = [employee('a', '가상하나'), employee('mgr', '가상점장')];
  mockPayrolls = [payroll('a', { is_settled: true, settled_at: '2026-11-30T05:00:00Z' }), payroll('mgr')];
  render(<Settlement />);
  await waitFor(() => expect(screen.getByText('가상점장 님 명세는 사장님이 정산해요')).toBeTruthy());
  expect(screen.getByText('사장님 정산을 기다려요')).toBeTruthy();
  expect(screen.queryByText(/명세가 바뀌었어요/)).toBeNull();
  expect(screen.queryByLabelText(/정산 완료로 바꾸기/)).toBeNull();
});

it('점장 화면 일부 실패는 내가 정산할 인원만 세고, 바꾼 인원만 센다', async () => {
  mockIsOwner = false;
  mockEmployees = [employee('a', '가상하나'), employee('b', '가상두리'), employee('mgr', '가상점장')];
  mockPayrolls = [payroll('a'), payroll('b'), payroll('mgr')];
  mockSettle.mockImplementation(async () => {
    mockPayrolls = [payroll('a', { is_settled: true, settled_at: '2026-11-30T05:00:00Z' }), payroll('b'), payroll('mgr')];
    throw new Error('일부 급여가 처리되지 않았어요.');
  });
  const view = render(<Settlement />);
  await goToStep3();
  fireEvent.press(screen.getByLabelText('2명 정산 완료로 바꾸기'));
  await act(async () => { fireEvent.press(screen.getByLabelText('정산 완료로 바꾸기')); });
  view.rerender(<Settlement />);
  expect(mockSettle).toHaveBeenCalledWith(['p-a', 'p-b']);
  await waitFor(() => expect(screen.getByText('가상두리 님은 정산 완료로 바꾸지 못했어요')).toBeTruthy());
  expect(screen.getByText('1명 남았어요')).toBeTruthy();
  expect(screen.getByText('나머지 1명은 바꿨어요. 다시 해 주세요.')).toBeTruthy();
  expect(screen.getByLabelText('1명 정산 완료로 바꾸기')).toBeTruthy();
});

it('사장은 이번 달 CSV를 내려받는다', async () => {
  render(<Settlement />);
  await goToStep3();
  await act(async () => { fireEvent.press(screen.getByLabelText('CSV로 내려받기')); });
  expect(mockShare).toHaveBeenCalledWith('s', '가상 매장', '2026-11');
});

it('모두 정산한 달은 완료 카드를 보인다', async () => {
  mockPayrolls = [payroll('a', { is_settled: true, settled_at: '2026-11-30T05:00:00Z' }), payroll('b', { is_settled: true, settled_at: '2026-11-30T05:00:00Z' })];
  render(<Settlement />);
  await waitFor(() => expect(screen.getByText('11월 정산을 마쳤어요')).toBeTruthy());
  expect(screen.getByText('11월 30일에 마쳤어요')).toBeTruthy();
});

it('관리자가 아니면 급여를 보이지 않고 권한 안내를 보인다', async () => {
  mockRole = 'member';
  render(<Settlement />);
  expect(screen.getByText('급여 마감은 사장님·점장님만 볼 수 있어요')).toBeTruthy();
  expect(screen.queryByText(/예상 실수령/)).toBeNull();
});

it('주 근무시간을 정한 뒤에도 공제가 0원이면 정산 전에 알리고 다시 계산해 저장한다', async () => {
  const ZERO_DED = { national_pension: 0, health_insurance: 0, long_term_care: 0, employment_insurance: 0, income_tax: 0, local_income_tax: 0, withholding_tax: 0 };
  mockPayrolls = [payroll('a', { ...ZERO_DED, net_pay: 1_000_000 }), payroll('b')];
  const alerts = jest.spyOn(Alert, 'alert');
  mockSaveDeductions.mockImplementation(async (p: Payroll, next: typeof DED) => {
    mockPayrolls = [payroll('a', { ...next, revision: 2 }), payroll('b')];
  });
  const view = render(<Settlement />);
  await goToStep3();
  await waitFor(() => expect(screen.getByText('가상하나 님은 공제 없이 계산했어요')).toBeTruthy());
  fireEvent.press(screen.getByLabelText('다시 계산'));
  const buttons = alerts.mock.calls.at(-1)?.[2] as { text: string; onPress?: () => void }[];
  await act(async () => { buttons.find(b => b.text === '저장하기')?.onPress?.(); });
  await waitFor(() => expect(mockSaveDeductions).toHaveBeenCalledWith(expect.objectContaining({ id: 'p-a' }), DED));
  // 저장한 명세가 다시 오면 경고가 사라진다.
  view.rerender(<Settlement />);
  await waitFor(() => expect(screen.queryByText('가상하나 님은 공제 없이 계산했어요')).toBeNull());
}, 15_000);

it('예상값을 계산하지 못하면 공제 0원 명세를 통과시키지 않고 확인 시트에서도 알린다', async () => {
  const ZERO_DED = { national_pension: 0, health_insurance: 0, long_term_care: 0, employment_insurance: 0, income_tax: 0, local_income_tax: 0, withholding_tax: 0 };
  mockPayrolls = [payroll('a', { ...ZERO_DED, net_pay: 1_000_000 }), payroll('b')];
  mockCalc.mockRejectedValue(new Error('세액표'));
  render(<Settlement />);
  await goToStep3();
  await waitFor(() => expect(screen.getByLabelText('다시 계산')).toBeTruthy());
  fireEvent.press(screen.getByLabelText('2명 정산 완료로 바꾸기'));
  expect(screen.getAllByText('가상하나 님은 공제 없이 계산했어요')).toHaveLength(2);
  mockCalc.mockResolvedValue({ gross: 1_000_000, ...DED, net_pay: 896_000 });
  const calls = mockCalc.mock.calls.length;
  fireEvent.press(screen.getByLabelText('다시 계산'));
  await waitFor(() => expect(mockCalc.mock.calls.length).toBeGreaterThan(calls));
}, 15_000);

it('공제 저장이 다른 곳의 변경과 부딪히면 명세를 다시 불러오고 시트를 닫는다', async () => {
  const { PayrollRevisionConflictError } = jest.requireActual('../../lib/services/payroll');
  mockSaveDeductions.mockRejectedValue(new PayrollRevisionConflictError('다른 곳에서 급여가 변경됐어요.'));
  render(<Settlement />);
  await waitFor(() => expect(screen.getByLabelText('가상하나 명세 펼치기')).toBeTruthy());
  fireEvent.press(screen.getByLabelText('가상하나 명세 펼치기'));
  await waitFor(() => expect(screen.getByLabelText('소득세 10,000원, 고치기')).toBeTruthy());
  fireEvent.press(screen.getByLabelText('소득세 10,000원, 고치기'));
  fireEvent.changeText(screen.getByLabelText('소득세 금액'), '15,000');
  await act(async () => { fireEvent.press(screen.getByLabelText('저장하기')); });
  expect(mockRefetch).toHaveBeenCalled();
  expect(Alert.alert).toHaveBeenCalledWith('다른 곳에서 명세가 바뀌었어요', expect.any(String));
  expect(screen.queryByLabelText('소득세 금액')).toBeNull();
});

it('공제 시트를 연 사이 명세가 새로 와도 연 때의 명세로 저장해 서버가 충돌을 막게 한다', async () => {
  const view = render(<Settlement />);
  await waitFor(() => expect(screen.getByLabelText('가상하나 명세 펼치기')).toBeTruthy());
  fireEvent.press(screen.getByLabelText('가상하나 명세 펼치기'));
  await waitFor(() => expect(screen.getByLabelText('소득세 10,000원, 고치기')).toBeTruthy());
  fireEvent.press(screen.getByLabelText('소득세 10,000원, 고치기'));
  mockPayrolls = [payroll('a', { income_tax: 31_200, revision: 2 }), payroll('b')];
  view.rerender(<Settlement />);
  fireEvent.changeText(screen.getByLabelText('소득세 금액'), '15,000');
  await act(async () => { fireEvent.press(screen.getByLabelText('저장하기')); });
  expect(mockSaveDeductions).toHaveBeenCalledWith(expect.objectContaining({ id: 'p-a', revision: 1 }), { ...DED, income_tax: 15_000 });
});
