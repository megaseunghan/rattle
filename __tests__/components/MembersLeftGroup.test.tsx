import { fireEvent, render } from '@testing-library/react-native';
import MembersScreen from '../../app/settings/members';

const mockReload = jest.fn();
const mockUseEmployees = jest.fn();
const mockMembers = [
  { id: 'm-owner', store_id: 'store', user_id: 'owner', user_email: null, applicant_name: '가상 사장', phone: null, role: 'admin', status: 'approved', created_at: '2026-01-01T00:00:00Z' },
  { id: 'm-staff', store_id: 'store', user_id: 'staff', user_email: null, applicant_name: '가상 재직자', phone: null, role: 'member', status: 'approved', created_at: '2026-01-01T00:00:00Z' },
  { id: 'm-left', store_id: 'store', user_id: 'left', user_email: null, applicant_name: '가상 퇴사자', phone: null, role: 'member', status: 'approved', created_at: '2026-01-01T00:00:00Z' },
];
const mockEmployees = [
  { id: 'e-staff', user_id: 'staff', name: '가상 재직자', employment_type: 'regular', is_active: true },
  { id: 'e-left', user_id: 'left', name: '가상 퇴사자', employment_type: 'part_time', is_active: false, resigned_at: '2026-11-30T03:00:00Z' },
];

jest.mock('expo-router', () => ({ router: { back: jest.fn(), push: jest.fn(), replace: jest.fn() }, useFocusEffect: (callback: () => void) => require('react').useEffect(callback, [callback]) }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'owner' }, store: { id: 'store', name: '가상 매장', owner_id: 'owner' }, access: { is_owner: true, can_transfer_ownership: true, manager_member_id: null }, canManageStore: true, permissionRevision: '1', refreshStore: jest.fn() }) }));
jest.mock('../../lib/hooks/useEmployees', () => ({ useEmployees: (...args: unknown[]) => mockUseEmployees(...args) }));
jest.mock('../../lib/hooks/useStoreMembers', () => ({ useStoreMembers: () => ({ members: mockMembers, loading: false, error: null, refetch: mockReload }) }));
jest.mock('../../lib/hooks/useMemberApproval', () => ({ useMemberApproval: () => ({ selection: null, prepare: jest.fn(), confirm: jest.fn(), dismiss: jest.fn() }) }));
jest.mock('../../lib/hooks/useContactViewLog', () => ({ useContactViewLog: jest.fn() }));
jest.mock('../../lib/components/members/DeviceApprovalSection', () => ({ DeviceApprovalSection: () => null }));
jest.mock('../../lib/services/storeMembers', () => ({}));
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: require('react-native').View }));

beforeEach(() => {
  jest.clearAllMocks();
  mockUseEmployees.mockReturnValue({ employees: mockEmployees, loading: false, error: null, refetch: mockReload });
});

test('퇴사자는 현재 멤버에서 빠지고 접힌 떠난 사람 묶음에만 보인다', () => {
  const view = render(<MembersScreen />);
  expect(mockUseEmployees).toHaveBeenCalledWith(true);
  expect(view.getByText('가상 재직자')).toBeTruthy();
  expect(view.queryByText('가상 퇴사자')).toBeNull();
  // 소유권 이전은 재직자 한 명에게만 보인다.
  expect(view.getAllByText('소유권 이전')).toHaveLength(1);
  const fold = view.getByLabelText('떠난 사람 1명, 펼치기');
  expect(fold.props.accessibilityState).toEqual({ expanded: false });

  fireEvent.press(fold);
  expect(view.getByText('가상 퇴사자')).toBeTruthy();
  expect(view.getByText(/2026.*퇴사$/)).toBeTruthy();
  expect(view.getAllByText('소유권 이전')).toHaveLength(1);
  expect(view.queryByText('파트타이머')).toBeNull();
  expect(view.getByLabelText('떠난 사람 1명, 접기').props.accessibilityState).toEqual({ expanded: true });
});

test('떠난 사람 줄에는 제거·소유권 이전 버튼이 없다(신청서 보관 결정 전)', () => {
  const view = render(<MembersScreen />);
  fireEvent.press(view.getByLabelText('떠난 사람 1명, 펼치기'));
  expect(view.queryByLabelText(/가상 퇴사자.*(제거|지우기)/)).toBeNull();
  expect(view.getByLabelText('가상 재직자 제거')).toBeTruthy();
});

test('직원 목록을 받기 전이나 실패하면 소유권 이전 버튼을 보이지 않는다', () => {
  mockUseEmployees.mockReturnValue({ employees: [], loading: true, error: null, refetch: mockReload });
  const loading = render(<MembersScreen />);
  expect(loading.queryByText('소유권 이전')).toBeNull();
  loading.unmount();
  mockUseEmployees.mockReturnValue({ employees: [], loading: false, error: '불러오지 못했어요', refetch: mockReload });
  const failed = render(<MembersScreen />);
  expect(failed.queryByText('소유권 이전')).toBeNull();
});

test('퇴사자가 없으면 떠난 사람 묶음을 보이지 않는다', () => {
  mockUseEmployees.mockReturnValue({ employees: mockEmployees.filter(e => e.is_active), loading: false, error: null, refetch: mockReload });
  const view = render(<MembersScreen />);
  expect(view.queryByLabelText(/떠난 사람/)).toBeNull();
  // 직원 행이 없는 멤버는 기존처럼 현재 멤버에 두고 확인을 안내한다. 서버가 거절하므로 소유권 이전 버튼은 없다.
  expect(view.getByText('가상 퇴사자')).toBeTruthy();
  expect(view.getByText('직원 정보를 확인해주세요')).toBeTruthy();
  expect(view.getAllByText('소유권 이전')).toHaveLength(1);
});
