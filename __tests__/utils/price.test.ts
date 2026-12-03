import { parsePriceOrNull } from '../../lib/utils/price';

it.each([
  ['', null], ['  ', null], ['.', null], ['-', null], ['-3', null], ['abc', null],
  ['0', 0], ['3', 3], [' 12.5 ', 12.5],
] as const)('단가 입력 %p → %p', (input, expected) => {
  expect(parsePriceOrNull(input)).toBe(expected);
});
