/* design-system: DESIGN.md 「직원 정보 수정(S05)」 — 인건비 탭에서 여는 직원 정보. 저장·급여 변경·계좌 보기를 서비스에 잇는다. */
import type { Employee } from '../../../types';
import { revealAccountNumber } from '../../services/accountNumbers';
import { useAuth } from '../../contexts/AuthContext';
import { useContactViewLog } from '../../hooks/useContactViewLog';
import { changeEmployeeWage } from '../../services/employees';
import { UserFacingError } from '../../utils/error';
import { canRevealAccount } from '../../utils/accountReveal';
import { EmployeeInfoModal, type EmployeeStoreDefaults } from './EmployeeInfoModal';
import type { EmployeePatch } from './employeeInfoValues';

export interface EmployeeInfoContainerProps {
  employee: Employee;
  store: (EmployeeStoreDefaults & { id: string }) | null | undefined;
  canDeactivate: boolean;
  update: (id: string, patch: EmployeePatch) => Promise<Employee>;
  deactivate: (id: string) => Promise<void>;
  /** 급여 변경 뒤 목록·급여 이력을 다시 받는다. 실패해도 변경은 끝난 것으로 본다. */
  refresh: () => Promise<unknown>;
  onClose: () => void;
  /** 점장 본인 줄: 연락처·계좌만 고치고 급여 조건·세금·수습은 보기만 */
  contactOnly?: boolean;
}

export function EmployeeInfoContainer({ employee, store, canDeactivate, update, deactivate, refresh, onClose, contactOnly = false }: EmployeeInfoContainerProps) {
  const part = employee.employment_type === 'part_time';
  const { canManageStore, storeRole, user } = useAuth();
  // 관리자가 직원 정보(연락처·계좌 끝자리)를 열면 접근 기록을 남긴다(묶음 1-9). 서버도 관리자만 받는다.
  useContactViewLog({ storeId: employee.store_id, targetKind: 'employee', targetId: employee.id, enabled: canManageStore });
  return <EmployeeInfoModal employee={employee} store={store} onClose={onClose} contactOnly={contactOnly}
    onSave={patch => update(employee.id, patch)}
    onChangeWage={async ({ amount, effectiveDate }) => {
      if (!store) throw new UserFacingError('매장 정보를 다시 확인해 주세요.');
      await changeEmployeeWage({ storeId: store.id, employeeId: employee.id, effectiveDate,
        baseSalary: part ? 0 : amount, hourlyWage: part ? amount : null, nonTaxable: Number(employee.non_taxable) || 0 });
      try { await refresh(); } catch { /* 변경은 저장됐다. 목록은 다음 조회 때 맞춰진다. */ }
    }}
    onReveal={canRevealAccount(storeRole, employee.user_id, user?.id) ? () => revealAccountNumber('employee', employee.id) : undefined}
    onDeactivate={canDeactivate ? () => deactivate(employee.id) : undefined} />;
}
