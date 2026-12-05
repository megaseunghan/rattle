let mockAuth = { user: {id:'owner'}, store: {id:'s'}, devPreviewMode:'self', permissionRevision:'1',canManageStore:true };
jest.mock('../../lib/contexts/AuthContext',()=>({useAuth:()=>mockAuth}));
import { Alert } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { DailyWorkPanel } from '../../lib/components/DailyWorkPanel';
import { Employee, DailyWorkRecord } from '../../types';
const mockSave = jest.fn();
const mockReview = jest.fn();
const mockApply = jest.fn();
const mockRefetch = jest.fn();
let mockRows: DailyWorkRecord[] = [];
let mockLoading = false;
let mockError: string | null = null;
const employee = { id: 'e', store_id: 's', name: '파트', employment_type: 'part_time', joined_at: '2026-01-01' } as Employee;
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../../lib/components/work/WorkSheet', () => ({ WorkSheet: ({ visible, title, children, footer, onDismiss }: any) => {
  const { Text, View } = require('react-native');
  const { useEffect, useRef } = require('react');
  // 실제 시트처럼 닫힌 뒤 onDismiss를 한 번 부른다(다음 시트를 이때 연다).
  const was = useRef(visible);
  useEffect(() => { if (was.current && !visible) onDismiss?.(); was.current = visible; }, [visible]);
  return visible ? <View testID="daily-sheet"><Text>{title}</Text>{children}{footer}</View> : null;
} }));
const mockRecord = jest.fn();
jest.mock('../../lib/hooks/usePayReductions', () => ({ useAttendanceChangeV2: () => ({ saving: false, review: jest.fn(), record: (...args: unknown[]) => mockRecord(...args) }) }));
jest.mock('../../lib/services/payroll', () => ({ getMyPayroll: jest.fn().mockResolvedValue(null) }));
const mockSetWaived = jest.fn();
jest.mock('../../lib/hooks/useBreakRules', () => ({ useBreakRules: () => ({ setWaived: (...args: unknown[]) => mockSetWaived(...args) }) }));
let mockPunches: unknown[] | undefined = [];
let mockSchedules: unknown[] | undefined = [];
let mockPunchError = false;
jest.mock('../../lib/hooks/useStoreWork', () => ({ useStoreWork: (active: boolean) => ({
  schedules: { data: active ? mockSchedules : undefined, refetch: jest.fn() },
  punches: { data: active && !mockPunchError ? mockPunches : undefined, isPending: false, isError: mockPunchError, refetch: jest.fn() },
}) }));
jest.mock('../../lib/hooks/useConfirmLeave', () => ({ useConfirmLeave: () => jest.fn() }));
jest.mock('../../lib/hooks/useDailyWork', () => ({ useDailyWork: () => ({ rows: mockRows, loading: mockLoading, error: mockError, refetch: mockRefetch }) }));
jest.mock('../../lib/services/dailyWork', () => ({
  saveDailyWork: (...args: unknown[]) => mockSave(...args), reviewDailyWork: (...args: unknown[]) => mockReview(...args), applyDailyPayroll: (...args: unknown[]) => mockApply(...args),
  getDailyWorkHistory: jest.fn().mockResolvedValue([]),
  parseDailyMinutes: (value: string) => { if (!/^\d+$/.test(value) || Number(value)>1440) throw new Error('하루 근무시간을 확인해 주세요.'); return Number(value); },
  dailyWorkTotals: (rows: DailyWorkRecord[]) => ({ minutes: rows.filter(r=>r.status==='approved').reduce((n,r)=>n+r.worked_minutes,0), gross: rows.filter(r=>r.status==='approved').reduce((n,r)=>n+r.gross,0), pending: rows.filter(r=>r.status!=='approved').length }),
}));
const row = { id: 'd', store_id: 's', employee_id: 'e', revision: 3, work_date: '2026-10-02', worked_minutes: 480, applied_hourly_wage: 12000, gross: 96000, note: '휴게 제외', status: 'approved', updated_at:'', submitted_by:'u',reviewed_by:null,review_note:null } as DailyWorkRecord;
beforeEach(() => {
  mockAuth={user:{id:'owner'},store:{id:'s'},devPreviewMode:'self',permissionRevision:'1',canManageStore:true}; jest.spyOn(Date, 'now').mockReturnValue(new Date('2026-10-26T12:00:00Z').getTime()); jest.clearAllMocks(); mockRows=[];mockLoading=false;mockError=null;mockRefetch.mockResolvedValue(true);mockSave.mockResolvedValue(row);mockReview.mockResolvedValue(row);
  mockSetWaived.mockResolvedValue({ data: null, refreshRequired: false }); mockPunches=[]; mockSchedules=[]; mockPunchError=false; });
afterEach(() => jest.restoreAllMocks());

test('기록이 없으면 0원 대신 아직 입력한 날이 없다고 보인다', () => {
  render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
  expect(screen.getByText('아직 입력한 날이 없어요')).toBeTruthy();
  expect(screen.queryByText(/0원/)).toBeNull();
});
test('조회 실패는 0분·0원으로 보이지 않는다', () => {
  mockError='조회 실패';
  render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
  expect(screen.getByText('근무시간을 불러오지 못했어요.')).toBeTruthy();
  expect(screen.queryByText(/0원/)).toBeNull();
});
test('직원이 보낸 날은 맞아요 확인·돌려보내기로 처리한다', async () => {
  mockRows=[{...row,status:'pending'}];
  render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
  expect(screen.getByText('확인할 날 1일')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('10월 2일(금) 8시간, 직원이 보냄'));
  expect(within(screen.getByTestId('daily-sheet')).getByText('휴게 제외')).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText('확인 메모'),'퇴근 시간 확인');
  fireEvent.press(screen.getByText('돌려보내기'));
  await waitFor(()=>expect(mockReview).toHaveBeenCalledWith(expect.objectContaining({id:'d'}),'rejected','퇴근 시간 확인'));
  expect(await screen.findByText('10월 2일(금) 근무를 돌려보냈어요.')).toBeTruthy();
});
test('확인한 날이 많으면 다섯 날만 보이고 더 보기로 펼친다', () => {
  mockRows=Array.from({length:7},(_,i)=>({...row,id:`d${i}`,work_date:`2026-10-0${i+1}`}));
  render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
  expect(screen.queryByLabelText(/^10월 7일/)).toBeNull();
  fireEvent.press(screen.getByText('2일 더 보기'));
  expect(screen.getByLabelText(/^10월 7일/)).toBeTruthy();
});
test('확인할 날이 남아 있으면 급여에 넣을 수 없다', async () => {
  mockRows=[row,{...row,id:'p',work_date:'2026-10-03',status:'pending'}];
  render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
  await waitFor(()=>expect(screen.getByText('확인할 날을 먼저 확인해 주세요')).toBeTruthy());
  expect(screen.getByRole('button',{name:'확인한 날을 10월 급여에 넣기'})).toBeDisabled();
});
it.each(['unmount','preview','user','store','employee','revision'])('월 급여 반영 확인창 뒤 %s 변경은 이전 콜백의 실제 쓰기를 막는다',async change=>{
 mockRows=[row];jest.spyOn(Alert,'alert').mockImplementation(()=>{});
 const view=render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin/>);
 await waitFor(()=>expect(screen.getByRole('button',{name:'확인한 날을 10월 급여에 넣기'})).not.toBeDisabled());
 fireEvent.press(screen.getByText('확인한 날을 10월 급여에 넣기'));
 const buttons=(Alert.alert as jest.Mock).mock.calls.at(-1)[2];
 if(change==='unmount')view.unmount();
 else {
  if(change==='preview')mockAuth={...mockAuth,devPreviewMode:'regular'};
  if(change==='user')mockAuth={...mockAuth,user:{id:'other'}};
  if(change==='store')mockAuth={...mockAuth,store:{id:'other'}};
  if(change==='revision')mockAuth={...mockAuth,permissionRevision:'2'};
  view.rerender(<DailyWorkPanel employee={change==='employee'?{...employee,id:'other'}:employee} yearMonth="2026-10" isAdmin/>);
 }
 await act(async()=>{await buttons.find((b:any)=>b.style!=='cancel').onPress();});
 expect(mockApply).not.toHaveBeenCalled();
});
test('돌려보내기는 이유를 적어야 누를 수 있다', () => {
  mockRows=[{...row,status:'pending'}];
  render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
  fireEvent.press(screen.getByLabelText('10월 2일(금) 8시간, 직원이 보냄'));
  expect(screen.getByRole('button',{name:'돌려보내기'})).toBeDisabled();
  fireEvent.press(screen.getByText('돌려보내기'));
  expect(mockReview).not.toHaveBeenCalled();
  fireEvent.changeText(screen.getByLabelText('확인 메모'),'퇴근 시간 확인');
  expect(screen.getByRole('button',{name:'돌려보내기'})).not.toBeDisabled();
});

const punch = (kind: 'clock_in' | 'clock_out', at: string, order: number) => ({ id: `${kind}${order}`, employee_id: 'e', kind, punched_at: at, work_date: '2026-10-02', event_order: order });
const friday = { employee_id: 'e', day_of_week: 5, is_working: true, start_time: '11:00:00', end_time: '17:00:00', updated_at: '2026-09-01T00:00:00Z' };

test('하루 시트(O8): 근무표·출퇴근 차이·휴게·근무시간·세전과 안내를 보이고 분을 고치는 입력은 없다', () => {
  mockRows=[{...row, worked_minutes:357, gross:71400, raw_minutes:387, break_minutes:30}];
  mockSchedules=[friday]; mockPunches=[punch('clock_in','2026-10-02T01:35:00Z',1), punch('clock_out','2026-10-02T08:02:00Z',2)];
  render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
  fireEvent.press(screen.getByLabelText('10월 2일(금) 5시간 57분'));
  const sheet = within(screen.getByTestId('daily-sheet'));
  expect(sheet.getByText('파트 님 10월 2일(금)')).toBeTruthy();
  expect(sheet.getByText('11:00–17:00')).toBeTruthy();
  expect(sheet.getByText('10:35')).toBeTruthy(); expect(sheet.getByText('근무표보다 25분 일찍')).toBeTruthy();
  expect(sheet.getByText('17:02')).toBeTruthy(); expect(sheet.getByText('근무표보다 2분 늦게')).toBeTruthy();
  expect(sheet.getByText('30분을 빼고 계산했어요')).toBeTruthy();
  expect(sheet.getByText('5시간 57분')).toBeTruthy(); expect(sheet.getByText('71,400원')).toBeTruthy();
  expect(sheet.getByText('일찍 나와 일한 시간은 근무시간이에요. 찍힌 시간 그대로 계산해요.')).toBeTruthy();
  expect(sheet.getByRole('button',{name:'닫기'})).toBeTruthy();
  expect(sheet.queryByText('저장하기')).toBeNull(); expect(sheet.queryByText('휴무였어요')).toBeNull();
  expect(sheet.queryByText('출퇴근 기록 고치기')).toBeNull();
  expect(screen.queryByText('다른 날 넣기')).toBeNull();
});
test('휴게 줄은 휴게 기준이 적용된 날(raw_minutes 있음)에만 보인다', () => {
  mockRows=[row];
  render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
  fireEvent.press(screen.getByLabelText('10월 2일(금) 8시간'));
  expect(screen.queryByText('휴게')).toBeNull();
  expect(screen.queryByText('휴게 못 줬어요')).toBeNull();
});
test('휴게 못 줬어요 → 그날 휴게를 빼지 않게 저장하고, 못 준 날은 휴게 다시 빼기로 되돌린다', async () => {
  mockRows=[{...row, raw_minutes:510, break_minutes:30}];
  const { rerender } = render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
  fireEvent.press(screen.getByLabelText('10월 2일(금) 8시간'));
  fireEvent.press(screen.getByRole('button',{name:'휴게 못 줬어요'}));
  await waitFor(()=>expect(mockSetWaived).toHaveBeenCalledWith('e','2026-10-02',true));
  expect(mockRefetch).toHaveBeenCalled();
  mockRows=[{...row, worked_minutes:510, raw_minutes:510, break_minutes:0, break_waived:true}];
  rerender(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
  const sheet = within(screen.getByTestId('daily-sheet'));
  expect(sheet.getByText('휴게 못 줬어요')).toBeTruthy();
  fireEvent.press(sheet.getByRole('button',{name:'휴게 다시 빼기'}));
  await waitFor(()=>expect(mockSetWaived).toHaveBeenLastCalledWith('e','2026-10-02',false));
});
test('점장 본인 휴게처럼 서버가 거절하면 그 문구를 시트에 그대로 보인다', async () => {
  const { UserFacingError } = jest.requireActual('../../lib/utils/error');
  mockSetWaived.mockRejectedValue(new UserFacingError('이 직원의 휴게는 사장님이 바꿔요. 사장님에게 요청해 주세요.'));
  mockRows=[{...row, raw_minutes:510, break_minutes:30}];
  render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
  fireEvent.press(screen.getByLabelText('10월 2일(금) 8시간'));
  fireEvent.press(screen.getByRole('button',{name:'휴게 못 줬어요'}));
  expect(await screen.findByText('이 직원의 휴게는 사장님이 바꿔요. 사장님에게 요청해 주세요.')).toBeTruthy();
});
test('미리보기에서는 휴게를 바꿀 수 없다', () => {
  mockRows=[{...row, raw_minutes:510, break_minutes:30}];
  render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin readOnly />);
  fireEvent.press(screen.getByLabelText('10월 2일(금) 8시간'));
  fireEvent.press(screen.getByRole('button',{name:'휴게 못 줬어요'}));
  expect(mockSetWaived).not.toHaveBeenCalled();
});
test('출퇴근 기록을 불러오지 못하면 다시 불러오기를 보이고 기록 넣기 버튼은 보이지 않는다', () => {
  mockPunchError=true; mockRows=[row];
  render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
  fireEvent.press(screen.getByLabelText('10월 2일(금) 8시간'));
  expect(screen.getByText('출퇴근 기록을 불러오지 못했어요')).toBeTruthy();
  expect(screen.queryByText('퇴근 시각 넣기')).toBeNull();
  expect(screen.queryByText('근무 기록 넣기')).toBeNull();
});
test('퇴근 기록이 없는 날은 퇴근 시각 넣기 → 출퇴근 기록 시트(clock_out)로 넣고 근무시간을 다시 받는다', async () => {
  mockRecord.mockResolvedValue({ status: 'success', data: { status: 'applied', applied_punch_id: 'p', confirmation_id: null, before_minutes: null, after_minutes: null, before_gross: null, after_gross: null } });
  mockRows=[row]; mockSchedules=[friday]; mockPunches=[punch('clock_in','2026-10-02T01:35:00Z',1)];
  render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
  fireEvent.press(screen.getByLabelText('10월 2일(금) 8시간'));
  expect(screen.queryByText('근무 기록 넣기')).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: '퇴근 시각 넣기' }));
  expect(await screen.findByText('파트 님 10월 2일(금) 퇴근 시각')).toBeTruthy();
  expect(screen.getByText('10:35')).toBeTruthy(); expect(screen.getByText('17:00')).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText('사유'), '퇴근을 안 찍었어요');
  mockRefetch.mockClear();
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: '저장하기' })); });
  expect(mockRecord).toHaveBeenCalledWith(expect.objectContaining({ p_employee_id: 'e', p_kind: 'clock_out', p_at: '2026-10-02T08:00:00.000Z', p_send_confirm: false }));
  await waitFor(() => expect(mockRefetch).toHaveBeenCalled());
});
test('그날 출퇴근 기록이 아예 없으면 근무 기록 넣기(day)로 연다', async () => {
  mockRows=[row]; mockSchedules=[friday]; mockPunches=[];
  render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
  fireEvent.press(screen.getByLabelText('10월 2일(금) 8시간'));
  fireEvent.press(screen.getByRole('button', { name: '근무 기록 넣기' }));
  expect(await screen.findByText('파트 님 10월 2일(금) 근무 기록')).toBeTruthy();
  expect(screen.getByText('11:00')).toBeTruthy(); expect(screen.getByText('17:00')).toBeTruthy();
});
test('출근·퇴근이 다 있는 날, 직원 화면, 관리 권한이 없으면 기록 넣기 버튼이 없다', () => {
  mockRows=[row]; mockPunches=[punch('clock_in','2026-10-02T01:35:00Z',1), punch('clock_out','2026-10-02T08:02:00Z',2)];
  const { unmount } = render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
  fireEvent.press(screen.getByLabelText('10월 2일(금) 8시간'));
  expect(screen.queryByText('퇴근 시각 넣기')).toBeNull(); expect(screen.queryByText('근무 기록 넣기')).toBeNull();
  unmount();
  mockPunches=[];
  const second = render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin={false} />);
  fireEvent.press(screen.getByLabelText('10월 2일(금) 8시간'));
  expect(screen.queryByText('근무 기록 넣기')).toBeNull();
  second.unmount();
  mockAuth={...mockAuth, canManageStore:false};
  render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
  fireEvent.press(screen.getByLabelText('10월 2일(금) 8시간'));
  expect(screen.queryByText('근무 기록 넣기')).toBeNull();
});
test('근무표가 그날 뒤에 바뀌었으면 근무표 줄과 차이를 보이지 않는다', () => {
  mockRows=[row]; mockSchedules=[{...friday, updated_at:'2026-10-10T00:00:00Z'}];
  mockPunches=[punch('clock_in','2026-10-02T01:35:00Z',1)];
  render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
  fireEvent.press(screen.getByLabelText('10월 2일(금) 8시간'));
  expect(screen.queryByText('11:00–17:00')).toBeNull();
  expect(screen.getByText('10:35')).toBeTruthy();
  expect(screen.queryByText(/근무표보다/)).toBeNull();
});
describe('휴게·출퇴근 기록을 바꾼 뒤 이미 있는 명세(교차검증 1)', () => {
  const payslip = { id: 'pay', employee_id: 'e', year_month: '2026-10', gross: 96000, daily_work_snapshot: [] };
  const { getMyPayroll } = jest.requireMock('../../lib/services/payroll');
  afterEach(() => getMyPayroll.mockResolvedValue(null));
  test('그 달 명세가 있으면 휴게를 바꾼 뒤 급여에 다시 넣어 달라고 하고 급여에 넣기로 바로 잇는다', async () => {
    getMyPayroll.mockResolvedValue(payslip);
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockRows=[{...row, raw_minutes:510, break_minutes:30}];
    render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
    await waitFor(() => expect(screen.getByText(/지금 만든 10월 급여/)).toBeTruthy());
    fireEvent.press(screen.getByLabelText('10월 2일(금) 8시간'));
    fireEvent.press(screen.getByRole('button',{name:'휴게 못 줬어요'}));
    expect(await screen.findByText('10월 2일(금) 휴게를 빼지 않고 다시 계산했어요. 급여에 다시 넣어 주세요.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: '10월 급여에 다시 넣기' }));
    expect((Alert.alert as jest.Mock).mock.calls.at(-1)[0]).toBe('10월 급여에 넣을까요?');
  });
  test('명세가 없으면 지금 문구 그대로이고 다시 넣기 버튼이 없다', async () => {
    getMyPayroll.mockResolvedValue(null);
    mockRows=[{...row, raw_minutes:510, break_minutes:30}];
    render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
    fireEvent.press(screen.getByLabelText('10월 2일(금) 8시간'));
    fireEvent.press(screen.getByRole('button',{name:'휴게 못 줬어요'}));
    expect(await screen.findByText('10월 2일(금) 휴게를 빼지 않고 다시 계산했어요.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '10월 급여에 다시 넣기' })).toBeNull();
  });
  test('명세가 있는 달에 출퇴근 기록 시트로 넣은 뒤에도 같은 안내를 보인다', async () => {
    getMyPayroll.mockResolvedValue(payslip);
    mockRecord.mockResolvedValue({ status: 'success', data: { status: 'applied', applied_punch_id: 'p', confirmation_id: null, before_minutes: null, after_minutes: null, before_gross: null, after_gross: null } });
    mockRows=[row]; mockSchedules=[friday]; mockPunches=[punch('clock_in','2026-10-02T01:35:00Z',1)];
    render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
    await waitFor(() => expect(screen.getByText(/지금 만든 10월 급여/)).toBeTruthy());
    fireEvent.press(screen.getByLabelText('10월 2일(금) 8시간'));
    fireEvent.press(screen.getByRole('button', { name: '퇴근 시각 넣기' }));
    await screen.findByText('파트 님 10월 2일(금) 퇴근 시각');
    fireEvent.changeText(screen.getByLabelText('사유'), '퇴근을 안 찍었어요');
    await act(async () => { fireEvent.press(screen.getByRole('button', { name: '저장하기' })); });
    expect(await screen.findByText('바뀐 근무시간을 불러왔어요. 급여에 다시 넣어 주세요.')).toBeTruthy();
    expect(screen.getByRole('button', { name: '10월 급여에 다시 넣기' })).toBeTruthy();
  });
});
