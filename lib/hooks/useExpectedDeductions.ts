/**
 * S22 2단계 펼친 명세의 '앱이 계산한 예상 공제'. 인건비 화면 '자동 계산값 다시'와 같은 기준으로 다시 계산만 하고 저장하지 않는다.
 * - 세전은 저장된 명세 값을 쓴다. 정규직 일할 스냅샷이 있으면 비과세도 스냅샷 값을 쓴다.
 * - 세전·스냅샷 비과세·직원 정보가 바뀌면 다시 계산한다. 공제만 고친 저장(revision 증가)은 예상값과 무관해 다시 계산하지 않는다. 매장·월이 바뀌면 이전 결과를 버린다.
 * - 계산에 실패하면(세액표 조회 실패 등) 예상값을 모르는 것으로 둔다. 0원으로 채우지 않는다.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Employee, Payroll } from '../../types';
import { calculatePayroll, type PayrollDeductions } from '../services/payroll';
import { regularSnapshotNonTaxable } from '../utils/regularWages';
import { deductionsOf } from '../payroll/close';

export type ExpectedState = { status: 'loading' } | { status: 'ready'; deductions: PayrollDeductions } | { status: 'failed' };

export function expectationKey(employee: Employee, payroll: Payroll): string {
  const snapshotNonTaxable = payroll.regular_wage_snapshot ? regularSnapshotNonTaxable(payroll.regular_wage_snapshot) : '';
  return [payroll.id, payroll.gross, snapshotNonTaxable, employee.income_type ?? '', employee.employment_type,
    employee.weekly_minutes ?? '', employee.dependents, employee.non_taxable].join('|');
}

export async function computeExpectedDeductions(employee: Employee, payroll: Payroll): Promise<PayrollDeductions> {
  const snapshot = payroll.regular_wage_snapshot;
  const basis = snapshot ? { ...employee, non_taxable: regularSnapshotNonTaxable(snapshot) } : employee;
  const calculated = await calculatePayroll(basis, undefined, payroll.year_month, Number(payroll.gross));
  return deductionsOf(calculated);
}

export function useExpectedDeductions(scope: string) {
  const [states, setStates] = useState<Record<string, ExpectedState>>({});
  const started = useRef(new Set<string>());
  const scopeRef = useRef(scope);

  useEffect(() => {
    scopeRef.current = scope;
    started.current = new Set();
    setStates({});
  }, [scope]);

  const request = useCallback((employee: Employee, payroll: Payroll) => {
    const key = expectationKey(employee, payroll);
    if (started.current.has(key)) return;
    started.current.add(key);
    const requestScope = scopeRef.current;
    setStates(prev => ({ ...prev, [key]: { status: 'loading' } }));
    computeExpectedDeductions(employee, payroll)
      .then(deductions => { if (scopeRef.current === requestScope) setStates(prev => ({ ...prev, [key]: { status: 'ready', deductions } })); })
      .catch(() => {
        if (scopeRef.current !== requestScope) return;
        started.current.delete(key);
        setStates(prev => ({ ...prev, [key]: { status: 'failed' } }));
      });
  }, []);

  const stateOf = useCallback((employee: Employee, payroll: Payroll): ExpectedState | undefined => states[expectationKey(employee, payroll)], [states]);

  return { request, stateOf };
}
