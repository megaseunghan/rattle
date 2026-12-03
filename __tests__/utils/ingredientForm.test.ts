import {
  firstErrorField, packPriceHint, parseAmountOrZero, parsePriceInput, partTimeAmountHint, priceHelp, unitChangeNotice, validateIngredientForm,
} from '../../lib/utils/ingredientForm';

const pack = { size: 1000, label: '봉지' as const };
const base = { name: '원두', currentText: '', minText: '', priceText: '', pack: null, packLabel: '팩', canManage: true, canSeePrice: true };

it('남은 양·기준 칸은 빈칸을 0으로, 숫자가 아니거나 음수면 오류로 본다', () => {
  expect(parseAmountOrZero('')).toBe(0);
  expect(parseAmountOrZero('1,200')).toBe(1200);
  expect(parseAmountOrZero('-1')).toBeNull();
  expect(parseAmountOrZero('abc')).toBeNull();
});

it('단가는 빈칸이면 모름(null), 0원은 0, 잘못 적으면 invalid', () => {
  expect(parsePriceInput('')).toBeNull();
  expect(parsePriceInput('0')).toBe(0);
  expect(parsePriceInput('2,800')).toBe(2800);
  expect(parsePriceInput('-3')).toBe('invalid');
  expect(parsePriceInput('삼')).toBe('invalid');
});

it('첫 오류는 화면 위에서부터 고른다', () => {
  const errors = validateIngredientForm({ ...base, name: ' ', minText: 'x', pack: 'invalid', packLabel: '봉지' });
  expect(errors).toEqual({ name: '품목 이름을 적어 주세요.', pack: '한 봉지에 든 양을 0보다 큰 숫자로 적어 주세요.', min: '0 이상 숫자로 적어 주세요.' });
  expect(firstErrorField(errors)).toBe('name');
  expect(firstErrorField({})).toBeNull();
});

it('파트타이머는 남은 양만 검사한다(이름·기준·단가·묶음은 보내지 않음)', () => {
  expect(validateIngredientForm({ ...base, name: '', minText: 'x', priceText: '-1', pack: 'invalid', canManage: false, canSeePrice: false })).toEqual({});
  expect(validateIngredientForm({ ...base, currentText: 'x', canManage: false, canSeePrice: false })).toEqual({ current: '0 이상 숫자로 적어 주세요.' });
});

it('단위를 바꿨을 때만 안내한다', () => {
  expect(unitChangeNotice('g', 'g')).toBeNull();
  expect(unitChangeNotice('g', 'kg')).toBe('단위를 g에서 kg로 바꿨어요. 숫자는 그대로예요 — 새 단위에 맞는지 봐 주세요.');
});

it('단가 설명은 매입 기준과 레시피 원가 계산을 알린다', () => {
  expect(priceHelp('g')).toContain('그 매입의 1g당 값으로 바뀌어요');
  expect(priceHelp('')).toContain('1개당');
});

it('묶음이 있으면 한 묶음 값을 보이고, 단가를 모르면 숨긴다', () => {
  expect(packPriceHint('28', pack)).toBe('1봉지 = 28,000원');
  expect(packPriceHint('', pack)).toBeNull();
  expect(packPriceHint('28', null)).toBeNull();
});

it('파트타이머 남은 양 아래에는 묶음 수와 적어요 기준을 함께 보인다', () => {
  expect(partTimeAmountHint('10200', 2000, 'g', pack)).toBe('= 10봉지 · 적어요 기준 2,000g');
  expect(partTimeAmountHint('10200', 2000, 'g', null)).toBe('적어요 기준 2,000g');
});
