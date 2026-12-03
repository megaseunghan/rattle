/**
 * 1.1.0 보고(2026-11-24): 직원 수정 창을 ESC·뒤로가기로 닫으면 다시 열리지 않았다.
 * ESC(iOS 하드웨어 키보드·접근성 escape)와 Android 뒤로가기는 모달의 onRequestClose로 들어온다.
 * 인건비 화면과 같은 방식(대상 id 상태 → 조건부 렌더)으로 닫은 뒤 다시 열리는지 확인한다.
 */
import { useState } from 'react';
import { Modal, Pressable, Text } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
import { EmployeeInfoModal } from '../../../lib/components/employee/EmployeeInfoModal';
import type { Employee } from '../../../types';

const employee = {
  id: 'e1', store_id: 's1', user_id: 'u1', name: '가상 직원', employment_type: 'regular', base_salary: 3000000, hourly_wage: null,
  non_taxable: 200000, joined_at: '2026-10-01', phone: '01012345678', bank_name: '국민은행', account_number: null, account_last4: null,
  is_probation: false, probation_rate: null, probation_started_at: null, probation_ends_on: null, is_resigned_during_probation: false,
  weekly_hours: null, weekly_minutes: null, weekly_rest_included: null, income_type: 'employee', dependents: 1, is_active: true, created_at: '2026-10-01T00:00:00Z',
} as Employee;

/** app/payroll/index.tsx의 infoTargetId 흐름을 그대로 옮긴 틀. */
function Harness() {
  const [targetId, setTargetId] = useState<string | null>(null);
  const target = targetId === employee.id ? employee : null;
  return <>
    <Pressable accessibilityRole="button" onPress={() => setTargetId(employee.id)}><Text>직원 열기</Text></Pressable>
    {target && <EmployeeInfoModal key={target.id} employee={target} onClose={() => setTargetId(null)}
      onSave={async () => undefined} onChangeWage={async () => undefined} onReveal={async () => null} />}
  </>;
}

const infoTitle = () => screen.queryByRole('header', { name: '가상 직원' });
/** 화면 위에 떠 있는 모달 중 가장 마지막(맨 위) 것. */
function topModal() {
  const modals = screen.UNSAFE_queryAllByType(Modal).filter(node => node.props.visible);
  return modals[modals.length - 1];
}

it('직원 정보 창을 ESC·뒤로가기로 닫아도 다시 열린다', () => {
  render(<Harness />);
  for (let round = 0; round < 3; round++) {
    fireEvent.press(screen.getByRole('button', { name: '직원 열기' }));
    expect(infoTitle()).toBeTruthy();
    act(() => { topModal().props.onRequestClose(); });
    expect(infoTitle()).toBeNull();
  }
  fireEvent.press(screen.getByRole('button', { name: '직원 열기' }));
  expect(infoTitle()).toBeTruthy();
});

it('항목 시트를 ESC·뒤로가기로 닫아도 같은 항목 시트가 다시 열린다', () => {
  render(<Harness />);
  fireEvent.press(screen.getByRole('button', { name: '직원 열기' }));
  for (let round = 0; round < 3; round++) {
    fireEvent.press(screen.getByRole('button', { name: /^이름/ }));
    expect(screen.getByLabelText('이름')).toBeTruthy();
    act(() => { topModal().props.onRequestClose(); });
    expect(screen.queryByLabelText('이름')).toBeNull();
    // 바깥 직원 정보 창은 그대로다.
    expect(infoTitle()).toBeTruthy();
  }
});

it('항목 시트가 열린 채 직원 정보 창을 닫아도 다시 열면 시트 없이 열린다', () => {
  render(<Harness />);
  fireEvent.press(screen.getByRole('button', { name: '직원 열기' }));
  fireEvent.press(screen.getByRole('button', { name: /^이름/ }));
  act(() => { topModal().props.onRequestClose(); });
  const outer = screen.UNSAFE_queryAllByType(Modal).find(node => node.props.presentationStyle === 'fullScreen')!;
  act(() => { outer.props.onRequestClose(); });
  expect(infoTitle()).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: '직원 열기' }));
  expect(infoTitle()).toBeTruthy();
  expect(screen.queryByLabelText('이름')).toBeNull();
});

it('점장 본인 직원 정보는 연락처·계좌만 고치고 급여 조건·세금·수습은 보기만 한다', () => {
  render(<EmployeeInfoModal employee={employee} contactOnly onClose={() => undefined}
    onSave={async () => undefined} onChangeWage={async () => undefined} onReveal={async () => null} />);
  expect(screen.getByText('본인 급여 조건·세금·수습은 사장님이 바꿔요. 이름·휴대폰·계좌는 직접 고칠 수 있어요.')).toBeTruthy();
  for (const label of [/^월 기본급/, /^입사일/, /^소득 구분/, /^수습 적용/]) {
    expect(screen.queryByRole('button', { name: label })).toBeNull();
    expect(screen.getByLabelText(label)).toBeTruthy();
  }
  for (const label of [/^이름/, /^휴대폰/, /^급여 계좌/]) expect(screen.getByRole('button', { name: label })).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: /^이름/ }));
  expect(screen.getByLabelText('이름')).toBeTruthy();
});
