import { entryCount, fromTempDraftRows, savedAtLabel, tempDraftSummary, toTempDraftRows } from '../../lib/utils/purchaseTempDraft';
import type { PurchaseTempDraft } from '../../lib/types/purchaseTempDrafts';

const base: PurchaseTempDraft = {
  id: 'd', savedAt: '2026-12-02T00:12:00.000Z', date: '2026-11-28', supplier: '가상 우유', mode: 'items', type: '수기',
  rows: [], amounts: {}, repeatDay: null,
};

describe('toTempDraftRows / fromTempDraftRows', () => {
  it('뺀 줄은 남기지 않고 재고 품목은 ID·이름·단위만 남긴다', () => {
    const rows = toTempDraftRows([
      { id: 'a', name: '', inputName: '쌀', amount: '20000', quantity: '2', ingredient: { id: 'rice', name: '쌀', unit: 'kg', last_price: 1 } as never },
      { id: 'b', name: '', inputName: '빠진 줄', amount: '100', quantity: '', removed: true },
      { id: 'c', name: '', inputName: '장갑', category: '소모품', unit: '봉', amount: '', quantity: '3' },
    ]);
    expect(rows).toEqual([
      { name: '', inputName: '쌀', amount: '20000', quantity: '2', ingredient: { id: 'rice', name: '쌀', unit: 'kg' } },
      { name: '', inputName: '장갑', category: '소모품', unit: '봉', amount: '', quantity: '3' },
    ]);
  });

  it('아무것도 안 적은 빈 줄은 남기지 않는다(카테고리만 고른 줄은 남긴다)', () => {
    expect(toTempDraftRows([
      { id: 'a', name: '', inputName: '  ', amount: '', quantity: '' },
      { id: 'b', name: '', amount: '', quantity: '', category: '소모품' },
    ])).toEqual([{ name: '', amount: '', quantity: '', category: '소모품' }]);
  });

  it('되살릴 때 줄마다 새 ID를 주고, 빈 줄은 되살리지 않는다(맨 아래 빈 줄은 화면이 붙인다)', () => {
    expect(fromTempDraftRows([], 'r')).toEqual([]);
    expect(fromTempDraftRows([{ name: '', amount: '', quantity: '' }], 'r')).toEqual([]);
    const restored = fromTempDraftRows([{ name: '', inputName: '쌀', amount: '1', quantity: '', ingredient: { id: 'rice', name: '쌀', unit: 'kg' } }], 'r');
    expect(restored).toEqual([{ id: 'r-0', name: '', inputName: '쌀', amount: '1', quantity: '', ingredient: { id: 'rice', name: '쌀', unit: 'kg' } }]);
  });
});

describe('entryCount', () => {
  it('품목별은 이름이나 금액을 적은 줄, 금액별은 금액을 적은 카테고리만 센다', () => {
    expect(entryCount('items', [{ name: '', inputName: '쌀', amount: '' }, { name: '', amount: '' }, { name: '', amount: '300' }], {})).toBe(2);
    expect(entryCount('amounts', [], { 식자재: '1000', 비품: '', 소모품: '0' })).toBe(1);
  });
});

describe('tempDraftSummary', () => {
  it('금액을 적었으면 합계와 품목 수를, 안 적었으면 금액 없음(0원 아님)을 돌려준다', () => {
    const items = tempDraftSummary({ ...base, rows: [
      { name: '', inputName: '우유', amount: '52800', quantity: '' }, { name: '', inputName: '크림', amount: '39000', quantity: '' },
    ] });
    expect(items).toEqual({ total: 91800, title: '가상 우유 · 11월 28일', detail: '품목 2개' });
    const empty = tempDraftSummary({ ...base, supplier: '', rows: [{ name: '', inputName: '우유', amount: '', quantity: '' }] });
    expect(empty).toEqual({ total: null, title: '거래처 안 고름 · 11월 28일', detail: '금액 안 적음' });
    const amounts = tempDraftSummary({ ...base, mode: 'amounts', amounts: { 식자재: '1200', 비품: '' } });
    expect(amounts).toMatchObject({ total: 1200, detail: '카테고리 1개' });
  });
});

describe('savedAtLabel', () => {
  it('기기 시간대로 오전·오후 12시간제를 쓴다', () => {
    expect(savedAtLabel(new Date(2026, 11, 2, 9, 5).toISOString())).toBe('12월 2일 오전 9:05');
    expect(savedAtLabel(new Date(2026, 11, 2, 12, 0).toISOString())).toBe('12월 2일 오후 12:00');
    expect(savedAtLabel(new Date(2026, 11, 2, 0, 30).toISOString())).toBe('12월 2일 오전 12:30');
  });
});
