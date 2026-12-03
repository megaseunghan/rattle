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
jest.mock('../../lib/components/work/WorkSheet', () => ({ WorkSheet: ({ visible, title, children, footer }: any) => {
  const { Text, View } = require('react-native');
  return visible ? <View testID="daily-sheet"><Text>{title}</Text>{children}{footer}</View> : null;
} }));
jest.mock('../../lib/services/payroll', () => ({ getMyPayroll: jest.fn().mockResolvedValue(null) }));
jest.mock('../../lib/hooks/useConfirmLeave', () => ({ useConfirmLeave: () => jest.fn() }));
jest.mock('../../lib/hooks/useDailyWork', () => ({ useDailyWork: () => ({ rows: mockRows, loading: mockLoading, error: mockError, refetch: mockRefetch }) }));
jest.mock('../../lib/services/dailyWork', () => ({
  saveDailyWork: (...args: unknown[]) => mockSave(...args), reviewDailyWork: (...args: unknown[]) => mockReview(...args), applyDailyPayroll: (...args: unknown[]) => mockApply(...args),
  getDailyWorkHistory: jest.fn().mockResolvedValue([]),
  parseDailyMinutes: (value: string) => { if (!/^\d+$/.test(value) || Number(value)>1440) throw new Error('하루 근무시간을 확인해 주세요.'); return Number(value); },
  dailyWorkTotals: (rows: DailyWorkRecord[]) => ({ minutes: rows.filter(r=>r.status==='approved').reduce((n,r)=>n+r.worked_minutes,0), gross: rows.filter(r=>r.status==='approved').reduce((n,r)=>n+r.gross,0), pending: rows.filter(r=>r.status!=='approved').length }),
}));
const row = { id: 'd', store_id: 's', employee_id: 'e', revision: 3, work_date: '2026-10-02', worked_minutes: 480, applied_hourly_wage: 12000, gross: 96000, note: '휴게 제외', status: 'approved', updated_at:'', submitted_by:'u',reviewed_by:null,review_note:null } as DailyWorkRecord;
const pickOption = (wheel: string, text: string) => fireEvent.press(within(screen.getByTestId(`wheel-${wheel}`)).getByText(text));
beforeEach(() => {
  mockAuth={user:{id:'owner'},store:{id:'s'},devPreviewMode:'self',permissionRevision:'1',canManageStore:true}; jest.spyOn(Date, 'now').mockReturnValue(new Date('2026-10-26T12:00:00Z').getTime()); jest.clearAllMocks(); mockRows=[];mockLoading=false;mockError=null;mockRefetch.mockResolvedValue(true);mockSave.mockResolvedValue(row);mockReview.mockResolvedValue(row); });
afterEach(() => jest.restoreAllMocks());

test('직원 본인은 날짜·분·메모만 보내고 시급이나 확인 버튼은 없다', async () => {
  render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin={false} />);
  fireEvent.press(screen.getByText('다른 날 넣기'));
  pickOption('근무일', '10월 2일(금)');
  pickOption('시간', '7'); pickOption('분', '45');
  fireEvent.changeText(screen.getByLabelText('일별 근무 입력 근거'),'휴게 제외');
  fireEvent.press(screen.getByText('보내기'));
  await waitFor(()=>expect(mockSave).toHaveBeenCalledWith('e','2026-10-02','465','휴게 제외',undefined));
  expect(screen.queryByText(/급여에 넣기/)).toBeNull();
  expect(screen.getByText('관리자 확인 대기로 제출했어요.')).toBeTruthy();
});
test('기록이 없으면 0원 대신 아직 입력한 날이 없다고 보인다', () => {
  render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
  expect(screen.getByText('아직 입력한 날이 없어요')).toBeTruthy();
  expect(screen.queryByText(/0원/)).toBeNull();
});
test('조회 실패는 0분·0원으로 보이지 않는다', () => {
  mockError='조회 실패';
  render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
  expect(screen.getByText('근무시간을 불러오지 못했어요.')).toBeTruthy();
  expect(screen.queryByText(/0원/)).toBeNull(); expect(screen.queryByText('다른 날 넣기')).toBeNull();
});
test('메모가 없으면 저장하지 않고, 다시 불러와도 고치던 값은 남는다', async () => {
  const { rerender }=render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
  fireEvent.press(screen.getByText('다른 날 넣기'));
  pickOption('시간', '6');
  fireEvent.press(screen.getByText('저장하기'));
  expect(mockSave).not.toHaveBeenCalled();
  expect(screen.getByText('메모를 적어 주세요. 예: 휴게 1시간 빼고 넣음')).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText('일별 근무 입력 근거'),'남아야 할 입력');
  mockLoading=true;rerender(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
  mockLoading=false;mockError='재조회 실패';rerender(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
  expect(screen.getByDisplayValue('남아야 할 입력')).toBeTruthy();
  expect(screen.getByText('6시간')).toBeTruthy();
});
test('넣은 날을 고치면 그 판(revision)을 함께 보내고 그날 시급을 보인다', async () => {
  mockRows=[row];
  render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
  expect(screen.getAllByText('8시간')).toHaveLength(2); expect(screen.getByText('96,000원')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('10월 2일(금) 8시간'));
  expect(screen.getByText('12,000원')).toBeTruthy();
  pickOption('시간', '7');
  fireEvent.press(screen.getByText('저장하기'));
  await waitFor(()=>expect(mockSave).toHaveBeenCalledWith('e','2026-10-02','420','휴게 제외',3));
  expect(await screen.findByText('10월 2일(금) 7시간으로 저장했어요.')).toBeTruthy();
  expect(screen.queryByTestId('daily-sheet')).toBeNull();
});
test('휴무였어요는 0분으로 저장하고 메모가 없으면 휴무로 남긴다', async () => {
  mockRows=[row];
  render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
  fireEvent.press(screen.getByLabelText('10월 2일(금) 8시간'));
  fireEvent.changeText(screen.getByLabelText('일별 근무 입력 근거'),'');
  fireEvent.press(screen.getByText('휴무였어요'));
  await waitFor(()=>expect(mockSave).toHaveBeenCalledWith('e','2026-10-02','0','휴무',3));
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
test('직원이 보낸 날도 시간 직접 고치기로 고칠 수 있다', async () => {
  mockRows=[{...row,status:'pending'}];
  render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
  fireEvent.press(screen.getByLabelText('10월 2일(금) 8시간, 직원이 보냄'));
  fireEvent.press(screen.getByText('시간 직접 고치기'));
  pickOption('분', '30');
  fireEvent.press(screen.getByText('저장하기'));
  await waitFor(()=>expect(mockSave).toHaveBeenCalledWith('e','2026-10-02','510','휴게 제외',3));
});
test('미리보기에서는 고치기·확인·급여 넣기를 모두 막는다', () => {
  mockRows=[{...row,status:'pending'}];
  render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin readOnly />);
  fireEvent.press(screen.getByLabelText('10월 2일(금) 8시간, 직원이 보냄'));
  fireEvent.press(screen.getByText('맞아요, 확인'));
  fireEvent.press(screen.getByText('시간 직접 고치기'));
  expect(mockSave).not.toHaveBeenCalled();expect(mockReview).not.toHaveBeenCalled();expect(mockApply).not.toHaveBeenCalled();
});
test('저장 뒤 목록 재조회만 실패해도 저장됨을 알리고, 저장 중 연타를 막는다', async () => {
  let resolve: (value: DailyWorkRecord)=>void = ()=>{};
  mockSave.mockImplementation(()=>new Promise(r=>{resolve=r;}));mockRefetch.mockResolvedValue(false);
  render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin={false} />);
  fireEvent.press(screen.getByText('다른 날 넣기'));
  fireEvent.changeText(screen.getByLabelText('일별 근무 입력 근거'),'휴게 제외');
  const submit = screen.getByText('보내기');
  fireEvent.press(submit);fireEvent.press(submit);
  expect(mockSave).toHaveBeenCalledTimes(1);
  expect(mockSave.mock.calls[0][1]).toBe('2026-10-26');
  await act(async()=>resolve(row));
  await waitFor(()=>expect(screen.getByText('저장은 완료됐어요. 목록을 다시 불러와 주세요.')).toBeTruthy());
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

test('넣은 날을 고치지 않으면 저장·휴무를 막아 끝낸 정산이 다시 열리지 않는다', () => {
  mockRows=[row, {...row,id:'z',work_date:'2026-10-03',worked_minutes:0,gross:0,note:'휴무'}];
  render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
  fireEvent.press(screen.getByLabelText('10월 2일(금) 8시간'));
  fireEvent.press(screen.getByText('저장하기'));
  expect(mockSave).not.toHaveBeenCalled();
  expect(screen.getByRole('button',{name:'저장하기'})).toBeDisabled();
  pickOption('시간', '7'); pickOption('시간', '8');
  expect(screen.getByRole('button',{name:'저장하기'})).toBeDisabled();
  expect(screen.getByRole('button',{name:'휴무였어요'})).not.toBeDisabled();
});
test('이미 휴무인 날은 휴무였어요를 다시 누를 수 없다', () => {
  mockRows=[{...row,worked_minutes:0,gross:0,note:'휴무'}];
  render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
  fireEvent.press(screen.getByLabelText(/10월 2일\(금\) 휴무/));
  fireEvent.press(screen.getByText('휴무였어요'));
  expect(mockSave).not.toHaveBeenCalled();
});
test('입사일 전 날짜는 고를 수 없고, 입사일이 없으면 날을 넣을 수 없다', () => {
  const { rerender } = render(<DailyWorkPanel employee={{...employee, joined_at:'2026-10-20'} as Employee} yearMonth="2026-10" isAdmin />);
  fireEvent.press(screen.getByText('다른 날 넣기'));
  const wheel = screen.getByTestId('wheel-근무일');
  expect(within(wheel).queryByText('10월 19일(월)')).toBeNull();
  expect(within(wheel).getByText('10월 20일(화)')).toBeTruthy();
  rerender(<DailyWorkPanel employee={{...employee, joined_at:null} as unknown as Employee} yearMonth="2026-10" isAdmin />);
  expect(screen.getByText('입사일을 정하면 날을 넣을 수 있어요')).toBeTruthy();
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

test('돌려보낸 날은 고치지 않아도 다시 저장해 확인할 수 있다', async () => {
  mockRows=[{...row,status:'rejected'}];
  render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
  fireEvent.press(screen.getByLabelText(/10월 2일\(금\) 8시간/));
  expect(screen.getByRole('button',{name:'저장하기'})).not.toBeDisabled();
  fireEvent.press(screen.getByText('저장하기'));
  await waitFor(()=>expect(mockSave).toHaveBeenCalledWith('e','2026-10-02','480','휴게 제외',3));
});
test('메모를 바꾸면 저장할 수 있고, 앞뒤 공백만 붙인 메모는 바뀐 것으로 보지 않는다', () => {
  mockRows=[row];
  render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
  fireEvent.press(screen.getByLabelText('10월 2일(금) 8시간'));
  fireEvent.changeText(screen.getByLabelText('일별 근무 입력 근거'),'휴게 제외 ');
  expect(screen.getByRole('button',{name:'저장하기'})).toBeDisabled();
  fireEvent.changeText(screen.getByLabelText('일별 근무 입력 근거'),'퇴근 기록 보고 고침');
  expect(screen.getByRole('button',{name:'저장하기'})).not.toBeDisabled();
});
test('새 날 기본 시간은 그 달 가장 최근에 일한 날을 따른다', () => {
  mockRows=[{...row,id:'a',work_date:'2026-10-01',worked_minutes:300},{...row,id:'b',work_date:'2026-10-05',worked_minutes:420},{...row,id:'c',work_date:'2026-10-06',worked_minutes:0,note:'휴무'}];
  render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin />);
  fireEvent.press(screen.getByText('다른 날 넣기'));
  expect(within(screen.getByTestId('daily-sheet')).getByText('7시간')).toBeTruthy();
  expect(within(screen.getByTestId('daily-sheet')).queryByText('5시간')).toBeNull();
});

test.each([
  ['관리자', true, 'pending', false],
  ['관리자', true, 'approved', true],
  ['관리자', true, 'rejected', false],
  ['직원', false, 'pending', true],
  ['직원', false, 'approved', true],
  ['직원', false, 'rejected', false],
] as const)('%s · %s인 날을 값 그대로 저장: 상태가 바뀌지 않으면 막는다', (_who, isAdmin, status, blocked) => {
  mockRows=[{...row,status}];
  render(<DailyWorkPanel employee={employee} yearMonth="2026-10" isAdmin={isAdmin} />);
  fireEvent.press(screen.getByLabelText(new RegExp('^10월 2일\\(금\\) 8시간')));
  if (isAdmin && status==='pending') fireEvent.press(screen.getByText('시간 직접 고치기'));
  const button = screen.getByRole('button',{name: isAdmin ? '저장하기' : '보내기'});
  if (blocked) expect(button).toBeDisabled(); else expect(button).not.toBeDisabled();
});
