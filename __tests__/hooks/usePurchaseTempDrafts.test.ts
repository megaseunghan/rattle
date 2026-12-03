import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { usePurchaseTempDrafts } from '../../lib/hooks/usePurchaseTempDrafts';
import { savePurchaseTempDraft } from '../../lib/services/purchaseTempDrafts';
import type { PurchaseTempDraft } from '../../lib/types/purchaseTempDrafts';

jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
let mockUserId = 'user';
let mockStoreId = 'store-1';
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: mockUserId }, store: { id: mockStoreId } }) }));

const draft = (id: string): PurchaseTempDraft => ({
  id, savedAt: new Date().toISOString(), date: '2026-12-01', supplier: '가상 거래처', mode: 'items', type: '수기',
  rows: [{ name: '', inputName: '가상 우유', amount: '1000', quantity: '' }], amounts: {}, repeatDay: null,
});

beforeEach(async () => { await AsyncStorage.clear(); mockUserId = 'user'; mockStoreId = 'store-1'; });

it('지금 사용자·매장의 임시 저장만 불러오고, 매장을 바꾸면 이전 매장 목록을 바로 숨긴다', async () => {
  await savePurchaseTempDraft('user', 'store-1', draft('a'));
  await savePurchaseTempDraft('user', 'store-2', draft('b'));
  const { result, rerender } = renderHook(() => usePurchaseTempDrafts());
  await waitFor(() => expect(result.current.loaded).toBe(true));
  expect(result.current.drafts.map(d => d.id)).toEqual(['a']);
  mockStoreId = 'store-2';
  rerender({});
  expect(result.current.drafts).toEqual([]);
  await waitFor(() => expect(result.current.drafts.map(d => d.id)).toEqual(['b']));
});

it('남기고 지우면 목록이 바로 바뀐다', async () => {
  const { result } = renderHook(() => usePurchaseTempDrafts());
  await waitFor(() => expect(result.current.loaded).toBe(true));
  await act(async () => { await result.current.save(draft('x')); });
  expect(result.current.drafts.map(d => d.id)).toEqual(['x']);
  await act(async () => { await result.current.remove('x'); });
  expect(result.current.drafts).toEqual([]);
});

it('기기에서 읽지 못하면 빈 목록으로 두고 화면을 막지 않는다', async () => {
  jest.spyOn(AsyncStorage, 'getItem').mockRejectedValueOnce(new Error('disk'));
  const { result } = renderHook(() => usePurchaseTempDrafts());
  await waitFor(() => expect(result.current.loaded).toBe(true));
  expect(result.current.drafts).toEqual([]);
});
