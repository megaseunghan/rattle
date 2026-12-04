import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import StoreInfoScreen from '../../app/settings/store';
import SalesSettingsScreen from '../../app/settings/sales';
import FinancialSharingScreen from '../../app/settings/financial-sharing';

const mockSave = jest.fn(), mockRefresh = jest.fn(), mockUpdate = jest.fn(), mockRolesRefetch = jest.fn();
let mockRole = 'admin', mockUser = 'owner';
let mockParams: { sheet?: string } = {};
let mockStore: Record<string, unknown> = { id: 's', name: '매장', address: '', owner_id: 'owner', closing_time: '23:00' };
let mockRoles: any;
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ store: mockStore, user: { id: mockUser }, currentRole: mockRole, canManageStore: mockRole === 'admin', access: { can_delete_store: mockRole === 'admin' && mockStore?.owner_id === mockUser, can_manage_visibility: mockRole === 'admin' && mockStore?.owner_id === mockUser }, refreshStore: mockRefresh }) }));
jest.mock('../../lib/services/stores', () => ({
  updateStoreInfo: (...args: unknown[]) => mockSave(...args),
  updateStoreClosingTime: async (id: string, time: string) => { mockUpdate({ closing_time: time }); const result = await mockSave('id', id); if (result?.error) throw result.error; },
  deleteOwnedStore: jest.fn(),
}));
jest.mock('../../lib/services/payrollExport', () => ({ sharePayrollCsv: jest.fn() }));
jest.mock('../../lib/hooks/useRoleSettings', () => ({ useRoleSettings: () => mockRoles }));
jest.mock('../../lib/hooks/useEmployees', () => ({ useEmployees: () => ({ employees: [{ id: 'e1', name: '김점장' }] }) }));
jest.mock('../../lib/components/store-fill/useStoreFill', () => ({
  useStoreFillRole: () => ({ isManager: mockUser !== 'owner' }),
  useStoreFill: () => ({ query: { data: null, isError: false } }),
}));
jest.mock('react-native-safe-area-context', () => { const { View } = require('react-native'); return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }; });
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('expo-router', () => ({
  Redirect: ({ href }: any) => { const { Text } = require('react-native'); return <Text testID="redirect">{JSON.stringify(href)}</Text>; },
  useLocalSearchParams: () => mockParams,
  useNavigation: () => ({ addListener: () => () => {}, dispatch: jest.fn() }),
  useFocusEffect: (callback: any) => require('react').useEffect(callback, [callback]),
  router: { back: jest.fn(), replace: jest.fn(), push: jest.fn() },
}));
jest.mock('../../lib/components/ui/SheetModal', () => ({ SheetModal: ({ visible, children }: any) => visible ? children : null }));
jest.mock('../../lib/components/ui', () => {
  const { Text, Pressable } = require('react-native');
  return { AppBar: () => null, Button: ({ label, onPress, disabled, loading }: any) => <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!(disabled || loading) }} disabled={disabled || loading} onPress={onPress}><Text>{label}</Text></Pressable> };
});

beforeEach(() => {
  jest.clearAllMocks(); mockRole = 'admin'; mockUser = 'owner'; mockParams = {};
  require('../../lib/services/stores').deleteOwnedStore.mockReset().mockResolvedValue({ mode: 'deleted', purgeAfter: null });
  mockStore = { id: 's', name: '매장', address: '', owner_id: 'owner', closing_time: '23:00' };
  mockSave.mockReset().mockResolvedValue({ error: null }); mockRefresh.mockReset().mockResolvedValue(undefined);
  mockRoles = { loading: false, error: null, access: { manager_member_id: 'm1', manager_employee_id: 'e1' }, visibility: { financial_share_scope: 'none', attendance_share_scope: 'all_staff', payroll_share_scope: 'none' }, refetch: mockRolesRefetch };
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

const row = (label: string) => screen.getByLabelText(new RegExp(`^${label},`));
const refreshNote = () => screen.queryByText('저장했어요. 바뀐 내용을 불러오지 못했어요.');
async function renameTo(value: string) {
  fireEvent.press(row('매장 이름'));
  fireEvent.changeText(screen.getByLabelText('매장 이름'), value);
  await act(async () => { fireEvent.press(screen.getByText('저장하기')); });
}
function openDelete() { fireEvent.press(screen.getByRole('button', { name: '매장 삭제하기' })); }
const deleteButton = () => screen.getByRole('button', { name: '삭제하기' });

it('사장은 이름·주소·마감 시간과 사장님만 정하는 줄을 한 화면에서 본다', () => {
  render(<StoreInfoScreen />);
  expect(row('매장 이름').props.accessibilityLabel).toBe('매장 이름, 매장');
  expect(row('주소').props.accessibilityLabel).toBe('주소, 아직 안 정했어요');
  expect(row('마감 시간').props.accessibilityLabel).toBe('마감 시간, 오후 11시');
  expect(screen.getByText('사장님만 정해요')).toBeTruthy();
  expect(row('점장').props.accessibilityLabel).toBe('점장, 김점장');
  expect(row('열람 설정').props.accessibilityLabel).toBe('열람 설정, 근태 직원과 파트타이머 · 급여 공유 안 함, 손익 공유 안 함');
  fireEvent.press(row('점장')); expect(require('expo-router').router.push).toHaveBeenCalledWith('/settings/store-manager');
  fireEvent.press(row('열람 설정')); expect(require('expo-router').router.push).toHaveBeenCalledWith('/settings/store-visibility');
});

it('이름을 바꿔 저장하면 시트를 닫고 저장했다고 알린다', async () => {
  render(<StoreInfoScreen />);
  await renameTo('새 이름');
  expect(mockSave).toHaveBeenCalledWith('s', { name: '새 이름' });
  expect(screen.queryByLabelText('매장 이름')).toBeNull();
  await waitFor(() => expect(screen.getByText('저장했어요')).toBeTruthy());
  expect(refreshNote()).toBeNull();
});

it('바꾼 게 없거나 이름을 비우면 저장하지 않는다', async () => {
  render(<StoreInfoScreen />);
  fireEvent.press(row('매장 이름'));
  expect(screen.getByRole('button', { name: '저장하기' }).props.accessibilityState.disabled).toBe(true);
  fireEvent.changeText(screen.getByLabelText('매장 이름'), '  ');
  fireEvent(screen.getByLabelText('매장 이름'), 'submitEditing');
  expect(screen.getByText('매장 이름을 적어 주세요')).toBeTruthy();
  expect(mockSave).not.toHaveBeenCalled();
});

it('주소를 지우면 버튼이 "주소 비우기"가 되고 빈 주소로 저장한다', async () => {
  mockStore = { ...mockStore, address: '서울' };
  render(<StoreInfoScreen />);
  fireEvent.press(row('주소'));
  fireEvent.changeText(screen.getByLabelText('주소'), '');
  await act(async () => { fireEvent.press(screen.getByText('주소 비우기')); });
  expect(mockSave).toHaveBeenCalledWith('s', { address: null });
});

it('매장 정보 저장 후 조회만 실패하면 저장됨 안내와 다시 불러오기만 주고 다시 쓰지 않는다', async () => {
  mockRefresh.mockRejectedValueOnce(new Error('offline')); render(<StoreInfoScreen />);
  await renameTo('변경');
  await waitFor(() => expect(refreshNote()).toBeTruthy());
  expect(row('매장 이름').props.accessibilityState.disabled).toBe(true);
  fireEvent.press(row('매장 이름')); expect(screen.queryByLabelText('매장 이름')).toBeNull();
  expect(screen.getByRole('button', { name: '매장 삭제하기' }).props.accessibilityState.disabled).toBe(true);
  await act(async () => { fireEvent.press(screen.getByText('다시 불러오기')); });
  await waitFor(() => expect(refreshNote()).toBeNull());
  expect(mockSave).toHaveBeenCalledTimes(1); expect(mockRefresh).toHaveBeenCalledTimes(2);
});

it('다시 불러오기가 또 실패해도 쓰기를 반복하지 않고 안내를 유지한다', async () => {
  mockRefresh.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('still offline'));
  render(<StoreInfoScreen />);
  await renameTo('저장된 이름');
  await waitFor(() => expect(refreshNote()).toBeTruthy());
  await act(async () => { fireEvent.press(screen.getByText('다시 불러오기')); });
  await waitFor(() => expect(screen.getByText('아직 불러오지 못했어요. 잠시 뒤 다시 눌러 주세요')).toBeTruthy());
  expect(refreshNote()).toBeTruthy(); expect(mockSave).toHaveBeenCalledTimes(1);
});

it('쓰기 실패는 시트 안에 실패를 보여 주고 다시 불러오지 않는다', async () => {
  mockSave.mockRejectedValueOnce(new Error('write failed')); render(<StoreInfoScreen />);
  await renameTo('변경');
  await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
  expect(screen.getByLabelText('매장 이름').props.value).toBe('변경');
  expect(mockRefresh).not.toHaveBeenCalled(); expect(refreshNote()).toBeNull();
});

it('이전 매장 쓰기 응답이 새 매장에 저장 안내를 띄우지 않는다', async () => {
  let resolve!: (v: unknown) => void; mockSave.mockReturnValueOnce(new Promise(r => { resolve = r; }));
  const { rerender } = render(<StoreInfoScreen />);
  fireEvent.press(row('매장 이름')); fireEvent.changeText(screen.getByLabelText('매장 이름'), '변경'); fireEvent.press(screen.getByText('저장하기'));
  mockStore = { ...mockStore, id: 'other', name: '다른 매장' }; rerender(<StoreInfoScreen />);
  await act(async () => { resolve(undefined); });
  expect(mockRefresh).not.toHaveBeenCalled(); expect(screen.queryByText('저장했어요')).toBeNull();
});

it('마감 시간 시트는 휠로 바꿔 그 줄만 저장한다', async () => {
  render(<StoreInfoScreen />);
  fireEvent.press(row('마감 시간'));
  expect(screen.getByText('이 시각을 기준으로 하루 매출을 나눠요.')).toBeTruthy();
  fireEvent(screen.getByLabelText('오전 오후'), 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } });
  await act(async () => { fireEvent.press(screen.getByText('저장하기')); });
  expect(mockUpdate).toHaveBeenCalledWith({ closing_time: '11:00' });
  expect(mockSave).not.toHaveBeenCalledWith('s', expect.anything());
});

it('휠이 움직이는 동안은 저장을 막고 멈춘 시각으로 저장한다', async () => {
  render(<StoreInfoScreen />); fireEvent.press(row('마감 시간'));
  const wheel = screen.getByTestId('closing-wheel-시간');
  fireEvent(wheel, 'scrollBeginDrag');
  fireEvent.scroll(wheel, { nativeEvent: { contentOffset: { y: 3 * 44 } } });
  fireEvent.press(screen.getByText('저장하기')); expect(mockSave).not.toHaveBeenCalled();
  fireEvent(wheel, 'momentumScrollEnd');
  await act(async () => { fireEvent.press(screen.getByText('저장하기')); });
  expect(mockUpdate).toHaveBeenCalledWith({ closing_time: '16:00' });
});

it('정오와 자정은 12:00과 00:00으로 저장한다', async () => {
  mockStore = { ...mockStore, closing_time: '11:00' };
  const view = render(<StoreInfoScreen />); fireEvent.press(row('마감 시간'));
  fireEvent(screen.getByLabelText('시간'), 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
  expect(screen.getAllByText('자정(오전 12시)').length).toBeGreaterThan(0);
  await act(async () => { fireEvent.press(screen.getByText('저장하기')); });
  expect(mockUpdate).toHaveBeenLastCalledWith({ closing_time: '00:00' });
  view.unmount(); mockStore = { ...mockStore, closing_time: '11:00' };
  render(<StoreInfoScreen />); fireEvent.press(row('마감 시간'));
  fireEvent(screen.getByLabelText('시간'), 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
  fireEvent(screen.getByLabelText('오전 오후'), 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
  await act(async () => { fireEvent.press(screen.getByText('저장하기')); });
  expect(mockUpdate).toHaveBeenLastCalledWith({ closing_time: '12:00' });
});

it('24시간 영업 매장은 같은 줄을 "하루 나누는 시각"으로 보여 준다', () => {
  mockStore = { ...mockStore, is_open_24h: true, closing_time: '06:00' };
  render(<StoreInfoScreen />);
  expect(row('하루 나누는 시각').props.accessibilityLabel).toBe('하루 나누는 시각, 오전 6시');
});

it('예전 일 정산 시간 주소는 매장 정보의 마감 시간 시트로 보낸다', () => {
  render(<SalesSettingsScreen />);
  expect(JSON.parse(screen.getByTestId('redirect').props.children)).toEqual({ pathname: '/settings/store', params: { sheet: 'close' } });
});

it('마감 시간 시트로 들어오면 시트를 한 번만 바로 연다', () => {
  mockParams = { sheet: 'close' };
  render(<StoreInfoScreen />);
  expect(screen.getByText('이 시각을 기준으로 하루 매출을 나눠요.')).toBeTruthy();
  fireEvent.press(screen.getAllByLabelText('닫기')[0]);
  expect(screen.queryByText('이 시각을 기준으로 하루 매출을 나눠요.')).toBeNull();
});

it('예전 손익 공유 주소는 열람 설정으로 보낸다', () => {
  render(<FinancialSharingScreen />);
  expect(JSON.parse(screen.getByTestId('redirect').props.children)).toBe('/settings/store-visibility');
});

it('점장은 이름·주소·마감 시간을 바꿀 수 있고, 급여·세금 기준은 보기만 안내한다', () => {
  mockUser = 'manager'; render(<StoreInfoScreen />);
  expect(row('매장 이름')).toBeTruthy();
  expect(screen.getByText('사장님이 정해요')).toBeTruthy();
  expect(screen.queryByText('사장님만 정해요')).toBeNull();
  expect(screen.queryByLabelText(/^점장,/)).toBeNull(); expect(screen.queryByLabelText(/^열람 설정,/)).toBeNull();
  expect(screen.queryByRole('button', { name: '매장 삭제하기' })).toBeNull();
  fireEvent.press(row('급여·세금 기준')); expect(require('expo-router').router.push).toHaveBeenCalledWith('/store-fill');
});

it('직원은 매장 정보를 바꿀 수 없다는 안내만 본다', () => {
  mockRole = 'member'; mockUser = 'staff'; render(<StoreInfoScreen />);
  expect(screen.getByText('매장 정보는 사장님·점장님만 바꿀 수 있어요.')).toBeTruthy();
  expect(screen.queryByLabelText(/^매장 이름,/)).toBeNull();
});

it('삭제는 저장된 이름의 정확한 문구만 허용하고 연타를 막는다', async () => {
  const remove = require('../../lib/services/stores').deleteOwnedStore;
  let finish!: () => void; remove.mockReturnValueOnce(new Promise(resolve => { finish = () => resolve({ mode: 'deleted', purgeAfter: null }); }));
  render(<StoreInfoScreen />);
  openDelete();
  expect(screen.getByText('‘매장’을 삭제할까요?')).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText('삭제 확인 문구'), '매장');
  expect(deleteButton().props.accessibilityState.disabled).toBe(true);
  fireEvent.press(deleteButton()); expect(remove).not.toHaveBeenCalled();
  fireEvent.changeText(screen.getByLabelText('삭제 확인 문구'), '매장 삭제하기');
  fireEvent.press(deleteButton()); fireEvent.press(deleteButton());
  expect(remove).toHaveBeenCalledTimes(1); expect(remove).toHaveBeenCalledWith('s');
  await act(async () => { finish(); });
  expect(require('expo-router').router.replace).toHaveBeenCalledWith({ pathname: '/(auth)/select-store', params: { forced: '1' } });
});

it('삭제 창을 닫고 다시 열면 문구와 버튼 상태를 처음으로 돌린다', () => {
  render(<StoreInfoScreen />); openDelete();
  fireEvent.changeText(screen.getByLabelText('삭제 확인 문구'), '매장 삭제하기');
  fireEvent.press(screen.getByRole('button', { name: '닫기' })); openDelete();
  expect(screen.getByLabelText('삭제 확인 문구').props.value).toBe('');
  expect(deleteButton().props.accessibilityState.disabled).toBe(true);
});

it('확인 중 매장이나 계정이 바뀌면 이전 삭제창을 닫는다', () => {
  const view = render(<StoreInfoScreen />); openDelete();
  fireEvent.changeText(screen.getByLabelText('삭제 확인 문구'), '매장 삭제하기');
  mockStore = { ...mockStore, id: 'other', name: '다른 매장' }; view.rerender(<StoreInfoScreen />);
  expect(screen.queryByLabelText('삭제 확인 문구')).toBeNull();
  openDelete(); mockUser = 'new-user'; view.rerender(<StoreInfoScreen />);
  expect(screen.queryByLabelText('삭제 확인 문구')).toBeNull();
  expect(require('../../lib/services/stores').deleteOwnedStore).not.toHaveBeenCalled();
});

it('삭제 서버 실패는 입력을 그대로 두고 실패를 알린다', async () => {
  require('../../lib/services/stores').deleteOwnedStore.mockRejectedValueOnce(new Error('not empty'));
  render(<StoreInfoScreen />); openDelete();
  fireEvent.changeText(screen.getByLabelText('삭제 확인 문구'), '매장 삭제하기'); fireEvent.press(deleteButton());
  await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('삭제하지 못했어요', expect.any(String)));
  expect(screen.getByLabelText('삭제 확인 문구').props.value).toBe('매장 삭제하기');
});

it.each(['account', 'unmount'])('삭제 후 재조회 지연 중 %s 변경은 이전 화면 이동을 막는다', async (change) => {
  let finish!: () => void; mockRefresh.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
  const view = render(<StoreInfoScreen />); openDelete();
  fireEvent.changeText(screen.getByLabelText('삭제 확인 문구'), '매장 삭제하기'); fireEvent.press(deleteButton());
  await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
  if (change === 'account') { mockUser = 'new-user'; view.rerender(<StoreInfoScreen />); } else view.unmount();
  await act(async () => { finish(); });
  expect(require('expo-router').router.replace).not.toHaveBeenCalled();
});

it('기록이 있어 7일 뒤 지워지는 삭제는 되살릴 수 있는 기한을 알린다', async () => {
  require('../../lib/services/stores').deleteOwnedStore.mockResolvedValueOnce({ mode: 'scheduled', purgeAfter: '2026-11-21T06:00:00.000Z' });
  render(<StoreInfoScreen />); openDelete();
  fireEvent.changeText(screen.getByLabelText('삭제 확인 문구'), '매장 삭제하기'); fireEvent.press(deleteButton());
  await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('매장을 삭제했어요', '11월 21일 오후 3시까지 매장 선택 화면에서 되살릴 수 있어요.'));
  expect(require('expo-router').router.replace).toHaveBeenCalledWith({ pathname: '/(auth)/select-store', params: { forced: '1' } });
});
