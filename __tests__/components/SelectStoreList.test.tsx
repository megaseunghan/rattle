import { Alert } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import SelectStore from '../../app/(auth)/select-store';
import { orderStoresForList } from '../../lib/components/store-list/StoreListParts';

const mockRefresh = jest.fn().mockResolvedValue(undefined);
const mockBack = jest.fn(), mockReplace = jest.fn(), mockPush = jest.fn(), mockSwitch = jest.fn(), mockSignOut = jest.fn();
let mockCanGoBack = true;
let mockStore: { id: string; name: string } | null = null;
let mockStores: { id: string; name: string }[] = [];
let mockDeleted: { id: string; name: string; deletedAt: string; purgeAfter: string }[] = [];
let mockStoreRole: string | null = 'manager';
const mockStoreRoles: Record<string, string | null> = { a: 'manager', b: 'owner', c: 'part_timer' };
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace, back: mockBack, canGoBack: () => mockCanGoBack }),
  useFocusEffect: (cb: any) => require('react').useEffect(cb, [cb]),
}));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: ({ children }: any) => children }));
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../../lib/hooks/useScopedWriteGuard', () => ({ useScopedWriteGuard: () => () => true }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({
  user: { id: 'u' }, store: mockStore, stores: mockStores, storesLoaded: true, storeRole: mockStoreRole, storeRoles: mockStoreRoles,
  devPreviewMode: 'self', switchStore: mockSwitch, refreshStore: mockRefresh, signOut: mockSignOut,
}) }));
jest.mock('../../lib/services/stores', () => ({ listMyDeletedStores: async () => mockDeleted, restoreDeletedStore: jest.fn() }));
jest.mock('../../lib/components/StoreSetupWizard', () => ({ StoreSetupWizard: () => null }));

const three = [{ id: 'b', name: '래틀 행궁점' }, { id: 'a', name: '래틀' }, { id: 'c', name: '래틀 신동점' }];

beforeEach(() => {
  jest.clearAllMocks();
  mockCanGoBack = true; mockStore = three[1]; mockStores = three; mockDeleted = []; mockStoreRole = 'manager';
  mockSwitch.mockResolvedValue(undefined); mockRefresh.mockResolvedValue(undefined);
});

it('지금 매장을 맨 위로 올리고 나머지 순서는 지킨다', () => {
  expect(orderStoresForList(three, 'a').map(s => s.id)).toEqual(['a', 'b', 'c']);
  expect(orderStoresForList(three, null).map(s => s.id)).toEqual(['b', 'a', 'c']);
});

it('매장이 있으면 제목은 매장 목록, 지금 매장 맨 위·매장별 내 역할, 뒤로 가면 이전 화면으로', async () => {
  render(<SelectStore />);
  await waitFor(() => expect(screen.getByTestId('store-row-a')).toBeTruthy());
  expect(screen.getByText('매장 목록')).toBeTruthy();
  expect(screen.queryByText('매장 관리')).toBeNull();
  const rows = screen.getAllByTestId(/^store-row-/).map(row => row.props.testID);
  expect(rows).toEqual(['store-row-a', 'store-row-b', 'store-row-c']);
  expect(screen.getByRole('button', { name: '래틀, 점장, 지금 매장' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '래틀 행궁점, 사장' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '래틀 신동점, 파트타이머' })).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: '뒤로가기' }));
  expect(mockBack).toHaveBeenCalledTimes(1);
});

it('지금 매장 줄은 미리보기가 반영된 역할을 보인다', async () => {
  mockStoreRole = 'employee';
  render(<SelectStore />);
  await waitFor(() => expect(screen.getByRole('button', { name: '래틀, 정규직, 지금 매장' })).toBeTruthy());
});

it('다른 매장을 누르면 그 매장으로 바꾸고 홈으로 간다', async () => {
  render(<SelectStore />);
  await waitFor(() => expect(screen.getByTestId('store-row-b')).toBeTruthy());
  await act(async () => { fireEvent.press(screen.getByTestId('store-row-b')); });
  expect(mockSwitch).toHaveBeenCalledWith('b');
  expect(mockReplace).toHaveBeenCalledWith('/(tabs)');
});

it('지금 매장이 없거나 돌아갈 화면이 없으면 뒤로 버튼이 없다', async () => {
  mockStore = null;
  const view = render(<SelectStore />);
  await waitFor(() => expect(screen.getByText('매장 목록')).toBeTruthy());
  expect(screen.queryByRole('button', { name: '뒤로가기' })).toBeNull();
  mockStore = three[1]; mockCanGoBack = false;
  view.rerender(<SelectStore />);
  expect(screen.queryByRole('button', { name: '뒤로가기' })).toBeNull();
});

it('매장이 하나도 없으면 뒤로 없이 환영해요와 매장 등록·참여를 보인다', async () => {
  mockStore = null; mockStores = [];
  render(<SelectStore />);
  await waitFor(() => expect(screen.getByText('환영해요')).toBeTruthy());
  expect(screen.queryByRole('button', { name: '뒤로가기' })).toBeNull();
  expect(screen.getByRole('button', { name: '매장 등록' })).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: '기존 매장 참여' }));
  expect(mockPush).toHaveBeenCalledWith('/(auth)/join-store');
});

it('매장은 없고 삭제한 매장만 남아 있으면 들어갈 수 있는 매장이 없어요와 복구를 보인다', async () => {
  mockStore = null; mockStores = [];
  mockDeleted = [{ id: 'd', name: '가상 매장', deletedAt: '2026-12-04T00:00:00Z', purgeAfter: '2026-12-11T09:00:00Z' }];
  render(<SelectStore />);
  await waitFor(() => expect(screen.getByText('들어갈 수 있는 매장이 없어요')).toBeTruthy());
  expect(screen.getByText('가상 매장')).toBeTruthy();
  expect(screen.getByText('복구')).toBeTruthy();
});

it('맨 아래 로그아웃은 확인 창을 거쳐 로그아웃한다', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  render(<SelectStore />);
  await waitFor(() => expect(screen.getByRole('button', { name: '로그아웃' })).toBeTruthy());
  fireEvent.press(screen.getByRole('button', { name: '로그아웃' }));
  expect(mockSignOut).not.toHaveBeenCalled();
  const buttons = alert.mock.calls.at(-1)![2]!;
  buttons.find(b => b.text === '로그아웃')!.onPress!();
  expect(mockSignOut).toHaveBeenCalledTimes(1);
  alert.mockRestore();
});
