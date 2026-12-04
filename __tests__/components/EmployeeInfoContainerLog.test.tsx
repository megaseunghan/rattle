import { render } from '@testing-library/react-native';
import { EmployeeInfoContainer } from '../../lib/components/employee/EmployeeInfoContainer';
import type { Employee } from '../../types';

let mockCanManageStore = true;
let mockRole = 'owner';
const mockModal = jest.fn();
const mockLog = jest.fn();
jest.mock('../../lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ canManageStore: mockCanManageStore, storeRole: mockRole, user: { id: 'me' } }) }));
jest.mock('../../lib/services/personalInfoAccessLog', () => ({ logPersonalInfoAccess: (...args: unknown[]) => mockLog(...args) }));
jest.mock('../../lib/components/employee/EmployeeInfoModal', () => ({ EmployeeInfoModal: (p: unknown) => { mockModal(p); return null; } }));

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

describe('계좌 전체 보기는 사장 또는 본인만 (질문함 #49)', () => {
  const revealOf = () => (mockModal.mock.calls.at(-1)?.[0] as { onReveal?: unknown }).onReveal;
  beforeEach(() => { mockModal.mockClear(); mockLog.mockReset().mockResolvedValue(undefined); mockCanManageStore = true; });
  test('사장에게는 계좌 보기를 준다', () => {
    mockRole = 'owner';
    render(<EmployeeInfoContainer {...props} />);
    expect(revealOf()).toEqual(expect.any(Function));
  });
  test('점장에게는 다른 직원 계좌 보기를 주지 않는다', () => {
    mockRole = 'manager';
    render(<EmployeeInfoContainer {...props} />);
    expect(revealOf()).toBeUndefined();
  });
  test('점장 본인 줄에서는 자기 계좌를 볼 수 있다', () => {
    mockRole = 'manager';
    render(<EmployeeInfoContainer {...props} employee={{ ...employee, user_id: 'me' } as Employee} />);
    expect(revealOf()).toEqual(expect.any(Function));
  });
});
