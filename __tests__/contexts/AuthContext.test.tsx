jest.mock('../../lib/services/attendanceCredentials', () => ({
  claimAttendanceDeviceCredentials: jest.fn().mockResolvedValue(true), releaseAttendanceDeviceCredentials: jest.fn().mockResolvedValue(true),
}));
jest.mock('../../lib/services/purchaseTempDrafts', () => ({ clearPurchaseTempDraftsForUser: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../../lib/services/kakaoAuth', () => ({ signOutKakaoSdk: jest.fn().mockResolvedValue(undefined) }));
import { claimAttendanceDeviceCredentials, releaseAttendanceDeviceCredentials } from '../../lib/services/attendanceCredentials';
import { clearPurchaseTempDraftsForUser } from '../../lib/services/purchaseTempDrafts';
import { useQuery } from '@tanstack/react-query';
import { queryClient } from '../../lib/query/client';
import { ReactNode } from 'react';
import { AppState } from 'react-native';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AuthProvider, useAuth } from '../../lib/contexts/AuthContext';
import { signOutKakaoSdk } from '../../lib/services/kakaoAuth';
import { getMyStoreAccess, closedStoreAccess } from '../../lib/services/storeAccess';
import { getMyStoreVisibility } from '../../lib/services/storeVisibility';
import { invalidateStoreData } from '../../lib/query/client';
import { supabase } from '../../lib/supabase';

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(), setItem: jest.fn(), removeItem: jest.fn(),
}));
jest.mock('../../lib/supabase', () => ({ supabase: {
  from: jest.fn(), rpc: jest.fn(), auth: { onAuthStateChange: jest.fn(), signOut: jest.fn() },
} }));

jest.mock('../../lib/services/storeAccess', () => ({
  ...jest.requireActual('../../lib/services/storeAccess'), getMyStoreAccess: jest.fn(),
}));
jest.mock('../../lib/services/storeVisibility', () => ({ getMyStoreVisibility: jest.fn() }));
const ownerAccess = (id: string, revision = '1') => ({ ...closedStoreAccess(id), role: 'owner', is_owner: true,
  can_manage_store: true, can_manage_managers: true, can_manage_visibility: true,
  can_transfer_ownership: true, can_delete_store: true, can_view_owner_dashboard: true, manager_revision: revision });
const visibility = (id: string) => ({ store_id: id, visibility_revision: '1', financial_share_scope: 'none',
  attendance_share_scope: 'none', payroll_share_scope: 'none', can_manage_visibility: true,
  can_read_financials: true, can_read_other_attendance: true, can_read_other_payroll: true });
let network: jest.SpyInstance;
beforeAll(() => { network = jest.spyOn(globalThis, 'fetch').mockImplementation(() => { throw new Error('테스트에서 네트워크를 사용할 수 없어요'); }); });
afterEach(() => { expect(network).not.toHaveBeenCalled(); });
afterAll(() => network.mockRestore());
const stores = [{ id: 'a', name: '첫 매장', owner_id: 'user' }, { id: 'b', name: '둘째 매장', owner_id: 'user' }];
const wrapper = ({ children }: { children: ReactNode }) => <AuthProvider>{children}</AuthProvider>;
let notify: (event: string, session: unknown) => void;

function queries(owned: unknown = { data: stores, error: null }) {
  (supabase.from as jest.Mock).mockImplementation((table: string) => {
    const value = table === 'stores' ? owned : { data: [], error: null };
    return { select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(),
      order: jest.fn().mockReturnThis(), then: (resolve: (v: unknown) => void) => Promise.resolve(value).then(resolve) };
  });
}
async function login() {
  const hook = renderHook(useAuth, { wrapper });
  act(() => notify('INITIAL_SESSION', { user: { id: 'user' } }));
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  return hook;
}
beforeEach(() => {
  queryClient.clear();
  jest.clearAllMocks();
  (AsyncStorage.getItem as jest.Mock).mockResolvedValue('a');
  (AsyncStorage.setItem as jest.Mock).mockResolvedValue(undefined);
  (AsyncStorage.removeItem as jest.Mock).mockResolvedValue(undefined);
  (supabase.auth.signOut as jest.Mock).mockResolvedValue({ error: null });
  (supabase.auth.onAuthStateChange as jest.Mock).mockImplementation(callback => {
    notify = callback;
    return { data: { subscription: { unsubscribe: jest.fn() } } };
  });
  // 기본은 시작 RPC 미배포 상태: 기존 조회 경로를 검사한다.
  (supabase.rpc as jest.Mock).mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'missing' } });
  queries();
  (getMyStoreAccess as jest.Mock).mockImplementation(async id => ({ status: 'success', data: ownerAccess(id) }));
  (getMyStoreVisibility as jest.Mock).mockImplementation(async id => ({ status: 'success', data: visibility(id) }));
});

it('매장 선택은 새 매장의 권한을 재확인하고 마지막 선택을 저장한다', async () => {
  const { result } = await login();
  (supabase.from as jest.Mock).mockClear();
  await act(async () => { await result.current.switchStore('b'); });
  expect(result.current.store?.id).toBe('b');
  expect(getMyStoreAccess).toHaveBeenCalledWith('b', expect.objectContaining({ signal: expect.anything() }));
  expect(AsyncStorage.setItem).toHaveBeenCalledWith('LAST_STORE_ID', 'b');
});
it('저장된 매장이 목록에서 사라졌으면 첫 접근 가능 매장을 선택한다', async () => {
  (AsyncStorage.getItem as jest.Mock).mockResolvedValue('removed');
  const { result } = await login();
  expect(result.current.store?.id).toBe('a');
});
it('목록 조회가 실패하면 기존 매장을 지우거나 일부 목록으로 바꾸지 않는다', async () => {
  const { result } = await login();
  queries({ data: null, error: { message: 'Gateway Timeout' } });
  await act(async () => { await expect(result.current.refreshStore()).rejects.toThrow('Gateway Timeout'); });
  expect(result.current.store?.id).toBe('a');
  expect(result.current.stores).toHaveLength(2);
});
it('목록에 없는 매장은 선택하거나 저장할 수 없다', async () => {
  const { result } = await login();
  await act(async () => { await expect(result.current.switchStore('outside')).rejects.toThrow('다시 확인'); });
  expect(result.current.store?.id).toBe('a');
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
});
it('이전 목록 요청이 늦게 끝나도 새로 선택한 매장을 덮어쓰지 않는다', async () => {
  const { result } = await login();
  let done!: (value: unknown) => void;
  queries(new Promise(resolve => { done = resolve; }));
  let refresh!: Promise<void>;
  act(() => { refresh = result.current.refreshStore(); });
  queries();
  await act(async () => { await result.current.switchStore('b'); });
  await act(async () => { done({ data: stores, error: null }); await refresh; });
  expect(result.current.store?.id).toBe('b');
});
it('선택 저장 실패 시 기존 매장과 미리보기를 유지한다', async () => {
  const { result } = await login();
  act(() => result.current.setDevPreview('part_time', 'employee'));
  (AsyncStorage.setItem as jest.Mock).mockRejectedValueOnce(new Error('disk full'));
  await act(async () => { await expect(result.current.switchStore('b')).rejects.toThrow('disk full'); });
  expect(result.current.store?.id).toBe('a');
  expect(result.current.devPreviewMode).toBe('part_time');
});

it('인증 갱신 직후 매장을 선택해도 앱 로딩 상태가 끝난다', async () => {
  const { result } = await login();
  let lastStore = 'a';
  (AsyncStorage.getItem as jest.Mock).mockImplementation(async () => lastStore);
  (AsyncStorage.setItem as jest.Mock).mockImplementation(async (_key, value) => { lastStore = value; });
  await act(async () => {
    notify('TOKEN_REFRESHED', { user: { id: 'user' } });
    await result.current.switchStore('b');
  });
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.store?.id).toBe('b');
});
it('같은 사용자의 토큰 갱신은 매장을 다시 조회하거나 로딩 상태로 돌리지 않는다', async () => {
  const { result } = await login();
  const calls = (supabase.from as jest.Mock).mock.calls.length;
  act(() => notify('TOKEN_REFRESHED', { user: { id: 'user' }, access_token: 'next' }));
  expect(result.current.loading).toBe(false);
  await act(async () => { await Promise.resolve(); });
  expect((supabase.from as jest.Mock).mock.calls.length).toBe(calls);
  expect(result.current.session).toEqual({ user: { id: 'user' }, access_token: 'next' });
  expect(result.current.store?.id).toBe('a');
});
it('첫 매장 조회 중 토큰이 갱신돼도 조회를 반복하지 않고 로딩을 끝낸다', async () => {
  let done!: (value: unknown) => void;
  queries(new Promise(resolve => { done = resolve; }));
  const { result } = renderHook(useAuth, { wrapper });
  act(() => notify('INITIAL_SESSION', { user: { id: 'user' } }));
  await waitFor(() => expect((supabase.from as jest.Mock).mock.calls.length).toBeGreaterThan(0));
  act(() => notify('TOKEN_REFRESHED', { user: { id: 'user' } }));
  await act(async () => { done({ data: stores, error: null }); });
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect((supabase.from as jest.Mock).mock.calls.filter(([table]) => table === 'stores')).toHaveLength(1);
  expect(result.current.store?.id).toBe('a');
});
it('다른 사용자의 토큰 이벤트는 매장을 새로 조회한다', async () => {
  const { result } = await login();
  const calls = (supabase.from as jest.Mock).mock.calls.length;
  act(() => notify('TOKEN_REFRESHED', { user: { id: 'other' } }));
  await waitFor(() => expect((supabase.from as jest.Mock).mock.calls.length).toBeGreaterThan(calls));
  await waitFor(() => expect(result.current.loading).toBe(false));
});
it('로그아웃 뒤 늦게 끝나는 매장 조회로 로그인 자료를 복원하지 않는다', async () => {
  const { result } = await login();
  let done!: (value: unknown) => void;
  queries(new Promise(resolve => { done = resolve; }));
  let pending!: Promise<void>;
  act(() => { pending = result.current.refreshStore(); });
  await act(async () => { await result.current.signOut(); });
  await act(async () => { done({ data: stores, error: null }); await pending; });
  expect(result.current.store).toBeNull();
  expect(result.current.stores).toEqual([]);
});


it('계정 캐시 정리의 취소가 늦게 끝나도 새로 마운트된 조회를 지우지 않는다', async () => {
  let cancelled!: () => void;
  const cancellation = new Promise<void>(resolve => { cancelled = resolve; });
  let complete!: (value: string) => void;
  const response = new Promise<string>(resolve => { complete = resolve; });
  const fetch = jest.fn(() => response);
  const cancel = jest.spyOn(queryClient, 'cancelQueries').mockReturnValue(cancellation);
  try {
    const hook = renderHook(() => {
      const auth = useAuth();
      const summary = useQuery({ queryKey: ['identity-regression', auth.user?.id, auth.store?.id], queryFn: fetch, enabled: !!auth.store }, queryClient);
      return { auth, summary };
    }, { wrapper });
    act(() => notify('INITIAL_SESSION', { user: { id: 'user' } }));
    await waitFor(() => expect(hook.result.current.auth.store?.id).toBe('a'));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    await act(async () => { cancelled(); await cancellation; });
    await act(async () => { complete('fresh summary'); await response; });
    await waitFor(() => expect(hook.result.current.summary.data).toBe('fresh summary'));
    expect(queryClient.getQueryData(['identity-regression', 'user', 'a'])).toBe('fresh summary');
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally { cancelled(); complete('cleanup'); cancel.mockRestore(); queryClient.clear(); }
});

it('생성한 매장은 새로 받은 목록에서 ID를 선택하고 마지막 매장으로 저장한다', async () => {
  const { result } = await login();
  queries({ data: [...stores, { id: 'new', name: '새 매장', owner_id: 'user' }], error: null });
  await act(async () => { await result.current.refreshStore('new'); });
  expect(result.current.store?.id).toBe('new');
  expect(AsyncStorage.setItem).toHaveBeenCalledWith('LAST_STORE_ID', 'new');
});
it('생성 후 새 목록에서 찾지 못하면 기존 매장으로 성공 처리하지 않는다', async () => {
  const { result } = await login();
  await act(async () => { await expect(result.current.refreshStore('missing')).rejects.toThrow('만들어진 매장'); });
  expect(result.current.store?.id).toBe('a');
});
it('생성 선택 요청이 일반 목록 갱신에 밀리면 성공 대신 재시도 오류를 반환한다', async () => {
  const { result } = await login();
  let release!: (value: unknown) => void;
  queries(new Promise(resolve => { release = resolve; }));
  let outcome!: Promise<unknown>;
  act(() => { outcome = result.current.refreshStore('new').catch(error => error); });
  queries({ data: stores, error: null });
  await act(async () => { await result.current.refreshStore(); });
  await act(async () => { release({ data: [...stores, { id: 'new', owner_id: 'user' }], error: null }); });
  expect((await outcome as Error).message).toContain('같은 설정으로 다시 시도');
  expect(result.current.store?.id).toBe('a');
});

it('시작 RPC가 있으면 한 번의 호출로 매장·역할·권한을 채우고 개별 테이블을 조회하지 않는다', async () => {
  (supabase.rpc as jest.Mock).mockResolvedValue({ data: [
    { store: stores[0], member_role: null, financial_access: true },
    { store: { id: 'c', name: '참여 매장', owner_id: 'other' }, member_role: 'member', financial_access: false },
  ], error: null });
  const { result } = await login();
  expect(supabase.rpc).toHaveBeenCalledWith('get_my_store_bootstrap');
  expect(supabase.from).not.toHaveBeenCalled();
  expect(result.current.stores.map(store => store.id)).toEqual(['a', 'c']);
  expect(result.current.store?.id).toBe('a');
});
it('권한 조회 실패는 사장 매장도 관리·재무·대시보드를 닫는다', async () => {
  (getMyStoreAccess as jest.Mock).mockImplementation(async id => ({ status: 'unavailable', data: closedStoreAccess(id) }));
  const { result } = await login();
  expect(result.current).toMatchObject({ currentRole: 'member', realRole: 'member', canManageStore: false,
    canReadFinancials: false, canViewOwnerDashboard: false, storeRole: null });
});
it('점장은 관리할 수 있지만 사장 대시보드와 사장 전용 capability는 없다', async () => {
  (getMyStoreAccess as jest.Mock).mockImplementation(async id => ({ status: 'success', data: {
    ...closedStoreAccess(id), role: 'manager', is_manager: true, can_manage_store: true, manager_revision: '9223372036854775807',
  } }));
  const { result } = await login();
  expect(result.current.storeRole).toBe('manager');
  expect(result.current.canManageStore).toBe(true);
  expect(result.current.canViewOwnerDashboard).toBe(false);
  expect(result.current.access.can_manage_visibility).toBe(false);
  expect(result.current.access.manager_revision).toBe('9223372036854775807');
});
it('미리보기는 관리 capability와 사장 대시보드 및 쓰기를 닫는다', async () => {
  const { result } = await login();
  act(() => result.current.setDevPreview('regular', 'employee'));
  expect(result.current.storeRole).toBe('employee');
  expect(result.current.realRole).toBe('admin');
  expect(result.current.currentRole).toBe('member');
  expect(result.current.canManageStore).toBe(false);
  expect(result.current.access.can_delete_store).toBe(false);
  expect(result.current.canViewOwnerDashboard).toBe(false);
});
it('권한 회수 무효화 직후 캐시를 폐기하고 늦은 이전 권한을 복원하지 않는다', async () => {
  const { result } = await login();
  queryClient.setQueryData(['rattle', 'old', 'a', 'shared-payroll'], [{ gross: 100 }]);
  let release!: (value: unknown) => void;
  (getMyStoreAccess as jest.Mock).mockImplementation(id => id === 'a' ? new Promise(resolve => { release = resolve; }) : Promise.resolve({ status: 'success', data: ownerAccess(id) }));
  let pending!: Promise<void>;
  act(() => { pending = result.current.refreshStore(); });
  await waitFor(() => expect(release).toBeDefined());
  expect(result.current).toMatchObject({ canManageStore: true, canReadFinancials: true });
  expect(queryClient.getQueryData(['rattle', 'old', 'a', 'shared-payroll'])).toEqual([{ gross: 100 }]);
  (getMyStoreAccess as jest.Mock).mockImplementation(async id => ({ status: 'success', data: { ...closedStoreAccess(id), role: 'employee', manager_revision: '2' } }));
  await act(async () => { await invalidateStoreData('a'); });
  await waitFor(() => expect(result.current.storeRole).toBe('employee'));
  expect(queryClient.getQueryData(['rattle', 'old', 'a', 'shared-payroll'])).toBeUndefined();
  await act(async () => { release({ status: 'success', data: ownerAccess('a') }); await pending; });
  expect(result.current.canManageStore).toBe(false);
});
it('계정 전환 후 늦은 권한 응답을 폐기한다', async () => {
  queries({ data: [stores[0]], error: null });
  const { result } = await login();
  let release!: (value: unknown) => void;
  (getMyStoreAccess as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  let pending!: Promise<void>;
  act(() => { pending = result.current.refreshStore(); });
  await waitFor(() => expect(getMyStoreAccess).toHaveBeenCalledTimes(2));
  act(() => notify('SIGNED_OUT', null));
  await act(async () => { release({ status: 'success', data: ownerAccess('a') }); await pending; });
  expect(result.current.storeRole).toBeNull();
  expect(result.current.canViewOwnerDashboard).toBe(false);
});

it('로그아웃은 출퇴근 휴대폰 등록을 남겨 두고(비밀값 없는 기록만 정리), 정리 실패에도 진행한다', async () => {
  const { result } = await login();
  expect(claimAttendanceDeviceCredentials).toHaveBeenCalledWith('user');
  (releaseAttendanceDeviceCredentials as jest.Mock).mockResolvedValueOnce(false);
  await act(async () => { await result.current.signOut(); });
  expect(releaseAttendanceDeviceCredentials).toHaveBeenCalledWith('user');
  expect(supabase.auth.signOut).toHaveBeenCalled();
  expect(result.current.user).toBeNull();
});
it('카카오로 로그인한 계정은 로그아웃 때 기기의 카카오 SDK 토큰도 지운다', async () => {
  const hook = renderHook(useAuth, { wrapper });
  act(() => notify('INITIAL_SESSION', { user: { id: 'user', app_metadata: { provider: 'kakao', providers: ['kakao'] } } }));
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  await act(async () => { await hook.result.current.signOut(); });
  expect(signOutKakaoSdk).toHaveBeenCalledTimes(1);
  expect(supabase.auth.signOut).toHaveBeenCalled();
});
it('카카오를 쓰지 않은 계정은 카카오 SDK를 건드리지 않는다', async () => {
  const { result } = await login();
  await act(async () => { await result.current.signOut(); });
  expect(signOutKakaoSdk).not.toHaveBeenCalled();
});
it('로그아웃은 그 사용자의 매입 임시 저장을 지우고, 지우기에 실패해도 진행한다', async () => {
  const { result } = await login();
  (clearPurchaseTempDraftsForUser as jest.Mock).mockRejectedValueOnce(new Error('disk'));
  await act(async () => { await result.current.signOut(); });
  expect(clearPurchaseTempDraftsForUser).toHaveBeenCalledWith('user');
  expect(supabase.auth.signOut).toHaveBeenCalled();
  expect(result.current.user).toBeNull();
});
it('계정이 바뀌면 이전 사용자의 매입 임시 저장만 지운다', async () => {
  await login();
  act(() => notify('TOKEN_REFRESHED', { user: { id: 'user' } }));
  expect(clearPurchaseTempDraftsForUser).not.toHaveBeenCalled();
  act(() => notify('SIGNED_IN', { user: { id: 'next-user' } }));
  expect(clearPurchaseTempDraftsForUser).toHaveBeenCalledWith('user');
  expect(clearPurchaseTempDraftsForUser).not.toHaveBeenCalledWith('next-user');
});
it('다른 계정 로그인은 그 계정을 주인으로 기록하고(이전 계정 비밀값 정리), 로그아웃은 남기며 토큰 갱신은 건드리지 않는다', async () => {
  await login();
  expect(claimAttendanceDeviceCredentials).toHaveBeenCalledTimes(1);
  act(() => notify('TOKEN_REFRESHED', { user: { id: 'user' } }));
  expect(claimAttendanceDeviceCredentials).toHaveBeenCalledTimes(1);
  expect(releaseAttendanceDeviceCredentials).not.toHaveBeenCalled();
  act(() => notify('SIGNED_IN', { user: { id: 'next-user' } }));
  expect(claimAttendanceDeviceCredentials).toHaveBeenLastCalledWith('next-user');
  expect(releaseAttendanceDeviceCredentials).not.toHaveBeenCalled();
  act(() => notify('SIGNED_OUT', null));
  expect(releaseAttendanceDeviceCredentials).toHaveBeenCalledWith('next-user');
  // 같은 계정이 다시 로그인하면 주인 기록만 확인한다(비밀값을 지우는 판단은 claim 안에서 계정별로 한다).
  act(() => notify('SIGNED_IN', { user: { id: 'next-user' } }));
  expect(claimAttendanceDeviceCredentials).toHaveBeenLastCalledWith('next-user');
});

it('매장 전환은 새 매장의 이전 권한을 사용하지 않고 확정 응답을 기다린다', async () => {
  const { result } = await login();
  let finish!: (value: unknown) => void;
  queries(new Promise(resolve => { finish = resolve; }));
  let switching!: Promise<void>;
  act(() => { switching = result.current.switchStore('b'); });
  await waitFor(() => expect(result.current.store?.id).toBe('b'));
  expect(result.current).toMatchObject({ permissionsReady: false, permissionsPending: true, canReadFinancials: false });
  await act(async () => { finish({ data: stores, error: null }); await switching; });
  expect(result.current.canReadFinancials).toBe(true);
});

it('일시적 연결 실패는 같은 범위에서만 직전 결과를 사용하고 서버 거절은 차단한다', async () => {
  (supabase.rpc as jest.Mock).mockResolvedValue({ data: [
    { store: stores[0], member_role: null, financial_access: true },
  ], error: null });
  const { result } = await login();
  (getMyStoreVisibility as jest.Mock).mockResolvedValue({ status: 'unknown', error: { transient: true } });
  await act(async () => { await result.current.refreshStore(); });
  expect(result.current.canReadFinancials).toBe(true);
  (getMyStoreVisibility as jest.Mock).mockResolvedValue({ status: 'denied', error: { category: 'permission' } });
  await act(async () => { await result.current.refreshStore(); });
  expect(result.current.canReadFinancials).toBe(false);
});

it('5분 타이머는 응답 대기와 동일 권한 응답 후에도 금전 경로와 캐시를 유지한다', async () => {
  const timer = jest.spyOn(globalThis, 'setInterval');
  const originalState = AppState.currentState;
  AppState.currentState = 'active';
  try {
    const { result } = await login();
    const tick = timer.mock.calls.find(([, delay]) => delay === 300_000)?.[0];
    expect(typeof tick).toBe('function');
    const key = ['rattle', 'user', 'a', 'financials'];
    queryClient.setQueryData(key, 1200);
    let finish!: (value: unknown) => void;
    (getMyStoreAccess as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await act(async () => { (tick as () => void)(); });
    expect(finish).toBeDefined();
    const granted = { storeRole: 'owner', canReadFinancials: true, permissionsReady: true, permissionsPending: false };
    expect(result.current).toMatchObject(granted);
    expect(queryClient.getQueryData(key)).toBe(1200);
    await act(async () => { finish({ status: 'success', data: ownerAccess('a') }); });
    expect(result.current).toMatchObject(granted);
    expect(queryClient.getQueryData(key)).toBe(1200);
  } finally {
    AppState.currentState = originalState;
    timer.mockRestore();
  }
});
