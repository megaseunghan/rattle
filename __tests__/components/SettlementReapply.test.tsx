/**
 * S22 급여 마감 — 흐름 잇기(가상 자료): 쉰 날 답·기록 넣기 뒤 '급여에 다시 넣기', 주휴 '다시 확인'의 다시 넣기 → 더하기,
 * 정산 거절(쉰 날 답이 바뀐 명세·주휴 다시 확인) 안내, 관리자 출퇴근 기록 시트 열기. 서버 훅·서비스·시트는 mock이다.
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
let mockRestError: Error | null = null;
let mockNotices: PayrollCloseNotices | null = null;
const mockSettle = jest.fn(), mockCalc = jest.fn(), mockRecalc = jest.fn(), mockRecalculate = jest.fn(), mockRecalcLatest = jest.fn(), mockRefetch = jest.fn();
const mockAnswer = jest.fn(), mockAnswerClosed = jest.fn(), mockGapsRefetch = jest.fn();
const mockConfirm = jest.fn(), mockConfirmAll = jest.fn(), mockRestRefetch = jest.fn();
const mockPush = jest.fn();
const mockGetMyPayroll = jest.fn(), mockGetDailyWork = jest.fn(), mockApply = jest.fn(), mockSheet = jest.fn(), mockWorkForm = jest.fn();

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
  useWeeklyRest: () => ({ estimates: mockEstimates, loading: false, error: mockRestError, refetch: mockRestRefetch, saving: false,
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
// 인건비 근무시간 패널(일별 근무·급여에 넣기)은 받은 props만 본다.
jest.mock('../../lib/components/WorkMinutesForm', () => ({ WorkMinutesForm: (props: unknown) => { mockWorkForm(props); return null; } }));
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
  mockGaps = EMPTY; mockGapsError = null; mockEstimates = []; mockRestError = null; mockNotices = null;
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
const estimate = (employeeId: string, total: number, extra: Partial<WeeklyRestEstimateV2> = {}): WeeklyRestEstimateV2 => ({
  employee_id: employeeId, payroll_id: `p-${employeeId}`, total, confirmed: false, confirmed_amount: null, edited: false, stale: false,
  weeks: [{ week_start: '2026-12-28', week_end: '2027-01-03', promised_minutes: 1200, basis: 'schedule', reason: 'ok', hourly_wage: 10_700, amount: total }], ...extra });


const { UserFacingError } = jest.requireActual('../../lib/utils/error');
const { AbsenceServiceError } = jest.requireActual('../../lib/services/absenceRpc');
const restDay = (employeeId: string, workDate: string) => ({ employee_id: employeeId, work_date: workDate, start_time: '11:00:00', end_time: '17:00:00' });
/** 일별 근무로 만든 파트타이머 명세(다시 넣기 대상). */
const dailySlip = (employeeId: string, extra: Partial<Payroll> = {}) =>
  payroll(employeeId, { worked_minutes: 3960, daily_work_snapshot: [], ...extra } as Partial<Payroll>);
const order = (mock: jest.Mock, index = 0) => mock.mock.invocationCallOrder[index];

describe('A 파트타이머 쉰 날 답 뒤 명세 다시 넣기', () => {
  it('명세가 있으면 답을 저장한 뒤 지금 명세·일별 근무로 다시 넣고 목록을 새로 받는다', async () => {
    mockPayrolls = [payroll('reg'), dailySlip('pt')];
    mockGaps = { ...EMPTY, rest_days: [restDay('pt', '2027-01-09')] };
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상파트 1월 9일(토) 무단결근')).toBeTruthy());
    await act(async () => { fireEvent.press(screen.getByLabelText('가상파트 1월 9일(토) 무단결근')); });
    expect(mockGetMyPayroll).toHaveBeenCalledWith('pt', '2027-01');
    expect(mockGetDailyWork).toHaveBeenCalledWith('s', 'pt', '2027-01');
    expect(mockApply).toHaveBeenCalledWith(expect.objectContaining({ id: 'pt' }), '2027-01', [expect.objectContaining({ id: 'dw1' })],
      expect.objectContaining({ id: 'p-pt', revision: 2 }));
    expect(order(mockAnswer)).toBeLessThan(order(mockApply));
    expect(mockRefetch).toHaveBeenCalled();
    expect(mockRestRefetch).not.toHaveBeenCalled();
    expect(screen.queryByText(/다시 넣지 못했어요/)).toBeNull();
  });

  it('명세가 아직 없거나 월 총시간 명세면 다시 넣지 않는다', async () => {
    mockGaps = { ...EMPTY, rest_days: [restDay('pt', '2027-01-09')] };
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상파트 1월 9일(토) 승인한 결근')).toBeTruthy());
    await act(async () => { fireEvent.press(screen.getByLabelText('가상파트 1월 9일(토) 승인한 결근')); });
    expect(mockAnswer).toHaveBeenCalled();
    expect(mockGetMyPayroll).not.toHaveBeenCalled();
    expect(mockApply).not.toHaveBeenCalled();
  });

  it('다시 넣기가 실패하면 답은 저장된 채로 줄 아래에 이유와 [다시 넣기]를 보이고, 누르면 다시 넣는다', async () => {
    mockPayrolls = [payroll('reg'), dailySlip('pt')];
    mockGaps = { ...EMPTY, rest_days: [restDay('pt', '2027-01-09')] };
    mockApply.mockRejectedValueOnce(new UserFacingError('모든 날짜의 근무시간을 확인한 뒤 월 급여에 반영해 주세요.'));
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상파트 1월 9일(토) 무단결근')).toBeTruthy());
    await act(async () => { fireEvent.press(screen.getByLabelText('가상파트 1월 9일(토) 무단결근')); });
    expect(screen.getByText('쉰 날은 저장했어요. 급여에 다시 넣지 못했어요. 모든 날짜의 근무시간을 확인한 뒤 월 급여에 반영해 주세요.')).toBeTruthy();
    expect(screen.queryByText(/저장하지 못했어요/)).toBeNull();
    await act(async () => { fireEvent.press(screen.getByLabelText('다시 넣기')); });
    expect(mockApply).toHaveBeenCalledTimes(2);
    expect(mockAnswer).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/다시 넣지 못했어요/)).toBeNull();
  });

  it('DB 원문 오류는 이유로 붙이지 않는다', async () => {
    mockPayrolls = [payroll('reg'), dailySlip('pt')];
    mockGaps = { ...EMPTY, rest_days: [restDay('pt', '2027-01-09')] };
    mockApply.mockRejectedValueOnce(new Error('DAILY_PAYROLL_CHANGED'));
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상파트 1월 9일(토) 무단결근')).toBeTruthy());
    await act(async () => { fireEvent.press(screen.getByLabelText('가상파트 1월 9일(토) 무단결근')); });
    expect(screen.getByText('쉰 날은 저장했어요. 급여에 다시 넣지 못했어요.')).toBeTruthy();
    expect(screen.queryByText(/DAILY_PAYROLL/)).toBeNull();
  });

  it('매장이 쉰 날 한 번 답으로 명세가 있는 파트타이머를 차례로 다시 넣고, 정규직은 넣지 않는다', async () => {
    mockEmployees = [...mockEmployees, employee('pt2', '가상둘', { employment_type: 'part_time' })];
    mockPayrolls = [payroll('reg'), dailySlip('pt'), dailySlip('pt2')];
    mockGaps = { ...EMPTY, rest_days: [restDay('pt', '2027-01-27'), restDay('pt2', '2027-01-27'), restDay('reg', '2027-01-27')],
      store_closed_candidates: [{ work_date: '2027-01-27', employee_ids: ['pt', 'pt2', 'reg'] }] };
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('1월 27일(수) 매장이 쉰 날')).toBeTruthy());
    await act(async () => { fireEvent.press(screen.getByLabelText('1월 27일(수) 매장이 쉰 날')); });
    expect(mockApply.mock.calls.map(c => (c[0] as Employee).id)).toEqual(['pt', 'pt2']);
    expect(order(mockAnswerClosed)).toBeLessThan(order(mockApply));
  });

  it('지금 명세가 정산 완료 상태면 다시 넣지 않는다(바뀐 것이 없다)', async () => {
    mockPayrolls = [payroll('reg'), dailySlip('pt')];
    mockGaps = { ...EMPTY, rest_days: [restDay('pt', '2027-01-09')] };
    mockGetMyPayroll.mockResolvedValueOnce(dailySlip('pt', { is_settled: true }));
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상파트 1월 9일(토) 무단결근')).toBeTruthy());
    await act(async () => { fireEvent.press(screen.getByLabelText('가상파트 1월 9일(토) 무단결근')); });
    expect(mockGetMyPayroll).toHaveBeenCalled();
    expect(mockApply).not.toHaveBeenCalled();
    expect(screen.queryByText(/다시 넣지 못했어요/)).toBeNull();
  });

  it('점장 로그인에서 매장이 쉰 날 묶음의 점장 본인 명세는 다시 넣지 않는다', async () => {
    mockIsOwner = false;
    mockEmployees = [...mockEmployees, employee('mgr', '가상점장', { employment_type: 'part_time' })];
    mockPayrolls = [payroll('reg'), dailySlip('pt'), dailySlip('mgr')];
    mockGaps = { ...EMPTY, rest_days: [restDay('pt', '2027-01-27'), restDay('mgr', '2027-01-27')],
      store_closed_candidates: [{ work_date: '2027-01-27', employee_ids: ['pt', 'mgr'] }] };
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('1월 27일(수) 매장이 쉰 날')).toBeTruthy());
    await act(async () => { fireEvent.press(screen.getByLabelText('1월 27일(수) 매장이 쉰 날')); });
    expect(mockApply.mock.calls.map(c => (c[0] as Employee).id)).toEqual(['pt']);
  });

  it('다시 넣다가 주휴가 풀리면 주휴 예상을 새로 받는다', async () => {
    mockPayrolls = [payroll('reg'), dailySlip('pt')];
    mockGaps = { ...EMPTY, rest_days: [restDay('pt', '2027-01-09')] };
    mockApply.mockResolvedValueOnce({ ...dailySlip('pt', { revision: 5 }), weeklyRestReleased: true });
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상파트 1월 9일(토) 무단결근')).toBeTruthy());
    await act(async () => { fireEvent.press(screen.getByLabelText('가상파트 1월 9일(토) 무단결근')); });
    expect(mockRestRefetch).toHaveBeenCalled();
  });
});

describe('B 주휴 다시 확인: 다시 넣기 → 더하기', () => {
  beforeEach(() => {
    mockEmployees = [...mockEmployees, employee('pt2', '가상둘', { employment_type: 'part_time' })];
    mockPayrolls = [payroll('reg'), dailySlip('pt', { weekly_rest_pay: 35_310 }), dailySlip('pt2')];
    mockEstimates = [estimate('pt', 40_000, { confirmed_amount: 35_310, stale: true }), estimate('pt2', 34_690)];
    mockConfirm.mockResolvedValue(ok(null));
  });

  it('모두 더하기는 다시 확인인 사람을 빼지 않고, 먼저 다시 넣은 새 명세로 더한다', async () => {
    mockConfirmAll.mockResolvedValue(ok({ succeeded: ['pt', 'pt2'], failed: [], unknown: [] }));
    render(<Settlement />);
    await waitFor(() => expect(screen.getByText('주휴수당 2명 · 74,690원')).toBeTruthy());
    await act(async () => { fireEvent.press(screen.getByLabelText('모두 더하기')); });
    expect(mockApply).toHaveBeenCalledTimes(1);
    expect(mockApply).toHaveBeenCalledWith(expect.objectContaining({ id: 'pt' }), '2027-01', expect.any(Array), expect.objectContaining({ id: 'p-pt' }));
    expect(order(mockApply)).toBeLessThan(order(mockConfirmAll));
    expect(mockConfirmAll).toHaveBeenCalledWith([
      expect.objectContaining({ employee: expect.objectContaining({ id: 'pt' }), payroll: expect.objectContaining({ revision: 5 }), amount: 40_000 }),
      expect.objectContaining({ employee: expect.objectContaining({ id: 'pt2' }), payroll: expect.objectContaining({ revision: 1 }), amount: 34_690 }),
    ]);
    expect(screen.getByText('가상파트·가상둘 님 주휴수당을 더했어요.')).toBeTruthy();
  });

  it('다시 넣지 못한 사람은 더하지 않고 나눠 알린다', async () => {
    mockApply.mockRejectedValueOnce(new UserFacingError('모든 날짜의 근무시간을 확인한 뒤 월 급여에 반영해 주세요.'));
    mockConfirmAll.mockResolvedValue(ok({ succeeded: ['pt2'], failed: [], unknown: [] }));
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('모두 더하기')).toBeTruthy());
    await act(async () => { fireEvent.press(screen.getByLabelText('모두 더하기')); });
    expect(mockConfirmAll).toHaveBeenCalledWith([expect.objectContaining({ employee: expect.objectContaining({ id: 'pt2' }) })]);
    expect(screen.getByText('가상둘 님 주휴수당을 더했어요.')).toBeTruthy();
    expect(screen.getByText('가상파트 님은 더하지 못했어요. 급여에 다시 넣지 못했어요. 모든 날짜의 근무시간을 확인한 뒤 월 급여에 반영해 주세요.')).toBeTruthy();
  });

  it('다시 넣은 뒤에도 근무가 바뀌었다고 거절되면 새로고침 뒤 다시 더하라고 알린다', async () => {
    mockConfirmAll.mockResolvedValue(ok({ succeeded: ['pt2'], failed: [{ employeeId: 'pt', message: '서버 문구', code: 'WEEKLY_REST_CHANGED' }], unknown: [] }));
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('모두 더하기')).toBeTruthy());
    await act(async () => { fireEvent.press(screen.getByLabelText('모두 더하기')); });
    expect(screen.getByText('가상파트 님은 더하지 못했어요. 근무 내역이 바뀌었어요. 새로고침한 뒤 다시 더해 주세요.')).toBeTruthy();
  });

  it('한 사람 다시 더하기도 먼저 다시 넣고 새 명세로 더한다', async () => {
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상파트 명세 펼치기')).toBeTruthy());
    fireEvent.press(screen.getByLabelText('가상파트 명세 펼치기'));
    await act(async () => { fireEvent.press(screen.getByLabelText('주휴수당 40,000원 다시 더하기')); });
    expect(order(mockApply)).toBeLessThan(order(mockConfirm));
    expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ amount: 40_000, edited: false, payroll: expect.objectContaining({ revision: 5 }) }));
  });

  it('정산 완료 명세의 다시 확인도 다시 넣은 뒤 더한다', async () => {
    // 화면 목록보다 새로 받은 명세가 기준이다: 정산 완료 상태여도 주휴 다시 확인은 다시 넣는다.
    mockGetMyPayroll.mockResolvedValueOnce(dailySlip('pt', { revision: 2, weekly_rest_pay: 35_310, is_settled: true }));
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상파트 명세 펼치기')).toBeTruthy());
    fireEvent.press(screen.getByLabelText('가상파트 명세 펼치기'));
    await act(async () => { fireEvent.press(screen.getByLabelText('주휴수당 40,000원 다시 더하기')); });
    expect(mockApply).toHaveBeenCalledTimes(1);
    expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ payroll: expect.objectContaining({ revision: 5 }) }));
  });

  it('다시 넣은 뒤 한 사람 더하기가 거절되면 새로고침 안내를 줄 아래에 보인다', async () => {
    mockConfirm.mockRejectedValue(new AbsenceServiceError('근무 내역이 바뀌었어요. 일별 근무를 급여에 다시 넣은 뒤 주휴를 확인해 주세요.', { serverCode: 'WEEKLY_REST_CHANGED' }));
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상파트 명세 펼치기')).toBeTruthy());
    fireEvent.press(screen.getByLabelText('가상파트 명세 펼치기'));
    await act(async () => { fireEvent.press(screen.getByLabelText('주휴수당 40,000원 다시 더하기')); });
    expect(screen.getByText('근무 내역이 바뀌었어요. 새로고침한 뒤 다시 더해 주세요.')).toBeTruthy();
  });

  it('주휴가 0원이 된 다시 확인도 모두 더하기에 남고, 다시 넣기만 한다', async () => {
    mockEstimates = [estimate('pt', 0, { confirmed_amount: 35_310, stale: true }), estimate('pt2', 34_690)];
    mockConfirmAll.mockResolvedValue(ok({ succeeded: ['pt2'], failed: [], unknown: [] }));
    render(<Settlement />);
    await waitFor(() => expect(screen.getByText('주휴수당 2명 · 34,690원')).toBeTruthy());
    await act(async () => { fireEvent.press(screen.getByLabelText('모두 더하기')); });
    expect(mockApply.mock.calls.map(c => (c[0] as Employee).id)).toEqual(['pt']);
    expect(mockConfirmAll).toHaveBeenCalledWith([expect.objectContaining({ employee: expect.objectContaining({ id: 'pt2' }) })]);
    expect(screen.getByText('가상둘 님 주휴수당을 더했어요.')).toBeTruthy();
    expect(screen.getByText('가상파트 님은 이번 달 주휴수당이 없어져 빼고 급여에 다시 넣었어요.')).toBeTruthy();
  });

  it('주휴가 0원이 된 다시 확인은 펼친 명세에서 급여에 다시 넣기만 한다', async () => {
    mockEstimates = [estimate('pt', 0, { confirmed_amount: 35_310, stale: true }), estimate('pt2', 34_690)];
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상파트 명세 펼치기')).toBeTruthy());
    fireEvent.press(screen.getByLabelText('가상파트 명세 펼치기'));
    await act(async () => { fireEvent.press(screen.getByLabelText('급여에 다시 넣기')); });
    expect(mockApply).toHaveBeenCalledTimes(1);
    expect(mockConfirm).not.toHaveBeenCalled();
  });

  it('다시 확인이 아닌 사람은 다시 넣지 않고 바로 더한다', async () => {
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상둘 명세 펼치기')).toBeTruthy());
    fireEvent.press(screen.getByLabelText('가상둘 명세 펼치기'));
    await act(async () => { fireEvent.press(screen.getByLabelText('주휴수당 34,690원 더하기')); });
    expect(mockApply).not.toHaveBeenCalled();
    expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ payroll: expect.objectContaining({ id: 'p-pt2', revision: 1 }) }));
  });
});

async function goToStep3() {
  await waitFor(() => expect(screen.getByLabelText('다음')).toBeTruthy());
  fireEvent.press(screen.getByLabelText('다음'));
}

async function settleAndFail(error: Error) {
  mockSettle.mockRejectedValue(error);
  render(<Settlement />);
  await goToStep3();
  fireEvent.press(screen.getByLabelText('2명 정산 완료로 바꾸기'));
  await act(async () => { fireEvent.press(screen.getByLabelText('정산 완료로 바꾸기')); });
}

const REAPPLY_BLOCK_TEXT = '근무가 바뀐 명세가 있어요. 급여에 다시 넣은 뒤 정산해 주세요.';

describe('C 정산 거절 안내', () => {
  it('근무가 바뀐 명세가 있으면 원문 대신 중립 안내를 하고 1단계로 돌아간다', async () => {
    await settleAndFail(new Error('DAILY_WORK_REVIEW_REQUIRED'));
    expect(screen.getByText(REAPPLY_BLOCK_TEXT)).toBeTruthy();
    expect(screen.queryByText(/DAILY_WORK/)).toBeNull();
    expect(screen.queryByText(/정산 완료로 바꾸지 못했어요/)).toBeNull();
    expect(Alert.alert).not.toHaveBeenCalled();
    mockGapsRefetch.mockClear();
    fireEvent.press(screen.getByLabelText('빠진 것 다시 보기'));
    expect(mockGapsRefetch).toHaveBeenCalled();
    expect(screen.getByText('빠진 것 채우기')).toBeTruthy();
    expect(screen.getByText('접기')).toBeTruthy();
  });

  it('주휴를 다시 확인해야 하면 안내하고 2단계로 돌아가 주휴를 새로 받는다', async () => {
    await settleAndFail(new Error('WEEKLY_REST_CHANGED'));
    expect(screen.getByText('주휴수당을 다시 확인해야 하는 명세가 있어요.')).toBeTruthy();
    expect(Alert.alert).not.toHaveBeenCalled();
    mockRestRefetch.mockClear();
    fireEvent.press(screen.getByLabelText('주휴수당 다시 보기'));
    expect(mockRestRefetch).toHaveBeenCalled();
    expect(screen.getByLabelText('다음')).toBeTruthy();
  });
});

const lastSheet = () => mockSheet.mock.calls.at(-1)?.[0] as { visible: boolean; mode: string; workDate: string; employee: { id: string; name: string };
  clockInAt?: string | null; scheduleStart?: string | null; scheduleEnd?: string | null; onSaved: () => void; onClose: () => void };

describe('D 퇴근 시각 넣기·기록 넣기', () => {
  it('퇴근 시각 넣기는 출근 시각과 함께 clock_out으로 열고, 저장 뒤 빠진 것을 새로 받고 명세를 다시 넣는다', async () => {
    mockPayrolls = [payroll('reg'), dailySlip('pt')];
    mockGaps = { ...EMPTY, open_punches: [{ employee_id: 'pt', work_date: '2027-01-14', clock_in_at: '2027-01-14T02:02:00Z', punch_id: 'pu1' }] };
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상파트 1월 14일(목) 퇴근 시각 넣기')).toBeTruthy());
    expect(mockSheet).not.toHaveBeenCalled();
    fireEvent.press(screen.getByLabelText('가상파트 1월 14일(목) 퇴근 시각 넣기'));
    expect(lastSheet()).toEqual(expect.objectContaining({ visible: true, mode: 'clock_out', workDate: '2027-01-14', employee: { id: 'pt', name: '가상파트' },
      clockInAt: '2027-01-14T02:02:00Z' }));
    mockGapsRefetch.mockClear();
    await act(async () => { lastSheet().onSaved(); });
    expect(mockGapsRefetch).toHaveBeenCalled();
    expect(mockApply).toHaveBeenCalledWith(expect.objectContaining({ id: 'pt' }), '2027-01', expect.any(Array), expect.objectContaining({ id: 'p-pt' }));
  });

  it('일한 날이라면 기록 넣기는 근무표 시각을 기본값으로 day로 연다', async () => {
    mockGaps = { ...EMPTY, rest_days: [restDay('pt', '2027-01-09')] };
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상파트 1월 9일(토) 기록 넣기')).toBeTruthy());
    fireEvent.press(screen.getByLabelText('가상파트 1월 9일(토) 기록 넣기'));
    expect(lastSheet()).toEqual(expect.objectContaining({ mode: 'day', workDate: '2027-01-09', scheduleStart: '11:00', scheduleEnd: '17:00' }));
    mockGapsRefetch.mockClear();
    await act(async () => { lastSheet().onSaved(); });
    expect(mockGapsRefetch).toHaveBeenCalled();
    expect(mockApply).not.toHaveBeenCalled();
  });

  it('확인 요청만 보냈을 때(onClose 없이 onSaved)는 시트를 닫지 않는다', async () => {
    mockGaps = { ...EMPTY, open_punches: [{ employee_id: 'pt', work_date: '2027-01-14', clock_in_at: '2027-01-14T02:02:00Z', punch_id: 'pu1' }] };
    const view = render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상파트 1월 14일(목) 퇴근 시각 넣기')).toBeTruthy());
    fireEvent.press(screen.getByLabelText('가상파트 1월 14일(목) 퇴근 시각 넣기'));
    mockGapsRefetch.mockClear();
    await act(async () => { lastSheet().onSaved(); });
    expect(mockGapsRefetch).toHaveBeenCalled();
    mockSheet.mockClear();
    view.rerender(<Settlement />);
    expect(lastSheet()).toEqual(expect.objectContaining({ visible: true, mode: 'clock_out' }));
  });

  it('바로 반영(onClose 뒤 onSaved)이면 시트를 닫고 그 직원을 다시 넣는다', async () => {
    mockPayrolls = [payroll('reg'), dailySlip('pt')];
    mockGaps = { ...EMPTY, open_punches: [{ employee_id: 'pt', work_date: '2027-01-14', clock_in_at: '2027-01-14T02:02:00Z', punch_id: 'pu1' }] };
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상파트 1월 14일(목) 퇴근 시각 넣기')).toBeTruthy());
    fireEvent.press(screen.getByLabelText('가상파트 1월 14일(목) 퇴근 시각 넣기'));
    const sheet = lastSheet();
    mockSheet.mockClear();
    await act(async () => { sheet.onClose(); sheet.onSaved(); });
    expect(mockSheet).not.toHaveBeenCalled();
    expect(mockApply).toHaveBeenCalledWith(expect.objectContaining({ id: 'pt' }), '2027-01', expect.any(Array), expect.objectContaining({ id: 'p-pt' }));
  });

  it('닫으면 시트를 내리고, 다시 넣기가 실패하면 기록은 저장됐다고 알리고 다시 넣을 수 있다', async () => {
    mockPayrolls = [payroll('reg'), dailySlip('pt')];
    mockGaps = { ...EMPTY, open_punches: [{ employee_id: 'pt', work_date: '2027-01-14', clock_in_at: '2027-01-14T02:02:00Z', punch_id: 'pu1' }] };
    mockApply.mockRejectedValueOnce(new Error('network'));
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상파트 1월 14일(목) 퇴근 시각 넣기')).toBeTruthy());
    fireEvent.press(screen.getByLabelText('가상파트 1월 14일(목) 퇴근 시각 넣기'));
    act(() => { lastSheet().onClose(); });
    const calls = mockSheet.mock.calls.length;
    fireEvent.press(screen.getByLabelText('가상파트 1월 14일(목) 퇴근 시각 넣기'));
    expect(mockSheet.mock.calls.length).toBeGreaterThan(calls);
    await act(async () => { lastSheet().onSaved(); });
    expect(Alert.alert).toHaveBeenCalledWith('급여에 다시 넣지 못했어요', '잠시 뒤 다시 넣어 주세요.', expect.any(Array));
    const buttons = (Alert.alert as jest.Mock).mock.calls.at(-1)[2] as { text: string; onPress?: () => void }[];
    await act(async () => { buttons.find(b => b.text === '다시 넣기')?.onPress?.(); });
    expect(mockApply).toHaveBeenCalledTimes(2);
  });

  it('점장 본인 줄에는 퇴근 시각 넣기·기록 넣기를 보이지 않는다', async () => {
    mockIsOwner = false;
    mockEmployees = [...mockEmployees, employee('mgr', '가상점장', { employment_type: 'part_time' })];
    mockGaps = { ...EMPTY, open_punches: [{ employee_id: 'mgr', work_date: '2027-01-14', clock_in_at: '2027-01-14T02:02:00Z', punch_id: 'pu1' }],
      rest_days: [{ employee_id: 'mgr', work_date: '2027-01-20', start_time: '09:00:00', end_time: '18:00:00' }] };
    render(<Settlement />);
    // 점장 본인 줄은 남은 건수에 들어가지 않아 1단계가 닫혀 있다. '다시 보기'로 펼쳐 안내를 본다.
    await waitFor(() => expect(screen.getByText('다시 보기')).toBeTruthy());
    fireEvent.press(screen.getByText('다시 보기'));
    expect(screen.getByText('본인 출퇴근 기록은 사장님이 넣어요')).toBeTruthy();
    expect(screen.queryByLabelText(/퇴근 시각 넣기/)).toBeNull();
    expect(screen.queryByLabelText(/기록 넣기/)).toBeNull();
  });
});

describe('교차검증 1 · 근무가 바뀐 명세(needs_reapply)', () => {
  it('파트타이머 daily 줄은 남은 건수·막힘에 들어가고, 누르면 그 명세를 급여에 다시 넣고 목록을 새로 받는다', async () => {
    mockPayrolls = [payroll('reg'), dailySlip('pt')];
    mockGetMyPayroll.mockResolvedValueOnce(dailySlip('pt', { revision: 2 }));
    mockGaps = { ...EMPTY, needs_reapply: [{ employee_id: 'pt', payroll_id: 'p-pt', kind: 'daily' }] };
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상파트 급여에 다시 넣기')).toBeTruthy());
    expect(screen.getByText('근무가 바뀌었어요')).toBeTruthy();
    expect(screen.getByText(/1건 남음/)).toBeTruthy();
    expect(screen.queryByLabelText('다음')).toBeNull();
    mockGapsRefetch.mockClear();
    await act(async () => { fireEvent.press(screen.getByLabelText('가상파트 급여에 다시 넣기')); });
    expect(mockApply).toHaveBeenCalledWith(expect.objectContaining({ id: 'pt' }), '2027-01', expect.any(Array), expect.objectContaining({ id: 'p-pt', revision: 2 }));
    expect(mockGapsRefetch).toHaveBeenCalled();
  });

  it('정규직 regular 줄은 명세 다시 만들기로 다시 계산하고 목록을 새로 받는다', async () => {
    mockGaps = { ...EMPTY, needs_reapply: [{ employee_id: 'reg', payroll_id: 'p-reg', kind: 'regular' }] };
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상정규 명세 다시 만들기')).toBeTruthy());
    expect(screen.getByText('쉰 날이나 마지막 근무일이 바뀌었어요')).toBeTruthy();
    mockGapsRefetch.mockClear();
    await act(async () => { fireEvent.press(screen.getByLabelText('가상정규 명세 다시 만들기')); });
    expect(mockRecalcLatest).toHaveBeenCalledWith(expect.objectContaining({ id: 'reg' }), 'p-reg');
    expect(mockRecalc).not.toHaveBeenCalled();
    expect(mockApply).not.toHaveBeenCalled();
    expect(mockGapsRefetch).toHaveBeenCalled();
  });

  it('다시 넣지 못하면 줄 아래에 이유를 보인다', async () => {
    mockGaps = { ...EMPTY, needs_reapply: [{ employee_id: 'pt', payroll_id: 'p-pt', kind: 'daily' }] };
    mockApply.mockRejectedValueOnce(new UserFacingError('모든 날짜의 근무시간을 확인한 뒤 월 급여에 반영해 주세요.'));
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상파트 급여에 다시 넣기')).toBeTruthy());
    await act(async () => { fireEvent.press(screen.getByLabelText('가상파트 급여에 다시 넣기')); });
    expect(screen.getByText('급여에 다시 넣지 못했어요. 모든 날짜의 근무시간을 확인한 뒤 월 급여에 반영해 주세요.')).toBeTruthy();
  });

  it.each(['DAILY_WORK_REVIEW_REQUIRED', 'REGULAR_SNAPSHOT_DEDUCTION_MISMATCH', 'REGULAR_SNAPSHOT_EMPLOYMENT_END_MISMATCH'])(
    '정산 거절 %s는 중립 안내 뒤 빠진 것 다시 보기로 그 사람 줄을 보인다', async code => {
      await settleAndFail(new Error(code));
      expect(screen.getByText(REAPPLY_BLOCK_TEXT)).toBeTruthy();
      expect(screen.queryByText(/다시 시도해 주세요/)).toBeNull();
      mockGaps = { ...EMPTY, needs_reapply: [{ employee_id: 'reg', payroll_id: 'p-reg', kind: 'regular' }] };
      fireEvent.press(screen.getByLabelText('빠진 것 다시 보기'));
      expect(screen.getByLabelText('가상정규 명세 다시 만들기')).toBeTruthy();
    });
});

describe('교차검증 2·6 · 점장 본인 줄', () => {
  beforeEach(() => {
    mockIsOwner = false;
    mockEmployees = [...mockEmployees, employee('mgr', '가상점장', { employment_type: 'part_time' })];
    mockPayrolls = [payroll('reg'), payroll('pt', { worked_minutes: 3960, applied_hourly_wage: 10_700 }), dailySlip('mgr')];
  });

  it('점장 본인 쉰 날·퇴근 없는 날·다시 넣을 명세는 막지 않고, 다른 직원만 정산한다', async () => {
    mockGaps = { ...EMPTY, open_punches: [{ employee_id: 'mgr', work_date: '2027-01-14', clock_in_at: '2027-01-14T02:02:00Z', punch_id: 'pu1' }],
      rest_days: [restDay('mgr', '2027-01-20')], needs_reapply: [{ employee_id: 'mgr', payroll_id: 'p-mgr', kind: 'daily' }] };
    mockSettle.mockResolvedValue(undefined);
    render(<Settlement />);
    await waitFor(() => expect(screen.getByText('모두 채웠어요 · 본인 것 3건은 사장님이 확인해요')).toBeTruthy());
    expect(screen.queryByText(/건 남음/)).toBeNull();
    fireEvent.press(screen.getByText('다시 보기'));
    expect(screen.getByText('본인 쉰 날은 사장님이 확인해요')).toBeTruthy();
    expect(screen.getByText('본인 명세는 사장님이 확인해요')).toBeTruthy();
    expect(screen.queryByLabelText('가상점장 급여에 다시 넣기')).toBeNull();
    await goToStep3();
    expect(screen.getByText('가상점장 님 명세는 사장님이 정산해요')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('2명 정산 완료로 바꾸기'));
    await act(async () => { fireEvent.press(screen.getByLabelText('정산 완료로 바꾸기')); });
    expect(mockSettle).toHaveBeenCalledWith(['p-reg', 'p-pt']);
  });

  it('매장이 쉰 날 묶음에 점장 본인만 남으면 묶음 대신 본인 쉰 날 안내 줄로 보인다', async () => {
    mockGaps = { ...EMPTY, rest_days: [restDay('mgr', '2027-01-27')], store_closed_candidates: [{ work_date: '2027-01-27', employee_ids: ['mgr'] }] };
    render(<Settlement />);
    await waitFor(() => expect(screen.getByText('다시 보기')).toBeTruthy());
    fireEvent.press(screen.getByText('다시 보기'));
    expect(screen.queryByLabelText('1월 27일(수) 매장이 쉰 날')).toBeNull();
    expect(screen.getByText('본인 쉰 날은 사장님이 확인해요')).toBeTruthy();
    expect(screen.queryByText(/건 남음/)).toBeNull();
  });
});

describe('교차검증 3·4 · 완료한 달·주휴 조회 실패', () => {
  it('모두 정산한 달에서 빠진 것 조회가 실패하면 완료를 보이고 다시 불러오기 한 줄을 붙인다', async () => {
    mockPayrolls = [payroll('reg', { is_settled: true, settled_at: '2027-02-01T01:00:00Z' }), payroll('pt', { is_settled: true, settled_at: '2027-02-01T01:00:00Z', worked_minutes: 3960 })];
    mockGaps = null; mockGapsError = new Error('network');
    render(<Settlement />);
    await waitFor(() => expect(screen.getByText('빠진 것을 확인하지 못했어요')).toBeTruthy());
    expect(screen.queryByText('빠진 것을 불러오지 못했어요. 다시 시도해 주세요.')).toBeNull();
    mockGapsRefetch.mockClear();
    fireEvent.press(screen.getByLabelText('다시 불러오기'));
    expect(mockGapsRefetch).toHaveBeenCalled();
  });

  it('모두 정산한 달이어도 새 빠진 것이 실제로 있으면 1단계를 보인다', async () => {
    mockPayrolls = [payroll('reg', { is_settled: true }), dailySlip('pt', { is_settled: true })];
    mockGaps = { ...EMPTY, rest_days: [restDay('pt', '2027-01-09')] };
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상파트 1월 9일(토) 무단결근')).toBeTruthy());
    expect(screen.queryByText('빠진 것을 확인하지 못했어요')).toBeNull();
  });

  it('주휴 예상 조회가 실패하면 3단계에 주휴수당을 확인하지 못했다고 보인다', async () => {
    mockEstimates = null; mockRestError = new Error('network');
    render(<Settlement />);
    await goToStep3();
    expect(screen.getByText('주휴수당을 확인하지 못했어요')).toBeTruthy();
  });
});

describe('교차검증 5 · 기록 넣기 뒤 다른 저장 중', () => {
  it('잠금에 걸려 다시 넣지 못하면 말없이 넘어가지 않고 [다시 넣기]를 준다', async () => {
    mockPayrolls = [payroll('reg'), dailySlip('pt')];
    mockGaps = { ...EMPTY, open_punches: [{ employee_id: 'pt', work_date: '2027-01-14', clock_in_at: '2027-01-14T02:02:00Z', punch_id: 'pu1' }],
      rest_days: [restDay('reg', '2027-01-20')] };
    let release: (v: unknown) => void = () => {};
    mockAnswer.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상파트 1월 14일(목) 퇴근 시각 넣기')).toBeTruthy());
    fireEvent.press(screen.getByLabelText('가상파트 1월 14일(목) 퇴근 시각 넣기'));
    const sheet = lastSheet();
    act(() => { fireEvent.press(screen.getByLabelText('가상정규 1월 20일(수) 승인한 결근')); });
    await act(async () => { sheet.onSaved(); });
    expect(mockApply).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledWith('급여에 다시 넣지 못했어요', '다른 저장이 끝난 뒤 다시 넣어 주세요.', expect.any(Array));
    await act(async () => { release(ok(null)); });
    const buttons = (Alert.alert as jest.Mock).mock.calls.at(-1)[2] as { text: string; onPress?: () => void }[];
    await act(async () => { buttons.find(b => b.text === '다시 넣기')?.onPress?.(); });
    expect(mockApply).toHaveBeenCalledTimes(1);
  });

  it('명세가 없는 사람은 기록 뒤 다시 넣기·알림이 없다', async () => {
    mockGaps = { ...EMPTY, open_punches: [{ employee_id: 'pt', work_date: '2027-01-14', clock_in_at: '2027-01-14T02:02:00Z', punch_id: 'pu1' }] };
    mockPayrolls = [payroll('reg')];
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상파트 1월 14일(목) 퇴근 시각 넣기')).toBeTruthy());
    fireEvent.press(screen.getByLabelText('가상파트 1월 14일(목) 퇴근 시각 넣기'));
    await act(async () => { lastSheet().onSaved(); });
    expect(mockGapsRefetch).toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
  });
});

describe('교차검증 7·8 · 주휴 시트 거절 문구·예상 표시', () => {
  it('정산한 적 있는 달에서 명세에서 빼기를 거절하면 서비스 문구를 시트에 보인다', async () => {
    mockPayrolls = [payroll('reg'), dailySlip('pt', { weekly_rest_pay: 34_690 })];
    mockEstimates = [estimate('pt', 34_690, { confirmed: true, confirmed_amount: 34_690 })];
    const { WEEKLY_REST_REDUCTION_MESSAGE } = jest.requireActual('../../lib/services/payrollClose');
    mockConfirm.mockRejectedValue(new AbsenceServiceError(WEEKLY_REST_REDUCTION_MESSAGE, { serverCode: 'PAYROLL_SETTLED_REDUCTION' }));
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상파트 명세 펼치기')).toBeTruthy());
    fireEvent.press(screen.getByLabelText('가상파트 명세 펼치기'));
    fireEvent.press(screen.getByLabelText(/^주휴수당 34,690원, .*고치기$/));
    await act(async () => { fireEvent.press(screen.getByLabelText('명세에서 빼기')); });
    expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ amount: null }));
    expect(screen.getByText(WEEKLY_REST_REDUCTION_MESSAGE)).toBeTruthy();
  });

  it('더하기 전 주휴 금액에는 예상을 붙인다', async () => {
    mockPayrolls = [payroll('reg'), dailySlip('pt')];
    mockEstimates = [estimate('pt', 34_690)];
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상파트 명세 펼치기')).toBeTruthy());
    fireEvent.press(screen.getByLabelText('가상파트 명세 펼치기'));
    expect(screen.getByText('예상')).toBeTruthy();
    expect(screen.getByLabelText(/^주휴수당 예상 34,690원/)).toBeTruthy();
  });
});

describe('재검증 · 다시 넣기·다시 만들기 막다른 길', () => {
  const dailyRow = { employee_id: 'pt', payroll_id: 'p-pt', kind: 'daily' as const };
  const regularRow = { employee_id: 'reg', payroll_id: 'p-reg', kind: 'regular' as const };

  it('정규직 다시 만들기가 revision 충돌이면 목록을 다시 받고 다시 누르라고 안내한다', async () => {
    const { PayrollRevisionConflictError } = jest.requireActual('../../lib/services/payroll');
    mockRecalcLatest.mockRejectedValueOnce(new PayrollRevisionConflictError('다른 곳에서 바뀌었어요'));
    mockGaps = { ...EMPTY, needs_reapply: [regularRow] };
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상정규 명세 다시 만들기')).toBeTruthy());
    mockRefetch.mockClear();
    await act(async () => { fireEvent.press(screen.getByLabelText('가상정규 명세 다시 만들기')); });
    expect(mockRefetch).toHaveBeenCalled();
    expect(screen.getByText('다른 곳에서 급여가 바뀌었어요. 다시 눌러 주세요.')).toBeTruthy();
  });

  it('정규직 줄의 명세가 이미 정산됐거나 다른 명세면 다시 만들지 않고 다시 불러온다', async () => {
    mockRecalcLatest.mockResolvedValueOnce(null);
    mockGaps = { ...EMPTY, needs_reapply: [regularRow] };
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상정규 명세 다시 만들기')).toBeTruthy());
    mockGapsRefetch.mockClear();
    await act(async () => { fireEvent.press(screen.getByLabelText('가상정규 명세 다시 만들기')); });
    expect(mockRecalcLatest).toHaveBeenCalledWith(expect.objectContaining({ id: 'reg' }), 'p-reg');
    expect(mockRecalc).not.toHaveBeenCalled();
    expect(mockGapsRefetch).toHaveBeenCalled();
    expect(screen.getByText('이미 처리된 명세예요. 다시 불러왔어요.')).toBeTruthy();
  });

  it.each([
    ['정산된', { is_settled: true }],
    ['다른', { id: 'p-pt-new' }],
  ])('파트타이머 줄의 지금 명세가 %s 명세면 다시 넣지 않고 다시 불러온다', async (_label, extra) => {
    mockPayrolls = [payroll('reg'), dailySlip('pt')];
    mockGetMyPayroll.mockResolvedValueOnce(dailySlip('pt', { revision: 2, ...extra }));
    mockGaps = { ...EMPTY, needs_reapply: [dailyRow] };
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상파트 급여에 다시 넣기')).toBeTruthy());
    mockGapsRefetch.mockClear();
    await act(async () => { fireEvent.press(screen.getByLabelText('가상파트 급여에 다시 넣기')); });
    expect(mockApply).not.toHaveBeenCalled();
    expect(mockGapsRefetch).toHaveBeenCalled();
    expect(screen.getByText('이미 처리된 명세예요. 다시 불러왔어요.')).toBeTruthy();
  });

  it('일별 근무로 만든 명세가 아니면 실패로 알리고 [근무시간 보기]를 준다', async () => {
    mockGetMyPayroll.mockResolvedValueOnce(payroll('pt', { revision: 2, worked_minutes: 3960 }));
    mockGaps = { ...EMPTY, needs_reapply: [dailyRow] };
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상파트 급여에 다시 넣기')).toBeTruthy());
    await act(async () => { fireEvent.press(screen.getByLabelText('가상파트 급여에 다시 넣기')); });
    expect(mockApply).not.toHaveBeenCalled();
    expect(screen.getByText(/^급여에 다시 넣지 못했어요\./)).toBeTruthy();
    expect(screen.getByLabelText('근무시간 보기')).toBeTruthy();
  });

  it('근무시간 확인이 필요해 실패하면 [근무시간 보기]로 근무시간 패널을 열고, 닫으면 빠진 것을 새로 받는다', async () => {
    mockPayrolls = [payroll('reg'), dailySlip('pt')];
    mockApply.mockRejectedValueOnce(new UserFacingError('모든 날짜의 근무시간을 확인한 뒤 월 급여에 반영해 주세요.'));
    mockGaps = { ...EMPTY, needs_reapply: [dailyRow] };
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상파트 급여에 다시 넣기')).toBeTruthy());
    await act(async () => { fireEvent.press(screen.getByLabelText('가상파트 급여에 다시 넣기')); });
    expect(mockWorkForm).not.toHaveBeenCalled();
    fireEvent.press(screen.getByLabelText('근무시간 보기'));
    const form = mockWorkForm.mock.calls.at(-1)?.[0] as { employee: Employee; onClose: () => void };
    expect(form.employee.id).toBe('pt');
    mockGapsRefetch.mockClear();
    act(() => { form.onClose(); });
    expect(mockGapsRefetch).toHaveBeenCalled();
  });

  it('모두 정산한 달에서 조회가 실패해도 명세 없는 직원이 있으면 1단계에 그 줄과 확인 못 함을 함께 보인다', async () => {
    mockEmployees = [...mockEmployees, employee('new', '가상신규')];
    mockPayrolls = [payroll('reg', { is_settled: true }), payroll('pt', { is_settled: true, worked_minutes: 3960 })];
    mockGaps = null; mockGapsError = new Error('network');
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상신규 명세 작성하기')).toBeTruthy());
    expect(screen.getByText('빠진 것을 확인하지 못했어요')).toBeTruthy();
    expect(screen.queryByText(/정산을 마쳤어요/)).toBeNull();
  });

  it('주휴 저장 중에는 1단계 버튼을 비활성으로 보인다', async () => {
    mockPayrolls = [payroll('reg'), dailySlip('pt')];
    mockEstimates = [estimate('pt', 34_690)];
    mockGaps = { ...EMPTY, answered: [answered('reg', '2027-01-09')] };
    mockConfirm.mockImplementation(() => new Promise(() => {}));
    render(<Settlement />);
    await waitFor(() => expect(screen.getByLabelText('가상파트 명세 펼치기')).toBeTruthy());
    fireEvent.press(screen.getByLabelText('가상파트 명세 펼치기'));
    act(() => { fireEvent.press(screen.getByLabelText('주휴수당 34,690원 더하기')); });
    fireEvent.press(screen.getByText('다시 보기'));
    expect(screen.getByLabelText('가상정규 1월 9일(토) 답 바꾸기').props.accessibilityState).toEqual(expect.objectContaining({ disabled: true }));
  });
});

describe('재검증 2 · 고용 형태가 바뀐 직원의 daily 줄', () => {
  it('지금 파트타이머가 아니면 버튼 대신 안내만 보이고 남은 건수에는 넣는다', async () => {
    mockGaps = { ...EMPTY, needs_reapply: [{ employee_id: 'reg', payroll_id: 'p-reg', kind: 'daily' }] };
    render(<Settlement />);
    await waitFor(() => expect(screen.getByText('고용 형태가 바뀐 직원이에요. 인건비에서 이 달 명세를 확인해 주세요.')).toBeTruthy());
    expect(screen.queryByLabelText('가상정규 급여에 다시 넣기')).toBeNull();
    expect(screen.getByText(/1건 남음/)).toBeTruthy();
    expect(screen.queryByLabelText('다음')).toBeNull();
  });
});
