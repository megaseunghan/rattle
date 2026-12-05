/**
 * 로그아웃할 때 이 기기의 푸시 토큰을 세션을 끊기 전에 서버에서 지우는지 본다(서버 해제는 로그인 상태에서만 된다).
 * 나머지 로그아웃 동작은 __tests__/contexts/AuthContext.test.tsx가 본다.
 */
const mockOrder: string[] = [];
jest.mock('../../lib/push/pushNotifications', () => ({
  releasePushToken: jest.fn(async () => { await Promise.resolve(); mockOrder.push('release'); }),
}));
jest.mock('../../lib/services/attendanceCredentials', () => ({
  claimAttendanceDeviceCredentials: jest.fn().mockResolvedValue(true), releaseAttendanceDeviceCredentials: jest.fn().mockResolvedValue(true),
}));
jest.mock('../../lib/services/purchaseTempDrafts', () => ({ clearPurchaseTempDraftsForUser: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../../lib/services/kakaoAuth', () => ({ signOutKakaoSdk: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn().mockResolvedValue('a'), setItem: jest.fn().mockResolvedValue(undefined), removeItem: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../lib/supabase', () => ({ supabase: {
  from: jest.fn(), rpc: jest.fn(), auth: { onAuthStateChange: jest.fn(), signOut: jest.fn() },
} }));
jest.mock('../../lib/services/storeAccess', () => ({
  ...jest.requireActual('../../lib/services/storeAccess'), getMyStoreAccess: jest.fn(),
}));
jest.mock('../../lib/services/storeVisibility', () => ({ getMyStoreVisibility: jest.fn() }));
import { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AuthProvider, useAuth } from '../../lib/contexts/AuthContext';
import { releasePushToken } from '../../lib/push/pushNotifications';
import { queryClient } from '../../lib/query/client';
import { closedStoreAccess, getMyStoreAccess } from '../../lib/services/storeAccess';
import { getMyStoreVisibility } from '../../lib/services/storeVisibility';
import { supabase } from '../../lib/supabase';

const stores = [{ id: 'a', name: '첫 매장', owner_id: 'user' }];
const wrapper = ({ children }: { children: ReactNode }) => <AuthProvider>{children}</AuthProvider>;
let notify: (event: string, session: unknown) => void;

beforeEach(() => {
  queryClient.clear();
  mockOrder.length = 0;
  (releasePushToken as jest.Mock).mockClear();
  (supabase.auth.signOut as jest.Mock).mockReset().mockImplementation(async () => { mockOrder.push('signOut'); return { error: null }; });
  (supabase.auth.onAuthStateChange as jest.Mock).mockImplementation(callback => {
    notify = callback;
    return { data: { subscription: { unsubscribe: jest.fn() } } };
  });
  (supabase.rpc as jest.Mock).mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'missing' } });
  (supabase.from as jest.Mock).mockImplementation((table: string) => {
    const value = table === 'stores' ? { data: stores, error: null } : { data: [], error: null };
    return { select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(),
      order: jest.fn().mockReturnThis(), then: (resolve: (v: unknown) => void) => Promise.resolve(value).then(resolve) };
  });
  (getMyStoreAccess as jest.Mock).mockImplementation(async id => ({ status: 'success', data: { ...closedStoreAccess(id), role: 'owner', is_owner: true, can_manage_store: true } }));
  (getMyStoreVisibility as jest.Mock).mockImplementation(async id => ({ status: 'success', data: {
    store_id: id, visibility_revision: '1', financial_share_scope: 'none', attendance_share_scope: 'none', payroll_share_scope: 'none',
    can_manage_visibility: true, can_read_financials: true, can_read_other_attendance: true, can_read_other_payroll: true } }));
});

it('로그아웃은 세션을 끊기 전에 이 기기의 푸시 토큰 해제를 끝낸다', async () => {
  const { result } = renderHook(useAuth, { wrapper });
  act(() => notify('INITIAL_SESSION', { user: { id: 'user' } }));
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(releasePushToken).not.toHaveBeenCalled();
  await act(async () => { await result.current.signOut(); });
  expect(mockOrder).toEqual(['release', 'signOut']);
  expect(result.current.user).toBeNull();
});
