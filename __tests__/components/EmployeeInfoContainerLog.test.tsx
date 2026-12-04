import { render } from '@testing-library/react-native';
import { EmployeeInfoContainer } from '../../lib/components/employee/EmployeeInfoContainer';
import type { Employee } from '../../types';

let mockCanManageStore = true;
const mockLog = jest.fn();
jest.mock('../../lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ canManageStore: mockCanManageStore }) }));
jest.mock('../../lib/services/personalInfoAccessLog', () => ({ logPersonalInfoAccess: (...args: unknown[]) => mockLog(...args) }));
jest.mock('../../lib/components/employee/EmployeeInfoModal', () => ({ EmployeeInfoModal: () => null }));

const employee = { id: 'emp-1', store_id: 'store-1', employment_type: 'regular', non_taxable: 0 } as unknown as Employee;
const props = { employee, store: null, canDeactivate: false, update: jest.fn(), deactivate: jest.fn(), refresh: jest.fn(), onClose: jest.fn() };

describe('EmployeeInfoContainer 열람 기록 (묶음 1-9)', () => {
  beforeEach(() => { mockLog.mockReset().mockResolvedValue(undefined); });

  test('관리자가 직원 정보를 열면 연락처 열람 기록을 한 번 남긴다', () => {
    mockCanManageStore = true;
    const view = render(<EmployeeInfoContainer {...props} />);
    view.rerender(<EmployeeInfoContainer {...props} />);
    expect(mockLog).toHaveBeenCalledTimes(1);
    expect(mockLog).toHaveBeenCalledWith({ storeId: 'store-1', action: 'staff_contact_view', targetKind: 'employee', targetId: 'emp-1', targetCount: null });
  });

  test('관리자가 아니면 기록을 부르지 않는다', () => {
    mockCanManageStore = false;
    render(<EmployeeInfoContainer {...props} />);
    expect(mockLog).not.toHaveBeenCalled();
  });
});
