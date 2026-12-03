import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import WageConditionScreen from '../../app/payroll/wage-condition';
import { getWageHistory, addWageChange } from '../../lib/services/wageHistory';
import { getFinancialSummaries } from '../../lib/services/homeFinancialSummary';
import { router } from 'expo-router';
import { useConfirmLeave } from '../../lib/hooks/useConfirmLeave';
import { useAuth } from '../../lib/contexts/AuthContext';

jest.mock('expo-router', () => ({ router: { back: jest.fn(), dismissTo: jest.fn() }, useLocalSearchParams: () => ({ storeId: 'store', employeeId: 'employee', targetMonth: '2026-09', returnScope: 'all' }) }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: jest.fn() }));
jest.mock('../../lib/hooks/useConfirmLeave', () => ({ useConfirmLeave: jest.fn() }));
jest.mock('../../lib/hooks/useEmployees', () => ({ useEmployees: () => ({ employees: [{ id: 'employee', name: '검증 직원', store_id: 'store', employment_type: 'regular', joined_at: '2026-09-01', created_at: '2026-09-01T00:00:00Z', base_salary: 3000000, non_taxable: 200000 }], loading: false, refetch: jest.fn().mockResolvedValue(undefined) }) }));
jest.mock('../../lib/services/wageHistory', () => ({ getWageHistory: jest.fn(), addWageChange: jest.fn(), todayISO: () => '2026-10-27' }));
jest.mock('../../lib/services/homeFinancialSummary', () => ({ getFinancialSummaries: jest.fn() }));

beforeEach(() => {
  jest.clearAllMocks();
  (useConfirmLeave as jest.Mock).mockReturnValue(jest.fn());
  (useAuth as jest.Mock).mockReturnValue({ user: { id: 'user' }, store: { id: 'store', name: '검증 매장' }, currentRole: 'admin', canManageStore: true });
  (getWageHistory as jest.Mock).mockResolvedValue([]);
  (addWageChange as jest.Mock).mockResolvedValue({ id: 'wage' });
  (getFinancialSummaries as jest.Mock).mockResolvedValue([{ laborCost: null }]);
});
const wheel = (label: string, actionName: 'increment' | 'decrement') =>
  fireEvent(screen.getByLabelText(label), 'accessibilityAction', { nativeEvent: { actionName } });
async function fillDate() {
  await screen.findByLabelText('입사일부터');
  fireEvent.press(screen.getByText('다음'));
}
async function fillAmount() {
  fireEvent.changeText(screen.getByLabelText('새 기본급'), '3000000');
  fireEvent.changeText(screen.getByLabelText('비과세'), '200000');
  fireEvent.changeText(screen.getByLabelText('바꾸는 이유'), '계약서 확인');
  fireEvent.press(screen.getByText('다음'));
}
it('입사일과 등록 급여를 기본값으로 제공하고 단계 확인 뒤에만 저장한다', async () => {
  render(<WageConditionScreen />);
  expect(await screen.findByLabelText('입사일부터')).toHaveProp('accessibilityState', expect.objectContaining({ checked: true }));
  expect(screen.queryByLabelText('오늘부터')).toBeNull();
  // 입사일 전 날짜는 그 단계에서 막는다.
  fireEvent.press(screen.getByLabelText('날짜 고르기'));
  wheel('월', 'decrement');
  fireEvent.press(screen.getByText('다음'));
  expect(screen.getByText(/입사일\(2026년 9월 1일.*\) 전으로는 바꿀 수 없어요/)).toBeTruthy();
  fireEvent.press(screen.getByLabelText('입사일부터'));
  await fillDate();
  expect(screen.getByLabelText('새 기본급')).toHaveDisplayValue('3,000,000');
  await fillAmount();
  expect(screen.getByText('이대로 바꿀까요?')).toBeTruthy();
  expect(screen.getByText(/이미 만든 월 급여 명세는 그대로 둬요/)).toBeTruthy();
  expect(addWageChange).not.toHaveBeenCalled();
  fireEvent.press(screen.getByLabelText('기본급 고치기'));
  expect(screen.getByLabelText('새 기본급')).toHaveDisplayValue('3,000,000');
  fireEvent.press(screen.getByText('확인으로 돌아가기'));
  fireEvent.press(screen.getByText('저장하기'));
  await waitFor(() => expect(addWageChange).toHaveBeenCalledTimes(1));
  expect(addWageChange).toHaveBeenCalledWith(expect.objectContaining({ effectiveDate: '2026-09-01', baseSalary: 3000000, nonTaxable: 200000, memo: '계약서 확인' }));
  expect(await screen.findByText(/조건은 저장됐지만 선택월에/)).toBeTruthy();
  expect(screen.getByText('급여 조건을 바꿨어요')).toBeTruthy();
  fireEvent.press(screen.getByText('원래 화면으로'));
  expect(router.dismissTo).toHaveBeenCalledWith({ pathname: '/(tabs)', params: { targetTab: 'home', homeScope: 'all', month: '2026-09' } });
});
it('비과세를 비워 두면 0원으로 저장한다', async () => {
  render(<WageConditionScreen />); await fillDate();
  fireEvent.changeText(screen.getByLabelText('비과세'), '');
  fireEvent.press(screen.getByText('다음'));
  expect(screen.getByText('없음')).toBeTruthy();
  fireEvent.press(screen.getByText('저장하기'));
  await waitFor(() => expect(addWageChange).toHaveBeenCalledWith(expect.objectContaining({ nonTaxable: 0, memo: null })));
});
it('최종 확인에서 적용일만 고치면 금액 단계를 반복하지 않는다', async () => {
  render(<WageConditionScreen />); await fillDate(); await fillAmount();
  fireEvent.press(screen.getByLabelText('언제부터 고치기'));
  fireEvent.press(screen.getByLabelText('날짜 고르기'));
  wheel('일', 'increment');
  fireEvent.press(screen.getByText('확인으로 돌아가기'));
  expect(screen.getByText(/2026년 9월 2일/)).toBeTruthy();
  expect(screen.getByText('저장하기')).toBeTruthy();
  expect(screen.queryByLabelText('새 기본급')).toBeNull();
  expect(addWageChange).not.toHaveBeenCalled();
});
it('같은 적용일의 조건이 있으면 저장을 막는다', async () => {
  (getWageHistory as jest.Mock).mockResolvedValue([{ id: 'old', effective_date: '2026-10-27', base_salary: 3000000, hourly_wage: null, non_taxable: 0 }]);
  render(<WageConditionScreen />);
  expect(await screen.findByLabelText('오늘부터')).toHaveProp('accessibilityState', expect.objectContaining({ checked: true }));
  fireEvent.press(screen.getByText('다음'));
  expect(screen.getByText('이 날짜에 바꾼 기록이 이미 있어요. 다른 날짜를 골라 주세요.')).toBeTruthy();
  expect(screen.queryByLabelText('새 기본급')).toBeNull();
  fireEvent.press(screen.getByText('바꾼 기록 보기 · 1건'));
  expect(screen.getByText('2026년 10월 27일(화)')).toBeTruthy();
  expect(addWageChange).not.toHaveBeenCalled();
});
it('다른 매장 또는 일반 직원은 급여조건 입력을 열지 않는다', () => {
  (useAuth as jest.Mock).mockReturnValue({ store: { id: 'other' }, currentRole: 'staff' });
  render(<WageConditionScreen />);
  expect(screen.getByText('매장과 관리자 권한을 확인한 뒤 다시 열어 주세요.')).toBeTruthy();
  expect(getWageHistory).not.toHaveBeenCalled();
});
it('저장 뒤 손익 조회만 실패하면 조건 재저장으로 유도하지 않는다', async () => {
  (getFinancialSummaries as jest.Mock).mockRejectedValue(new Error('network'));
  render(<WageConditionScreen />); await fillDate(); await fillAmount();
  fireEvent.press(screen.getByText('저장하기'));
  expect(await screen.findByText('급여 조건은 저장됐어요. 손익을 다시 불러와 주세요.')).toBeTruthy();
  expect(screen.queryByText('저장하기')).toBeNull();
  expect(addWageChange).toHaveBeenCalledTimes(1);
});
it('저장 응답 유실 뒤 바꾼 기록 확인만 제공하고 중복 저장하지 않는다', async () => {
  (addWageChange as jest.Mock).mockRejectedValue(new Error('response lost'));
  render(<WageConditionScreen />); await fillDate(); await fillAmount();
  fireEvent.press(screen.getByText('저장하기'));
  expect(await screen.findByText('바꾼 기록 확인하기')).toBeTruthy();
  expect(screen.queryByText('저장하기')).toBeNull();
  fireEvent.press(screen.getByText('바꾼 기록 확인하기'));
  expect(await screen.findByText(/바꾼 기록에서 아직 찾지 못했어요/)).toBeTruthy();
  expect(addWageChange).toHaveBeenCalledTimes(1);
});

it('입사일 전 변경은 거절하고 이력이 있으면 오늘부터를 먼저 고른다', async () => {
 (getWageHistory as jest.Mock).mockResolvedValue([{id:'old',effective_date:'2026-09-01',base_salary:3000000,hourly_wage:null,non_taxable:0}]);
 render(<WageConditionScreen />);
 expect(await screen.findByLabelText('오늘부터')).toHaveProp('accessibilityState', expect.objectContaining({ checked: true }));
 expect(screen.getByLabelText('다음 급여 기간부터')).toBeTruthy();
 fireEvent.press(screen.getByLabelText('날짜 고르기'));
 wheel('월', 'decrement'); wheel('월', 'decrement');
 fireEvent.press(screen.getByText('다음'));
 expect(screen.getByText(/전으로는 바꿀 수 없어요/)).toBeTruthy();
 expect(addWageChange).not.toHaveBeenCalled();
});

it('불러온 기본값만 있으면 나가기 경고를 띄우지 않고 실제 수정만 감지한다', async () => {
 const view=render(<WageConditionScreen />);
 await screen.findByLabelText('입사일부터');
 expect((useConfirmLeave as jest.Mock).mock.calls.at(-1)?.[0]).toBe(false);
 fireEvent.press(screen.getByLabelText('날짜 고르기'));
 wheel('일', 'increment');
 expect((useConfirmLeave as jest.Mock).mock.calls.at(-1)?.[0]).toBe(true);
 view.rerender(<WageConditionScreen />);
 expect(screen.getAllByText(/9월 2일\(.\)부터/).length).toBeGreaterThan(0);
 wheel('일', 'decrement');
 expect((useConfirmLeave as jest.Mock).mock.calls.at(-1)?.[0]).toBe(false);
 fireEvent.press(screen.getByText('다음'));
 fireEvent.changeText(screen.getByLabelText('새 기본급'),'3200000');
 expect((useConfirmLeave as jest.Mock).mock.calls.at(-1)?.[0]).toBe(true);
 view.rerender(<WageConditionScreen />);
 expect(screen.getByLabelText('새 기본급')).toHaveDisplayValue('3,200,000');
});
