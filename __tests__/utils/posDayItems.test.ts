import { posDayRows, shareLabel } from '../../lib/utils/posDayItems';

const item = (id: string, amount: number, category = '커피', quantity = 1) => ({ itemId: id, itemName: id, categoryName: category, quantity, totalAmount: amount });

it('금액 큰 순으로 줄을 세우고 막대는 가장 많이 판 품목을 끝까지로 잡는다', () => {
  const rows = posDayRows([item('라떼', 50), item('아메리카노', 200), item('쿠키', 0, '')], 250);
  expect(rows.map(row => row.name)).toEqual(['아메리카노', '라떼', '쿠키']);
  expect(rows.map(row => row.barRatio)).toEqual([1, 0.25, 0]);
  expect(rows.map(row => row.share)).toEqual(['80%', '20%', '0%']);
  expect(rows[2].sub).toBe('1개');
  expect(rows[0].sub).toBe('커피 · 1개');
});

it('반올림해 0%가 되는 품목은 1% 미만, 합계가 0이면 몫을 보이지 않는다', () => {
  expect(shareLabel(1, 1000)).toBe('1% 미만');
  expect(shareLabel(5, 0)).toBeNull();
  expect(posDayRows([item('물', 0)], 0)[0]).toMatchObject({ barRatio: 0, share: null });
});

it('같은 이름 품목도 줄 키가 겹치지 않는다', () => {
  const rows = posDayRows([item('국밥', 10), { ...item('국밥', 10), itemId: '' }], 20);
  expect(new Set(rows.map(row => row.key)).size).toBe(2);
});
