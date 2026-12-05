import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
import { EmployeeInfoModal } from '../../../lib/components/employee/EmployeeInfoModal';
import { probationConditionNotice, probationMinimumNotice } from '../../../lib/components/join/probationValues';
import { probationPatch } from '../../../lib/components/employee/employeeInfoValues';
import { resignCaption, resignDateError, resignEmployee, initialResignDate } from '../../../lib/components/employee/resignValues';
import { koreanDate } from '../../../lib/utils/regularWages';
import type { Employee } from '../../../types';

const part = {
  id: 'e1', store_id: 's1', user_id: null, name: '가상 파트', employment_type: 'part_time', base_salary: 0, hourly_wage: 10_320,
  non_taxable: 0, joined_at: '2026-10-01', phone: null, bank_name: null, account_number: null, account_last4: null,
  is_probation: false, probation_rate: null, probation_started_at: null, probation_ends_on: null, is_resigned_during_probation: false,
  weekly_hours: null, weekly_minutes: 1200, weekly_rest_included: false, income_type: 'employee', dependents: 1, is_active: true, created_at: '2026-10-01T00:00:00Z',
} as Employee;
/** 서버에 수습 조건 칸이 있는 직원(마이그레이션 적용 뒤). 답하지 않았으면 null */
const migrated = { ...part, probation_contract_1y: null, probation_simple_labor: null } as Employee;
const wage = { isPart: true, hourlyWage: 10_320, monthlySalary: null, weeklyMinutes: 1200, weeklyRestIncluded: false };
const store = { default_probation_months: 3 as const, default_probation_rate: 0.9, payroll_close_day: 0 };

function setup(employee: Employee, overrides: Partial<React.ComponentProps<typeof EmployeeInfoModal>> = {}) {
  const props = { employee, store, onClose: jest.fn(), onSave: jest.fn(async () => undefined), onChangeWage: jest.fn(async () => undefined), ...overrides };
  render(<EmployeeInfoModal {...props} />);
  return props;
}
beforeEach(() => jest.spyOn(Alert, 'alert').mockImplementation(() => {}));
afterEach(() => jest.restoreAllMocks());

describe('수습 조건과 최저임금 비교 기준(O7)', () => {
  test('계약 1년 이상·단순 업무 아님이면 90% 기준 — 90%를 넘으면 안내하지 않는다', () => {
    expect(probationConditionNotice(wage, 0.9, '2026-10-01', { probation_contract_1y: true, probation_simple_labor: false })).toBeNull();
    expect(probationMinimumNotice(wage, 0.9, '2026-10-01', { probation_contract_1y: true, probation_simple_labor: false })).toBeNull();
  });
  test('단순 업무면 100% 기준으로 시안 문구를 보인다', () => {
    expect(probationConditionNotice(wage, 0.9, '2026-10-01', { probation_contract_1y: true, probation_simple_labor: true })).toEqual({
      title: '수습 시급이 최저임금보다 적어요',
      body: '설거지·주방 보조만 하는 직원은 수습 중에도 최저임금 10,320원보다 적게 줄 수 없어요.',
    });
  });
  test('계약이 1년 미만이면 100% 기준', () => {
    expect(probationConditionNotice(wage, 0.9, '2026-10-01', { probation_contract_1y: false, probation_simple_labor: false })?.body)
      .toBe('근로계약 기간이 1년 미만이면 수습 중에도 최저임금 10,320원보다 적게 줄 수 없어요.');
  });
  test('답하지 않았으면 100%로 보고 답을 요청한다', () => {
    expect(probationConditionNotice(wage, 0.9, '2026-10-01', { probation_contract_1y: null, probation_simple_labor: null })?.body)
      .toMatch(/^위 두 가지에 답해 주세요/);
  });
  test('수습 급여 100%면 100% 기준에서도 안내하지 않는다(비율 계산은 그대로)', () => {
    expect(probationConditionNotice(wage, 1, '2026-10-01', { probation_contract_1y: false, probation_simple_labor: true })).toBeNull();
  });
  test('두 답은 시트가 물었을 때만 저장 내용에 넣는다', () => {
    const base = { is_probation: true, probation_ends_on: '2026-12-31', probation_rate: 0.9 };
    expect(probationPatch('2026-10-01', base)).not.toHaveProperty('probation_contract_1y');
    expect(probationPatch('2026-10-01', { ...base, probation_contract_1y: true, probation_simple_labor: false }))
      .toMatchObject({ probation_contract_1y: true, probation_simple_labor: false });
  });
});

test('수습을 새로 켤 때 두 질문에 답해야 저장하고, 답을 함께 저장한다', async () => {
  const props = setup(migrated);
  fireEvent.press(screen.getByRole('button', { name: /^수습 적용/ }));
  fireEvent.press(screen.getByRole('radio', { name: '적용해요' }));
  expect(screen.getByText('근로계약 기간이 1년 이상인가요?')).toBeTruthy();
  expect(screen.getByText('이 직원이 설거지·주방 보조만 하나요?')).toBeTruthy();
  expect(screen.getByRole('button', { name: '확인' })).toBeDisabled();
  const [contractYes] = screen.getAllByRole('radio', { name: '예' });
  const [, simpleYes] = screen.getAllByRole('radio', { name: '예' });
  fireEvent.press(contractYes);
  fireEvent.press(simpleYes);
  expect(screen.getByText('설거지·주방 보조만 하는 직원은 수습 중에도 최저임금 10,320원보다 적게 줄 수 없어요.')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: '확인' })); });
  expect(props.onSave).toHaveBeenCalledWith(expect.objectContaining({ is_probation: true, probation_rate: 0.9, probation_contract_1y: true, probation_simple_labor: true }));
});

test('이미 수습 중인데 답하지 않은 직원은 강제로 묻지 않고 줄을 눌러 답할 수 있다', async () => {
  const probation = { ...migrated, is_probation: true, probation_rate: 0.9, probation_started_at: '2026-10-01', probation_ends_on: '2026-12-31' } as Employee;
  const props = setup(probation);
  expect(screen.getByRole('button', { name: /^수습 조건/ })).toBeTruthy();
  expect(screen.getByText(/위 두 가지에 답해 주세요/)).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: /^수습 조건/ }));
  expect(screen.getByRole('button', { name: '확인' })).not.toBeDisabled();
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: '확인' })); });
  expect(props.onSave).toHaveBeenCalledWith(expect.objectContaining({ is_probation: true, probation_contract_1y: null, probation_simple_labor: null }));
});

test('서버에 수습 조건 칸이 없으면(적용 전) 질문 없이 예전 시트 그대로다', () => {
  setup(part);
  fireEvent.press(screen.getByRole('button', { name: /^수습 적용/ }));
  fireEvent.press(screen.getByRole('radio', { name: '적용해요' }));
  expect(screen.queryByText('근로계약 기간이 1년 이상인가요?')).toBeNull();
  expect(screen.getByRole('button', { name: '확인' })).not.toBeDisabled();
});

describe('마지막 근무일', () => {
  test('입사일부터 오늘까지만 받는다', () => {
    expect(resignDateError('2026-12-05', '2026-10-01', '2026-12-05')).toBeNull();
    expect(resignDateError('2026-10-01', '2026-10-01', '2026-12-05')).toBeNull();
    expect(resignDateError('2026-12-06', '2026-10-01', '2026-12-05')).toBe('마지막 근무일은 오늘이나 그 전으로 골라 주세요.');
    expect(resignDateError('2026-09-30', '2026-10-01', '2026-12-05')).toMatch(/입사일\(2026년 10월 1일\)과 같거나 그 뒤로/);
    expect(resignDateError('', '2026-10-01', '2026-12-05')).toBe('마지막 근무일을 골라 주세요.');
  });
  test('기본값은 오늘', () => {
    expect(initialResignDate('2026-10-01', '2026-12-05')).toBe('2026-12-05');
  });
  test('입사 전 직원(입사일이 오늘 뒤)은 입사일 그대로 두면 마지막 근무일 없이 뺀다', async () => {
    expect(initialResignDate('2026-12-20', '2026-12-05')).toBe('2026-12-20');
    expect(resignDateError('2026-12-20', '2026-12-20', '2026-12-05')).toBeNull();
    expect(resignDateError('2026-12-21', '2026-12-20', '2026-12-05')).toBe('마지막 근무일은 오늘이나 그 전으로 골라 주세요.');
    expect(resignCaption('2026-12-20', '2026-12-05')).toBe('아직 입사 전이라 마지막 근무일 없이 직원에서 빼요.');
    const deactivate = jest.fn(async () => ({ resignedOnSaved: false }));
    await resignEmployee({ id: 'e1', resignedOn: '2026-12-20', today: '2026-12-05', deactivate });
    expect(deactivate).toHaveBeenCalledWith('e1');
  });
  test('마지막 근무일과 함께 한 번에 직원에서 뺀다', async () => {
    const deactivate = jest.fn(async () => ({ resignedOnSaved: true }));
    await expect(resignEmployee({ id: 'e1', resignedOn: '2026-12-05', today: '2026-12-05', deactivate })).resolves.toEqual({ resignedOnSaved: true });
    expect(deactivate).toHaveBeenCalledTimes(1);
    expect(deactivate).toHaveBeenCalledWith('e1', '2026-12-05');
  });
  test('서버에 칸이 없어 날짜 없이 뺐으면(적용 전) 그 결과를 그대로 알린다', async () => {
    const deactivate = jest.fn(async () => ({ resignedOnSaved: false }));
    await expect(resignEmployee({ id: 'e1', resignedOn: '2026-12-05', today: '2026-12-05', deactivate })).resolves.toEqual({ resignedOnSaved: false });
  });
  test('저장 실패는 그대로 알린다', async () => {
    const deactivate = jest.fn(async () => { throw new Error('network'); });
    await expect(resignEmployee({ id: 'e1', resignedOn: '2026-12-05', today: '2026-12-05', deactivate })).rejects.toThrow('network');
  });
  test('직원 삭제는 마지막 근무일 시트를 열고, 확인하면 그 날짜로 뺀 뒤 닫는다', async () => {
    const onDeactivate = jest.fn(async () => ({ resignedOnSaved: true }));
    const props = setup(part, { onDeactivate });
    fireEvent.press(screen.getByRole('button', { name: '직원 삭제' }));
    expect(screen.getByText('가상 파트 님 마지막 근무일')).toBeTruthy();
    await act(async () => { fireEvent.press(screen.getByRole('button', { name: '직원에서 빼기' })); });
    expect(onDeactivate).toHaveBeenCalledWith(koreanDate());
    expect(props.onClose).toHaveBeenCalled();
  });
  test('빼기에 실패하면 닫지 않고 안내한다', async () => {
    const onDeactivate = jest.fn(async () => { throw new Error('x'); });
    const props = setup(part, { onDeactivate });
    fireEvent.press(screen.getByRole('button', { name: '직원 삭제' }));
    await act(async () => { fireEvent.press(screen.getByRole('button', { name: '직원에서 빼기' })); });
    expect(Alert.alert).toHaveBeenCalledWith('삭제하지 못했어요', expect.any(String));
    expect(props.onClose).not.toHaveBeenCalled();
  });
});
