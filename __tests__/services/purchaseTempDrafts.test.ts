import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  PURCHASE_TEMP_DRAFT_LIMIT, clearPurchaseTempDraftsForUser, listPurchaseTempDrafts, removePurchaseTempDraft, savePurchaseTempDraft,
} from '../../lib/services/purchaseTempDrafts';
import type { PurchaseTempDraft } from '../../lib/types/purchaseTempDrafts';

jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));

const NOW = new Date('2026-12-02T03:00:00Z');
function draft(id: string, patch: Partial<PurchaseTempDraft> = {}): PurchaseTempDraft {
  return {
    id, savedAt: '2026-12-02T02:00:00.000Z', date: '2026-12-01', supplier: '가상 거래처', mode: 'items', type: '수기',
    rows: [{ name: '가상 우유', amount: '52800', quantity: '24', category: '식자재', unit: '병' }], amounts: {}, repeatDay: null, ...patch,
  };
}

beforeEach(async () => { await AsyncStorage.clear(); });

it('사용자·매장별로 따로 저장해 다른 계정·매장의 임시 저장과 섞이지 않는다', async () => {
  await savePurchaseTempDraft('user-a', 'store-1', draft('d1'), NOW);
  await savePurchaseTempDraft('user-a', 'store-2', draft('d2'), NOW);
  await savePurchaseTempDraft('user-b', 'store-1', draft('d3'), NOW);
  expect((await listPurchaseTempDrafts('user-a', 'store-1', NOW)).map(d => d.id)).toEqual(['d1']);
  expect((await listPurchaseTempDrafts('user-a', 'store-2', NOW)).map(d => d.id)).toEqual(['d2']);
  expect((await listPurchaseTempDrafts('user-b', 'store-1', NOW)).map(d => d.id)).toEqual(['d3']);
});

it('같은 임시 저장을 다시 남기면 하나로 바꿔 맨 앞에 두고 최대 개수를 넘으면 오래된 것부터 뺀다', async () => {
  for (let i = 1; i <= PURCHASE_TEMP_DRAFT_LIMIT; i += 1) await savePurchaseTempDraft('u', 's', draft(`d${i}`), NOW);
  await savePurchaseTempDraft('u', 's', draft('d1', { supplier: '바뀐 거래처' }), NOW);
  let list = await listPurchaseTempDrafts('u', 's', NOW);
  expect(list).toHaveLength(PURCHASE_TEMP_DRAFT_LIMIT);
  expect(list[0]).toMatchObject({ id: 'd1', supplier: '바뀐 거래처' });
  await savePurchaseTempDraft('u', 's', draft('new'), NOW);
  list = await listPurchaseTempDrafts('u', 's', NOW);
  expect(list).toHaveLength(PURCHASE_TEMP_DRAFT_LIMIT);
  expect(list[0].id).toBe('new');
  expect(list.map(d => d.id)).not.toContain('d2');
});

it('30일이 지난 임시 저장은 보여 주지 않는다', async () => {
  await savePurchaseTempDraft('u', 's', draft('old', { savedAt: '2026-10-01T00:00:00.000Z' }), new Date('2026-10-01T00:00:00Z'));
  await savePurchaseTempDraft('u', 's', draft('fresh'), NOW);
  expect((await listPurchaseTempDrafts('u', 's', NOW)).map(d => d.id)).toEqual(['fresh']);
});

it('지우면 그 건만 빠진다', async () => {
  await savePurchaseTempDraft('u', 's', draft('a'), NOW);
  await savePurchaseTempDraft('u', 's', draft('b'), NOW);
  await removePurchaseTempDraft('u', 's', 'a');
  expect((await listPurchaseTempDrafts('u', 's', NOW)).map(d => d.id)).toEqual(['b']);
});

it('로그아웃 정리는 그 사용자의 모든 매장 임시 저장만 지운다', async () => {
  await savePurchaseTempDraft('u', 's1', draft('a'), NOW);
  await savePurchaseTempDraft('u', 's2', draft('b'), NOW);
  await savePurchaseTempDraft('other', 's1', draft('c'), NOW);
  await AsyncStorage.setItem('purchase-entry-mode:u', 'amounts');
  await clearPurchaseTempDraftsForUser('u');
  expect(await listPurchaseTempDrafts('u', 's1', NOW)).toEqual([]);
  expect(await listPurchaseTempDrafts('u', 's2', NOW)).toEqual([]);
  expect((await listPurchaseTempDrafts('other', 's1', NOW)).map(d => d.id)).toEqual(['c']);
  expect(await AsyncStorage.getItem('purchase-entry-mode:u')).toBe('amounts');
});

it('깨졌거나 모양이 다른 값은 버리고 빈 목록·남은 정상 건만 돌려준다', async () => {
  await AsyncStorage.setItem('purchase-temp-drafts:v1:u:s', '{not json');
  expect(await listPurchaseTempDrafts('u', 's', NOW)).toEqual([]);
  await AsyncStorage.setItem('purchase-temp-drafts:v1:u:s', JSON.stringify([
    draft('ok'), { id: 'bad', rows: 'x' }, draft('bad-amount', { rows: [{ name: 'x', amount: '-1', quantity: '' }] }),
    draft('bad-mode', { mode: 'sum' as never }), draft('bad-day', { repeatDay: 30 }),
  ]));
  expect((await listPurchaseTempDrafts('u', 's', NOW)).map(d => d.id)).toEqual(['ok']);
});

it('재고 품목은 ID·이름·단위만 남기고 단가·재고 수량은 남기지 않는다', async () => {
  const withStock = draft('a', { rows: [{ name: '쌀', amount: '20000', quantity: '2', ingredient: { id: 'rice', name: '쌀', unit: 'kg', last_price: 9000, current_stock: 3 } as never }] });
  await savePurchaseTempDraft('u', 's', withStock, NOW);
  const raw = await AsyncStorage.getItem('purchase-temp-drafts:v1:u:s');
  expect(raw).not.toContain('last_price');
  expect(raw).not.toContain('current_stock');
  expect((await listPurchaseTempDrafts('u', 's', NOW))[0].rows[0].ingredient).toEqual({ id: 'rice', name: '쌀', unit: 'kg' });
});

it('사용자나 매장이 비면 저장하지 않고 거절한다', async () => {
  await expect(savePurchaseTempDraft('', 's', draft('a'), NOW)).rejects.toThrow();
  await expect(savePurchaseTempDraft('u', '', draft('a'), NOW)).rejects.toThrow();
  expect(await listPurchaseTempDrafts('', 's', NOW)).toEqual([]);
});

describe('겹친 쓰기', () => {
  it('연달아 지우면 앞의 삭제가 되살아나지 않는다', async () => {
    const draft = (id: string, minute: number) => ({ id, savedAt: new Date(2026, 11, 2, 9, minute).toISOString(), date: '2026-12-02', supplier: id, mode: 'items' as const, type: '수기', rows: [], amounts: {}, repeatDay: null });
    const now = new Date(2026, 11, 2, 10);
    await savePurchaseTempDraft('u', 's', draft('a', 1), now);
    await savePurchaseTempDraft('u', 's', draft('b', 2), now);
    await savePurchaseTempDraft('u', 's', draft('c', 3), now);
    await Promise.all([removePurchaseTempDraft('u', 's', 'a'), removePurchaseTempDraft('u', 's', 'b')]);
    expect((await listPurchaseTempDrafts('u', 's', now)).map(item => item.id)).toEqual(['c']);
  });
});
