import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PayrollSlip } from '../../lib/components/payroll/PayrollSlip';
import { PayrollSlipModal } from '../../lib/components/payroll/PayrollSlipModal';
import { Employee, Payroll } from '../../types';
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: Object.assign(() => null, { glyphMap: {} }) }));
jest.mock('react-native-safe-area-context', () => {
 const { View } = require('react-native');
 return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});

const employee = { id: 'e', name: 'QA 직원', employment_type: 'regular', base_salary: 1000 } as Employee;
const saved = { id: 'p', store_id: 's', employee_id: 'e', year_month: '2026-10', gross: 1000, net_pay: 900,
 national_pension: 100, health_insurance: 0, long_term_care: 0, employment_insurance: 0, income_tax: 0,
 local_income_tax: 0, withholding_tax: 0, is_settled: true, revision: 1 } as Payroll;
const save = jest.fn();
function slip(payroll: Payroll | undefined = saved) {
 return <PayrollSlip employee={employee} yearMonth="2026-10" payroll={payroll} isCalculating={false} onCalculate={jest.fn()} canCalculate canEditDeductions isSavingDeductions={false} onSaveDeductions={save} />;
}
const field = () => screen.getByLabelText('국민연금 공제액, 원');
beforeEach(() => { save.mockReset().mockResolvedValue(undefined); });

it('편집 중에도 저장된 실수령액을 따로 보이고 정산 완료가 풀린다고 알린다', () => {
 render(slip()); fireEvent.changeText(field(), '200');
 expect(screen.getByText('예상 실수령액 · 저장 전')).toBeTruthy();
 expect(screen.getByText('800원')).toBeTruthy();
 expect(screen.getByText('900원')).toBeTruthy();
 expect(screen.getByText('공제를 저장하면 정산 완료가 풀려요. 다시 확인해 주세요.')).toBeTruthy();
 expect(save).not.toHaveBeenCalled();
});
it('같은 명세 재조회는 작성값을 유지하고 서버 금액이 바뀌면 저장을 막는다', () => {
 const view = render(slip()); fireEvent.changeText(field(), '200');
 view.rerender(slip({ ...saved })); expect(field().props.value).toBe('200');
 view.rerender(slip({ ...saved, national_pension: 150, net_pay: 850, revision: 2 }));
 expect(field().props.value).toBe('200');
 expect(screen.getByText('저장된 급여가 바뀌었어요. 적던 값은 보관했어요. 저장된 값으로 되돌린 뒤 다시 확인해 주세요.')).toBeTruthy();
 fireEvent.press(screen.getByText('공제 저장')); expect(save).not.toHaveBeenCalled();
 fireEvent.press(screen.getByText('저장된 값으로'));
 expect(field().props.value).toBe('150');
 expect(screen.queryByText('예상 실수령액 · 저장 전')).toBeNull();
});
it('재조회 중 명세가 잠깐 비어도 초안을 보존한다', () => {
 const view = render(slip()); fireEvent.changeText(field(), '200');
 view.rerender(React.cloneElement(slip(), { payroll: undefined }));
 expect(screen.getByText('적던 공제를 보관하고 있어요. 명세를 다시 불러온 뒤 확인해 주세요.')).toBeTruthy();
 view.rerender(slip({ ...saved }));
 expect(field().props.value).toBe('200');
});
it('저장 실패와 연타에도 초안을 유지하고 쓰기는 한 번만 호출한다', async () => {
 let reject!: (error: Error) => void; save.mockReturnValue(new Promise((_, no) => { reject = no; }));
 render(slip()); fireEvent.changeText(field(), '200');
 fireEvent.press(screen.getByText('공제 저장')); fireEvent.press(screen.getByText('공제 저장'));
 expect(save).toHaveBeenCalledTimes(1); await act(async () => reject(new Error('failed')));
 expect(field().props.value).toBe('200');
});
it('저장 성공 후에는 서버에서 받은 금액을 표시하고 편집 예상액을 닫는다', async () => {
 const view = render(slip()); fireEvent.changeText(field(), '200');
 fireEvent.press(screen.getByText('공제 저장')); await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
 view.rerender(slip({ ...saved, national_pension: 200, net_pay: 800, is_settled: false, revision: 2 }));
 await waitFor(() => expect(screen.queryByText('예상 실수령액 · 저장 전')).toBeNull());
 expect(screen.getByText('예상 실수령액')).toBeTruthy(); expect(screen.getByText('800원')).toBeTruthy();
});
it('공제 초과를 0원 예상액으로 감추지 않는다', () => {
 render(slip()); fireEvent.changeText(field(), '2000');
 expect(screen.getByText('확인 필요')).toBeTruthy(); expect(screen.getByText('공제 합계가 세전 급여보다 커요.')).toBeTruthy();
 fireEvent.press(screen.getByText('공제 저장'));
 expect(save).not.toHaveBeenCalled();
});
it('명세가 없으면 정규직은 급여 계산하기, 바꿀 수 없는 사람은 사장님 작성 안내를 보인다', () => {
 const calc = jest.fn();
 const view = render(<PayrollSlip employee={employee} yearMonth="2026-10" payroll={undefined} isCalculating={false} onCalculate={calc} canCalculate canEditDeductions isSavingDeductions={false} onSaveDeductions={save} />);
 fireEvent.press(screen.getByText('급여 계산하기')); expect(calc).toHaveBeenCalledTimes(1);
 view.rerender(<PayrollSlip employee={employee} yearMonth="2026-10" payroll={undefined} isCalculating={false} onCalculate={calc} canCalculate={false} canEditDeductions isSavingDeductions={false} onSaveDeductions={save} />);
 expect(screen.queryByText('급여 계산하기')).toBeNull();
 // 불러오는 중·실패로 못 만드는 것과 본인 줄이라 못 만드는 것을 다르게 안내한다
 expect(screen.getByText('급여를 불러온 뒤 계산할 수 있어요. 화면을 당겨 다시 불러와 주세요.')).toBeTruthy();
 view.rerender(<PayrollSlip employee={employee} yearMonth="2026-10" payroll={undefined} isCalculating={false} onCalculate={calc} canCalculate={false} isOwnRow canEditDeductions isSavingDeductions={false} onSaveDeductions={save} />);
 expect(screen.getByText('본인 급여는 사장님이 작성해요.')).toBeTruthy();
});
it('명세 화면은 적던 공제가 있으면 나가기 전에 묻고, 계속 적기를 고르면 초안을 지킨다', () => {
 const close = jest.fn();
 const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
 try {
  render(<PayrollSlipModal visible onClose={close} employee={employee} yearMonth="2026-10" payroll={saved} isCalculating={false} onCalculate={jest.fn()} canCalculate canEditDeductions isSavingDeductions={false} onSaveDeductions={save} />);
  fireEvent.press(screen.getByLabelText('뒤로가기')); expect(close).toHaveBeenCalledTimes(1);
  fireEvent.changeText(field(), '200');
  fireEvent.press(screen.getByLabelText('뒤로가기'));
  expect(alert.mock.calls.at(-1)?.[0]).toBe('저장하지 않고 나갈까요?');
  const buttons = alert.mock.calls.at(-1)?.[2] as { text: string; onPress?: () => void }[];
  act(() => buttons.find(b => b.text === '계속 적기')?.onPress?.());
  expect(close).toHaveBeenCalledTimes(1); expect(field().props.value).toBe('200');
  fireEvent.press(screen.getByLabelText('뒤로가기'));
  act(() => (alert.mock.calls.at(-1)?.[2] as { text: string; onPress?: () => void }[]).find(b => b.text === '나가기')?.onPress?.());
  expect(close).toHaveBeenCalledTimes(2);
 } finally { alert.mockRestore(); }
});
