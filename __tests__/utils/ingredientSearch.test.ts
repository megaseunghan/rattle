import { searchIngredients } from '../../lib/utils/ingredientSearch';

const list = [{ name: '생크림' }, { name: '우유 1L' }, { name: '우유' }, { name: '두유' }, { name: 'Oat Milk' }];

describe('searchIngredients', () => {
  it('빈 검색어는 아무것도 보이지 않는다', () => {
    expect(searchIngredients(list, '  ')).toEqual({ matches: [], hasExact: false });
  });
  it('띄어쓰기·대소문자를 무시하고, 검색어로 시작하는 이름을 먼저 보인다', () => {
    expect(searchIngredients(list, '우유').matches.map(i => i.name)).toEqual(['우유 1L', '우유']);
    expect(searchIngredients(list, '우유1l').matches.map(i => i.name)).toEqual(['우유 1L']);
    expect(searchIngredients(list, 'oatmilk').matches.map(i => i.name)).toEqual(['Oat Milk']);
    expect(searchIngredients(list, '유').matches.map(i => i.name)).toEqual(['우유 1L', '우유', '두유']);
  });
  it('같은 이름이 있을 때만 hasExact', () => {
    expect(searchIngredients(list, ' 우유 ').hasExact).toBe(true);
    expect(searchIngredients(list, '우유 1').hasExact).toBe(false);
    expect(searchIngredients(list, '귀리').hasExact).toBe(false);
  });
  it('보여 주는 개수를 줄인다', () => {
    expect(searchIngredients(list, '유', 2).matches).toHaveLength(2);
  });
});
