import {
  amountTextToBase, baseAmountHint, initialAmountTexts, openedPackHelp,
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
  expect(partTimeAmountHint(10200, '2봉지', 'g', pack)).toBe('= 10,200g · 적어요 기준 2봉지');
  expect(partTimeAmountHint(10200, '2,000g', 'g', null)).toBe('적어요 기준 2,000g');
  expect(partTimeAmountHint(null, '2봉지', 'g', pack)).toBe('적어요 기준 2봉지');
});

describe('S40 묶음 품목은 남은 양·기준을 묶음 수로 적는다(RQ-43 A)', () => {
  it('처음 글: 남은 양은 온전한 묶음만, 기준은 소수 묶음까지', () => {
    expect(initialAmountTexts(10200, 2000, pack)).toEqual({ current: '10', min: '2' });
    expect(initialAmountTexts(999, 1500, pack)).toEqual({ current: '0', min: '1.5' });
    expect(initialAmountTexts(1234.5, 2000, null)).toEqual({ current: '1234.5', min: '2000' });
  });
  it('칸 글 → 저장할 양: 묶음 수 × 한 묶음 양, 빈칸은 0', () => {
    expect(amountTextToBase('11', pack, 'current')).toBe(11000);
    expect(amountTextToBase('', pack, 'current')).toBe(0);
    expect(amountTextToBase('1.5', pack, 'current')).toBeNull(); // 남은 양은 정수 묶음만(재고 세기와 같음)
    expect(amountTextToBase('1.5', pack, 'min')).toBe(1500);
    expect(amountTextToBase('-1', pack, 'min')).toBeNull();
    expect(amountTextToBase('1,200', null, 'current')).toBe(1200);
    expect(amountTextToBase('3', { size: 0.355, label: '병' }, 'current')).toBe(1.065); // 소수 오차 정리
  });
  it('묶음 수가 정수가 아니면 묶음 이름으로 알린다', () => {
    expect(validateIngredientForm({ ...base, currentText: '2.5', entryPack: pack }).current).toBe('봉지 수를 0 이상 정수로 적어 주세요.');
    expect(validateIngredientForm({ ...base, currentText: '2', minText: '0.5', entryPack: pack })).toEqual({});
  });
  it('안내 문구', () => {
    expect(baseAmountHint(10000, 'g')).toBe('= 10,000g');
    expect(baseAmountHint(null, 'g')).toBeNull();
    expect(openedPackHelp(pack)).toBe('뜯은 봉지는 이미 쓴 것으로 쳐요(재고 세기와 같아요).');
    expect(openedPackHelp({ size: 1, label: '팩' })).toBe('뜯은 팩은 이미 쓴 것으로 쳐요(재고 세기와 같아요).');
  });
});
