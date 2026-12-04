import { Alert } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import MembersScreen from '../../app/settings/members';

const mockReload = jest.fn();
const mockRemove = jest.fn();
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
jest.mock('../../lib/services/storeMembers', () => ({ removeStoreMember: (...args: unknown[]) => mockRemove(...args) }));
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: require('react-native').View }));

beforeEach(() => {
  jest.clearAllMocks();
  mockUseEmployees.mockReturnValue({ employees: mockEmployees, refetch: mockReload });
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

test('떠난 사람을 목록에서 지우면 확인 뒤 멤버 행을 지운다', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  mockRemove.mockResolvedValue(undefined);
  const view = render(<MembersScreen />);
  fireEvent.press(view.getByLabelText('떠난 사람 1명, 펼치기'));
  fireEvent.press(view.getByLabelText('가상 퇴사자 목록에서 지우기'));
  const [title, message, buttons] = alert.mock.calls[0] as [string, string, { text: string; onPress?: () => void }[]];
  expect(title).toBe('목록에서 지우기');
  expect(message).toContain('급여·근무 기록은 그대로 남아요');
  await act(async () => { buttons.find(b => b.text === '제거')?.onPress?.(); });
  expect(mockRemove).toHaveBeenCalledWith('store', 'm-left');
});

test('퇴사자가 없으면 떠난 사람 묶음을 보이지 않는다', () => {
  mockUseEmployees.mockReturnValue({ employees: mockEmployees.filter(e => e.is_active), refetch: mockReload });
  const view = render(<MembersScreen />);
  expect(view.queryByLabelText(/떠난 사람/)).toBeNull();
  // 직원 행이 없는 멤버는 기존처럼 현재 멤버에 두고 확인을 안내한다.
  expect(view.getByText('가상 퇴사자')).toBeTruthy();
  expect(view.getByText('직원 정보를 확인해주세요')).toBeTruthy();
});
