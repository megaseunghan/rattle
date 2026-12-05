/**
 * S22 급여 마감 — 결원·주휴 시안 O1·O1b·O2·O3·O4·O5(가상 자료). 서버 훅은 mock이다.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import Settlement from '../../app/payroll/settlement';
import type { Employee, Payroll, PayrollCloseNotices } from '../../types';
import type { PayrollCloseGapsV2, WeeklyRestEstimateV2 } from '../../lib/types/payrollAbsence';

const mockStore = { id: 's', name: '가상 매장', owner_id: 'owner' };
let mockIsOwner = true;
let mockPayrolls: Payroll[] = [];
let mockEmployees: Employee[] = [];
let mockHeadcountClass: string | null = 'under_five';
let mockGaps: PayrollCloseGapsV2 | null = null;
let mockGapsError: Error | null = null;
let mockEstimates: WeeklyRestEstimateV2[] | null = [];
let mockNotices: PayrollCloseNotices | null = null;
const mockSettle = jest.fn(), mockCalc = jest.fn(), mockRecalc = jest.fn(), mockRecalculate = jest.fn(), mockRecalcLatest = jest.fn(), mockRefetch = jest.fn();
const mockAnswer = jest.fn(), mockAnswerClosed = jest.fn(), mockGapsRefetch = jest.fn();
const mockConfirm = jest.fn(), mockConfirmAll = jest.fn(), mockRestRefetch = jest.fn();
const mockPush = jest.fn();
const mockGetMyPayroll = jest.fn(), mockGetDailyWork = jest.fn(), mockApply = jest.fn(), mockSheet = jest.fn();

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('expo-router', () => ({ router: { back: jest.fn(), push: (...a: unknown[]) => mockPush(...a), replace: jest.fn(), canGoBack: () => true },
  useLocalSearchParams: () => ({ yearMonth: '2027-01' }) }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ store: mockStore, user: { id: mockIsOwner ? 'owner' : 'mgr-user' }, devPreviewMode: 'self',
  currentRole: 'admin', access: { is_owner: mockIsOwner, employee_id: mockIsOwner ? null : 'mgr' } }) }));
jest.mock('../../lib/hooks/usePayroll', () => ({ usePayroll: () => ({ payrolls: mockPayrolls, loading: false, error: null, refetch: mockRefetch,
  calculate: (...a: unknown[]) => mockRecalc(...a), recalculate: (...a: unknown[]) => mockRecalculate(...a),
  recalculateLatest: (...a: unknown[]) => mockRecalcLatest(...a), saveWork: jest.fn(), saveDeductions: jest.fn(), savingDeductions: null }) }));
jest.mock('../../lib/hooks/useEmployees', () => ({ useEmployees: () => ({ employees: mockEmployees, loading: false, error: null, refetch: jest.fn(), update: jest.fn(), deactivate: jest.fn() }) }));
jest.mock('../../lib/hooks/useDailyLaborers', () => ({ useDailyLaborers: () => ({ entries: [], loading: false, error: null }) }));
jest.mock('../../lib/components/store-fill/useStoreFill', () => ({ useStoreFill: () => ({ query: { data: {
  payroll_close_day: 0, payday_month_offset: 1, payday_day: 10, payday_holiday_rule: 'before', headcount_class: mockHeadcountClass } } }) }));
jest.mock('../../lib/hooks/usePayrollClose', () => ({
  usePayrollCloseGaps: () => ({ gaps: mockGaps, loading: false, error: mockGapsError, refetch: mockGapsRefetch, saving: false,
    answer: (...a: unknown[]) => mockAnswer(...a), answerStoreClosed: (...a: unknown[]) => mockAnswerClosed(...a) }),
  useWeeklyRest: () => ({ estimates: mockEstimates, loading: false, error: null, refetch: mockRestRefetch, saving: false,
    confirm: (...a: unknown[]) => mockConfirm(...a), confirmAll: (...a: unknown[]) => mockConfirmAll(...a) }),
  usePayrollCloseNotices: () => ({ notices: mockNotices, loading: false, error: null, refetch: jest.fn() }),
}));
jest.mock('../../lib/services/payroll', () => {
  const actual = jest.requireActual('../../lib/services/payroll');
  return { PayrollRevisionConflictError: actual.PayrollRevisionConflictError, SettledRefreshError: actual.SettledRefreshError,
    settlePayrolls: (...a: unknown[]) => mockSettle(...a), calculatePayroll: (...a: unknown[]) => mockCalc(...a),
    getMyPayroll: (...a: unknown[]) => mockGetMyPayroll(...a) };
});
// '급여에 다시 넣기'는 인건비 근무시간 패널과 같은 서비스(getDailyWork → applyDailyPayroll)를 쓴다.
jest.mock('../../lib/services/dailyWork', () => ({ getDailyWork: (...a: unknown[]) => mockGetDailyWork(...a),
  applyDailyPayroll: (...a: unknown[]) => mockApply(...a) }));
// 관리자 출퇴근 기록 시트는 다른 작업(work/manual-attendance)이 만든다. 받은 props만 본다.
jest.mock('../../lib/components/work/manual-attendance/ManualAttendanceSheet', () => ({
  ManualAttendanceSheet: (props: unknown) => { mockSheet(props); return null; } }));
jest.mock('../../lib/services/payrollExport', () => ({ sharePayrollCsv: jest.fn() }));
jest.mock('../../lib/services/accountNumbers', () => ({ maskedAccount: () => null, revealAccountNumber: jest.fn() }));

const DED = { national_pension: 45_000, health_insurance: 35_000, long_term_care: 4_000, employment_insurance: 9_000, income_tax: 10_000, local_income_tax: 1_000, withholding_tax: 0 };
const employee = (id: string, name: string, extra: Partial<Employee> = {}) => ({ id, name, store_id: 's', employment_type: 'regular', is_active: true,
  income_type: 'employee', weekly_minutes: 2400, base_salary: 2_600_000, non_taxable: 0, dependents: 1, is_probation: false, ...extra }) as Employee;
const payroll = (employeeId: string, extra: Partial<Payroll> = {}) => ({ id: `p-${employeeId}`, store_id: 's', employee_id: employeeId, year_month: '2027-01',
  gross: 1_000_000, taxable_base: 1_000_000, ...DED, net_pay: 896_000, is_settled: false, settled_at: null, revision: 1, created_at: '', ...extra }) as Payroll;
const EMPTY: PayrollCloseGapsV2 = { open_punches: [], rest_days: [], store_closed_candidates: [], answered: [] };
const answered = (employeeId: string, workDate: string, extra: Partial<PayrollCloseGapsV2['answered'][number]> = {}) => ({
  id: `x-${employeeId}-${workDate}`, employee_id: employeeId, work_date: workDate, kind: 'absence_unexcused' as const, is_paid: false,
  deduct_pay: false, deduct_amount: null, start_time: '11:00:00', end_time: '17:00:00', paid_amount: null, ...extra });
const ok = <T,>(data: T) => ({ data, refreshRequired: false });

beforeEach(() => {
  jest.clearAllMocks();
  mockIsOwner = true;
  mockHeadcountClass = 'under_five';
  mockEmployees = [employee('reg', '가상정규'), employee('pt', '가상파트', { employment_type: 'part_time', base_salary: null as unknown as number })];
  mockPayrolls = [payroll('reg'), payroll('pt', { worked_minutes: 3960, applied_hourly_wage: 10_700 })];
  mockGaps = EMPTY; mockGapsError = null; mockEstimates = []; mockNotices = null;
  mockCalc.mockResolvedValue({ gross: 1_000_000, ...DED, net_pay: 896_000 });
  mockAnswer.mockResolvedValue(ok(null));
  mockAnswerClosed.mockResolvedValue(ok(2));
  mockRecalc.mockResolvedValue(undefined);
  mockRecalculate.mockImplementation((_e: unknown, p: Payroll) => Promise.resolve({ ...p, revision: (p.revision ?? 0) + 1 }));
  mockRecalcLatest.mockImplementation((e: Employee) => Promise.resolve(payroll(e.id, { revision: 9 })));
  mockGetDailyWork.mockResolvedValue([{ id: 'dw1', work_date: '2027-01-02', status: 'approved' }]);
  mockGetMyPayroll.mockImplementation((employeeId: string) => Promise.resolve(payroll(employeeId, { revision: 2, daily_work_snapshot: [] })));
  mockApply.mockImplementation((e: Employee) => Promise.resolve(payroll(e.id, { revision: 5, daily_work_snapshot: [] })));
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

describe('O1 빠진 것 채우기', () => {
  it('쉰 날 줄에 두 버튼과 일한 날 안내가 있고, 승인한 결근 기본값은 파트타이머 무급·정규직 유급이다', async () => {
    mockGaps = { ...EMPTY, rest_days: [
      { employee_id: 'pt', work_date: '2027-01-09', start_time: '11:00:00', end_time: '17:00:00' },
      { employee_id: 'reg', work_date: '2027-01-20', start_time: '09:00:00', end_time: '18:00:00' },
    ] };
    render(<Settlement />);
    await waitFor(() => expect(screen.getByText('2건을 채우면 다음으로 넘어가요')).toBeTruthy());
    expect(screen.getByText('쉰 날 · 근무표에 있는데 출퇴근 기록이 없어요')).toBeTruthy();
    expect(screen.getByText('1월 9일(토) 11:00–17:00')).toBeTruthy();
    expect(screen.getByText(/작성한 2명 기준 · 2건 남음/)).toBeTruthy();
    expect(screen.getAllByText(/일한 날이라면/)).toHaveLength(2);
    await act(async () => { fireEvent.press(screen.getByLabelText('가상파트 1월 9일(토) 승인한 결근')); });
    expect(mockAnswer).toHaveBeenCalledWith({ employeeId: 'pt', workDate: '2027-01-09', kind: 'absence_approved', isPaid: false, deduct: false });
    await act(async () => { fireEvent.press(screen.getByLabelText('가상정규 1월 20일(수) 승인한 결근')); });
    expect(mockAnswer).toHaveBeenLastCalledWith({ employeeId: 'reg', workDate: '2027-01-20', kind: 'absence_approved', isPaid: true, deduct: false });
    expect(screen.queryByText(/하루치/)).toBeNull();
  });

  it('퇴근 기록 없는 날은 날짜·출근 시각과 [퇴근 시각 넣기]를 보인다', async () => {
    mockGaps = { ...EMPTY, open_punches: [{ employee_id: 'pt', work_date: '2027-01-14', clock_in_at: '2027-01-14T02:02:00Z', punch_id: 'pu1' }] };
    render(<Settlement />);
    await waitFor(() => expect(screen.getByText('퇴근 기록이 없는 날')).toBeTruthy());
    expect(screen.getByText('1월 14일(목) 11:02 출근 · 퇴근 기록 없음')).toBeTruthy();
    expect(screen.getByLabelText('가상파트 1월 14일(목) 퇴근 시각 넣기')).toBeTruthy();
    expect(screen.queryByLabelText('다음')).toBeNull();
  });

  it('조회에 실패하면 빠진 것 없음으로 보이지 않고 다시 시도할 수 있다', async () => {
    mockGaps = null; mockGapsError = new Error('불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.');
    render(<Settlement />);
    await waitFor(() => expect(screen.getByText('빠진 것을 불러오지 못했어요. 다시 시도해 주세요.')).toBeTruthy());
    expect(screen.queryByText('모두 채웠어요')).toBeNull();
    expect(screen.queryByLabelText('다음')).toBeNull();
    fireEvent.press(screen.getByText('다시 시도'));
    expect(mockGapsRefetch).toHaveBeenCalled();
  });

  it('저장에 실패하면 누른 줄 아래에 문구를 보인다', async () => {
    mockGaps = { ...EMPTY, rest_days: [{ employee_id: 'pt', work_date: '2027-01-09', start_time: '11:00:00', end_time: '17:00:00' }] };
    const { UserFacingError } = jest.requireActual('../../lib/utils/error');
    mockAnswer.mockRejectedValue(new UserFacingError('이미 기록이 생겼거나 답할 필요가 없는 날이에요. 새로고침해 주세요.'));
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상파트 1월 9일(토) 무단결근')).toBeTruthy());
    await act(async () => { fireEvent.press(screen.getByLabelText('가상파트 1월 9일(토) 무단결근')); });
    expect(screen.getByText('이미 기록이 생겼거나 답할 필요가 없는 날이에요. 새로고침해 주세요.')).toBeTruthy();
  });
});

describe('O2 답한 줄과 정규직 하루치 공제', () => {
  it('파트타이머 무단결근은 시트 없이 바로 저장한다', async () => {
    mockGaps = { ...EMPTY, rest_days: [{ employee_id: 'pt', work_date: '2027-01-09', start_time: '11:00:00', end_time: '17:00:00' }] };
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상파트 1월 9일(토) 무단결근')).toBeTruthy());
    await act(async () => { fireEvent.press(screen.getByLabelText('가상파트 1월 9일(토) 무단결근')); });
    expect(mockAnswer).toHaveBeenCalledWith({ employeeId: 'pt', workDate: '2027-01-09', kind: 'absence_unexcused', isPaid: null, deduct: false });
    expect(screen.queryByText(/뺄까요/)).toBeNull();
  });

  it('정규직 무단결근은 하루치를 묻고, 빼지 않기가 먼저다', async () => {
    mockGaps = { ...EMPTY, rest_days: [{ employee_id: 'reg', work_date: '2027-01-20', start_time: '09:00:00', end_time: '18:00:00' }] };
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상정규 1월 20일(수) 무단결근')).toBeTruthy());
    fireEvent.press(screen.getByLabelText('가상정규 1월 20일(수) 무단결근'));
    expect(mockAnswer).not.toHaveBeenCalled();
    expect(screen.getByText('가상정규 님 1월 20일(수) 무단결근')).toBeTruthy();
    expect(screen.getByText(/1월 일수\(31일\)로 나눈 금액이에요/)).toBeTruthy();
    const buttons = screen.getAllByRole('button').map(b => b.props.accessibilityLabel).filter(l => l === '빼지 않기' || l === '83,871원 빼기');
    expect(buttons).toEqual(['빼지 않기', '83,871원 빼기']);
    await act(async () => { fireEvent.press(screen.getByLabelText('빼지 않기')); });
    expect(mockAnswer).toHaveBeenCalledWith({ employeeId: 'reg', workDate: '2027-01-20', kind: 'absence_unexcused', isPaid: null, deduct: false });
    expect(mockRecalc).not.toHaveBeenCalled();
    expect(mockRecalcLatest).not.toHaveBeenCalled();
  });

  it('하루치를 빼면 그 정규직 명세를 다시 계산한다', async () => {
    mockGaps = { ...EMPTY, rest_days: [{ employee_id: 'reg', work_date: '2027-01-20', start_time: '09:00:00', end_time: '18:00:00' }] };
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상정규 1월 20일(수) 무단결근')).toBeTruthy());
    fireEvent.press(screen.getByLabelText('가상정규 1월 20일(수) 무단결근'));
    await act(async () => { fireEvent.press(screen.getByLabelText('83,871원 빼기')); });
    expect(mockAnswer).toHaveBeenCalledWith({ employeeId: 'reg', workDate: '2027-01-20', kind: 'absence_unexcused', isPaid: null, deduct: true });
    // 이미 있는 명세는 새로 만들지 않고(insert는 중복으로 실패), 답 저장으로 서버가 올린 revision을 다시 읽어 그 명세를 다시 계산한다.
    await waitFor(() => expect(mockRecalcLatest).toHaveBeenCalledWith(expect.objectContaining({ id: 'reg' })));
    expect(mockRecalculate).not.toHaveBeenCalled();
    expect(mockRecalc).not.toHaveBeenCalled();
  });

  it('정산된 명세에서 하루치 빼기를 빼지 않기로 바꾸면 최신 명세로 다시 계산하고 실패로 보이지 않는다', async () => {
    mockPayrolls = [payroll('reg', { is_settled: true, settled_at: '2027-02-01T01:00:00Z' }), payroll('pt', { worked_minutes: 3960, applied_hourly_wage: 10_700 })];
    mockGaps = { ...EMPTY, answered: [answered('reg', '2027-01-20', { deduct_pay: true, deduct_amount: 83_871 })] };
    render(<Settlement />);
    // 일부만 정산된 달은 3단계가 열려 '다시 보기'가 두 개다. 첫째가 1단계 것.
    await waitFor(() => expect(screen.getAllByText('다시 보기').length).toBeGreaterThan(0));
    fireEvent.press(screen.getAllByText('다시 보기')[0]);
    fireEvent.press(screen.getByLabelText('가상정규 1월 20일(수) 답 바꾸기'));
    fireEvent.press(screen.getByLabelText('하루치 공제 다시 고르기'));
    await act(async () => { fireEvent.press(screen.getByLabelText('빼지 않기')); });
    expect(mockAnswer).toHaveBeenCalledWith(expect.objectContaining({ employeeId: 'reg', deduct: false }));
    expect(mockRecalcLatest).toHaveBeenCalledWith(expect.objectContaining({ id: 'reg' }));
    expect(mockRecalculate).not.toHaveBeenCalled();
    expect(screen.queryByText(/다시 계산하지 못했어요/)).toBeNull();
  });

  it('답한 줄은 칩과 바꾸기, 유급으로 바꾸기·답 지우기를 고를 수 있다', async () => {
    mockGaps = { ...EMPTY, answered: [answered('pt', '2027-01-09', { kind: 'absence_approved', is_paid: false })] };
    render(<Settlement />);
    await waitFor(() => expect(screen.getByText('모두 채웠어요')).toBeTruthy());
    fireEvent.press(screen.getByText('다시 보기'));
    expect(screen.getByText('승인한 결근 · 무급')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('가상파트 1월 9일(토) 답 바꾸기'));
    expect(screen.getByLabelText('답 지우기')).toBeTruthy();
    await act(async () => { fireEvent.press(screen.getByLabelText('유급으로 바꾸기')); });
    expect(mockAnswer).toHaveBeenCalledWith({ employeeId: 'pt', workDate: '2027-01-09', kind: 'absence_approved', isPaid: true, deduct: false });
  });

  it('정규직 승인한 결근을 무급으로 바꿀 때만 공제를 묻는다', async () => {
    mockGaps = { ...EMPTY, answered: [answered('reg', '2027-01-20', { kind: 'absence_approved', is_paid: true })] };
    render(<Settlement />);
    await waitFor(() => expect(screen.getByText('다시 보기')).toBeTruthy());
    fireEvent.press(screen.getByText('다시 보기'));
    fireEvent.press(screen.getByLabelText('가상정규 1월 20일(수) 답 바꾸기'));
    fireEvent.press(screen.getByLabelText('무급으로 바꾸기'));
    expect(mockAnswer).not.toHaveBeenCalled();
    expect(screen.getByText(/하루치/)).toBeTruthy();
    await act(async () => { fireEvent.press(screen.getByLabelText('빼지 않기')); });
    expect(mockAnswer).toHaveBeenCalledWith({ employeeId: 'reg', workDate: '2027-01-20', kind: 'absence_approved', isPaid: false, deduct: false });
  });
});

describe('O1b 매장이 통째로 쉰 날', () => {
  beforeEach(() => {
    mockGaps = { ...EMPTY,
      rest_days: [{ employee_id: 'pt', work_date: '2027-01-27', start_time: '11:00:00', end_time: '17:00:00' },
        { employee_id: 'reg', work_date: '2027-01-27', start_time: '09:00:00', end_time: '18:00:00' }],
      store_closed_candidates: [{ work_date: '2027-01-27', employee_ids: ['pt', 'reg'] }] };
  });

  it('한 줄로 묶어 매장이 쉰 날로 한 번에 답한다', async () => {
    render(<Settlement />);
    await waitFor(() => expect(screen.getByText('매장 전체 2명')).toBeTruthy());
    expect(screen.getByText('1건을 채우면 다음으로 넘어가요')).toBeTruthy();
    expect(screen.getByText('근무표에 있던 2명 모두 기록이 없어요')).toBeTruthy();
    await act(async () => { fireEvent.press(screen.getByLabelText('1월 27일(수) 매장이 쉰 날')); });
    expect(mockAnswerClosed).toHaveBeenCalledWith('2027-01-27');
  });

  it('각자 고르기는 그날을 사람별 쉰 날 줄로 펼친다', async () => {
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('1월 27일(수) 각자 고르기')).toBeTruthy());
    fireEvent.press(screen.getByLabelText('1월 27일(수) 각자 고르기'));
    expect(screen.getByLabelText('가상파트 1월 27일(수) 승인한 결근')).toBeTruthy();
    expect(screen.getByLabelText('가상정규 1월 27일(수) 무단결근')).toBeTruthy();
    expect(screen.getByText('2건을 채우면 다음으로 넘어가요')).toBeTruthy();
  });

  it('답한 날은 칩과 고용 형태별 문구, 그대로 두라는 안내를 보이고 5인 이상 매장만 휴업수당 한 줄을 더한다', async () => {
    mockGaps = { ...EMPTY, answered: [answered('pt', '2027-01-13', { kind: 'store_closed' }), answered('reg', '2027-01-13', { kind: 'store_closed', is_paid: true })] };
    const view = render(<Settlement />);
    await waitFor(() => expect(screen.getByText('다시 보기')).toBeTruthy());
    fireEvent.press(screen.getByText('다시 보기'));
    expect(screen.getByText('매장이 쉰 날')).toBeTruthy();
    expect(screen.getByText('파트타이머 1명은 지급 없음 · 정규직 1명은 월급 그대로')).toBeTruthy();
    expect(screen.getByText(/잘 모르겠으면 그대로 두세요. 월급에서 빼지 않아요./)).toBeTruthy();
    expect(screen.queryByText(/휴업수당/)).toBeNull();
    mockHeadcountClass = 'five_or_more';
    view.rerender(<Settlement />);
    expect(screen.getByText(/휴업수당 대상일 수 있어요. 노무사와 확인해 주세요./)).toBeTruthy();
  });
});

describe('점장 본인 줄', () => {
  it('점장 본인의 쉰 날은 버튼 없이 사장님이 확인한다고 보인다', async () => {
    mockIsOwner = false;
    mockEmployees = [...mockEmployees, employee('mgr', '가상점장')];
    mockPayrolls = [...mockPayrolls, payroll('mgr')];
    mockGaps = { ...EMPTY, rest_days: [{ employee_id: 'mgr', work_date: '2027-01-20', start_time: '09:00:00', end_time: '18:00:00' }] };
    render(<Settlement />);
    // 점장 본인 줄은 남은 건수·막힘에 들어가지 않는다. 1단계는 닫히고 '다시 보기'로 안내 줄을 본다.
    await waitFor(() => expect(screen.getByText('모두 채웠어요 · 본인 것 1건은 사장님이 확인해요')).toBeTruthy());
    expect(screen.getByLabelText('다음')).toBeTruthy();
    fireEvent.press(screen.getByText('다시 보기'));
    expect(screen.getByText('본인 쉰 날은 사장님이 확인해요')).toBeTruthy();
    expect(screen.queryByLabelText('가상점장 1월 20일(수) 승인한 결근')).toBeNull();
  });
});

const estimate = (employeeId: string, total: number, extra: Partial<WeeklyRestEstimateV2> = {}): WeeklyRestEstimateV2 => ({
  employee_id: employeeId, payroll_id: `p-${employeeId}`, total, confirmed: false, confirmed_amount: null, edited: false, stale: false,
  weeks: [{ week_start: '2026-12-28', week_end: '2027-01-03', promised_minutes: 1200, basis: 'schedule', reason: 'ok', hourly_wage: 10_700, amount: total }], ...extra });

describe('O3 주휴수당', () => {
  beforeEach(() => {
    mockEmployees = [...mockEmployees, employee('pt2', '가상둘', { employment_type: 'part_time' })];
    mockPayrolls = [...mockPayrolls, payroll('pt2', { worked_minutes: 1200, applied_hourly_wage: 10_700 })];
    mockEstimates = [estimate('pt', 35_310), estimate('pt2', 34_690)];
  });

  it('모두 더하기를 누르면 명세가 있는 사람을 더하고, 일부만 되면 나눠 알린다', async () => {
    mockConfirmAll.mockResolvedValue(ok({ succeeded: ['pt'], failed: [{ employeeId: 'pt2', message: '근무 내역이 바뀌었어요. 다시 불러온 뒤 확인해 주세요.' }], unknown: [] }));
    render(<Settlement />);
    await waitFor(() => expect(screen.getByText('주휴수당 2명 · 70,000원')).toBeTruthy());
    expect(screen.getByText('아직 명세에 더하지 않았어요.')).toBeTruthy();
    await act(async () => { fireEvent.press(screen.getByLabelText('모두 더하기')); });
    expect(mockConfirmAll).toHaveBeenCalledWith([
      expect.objectContaining({ employee: expect.objectContaining({ id: 'pt' }), payroll: expect.objectContaining({ id: 'p-pt' }), amount: 35_310 }),
      expect.objectContaining({ employee: expect.objectContaining({ id: 'pt2' }), amount: 34_690 }),
    ]);
    expect(screen.getByText('가상파트 님 주휴수당을 더했어요.')).toBeTruthy();
    expect(screen.getByText('가상둘 님은 더하지 못했어요. 근무 내역이 바뀌었어요. 다시 불러온 뒤 확인해 주세요.')).toBeTruthy();
  });

  it('펼친 명세에 주별 내역과 더하기 버튼, 줄에 확인 전을 보인다', async () => {
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상파트 명세 펼치기')).toBeTruthy());
    expect(screen.getAllByText(/주휴수당 확인 전/).length).toBeGreaterThan(0);
    fireEvent.press(screen.getByLabelText('가상파트 명세 펼치기'));
    expect(screen.getByText('12/28~1/3')).toBeTruthy();
    expect(screen.getByText('12월에 시작한 주')).toBeTruthy();
    await act(async () => { fireEvent.press(screen.getByLabelText('주휴수당 35,310원 더하기')); });
    expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ amount: 35_310, edited: false, payroll: expect.objectContaining({ id: 'p-pt' }) }));
  });

  it('더한 뒤 근무가 바뀌면 다시 확인으로 보이고, 더한 주휴·유급 결근은 명세에 금액 줄로 보인다', async () => {
    mockPayrolls = [payroll('reg'), payroll('pt', { worked_minutes: 3960, applied_hourly_wage: 10_700, gross: 800_000, weekly_rest_pay: 35_310, paid_absence_pay: 64_200 }),
      payroll('pt2', { worked_minutes: 1200, applied_hourly_wage: 10_700 })];
    mockEstimates = [estimate('pt', 40_000, { confirmed: false, confirmed_amount: 35_310, stale: true }), estimate('pt2', 34_690, { confirmed: true, confirmed_amount: 34_690 })];
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상파트 명세 펼치기')).toBeTruthy());
    fireEvent.press(screen.getByLabelText('가상파트 명세 펼치기'));
    expect(screen.getByText('다시 확인')).toBeTruthy();
    expect(screen.getByText('유급 결근')).toBeTruthy();
    expect(screen.getByText('64,200원')).toBeTruthy();
    expect(screen.getByLabelText('주휴수당 40,000원 다시 더하기')).toBeTruthy();
  });

  it('주휴를 더하지 않아도 다음 단계로 가고 안내 한 줄만 있다', async () => {
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('다음')).toBeTruthy());
    fireEvent.press(screen.getByLabelText('다음'));
    expect(screen.getByText('주휴수당을 아직 더하지 않은 사람이 2명 있어요.')).toBeTruthy();
    expect(screen.getByLabelText('3명 정산 완료로 바꾸기')).toBeTruthy();
  });
});

async function goToStep3() {
  await waitFor(() => expect(screen.getByLabelText('다음')).toBeTruthy());
  fireEvent.press(screen.getByLabelText('다음'));
}

describe('O4·O5 3단계 안내와 정산 막기', () => {
  it('안내 값이 없으면 아무것도 보이지 않는다', async () => {
    render(<Settlement />);
    await goToStep3();
    expect(screen.queryByText(/5인 이상 매장이라/)).toBeNull();
    expect(screen.queryByText(/하루 평균/)).toBeNull();
  });

  it('5인 이상 안내는 건수가 있는 줄만, 금액 없이 보인다', async () => {
    mockNotices = { five_or_more: { holiday_scheduled: { count: 2, names: ['가상파트', '가상정규'] }, over_promised_weeks: { count: 0, items: [] },
      long_or_night_days: { count: 4 } }, headcount: null };
    render(<Settlement />);
    await goToStep3();
    expect(screen.getByText('5인 이상 매장이라 따로 확인할 것이 있어요')).toBeTruthy();
    expect(screen.getByText('공휴일이 근무하는 날이었던 직원 2명')).toBeTruthy();
    expect(screen.getByText('가상파트·가상정규 · 유급휴일')).toBeTruthy();
    expect(screen.getByText('하루 8시간 넘게 또는 밤 10시 뒤에 일한 날 4일')).toBeTruthy();
    expect(screen.queryByText(/더 일한 주/)).toBeNull();
  });

  it('상시 근로자 알림은 평균과 사장님 매장 합산, 설정 보기를 보인다', async () => {
    mockNotices = { five_or_more: null, headcount: { setting: 'under_five', store_avg: 5.4, owner_total_avg: 14.2, owner_store_count: 4 } };
    render(<Settlement />);
    await goToStep3();
    expect(screen.getByText('최근 한 달, 하루 평균 5.4명이 일했어요')).toBeTruthy();
    expect(screen.getByText('사장님 매장 4곳을 합치면 하루 평균 14.2명이에요')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('설정 보기'));
    expect(mockPush).toHaveBeenCalledWith('/store-fill');
  });

  it('서버가 정산을 막으면 이유와 1단계로 돌아갈 길을 보인다', async () => {
    mockSettle.mockRejectedValue(new Error('PAYROLL_SETTLE_OPEN_PUNCH'));
    render(<Settlement />);
    await goToStep3();
    fireEvent.press(screen.getByLabelText('2명 정산 완료로 바꾸기'));
    await act(async () => { fireEvent.press(screen.getByLabelText('정산 완료로 바꾸기')); });
    expect(screen.getByText('퇴근 기록이 없는 날이 있어요. 퇴근 시각을 먼저 넣어 주세요.')).toBeTruthy();
    expect(screen.queryByText(/PAYROLL_SETTLE/)).toBeNull();
    expect(screen.queryByText(/정산 완료로 바꾸지 못했어요/)).toBeNull();
    fireEvent.press(screen.getByLabelText('빠진 것 다시 보기'));
    expect(mockGapsRefetch).toHaveBeenCalled();
  });
});
