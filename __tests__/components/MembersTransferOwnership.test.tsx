import { Alert } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { router } from 'expo-router';
import MembersScreen from '../../app/settings/members';

// 소유권 이전 뒤 옛 사장 흐름(PN1, 20261205211000): 옛 사장은 멤버로 낮아져 매장 목록에서 빠지거나 관리 권한을 잃는다.
type MockAuth = { store: { id: string; name: string; owner_id: string } | null; canManageStore: boolean; permissionsPending: boolean };
let mockAuth: MockAuth;
const mockRefreshStore = jest.fn();
const mockTransfer = jest.fn();
const mockReload = jest.fn();
const mockMembers = [
  { id: 'm-owner', store_id: 'store', user_id: 'owner', user_email: null, applicant_name: '가상 사장', phone: null, role: 'admin', status: 'approved', created_at: '2026-01-01T00:00:00Z' },
  { id: 'm-staff', store_id: 'store', user_id: 'staff', user_email: null, applicant_name: '가상 재직자', phone: null, role: 'member', status: 'approved', created_at: '2026-01-01T00:00:00Z' },
];
const mockEmployees = [{ id: 'e-staff', user_id: 'staff', name: '가상 재직자', employment_type: 'regular', is_active: true }];

jest.mock('expo-router', () => ({ router: { back: jest.fn(), push: jest.fn(), replace: jest.fn(), dismissAll: jest.fn(), dismissTo: jest.fn(),
  canDismiss: jest.fn(() => true), canGoBack: jest.fn(() => true) }, useFocusEffect: (callback: () => void) => require('react').useEffect(callback, [callback]) }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({
  user: { id: 'owner' }, store: mockAuth.store, canManageStore: mockAuth.canManageStore, permissionsPending: mockAuth.permissionsPending,
  access: { is_owner: true, can_transfer_ownership: true, manager_member_id: null }, permissionRevision: '1', refreshStore: mockRefreshStore,
}) }));
jest.mock('../../lib/hooks/useEmployees', () => ({ useEmployees: () => ({ employees: mockEmployees, loading: false, error: null, refetch: jest.fn() }) }));
jest.mock('../../lib/hooks/useStoreMembers', () => ({ useStoreMembers: () => ({ members: mockMembers, loading: false, error: null, refetch: mockReload }) }));
jest.mock('../../lib/hooks/useMemberApproval', () => ({ useMemberApproval: () => ({ selection: null, prepare: jest.fn(), confirm: jest.fn(), dismiss: jest.fn() }) }));
jest.mock('../../lib/hooks/useContactViewLog', () => ({ useContactViewLog: jest.fn() }));
jest.mock('../../lib/components/members/DeviceApprovalSection', () => ({ DeviceApprovalSection: () => null }));
jest.mock('../../lib/services/storeMembers', () => ({ transferStoreOwnership: (...a: unknown[]) => mockTransfer(...a) }));
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: require('react-native').View }));

let alertSpy: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks();
  mockAuth = { store: { id: 'store', name: '가상 매장', owner_id: 'owner' }, canManageStore: true, permissionsPending: false };
  mockTransfer.mockResolvedValue(undefined);
  mockRefreshStore.mockResolvedValue(undefined);
  alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => alertSpy.mockRestore());

async function transferTo(view: ReturnType<typeof render>) {
  fireEvent.press(view.getByText('소유권 이전'));
  const [, , buttons] = alertSpy.mock.calls.find(([title]) => title === '매장 소유권 이전')!;
  await act(async () => { (buttons as { text: string; onPress?: () => void }[]).find(b => b.text === '이전하기')!.onPress!(); });
}

test('확인 창은 넘긴 뒤 관리 권한이 없어지고 직원이 아니면 매장을 볼 수 없다고 알린다', () => {
  // Arrange
  const view = render(<MembersScreen />);
  // Act
  fireEvent.press(view.getByText('소유권 이전'));
  // Assert
  expect(alertSpy).toHaveBeenCalledWith('매장 소유권 이전',
    '가상 재직자 님에게 소유권을 넘길까요? 넘긴 뒤에는 내 관리 권한이 없어지고, 직원으로 등록돼 있지 않으면 이 매장을 볼 수 없어요.', expect.any(Array));
});

const STORE_LIST_FORCED = { pathname: '/(auth)/select-store', params: { forced: '1' } };
const TABS_HOME = { pathname: '/(tabs)', params: { targetTab: 'home', homeScope: 'store' } };

test('넘긴 매장이 목록에서 빠져 다른 매장이 골라지면 스택을 비우고 매장 선택으로 보낸다(뒤로가기로 못 돌아감)', async () => {
  // Arrange
  mockRefreshStore.mockImplementation(async () => { mockAuth = { ...mockAuth, store: { id: 'other', name: '다른 매장', owner_id: 'owner' } }; });
  const view = render(<MembersScreen />);
  // Act
  await transferTo(view);
  // Assert
  expect(mockTransfer).toHaveBeenCalledWith('store', 'm-staff');
  expect(router.dismissAll).toHaveBeenCalled();
  expect(router.replace).toHaveBeenCalledWith(STORE_LIST_FORCED);
  expect(alertSpy).not.toHaveBeenCalledWith('처리 확인', expect.anything(), expect.anything());
});

test('넘긴 매장에 직원으로 남아 관리 권한만 잃으면 아래 탭 셸로 돌아가 홈을 연다(안내 글에 갇히지 않음)', async () => {
  // Arrange
  mockRefreshStore.mockImplementation(async () => { mockAuth = { ...mockAuth, canManageStore: false }; });
  const view = render(<MembersScreen />);
  // Act
  await transferTo(view);
  // Assert
  expect(router.dismissTo).toHaveBeenCalledWith(TABS_HOME);
  expect(router.replace).not.toHaveBeenCalled();
});

test('매장이 하나도 남지 않으면 앱 루트의 매장 선택 이동에 맡긴다(두 번 이동하지 않음)', async () => {
  // Arrange
  mockRefreshStore.mockImplementation(async () => { mockAuth = { ...mockAuth, store: null, canManageStore: false }; });
  const view = render(<MembersScreen />);
  // Act
  await transferTo(view);
  // Assert
  expect(router.replace).not.toHaveBeenCalled();
  expect(router.dismissTo).not.toHaveBeenCalled();
});

test('넘긴 뒤 매장 목록을 다시 받지 못하면 실패 대신 다시 불러오기를 안내하고 이전하기를 다시 누르게 하지 않는다', async () => {
  // Arrange
  mockRefreshStore.mockRejectedValue(new Error('offline'));
  const view = render(<MembersScreen />);
  // Act
  await transferTo(view);
  // Assert
  expect(mockTransfer).toHaveBeenCalledTimes(1);
  expect(alertSpy).not.toHaveBeenCalledWith('처리 확인', expect.anything(), expect.anything());
  expect(view.getByText('소유권을 넘겼어요. 화면을 다시 불러와 주세요.')).toBeTruthy();
  expect(view.queryByText('소유권 이전')).toBeNull();
  expect(view.getByLabelText('직원 참여코드 공유').props.accessibilityState).toEqual(expect.objectContaining({ disabled: true }));
  expect(router.replace).not.toHaveBeenCalled();
});

test('다시 불러오기에 성공하면 바뀐 권한에 따라 이동하고, 또 실패하면 잠시 뒤 다시 누르라고 안내한다', async () => {
  // Arrange
  mockRefreshStore.mockRejectedValue(new Error('offline'));
  const view = render(<MembersScreen />);
  await transferTo(view);
  // Act: 또 실패
  await act(async () => { fireEvent.press(view.getByText('다시 불러오기')); });
  // Assert
  expect(view.getByText('소유권을 넘겼어요. 아직 불러오지 못했어요. 잠시 뒤 다시 눌러 주세요.')).toBeTruthy();
  // Act: 이번엔 성공(관리 권한이 없어짐)
  mockRefreshStore.mockImplementation(async () => { mockAuth = { ...mockAuth, canManageStore: false }; });
  await act(async () => { fireEvent.press(view.getByText('다시 불러오기')); });
  // Assert
  expect(router.dismissTo).toHaveBeenCalledWith(TABS_HOME);
  expect(mockTransfer).toHaveBeenCalledTimes(1);
});

test('넘기기 자체가 거절되면 지금처럼 안내하고 이동하지 않는다', async () => {
  // Arrange
  mockTransfer.mockRejectedValue(new Error('OWNERSHIP_CURRENT_MEMBER_REQUIRED'));
  const view = render(<MembersScreen />);
  // Act
  await transferTo(view);
  // Assert
  expect(alertSpy).toHaveBeenCalledWith('처리 확인', '지금 일하는 직원에게만 넘길 수 있어요. 직원 정보를 확인해주세요.', expect.any(Array));
  expect(mockRefreshStore).not.toHaveBeenCalled();
  expect(router.replace).not.toHaveBeenCalled();
});
